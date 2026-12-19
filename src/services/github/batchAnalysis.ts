import { tr } from '../../i18n';
import type {
  BusFactorMetrics, ContributorShare, RepoActivityMetrics, RepoAnalysis, RepoMetadata,
} from '../../types/github';
import { calculateHealthScore } from '../../utils/healthScore';
import { getCachedRepo, getStoredToken, setCachedRepo } from '../storage';
import { API_BASE, GitHubApiError } from './client';
import { toGitHubISOTimestamp, runGraphQLSearchCounts } from './search';

export interface GraphQLCommitAuthorNode {
  author?: {
    name?: string | null;
    user?: {
      login?: string | null;
      avatarUrl?: string | null;
    } | null;
  } | null;
}

/**
 * Computes Bus Factor concentration metrics from GraphQL `history(first: 50).nodes`.
 */
export function computeBusFactorFromGraphQLCommits(
  nodes: GraphQLCommitAuthorNode[]
): BusFactorMetrics {
  if (!Array.isArray(nodes) || nodes.length === 0) {
    return {
      top1Pct: 0,
      top2Pct: 0,
      top3Pct: 0,
      totalSampled: 0,
      uniqueAuthors: 0,
      topContributors: [],
      source: 'recent_commits',
    };
  }

  const counts = new Map<string, { login: string; commits: number; avatarUrl?: string }>();
  for (const node of nodes) {
    const login =
      node?.author?.user?.login || node?.author?.name || tr('desconocido');
    const key = login.toLowerCase();
    const prev = counts.get(key);
    counts.set(key, {
      login: prev?.login ?? login,
      commits: (prev?.commits ?? 0) + 1,
      avatarUrl: prev?.avatarUrl ?? node?.author?.user?.avatarUrl ?? undefined,
    });
  }

  const sorted = Array.from(counts.values())
    .map((info): ContributorShare => ({
      login: info.login,
      avatarUrl: info.avatarUrl,
      commits: info.commits,
      percentage: Math.round((info.commits / nodes.length) * 1000) / 10,
    }))
    .sort((a, b) => b.commits - a.commits);

  const top1Pct = sorted[0]?.percentage ?? 0;
  const top2Pct = Math.min(
    100,
    Math.round(((sorted[0]?.percentage ?? 0) + (sorted[1]?.percentage ?? 0)) * 10) / 10
  );
  const top3Pct = Math.min(
    100,
    Math.round(
      ((sorted[0]?.percentage ?? 0) +
        (sorted[1]?.percentage ?? 0) +
        (sorted[2]?.percentage ?? 0)) *
        10
    ) / 10
  );

  return {
    top1Pct,
    top2Pct,
    top3Pct,
    totalSampled: nodes.length,
    uniqueAuthors: sorted.length,
    topContributors: sorted.slice(0, 5),
    source: 'recent_commits',
  };
}

interface GraphQLRepoNode {
  nameWithOwner: string;
  name: string;
  description: string | null;
  url: string;
  stargazerCount: number;
  forkCount: number;
  pushedAt: string | null;
  updatedAt: string;
  createdAt: string;
  isArchived: boolean;
  owner: {
    login: string;
    avatarUrl: string;
  };
  primaryLanguage?: { name: string } | null;
  licenseInfo?: { spdxId?: string | null; name?: string | null } | null;
  latestRelease?: {
    tagName: string;
    name: string | null;
    publishedAt: string | null;
    url: string;
  } | null;
  defaultBranchRef?: {
    name: string;
    target?: {
      history?: {
        nodes?: GraphQLCommitAuthorNode[];
      };
    } | null;
  } | null;
}

/**
 * Analyzes multiple GitHub repositories rapidly in batches of 3 via GraphQL
 * (requires a GitHub Token; costs ~1-2 GraphQL pts per 3 repos out of 5,000/h
 * and consumes 0 REST Search API calls). Shares the 15-min localStorage cache.
 */
