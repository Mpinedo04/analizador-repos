import { tr } from '../../i18n';
import type {
  BusFactorMetrics, ContributorShare, RepoActivityMetrics, RepoAnalysis, RepoMetadata,
  RepoRelease,
} from '../../types/github';
import { calculateHealthScore } from '../../utils/healthScore';
import { getCachedRepo, setCachedRepo } from '../storage';
import { GitHubApiError, githubFetch, searchIssuesCount } from './client';
import { toGitHubISOTimestamp } from './search';
import type { GitHubIssueListItem } from './history';

export interface GitHubRepoResponse {
  full_name: string;
  name: string;
  private?: boolean;
  description: string | null;
  html_url: string;
  stargazers_count: number;
  forks_count: number;
  language: string | null;
  pushed_at: string;
  updated_at: string;
  created_at: string;
  archived: boolean;
  fork?: boolean;
  default_branch: string;
  owner: {
    login: string;
    avatar_url: string;
  };
  license?: {
    spdx_id?: string | null;
    name?: string | null;
  } | null;
}

interface GitHubReleaseResponse {
  tag_name: string;
  name: string | null;
  published_at: string;
  html_url: string;
}

interface GitHubCommitItem {
  author?: {
    login?: string;
    avatar_url?: string;
  } | null;
  commit?: {
    author?: {
      name?: string;
      email?: string;
    } | null;
  } | null;
}

interface GitHubContributorItem {
  login: string;
  avatar_url?: string;
  contributions: number;
}

async function fetchLatestRelease(
  owner: string,
  repo: string,
  signal?: AbortSignal
): Promise<RepoRelease | null> {
  try {
    const res = await githubFetch<GitHubReleaseResponse>(
      `/repos/${owner}/${repo}/releases/latest`,
      'core',
      signal
    );
    return {
      tagName: res.tag_name,
      name: res.name,
      publishedAt: res.published_at,
      htmlUrl: res.html_url,
    };
  } catch (err) {
    if (err instanceof GitHubApiError && err.status === 404) {
      return null;
    }
    // Non-fatal: release info is nice-to-have
    return null;
  }
}

async function fetchBusFactor(
  owner: string,
  repo: string,
  signal?: AbortSignal
): Promise<BusFactorMetrics> {
  try {
    const commits = await githubFetch<GitHubCommitItem[]>(
      `/repos/${owner}/${repo}/commits?per_page=50`,
      'core',
      signal
    );

    if (Array.isArray(commits) && commits.length > 0) {
      const counts = new Map<string, { login: string; commits: number; avatarUrl?: string }>();

      for (const item of commits) {
        const login =
          item.author?.login ?? item.commit?.author?.name ?? tr('desconocido');
        const key = login.toLowerCase();
        const prev = counts.get(key);
        counts.set(key, {
          login: prev?.login ?? login,
          commits: (prev?.commits ?? 0) + 1,
          avatarUrl: prev?.avatarUrl ?? item.author?.avatar_url,
        });
      }

      const sorted = Array.from(counts.values())
        .map((info): ContributorShare => ({
          login: info.login,
          avatarUrl: info.avatarUrl,
          commits: info.commits,
          percentage: Math.round((info.commits / commits.length) * 1000) / 10,
        }))
        .sort((a, b) => b.commits - a.commits);

      const top1Pct = sorted[0]?.percentage ?? 0;
      const top2Pct =
        Math.round(((sorted[0]?.percentage ?? 0) + (sorted[1]?.percentage ?? 0)) * 10) / 10;
      const top3Pct =
        Math.round(
          ((sorted[0]?.percentage ?? 0) +
            (sorted[1]?.percentage ?? 0) +
            (sorted[2]?.percentage ?? 0)) *
            10
        ) / 10;

      return {
        top1Pct,
        top2Pct: Math.min(100, top2Pct),
        top3Pct: Math.min(100, top3Pct),
        totalSampled: commits.length,
        uniqueAuthors: sorted.length,
        topContributors: sorted.slice(0, 5),
        source: 'recent_commits',
      };
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    if (err instanceof GitHubApiError && err.type === 'rate_limit') throw err;
  }

  // Fallback to /contributors?per_page=10
  try {
    const contributors = await githubFetch<GitHubContributorItem[]>(
      `/repos/${owner}/${repo}/contributors?per_page=10`,
      'core',
      signal
    );

    if (Array.isArray(contributors) && contributors.length > 0) {
      const total = contributors.reduce((acc, c) => acc + c.contributions, 0);
      const sorted = contributors
        .map((c): ContributorShare => ({
          login: c.login,
          avatarUrl: c.avatar_url,
          commits: c.contributions,
          percentage: total > 0 ? Math.round((c.contributions / total) * 1000) / 10 : 0,
        }))
        .sort((a, b) => b.commits - a.commits);

      return {
        top1Pct: sorted[0]?.percentage ?? 0,
        top2Pct: Math.min(
          100,
          Math.round(((sorted[0]?.percentage ?? 0) + (sorted[1]?.percentage ?? 0)) * 10) / 10
        ),
        top3Pct: Math.min(
          100,
          Math.round(
            ((sorted[0]?.percentage ?? 0) +
              (sorted[1]?.percentage ?? 0) +
              (sorted[2]?.percentage ?? 0)) *
              10
          ) / 10
        ),
        totalSampled: total,
        uniqueAuthors: sorted.length,
        topContributors: sorted.slice(0, 5),
        source: 'contributors',
      };
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
  }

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

export interface AnalyzeRepoOptions {
  forceRefresh?: boolean;
  includeMergedPrs?: boolean;
  signal?: AbortSignal;
  onProgress?: (partial: RepoAnalysis) => void;
}

/**
 * Analyzes a GitHub repository progressively:
 * 1. Checks 15-minute localStorage cache (unless forceRefresh is true).
 * 2. Loads base metadata (/repos/{owner}/{repo}) and emits immediately for skeleton-free header rendering.
 * 3. Loads latest release, Bus Factor (/commits?per_page=50), and separated /search/issues metrics.
 * 4. Computes health score (0-100) and persists to cache.
 */
export async function analyzeRepository(
  owner: string,
  repo: string,
  options: AnalyzeRepoOptions = {}
): Promise<RepoAnalysis> {
  const requestedName = `${owner}/${repo}`;
  const { forceRefresh = false, includeMergedPrs = true, signal, onProgress } = options;

  if (!forceRefresh) {
    const cached = getCachedRepo(requestedName);
    if (cached) {
      let effectiveMetrics = cached.metrics;
      const effectiveCachedAt = cached.cachedAt;

      // Backfill mergedPrs30d if this repo was cached without merged PR count (e.g. Comparator scan without token)
      if (includeMergedPrs && cached.metrics.mergedPrs30d === null) {
        try {
          const backfillCutoff = toGitHubISOTimestamp(Date.now() - 30 * 24 * 60 * 60 * 1000);
          const mergedCount = await searchIssuesCount(
            `repo:${cached.fullName} is:pr is:merged merged:>=${backfillCutoff}`,
            signal
          );
          effectiveMetrics = { ...cached.metrics, mergedPrs30d: mergedCount };
          setCachedRepo({
            fullName: cached.fullName,
            cachedAt: effectiveCachedAt,
            metadata: cached.metadata,
            metrics: effectiveMetrics,
          });
        } catch (err) {
          if ((err as Error)?.name === 'AbortError') throw err;
          // Non-fatal: keep cached metrics cleanly
        }
      }

      const health = calculateHealthScore({
        stars: cached.metadata.stars,
        openPrs: effectiveMetrics.openPrs,
        openIssues: effectiveMetrics.openIssues,
        created30d: effectiveMetrics.created30d,
        closed30d: effectiveMetrics.closed30d,
        staleOpen60d: effectiveMetrics.staleOpen60d,
      });

      const analysis: RepoAnalysis = {
        fullName: cached.fullName,
        loadingPhase: 'complete',
        fromCache: true,
        cachedAt: effectiveCachedAt,
        isDemo: false,
        metadata: cached.metadata,
        metrics: effectiveMetrics,
        health,
        error: null,
      };
      onProgress?.(analysis);
      return analysis;
    }
  }

  onProgress?.({
    fullName: requestedName,
    loadingPhase: 'metadata',
    fromCache: false,
    cachedAt: null,
    isDemo: false,
    metadata: null,
    metrics: null,
    health: null,
    error: null,
  });

  // Step 1: Repo metadata (never using open_issues_count as open issues!)
  const repoRes = await githubFetch<GitHubRepoResponse>(
    `/repos/${owner}/${repo}`,
    'core',
    signal
  );

  const canonicalFullName = repoRes.full_name;
  const canonicalOwner = repoRes.owner.login;
  const canonicalRepo = repoRes.name;

  const baseMetadata: RepoMetadata = {
    fullName: canonicalFullName,
    owner: canonicalOwner,
    name: canonicalRepo,
    description: repoRes.description,
    htmlUrl: repoRes.html_url,
    avatarUrl: repoRes.owner.avatar_url,
    stars: repoRes.stargazers_count,
    forks: repoRes.forks_count,
    language: repoRes.language,
    license:
      repoRes.license?.spdx_id && repoRes.license.spdx_id !== 'NOASSERTION'
        ? repoRes.license.spdx_id
        : repoRes.license?.name ?? null,
    pushedAt: repoRes.pushed_at,
    updatedAt: repoRes.updated_at,
    createdAt: repoRes.created_at,
    archived: Boolean(repoRes.archived),
    defaultBranch: repoRes.default_branch,
    latestRelease: null,
  };

  onProgress?.({
    fullName: canonicalFullName,
    loadingPhase: 'metrics',
    fromCache: false,
    cachedAt: null,
    isDemo: false,
    metadata: baseMetadata,
    metrics: null,
    health: null,
    error: null,
  });

  // Step 2: Release + Bus Factor in parallel with throttled Search API calls
  const queryNowMs = Date.now();
  const date30d = toGitHubISOTimestamp(queryNowMs - 30 * 24 * 60 * 60 * 1000);
  const date60d = toGitHubISOTimestamp(queryNowMs - 60 * 24 * 60 * 60 * 1000);
  const repoFilter = `repo:${canonicalFullName}`;

  const coreExtrasPromise = Promise.all([
    fetchLatestRelease(canonicalOwner, canonicalRepo, signal),
    fetchBusFactor(canonicalOwner, canonicalRepo, signal),
  ]);

  // Note: Search calls run sequentially through SearchRequestQueue when unauthenticated.
  // If GitHub Search returns HTTP 422 (e.g. Fine-Grained PAT scope restriction or repo not yet indexed),
  // fall back automatically to counting separated issues & PRs via Core API `/repos/{owner}/{repo}/issues`.
  let openIssues = 0;
  let openPrs = 0;
  let created30d = 0;
  let closed30d = 0;
  let staleOpen60d = 0;
  let mergedPrs30d: number | null = null;
  let partial = false;

  try {
    const count = (query: string) => searchIssuesCount(query, signal, () => { partial = true; });
    openIssues = await count(`${repoFilter} is:issue is:open`);
    openPrs = await count(`${repoFilter} is:pr is:open`);
    created30d = await count(`${repoFilter} created:>=${date30d}`);
    closed30d = await count(`${repoFilter} is:closed closed:>=${date30d}`);
    staleOpen60d = await count(`${repoFilter} is:open updated:<=${date60d}`);

    if (includeMergedPrs) {
      try {
        mergedPrs30d = await searchIssuesCount(
          `${repoFilter} is:pr is:merged merged:>=${date30d}`,
          signal
        );
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') throw err;
        mergedPrs30d = null;
      }
    }
  } catch (err) {
    if (err instanceof GitHubApiError && err.status === 422) {
      partial = true;
      // Reset counters so any partial counts fetched before 422 never double-count
      openIssues = 0;
      openPrs = 0;
      created30d = 0;
      closed30d = 0;
      staleOpen60d = 0;
      mergedPrs30d = null;

      const nowMs = Date.now();
      const cutoff30dMs = nowMs - 30 * 24 * 60 * 60 * 1000;
      const cutoff60dMs = nowMs - 60 * 24 * 60 * 60 * 1000;

      const openItems: GitHubIssueListItem[] = [];
      for (let page = 1; page <= 3; page += 1) {
        const batch = await githubFetch<GitHubIssueListItem[]>(
          `/repos/${canonicalOwner}/${canonicalRepo}/issues?state=open&per_page=100&page=${page}`,
          'core',
          signal
        );
        if (!Array.isArray(batch) || batch.length === 0) break;
        openItems.push(...batch);
        if (batch.length < 100) break;
      }

      const recentClosed: GitHubIssueListItem[] = [];
      for (let page = 1; page <= 2; page += 1) {
        const batch = await githubFetch<GitHubIssueListItem[]>(
          `/repos/${canonicalOwner}/${canonicalRepo}/issues?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`,
          'core',
          signal
        );
        if (!Array.isArray(batch) || batch.length === 0) break;
        recentClosed.push(...batch);
        if (batch.length < 100) break;
      }

      const byNum = new Map<number, GitHubIssueListItem>();
      openItems.forEach((it) => byNum.set(it.number, it));
      recentClosed.forEach((it) => byNum.set(it.number, it));

      for (const it of openItems) {
        if (it.pull_request) openPrs += 1;
        else openIssues += 1;
        const updatedMs = new Date(it.updated_at).getTime();
        if (Number.isFinite(updatedMs) && updatedMs <= cutoff60dMs) {
          staleOpen60d += 1;
        }
      }

      for (const it of byNum.values()) {
        const createdMs = new Date(it.created_at).getTime();
        if (Number.isFinite(createdMs) && createdMs >= cutoff30dMs) {
          created30d += 1;
        }
        if (it.closed_at) {
          const closedMs = new Date(it.closed_at).getTime();
          if (Number.isFinite(closedMs) && closedMs >= cutoff30dMs) {
            closed30d += 1;
          }
        }
      }
      mergedPrs30d = null;
    } else {
      throw err;
    }
  }

  const [latestRelease, busFactor] = await coreExtrasPromise;

  const fullMetadata: RepoMetadata = {
    ...baseMetadata,
    latestRelease,
  };

  const metrics: RepoActivityMetrics = {
    partial,
    openIssues,
    openPrs,
    created30d,
    closed30d,
    mergedPrs30d,
    staleOpen60d,
    busFactor,
  };

  const health = calculateHealthScore({
    stars: fullMetadata.stars,
    openPrs: metrics.openPrs,
    openIssues: metrics.openIssues,
    created30d: metrics.created30d,
    closed30d: metrics.closed30d,
    staleOpen60d: metrics.staleOpen60d,
  });

  const cachedAt = Date.now();
  setCachedRepo({
    fullName: canonicalFullName,
    cachedAt,
    metadata: fullMetadata,
    metrics,
  });

  const completeAnalysis: RepoAnalysis = {
    fullName: canonicalFullName,
    loadingPhase: 'complete',
    fromCache: false,
    cachedAt,
    isDemo: false,
    metadata: fullMetadata,
    metrics,
    health,
    error: null,
  };

  onProgress?.(completeAnalysis);
  return completeAnalysis;
}