export async function analyzeRepositoriesBatchGraphQL(
  repos: Array<{ owner: string; repo: string }>,
  options: {
    forceRefresh?: boolean;
    signal?: AbortSignal;
    onRepoComplete?: (analysis: RepoAnalysis) => void;
  } = {}
): Promise<RepoAnalysis[]> {
  const token = getStoredToken();
  if (!token) {
    throw new GitHubApiError(tr('GraphQL en lote requiere un GitHub Token.'), 401, 'unknown');
  }

  const { forceRefresh = false, signal, onRepoComplete } = options;
  const results: RepoAnalysis[] = [];
  const toFetch: Array<{ owner: string; repo: string }> = [];

  // 1. Resolve cached repos immediately
  for (const target of repos) {
    const requestedName = `${target.owner}/${target.repo}`;
    if (!forceRefresh) {
      const cached = getCachedRepo(requestedName);
      if (cached) {
        const health = calculateHealthScore({
          stars: cached.metadata.stars,
          openPrs: cached.metrics.openPrs,
          openIssues: cached.metrics.openIssues,
          created30d: cached.metrics.created30d,
          closed30d: cached.metrics.closed30d,
          staleOpen60d: cached.metrics.staleOpen60d,
        });
        const analysis: RepoAnalysis = {
          fullName: cached.fullName,
          loadingPhase: 'complete',
          fromCache: true,
          cachedAt: cached.cachedAt,
          isDemo: false,
          metadata: cached.metadata,
          metrics: cached.metrics,
          health,
          error: null,
        };
        results.push(analysis);
        onRepoComplete?.(analysis);
        continue;
      }
    }
    toFetch.push(target);
  }

  if (toFetch.length === 0) return results;

  const batchNowMs = Date.now();
  const date30d = toGitHubISOTimestamp(batchNowMs - 30 * 24 * 60 * 60 * 1000);
  const date60d = toGitHubISOTimestamp(batchNowMs - 60 * 24 * 60 * 60 * 1000);
  const BATCH_SIZE = 3;

  for (let start = 0; start < toFetch.length; start += BATCH_SIZE) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const batch = toFetch.slice(start, start + BATCH_SIZE);
    const blocks = batch.map((item, idx) => {
      const safeOwner = item.owner.replace(/"/g, '');
      const safeRepo = item.repo.replace(/"/g, '');
      const full = `${safeOwner}/${safeRepo}`;
      return `
  r${idx}: repository(owner: "${safeOwner}", name: "${safeRepo}") {
    nameWithOwner
    name
    description
    url
    stargazerCount
    forkCount
    pushedAt
    updatedAt
    createdAt
    isArchived
    owner { login avatarUrl }
    primaryLanguage { name }
    licenseInfo { spdxId name }
    latestRelease { tagName name publishedAt url }
    defaultBranchRef {
      name
      target {
        ... on Commit {
          history(first: 50) {
            nodes {
              author {
                name
                user { login avatarUrl }
              }
            }
          }
        }
      }
    }
  }
  r${idx}_oi: search(query: "repo:${full} is:issue is:open", type: ISSUE, first: 1) { issueCount }
  r${idx}_op: search(query: "repo:${full} is:pr is:open", type: ISSUE, first: 1) { issueCount }
  r${idx}_c30: search(query: "repo:${full} created:>=${date30d}", type: ISSUE, first: 1) { issueCount }
  r${idx}_x30: search(query: "repo:${full} is:closed closed:>=${date30d}", type: ISSUE, first: 1) { issueCount }
  r${idx}_s60: search(query: "repo:${full} is:open updated:<=${date60d}", type: ISSUE, first: 1) { issueCount }
  r${idx}_m30: search(query: "repo:${full} is:pr is:merged merged:>=${date30d}", type: ISSUE, first: 1) { issueCount }`;
    });

    const query = `query {\n  rateLimit { cost remaining limit }${blocks.join('\n')}\n}`;

    let response: Response;
    try {
      response = await fetch(`${API_BASE}/graphql`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ query }),
        signal,
      });
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') throw err;
      throw new GitHubApiError(
        tr('No se pudo conectar con GitHub GraphQL.'),
        0,
        'network'
      );
    }

    if (!response.ok) {
      throw new GitHubApiError(
        tr('Error de GitHub GraphQL (HTTP {0}).', response.status),
        response.status,
        response.status === 403 || response.status === 429 ? 'rate_limit' : 'unknown'
      );
    }

    const payload = (await response.json()) as {
      data?: Record<string, unknown>;
      errors?: Array<{ message?: string; path?: Array<string | number> }>;
    };

    if (!payload.data && payload.errors?.length) {
      throw new GitHubApiError(
        payload.errors[0]?.message ?? tr('Error en consulta GraphQL en lote.'),
        422,
        'unknown'
      );
    }

    const data = payload.data ?? {};
    const now = Date.now();

    // Index GraphQL alias errors so failed search counts are never silently cached as 0
    const errorByAlias = new Map<string, string>();
    for (const err of payload.errors ?? []) {
      const rootAlias = typeof err.path?.[0] === 'string' ? err.path[0] : null;
      if (rootAlias && !errorByAlias.has(rootAlias)) {
        errorByAlias.set(rootAlias, err.message ?? tr('Error en consulta GraphQL.'));
      }
    }

    for (let idx = 0; idx < batch.length; idx += 1) {
      const item = batch[idx];
      const requestedName = `${item.owner}/${item.repo}`;
      const repoNode = data[`r${idx}`] as GraphQLRepoNode | null | undefined;

      if (!repoNode) {
        const errAnalysis: RepoAnalysis = {
          fullName: requestedName,
          loadingPhase: 'error',
          fromCache: false,
          cachedAt: null,
          isDemo: false,
          metadata: null,
          metrics: null,
          health: null,
          error: errorByAlias.get(`r${idx}`) ?? tr('Repositorio no encontrado o sin permisos de lectura.'),
          errorType: 'not_found',
        };
        results.push(errAnalysis);
        onRepoComplete?.(errAnalysis);
        continue;
      }

      const searchAliases = [
        `r${idx}_oi`,
        `r${idx}_op`,
        `r${idx}_c30`,
        `r${idx}_x30`,
        `r${idx}_s60`,
        `r${idx}_m30`,
      ];
      const searchErr = searchAliases.map((a) => errorByAlias.get(a)).find(Boolean);
      const wasRedirected =
        repoNode.nameWithOwner.toLowerCase() !== requestedName.toLowerCase();

      let openIssues = 0;
      let openPrs = 0;
      let created30d = 0;
      let closed30d = 0;
      let staleOpen60d = 0;
      let mergedPrs30d = 0;
      let partial = false;

      if (wasRedirected) {
        // Repo was renamed/transferred: re-run the 6 search counts with its canonical nameWithOwner
        const safeCanonical = repoNode.nameWithOwner.replace(/"/g, '');
        try {
          const rerun = await runGraphQLSearchCounts(
            token,
            {
              oi: `repo:${safeCanonical} is:issue is:open`,
              op: `repo:${safeCanonical} is:pr is:open`,
              c30: `repo:${safeCanonical} created:>=${date30d}`,
              x30: `repo:${safeCanonical} is:closed closed:>=${date30d}`,
              s60: `repo:${safeCanonical} is:open updated:<=${date60d}`,
              m30: `repo:${safeCanonical} is:pr is:merged merged:>=${date30d}`,
            },
            signal
          );
          openIssues = rerun.counts.oi ?? 0;
          openPrs = rerun.counts.op ?? 0;
          created30d = rerun.counts.c30 ?? 0;
          closed30d = rerun.counts.x30 ?? 0;
          staleOpen60d = rerun.counts.s60 ?? 0;
          mergedPrs30d = rerun.counts.m30 ?? 0;
        } catch (err) {
          if ((err as Error)?.name === 'AbortError') throw err;
          const errAnalysis: RepoAnalysis = {
            fullName: repoNode.nameWithOwner,
            loadingPhase: 'error',
            fromCache: false,
            cachedAt: null,
            isDemo: false,
            metadata: null,
            metrics: null,
            health: null,
            error:
              err instanceof Error
                ? err.message
                : tr('No se pudieron obtener las métricas del repositorio renombrado.'),
            errorType: err instanceof GitHubApiError ? err.type : 'unknown',
          };
          results.push(errAnalysis);
          onRepoComplete?.(errAnalysis);
          continue;
        }
      } else if (searchErr) {
        const errAnalysis: RepoAnalysis = {
          fullName: repoNode.nameWithOwner,
          loadingPhase: 'error',
          fromCache: false,
          cachedAt: null,
          isDemo: false,
          metadata: null,
          metrics: null,
          health: null,
          error: tr('Error al consultar métricas en GraphQL: {0}', searchErr),
          errorType: 'unknown',
        };
        results.push(errAnalysis);
        onRepoComplete?.(errAnalysis);
        continue;
      } else {
        const countOf = (key: string) => {
          const value = (data[key] as { issueCount?: number } | undefined)?.issueCount;
          if (!Number.isFinite(value)) partial = true;
          return Number(value ?? 0);
        };
        openIssues = countOf(`r${idx}_oi`);
        openPrs = countOf(`r${idx}_op`);
        created30d = countOf(`r${idx}_c30`);
        closed30d = countOf(`r${idx}_x30`);
        staleOpen60d = countOf(`r${idx}_s60`);
        mergedPrs30d = countOf(`r${idx}_m30`);
      }

      const metadata: RepoMetadata = {
        fullName: repoNode.nameWithOwner,
        owner: repoNode.owner.login,
        name: repoNode.name,
        description: repoNode.description,
        htmlUrl: repoNode.url,
        avatarUrl: repoNode.owner.avatarUrl,
        stars: repoNode.stargazerCount,
        forks: repoNode.forkCount,
        language: repoNode.primaryLanguage?.name ?? null,
        license:
          repoNode.licenseInfo?.spdxId && repoNode.licenseInfo.spdxId !== 'NOASSERTION'
            ? repoNode.licenseInfo.spdxId
            : repoNode.licenseInfo?.name ?? null,
        pushedAt: repoNode.pushedAt ?? repoNode.updatedAt,
        updatedAt: repoNode.updatedAt,
        createdAt: repoNode.createdAt,
        archived: Boolean(repoNode.isArchived),
        defaultBranch: repoNode.defaultBranchRef?.name ?? 'main',
        latestRelease: repoNode.latestRelease
          ? {
              tagName: repoNode.latestRelease.tagName,
              name: repoNode.latestRelease.name,
              publishedAt: repoNode.latestRelease.publishedAt ?? repoNode.updatedAt,
              htmlUrl: repoNode.latestRelease.url,
            }
          : null,
      };

      const commitNodes =
        repoNode.defaultBranchRef?.target?.history?.nodes ?? [];

      const metrics: RepoActivityMetrics = {
        partial,
        openIssues,
        openPrs,
        created30d,
        closed30d,
        staleOpen60d,
        mergedPrs30d,
        busFactor: computeBusFactorFromGraphQLCommits(commitNodes),
      };

      const health = calculateHealthScore({
        stars: metadata.stars,
        openPrs: metrics.openPrs,
        openIssues: metrics.openIssues,
        created30d: metrics.created30d,
        closed30d: metrics.closed30d,
        staleOpen60d: metrics.staleOpen60d,
      });

      setCachedRepo({
        fullName: metadata.fullName,
        cachedAt: now,
        metadata,
        metrics,
      });

      const complete: RepoAnalysis = {
        fullName: metadata.fullName,
        loadingPhase: 'complete',
        fromCache: false,
        cachedAt: now,
        isDemo: false,
        metadata,
        metrics,
        health,
        error: null,
      };

      results.push(complete);
      onRepoComplete?.(complete);
    }
  }

  return results;
}
