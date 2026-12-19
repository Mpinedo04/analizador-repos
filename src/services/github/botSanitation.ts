import { tr } from '../../i18n';
import type { BotBacklogSanitationReport, SanitationTimeBucket } from '../../types/github';
import {
  buildExplicitReposQualifier, normalizeSelectedRepos, parseBotHandle, parseScopeInput,
} from '../../utils/botMonitor';
import {
  DEFAULT_BATCH_PATTERN, buildBatchExclusionQualifier, buildBatchInclusionQualifier,
  buildSanitationBucketGrid,
} from '../../utils/botSanitation';
import { getCachedSanitationReport, getStoredToken, setCachedSanitationReport } from '../storage';
import { API_BASE, GitHubApiError } from './client';
import { toGitHubSearchISO, buildSearchString, runGraphQLSearchCounts } from './search';
import { type OwnerRepoNode, fetchSanitationMatrix } from './sanitationMatrix';

/**
 * Fetches exact Backlog Sanitation analytics for an organization / repository family via
 * batched GitHub GraphQL `search(..., type: ISSUE) { issueCount }` queries:
 *  - Excludes merge-train noise (`NOT in:title "Integration batch"` or custom pattern) from all real PR metrics
 *  - Tracks integration batch PRs separately as merge-train load
 *  - Auto-detects two milestones: bot start (`sort:created-asc`) & merge-train start
 *  - Builds exact time-series buckets (PRs created/merged/closed, Issues created/closed, batch PRs)
 *  - Evaluates up to 12 top repos in the family (including stuck repos with NO bot coverage)
 * Cached for 15 minutes in localStorage; zero calls to unauthenticated REST `/search/issues`.
 */
export async function fetchBotBacklogSanitation(options: {
  botHandle: string;
  scope?: string;
  selectedRepos?: string[];
  fromMs: number;
  toMs: number;
  batchPattern?: string;
  knownRepos?: Array<{ repoFullName: string; repoShortName: string; repoUrl: string }>;
  forceRefresh?: boolean;
  signal?: AbortSignal;
}): Promise<BotBacklogSanitationReport> {
  const token = getStoredToken();
  if (!token) {
    throw new GitHubApiError(
      tr('«Saneamiento del Backlog» requiere un GitHub Token para ejecutar consultas exactas por tramos en GraphQL sin saturar el límite REST (10 req/min).'),
      401,
      'unknown'
    );
  }

  const parsedBot = parseBotHandle(options.botHandle);
  if (!parsedBot) {
    throw new GitHubApiError(
      tr('Introduce un bot o usuario de GitHub válido (ej. autocraft-bot[bot]).'),
      400,
      'unknown'
    );
  }

  const parsedScope = parseScopeInput(options.scope ?? '');
  const normalizedSelected = normalizeSelectedRepos(options.selectedRepos);
  const hasExplicitRepos = normalizedSelected.length > 0;
  const batchPattern =
    options.batchPattern !== undefined ? options.batchPattern.trim() : DEFAULT_BATCH_PATTERN;
  const batchExcQ = buildBatchExclusionQualifier(batchPattern);
  const batchIncQ = buildBatchInclusionQualifier(batchPattern);

  const safeFrom = Math.min(options.fromMs, options.toMs - 60_000);
  const safeTo = Math.max(options.toMs, safeFrom + 60_000);
  const fromISO = toGitHubSearchISO(safeFrom);
  const toISO = toGitHubSearchISO(safeTo);

  const fromMin = Math.floor(safeFrom / 60_000);
  const toMin = Math.floor(safeTo / 60_000);
  const selectedKey = hasExplicitRepos
    ? [...normalizedSelected].map((r) => r.toLowerCase()).sort().join(',')
    : '';
  const cacheKey = `${parsedBot.slug.toLowerCase()}|${parsedScope.displayScope.toLowerCase()}|${selectedKey}|${batchPattern.toLowerCase()}|${fromMin}|${toMin}`;

  if (!options.forceRefresh) {
    const cached = getCachedSanitationReport(cacheKey);
    if (cached) return cached;
  }

  const isOrgScope =
    !hasExplicitRepos && parsedScope.kind === 'org' && Boolean(parsedScope.displayScope);
  const scopeQ = hasExplicitRepos
    ? buildExplicitReposQualifier(normalizedSelected)
    : isOrgScope
      ? buildSearchString([parsedScope.qualifier, 'archived:false'])
      : parsedScope.qualifier;

  // ==================== STEP 1: Milestones, Current Open Queues & Family Repo Discovery ====================
  const qFirstBotPrimary = buildSearchString([
    scopeQ,
    `author:${parsedBot.primarySearchAuthor}`,
    'sort:created-asc',
  ]);
  const qFirstBotFallback = buildSearchString([
    scopeQ,
    `author:${parsedBot.fallbackSearchAuthor}`,
    'sort:created-asc',
  ]);
  const qOpenPrsReal = buildSearchString([scopeQ, 'is:pr', 'is:open', batchExcQ]);
  const qOpenIssues = buildSearchString([scopeQ, 'is:issue', 'is:open']);

  const varDecls: string[] = [
    '$qFirstBotPrimary: String!',
    '$qFirstBotFallback: String!',
    '$qOpenPrsReal: String!',
    '$qOpenIssues: String!',
  ];
  const step1Vars: Record<string, string> = {
    qFirstBotPrimary,
    qFirstBotFallback,
    qOpenPrsReal,
    qOpenIssues,
  };

  let batchFields = '';
  if (batchIncQ) {
    varDecls.push('$qFirstBatchPrimary: String!', '$qFirstBatchFallback: String!', '$qOpenBatches: String!');
    step1Vars.qFirstBatchPrimary = buildSearchString([
      scopeQ,
      'is:pr',
      `author:${parsedBot.primarySearchAuthor}`,
      batchIncQ,
      'sort:created-asc',
    ]);
    step1Vars.qFirstBatchFallback = buildSearchString([
      scopeQ,
      'is:pr',
      `author:${parsedBot.fallbackSearchAuthor}`,
      batchIncQ,
      'sort:created-asc',
    ]);
    step1Vars.qOpenBatches = buildSearchString([scopeQ, 'is:pr', 'is:open', batchIncQ]);
    batchFields = `
      firstBatchPrimary: search(query: $qFirstBatchPrimary, type: ISSUE, first: 1) {
        issueCount
        nodes { ... on PullRequest { createdAt } }
      }
      firstBatchFallback: search(query: $qFirstBatchFallback, type: ISSUE, first: 1) {
        issueCount
        nodes { ... on PullRequest { createdAt } }
      }
      openBatchPrsNow: search(query: $qOpenBatches, type: ISSUE) { issueCount }
    `;
  }

  let ownerReposField = '';
  if (isOrgScope) {
    varDecls.push('$ownerLogin: String!');
    step1Vars.ownerLogin = parsedScope.displayScope;
    ownerReposField = `
      ownerRepos: repositoryOwner(login: $ownerLogin) {
        repositories(first: 30, orderBy: { field: PUSHED_AT, direction: DESC }) {
          nodes {
            nameWithOwner
            name
            url
            isArchived
            issues(states: OPEN) { totalCount }
            pullRequests(states: OPEN) { totalCount }
          }
        }
      }
    `;
  }

  const step1Query = `
    query(${varDecls.join(', ')}) {
      rateLimit { cost }
      firstBotPrimary: search(query: $qFirstBotPrimary, type: ISSUE, first: 1) {
        issueCount
        nodes {
          ... on PullRequest { createdAt }
          ... on Issue { createdAt }
        }
      }
      firstBotFallback: search(query: $qFirstBotFallback, type: ISSUE, first: 1) {
        issueCount
        nodes {
          ... on PullRequest { createdAt }
          ... on Issue { createdAt }
        }
      }
      openPrsRealNow: search(query: $qOpenPrsReal, type: ISSUE) { issueCount }
      openIssuesNow: search(query: $qOpenIssues, type: ISSUE) { issueCount }
      ${batchFields}
      ${ownerReposField}
    }
  `;

  const step1Resp = await fetch(`${API_BASE}/graphql`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query: step1Query, variables: step1Vars }),
    signal: options.signal,
  });

  if (step1Resp.status === 401) {
    throw new GitHubApiError(
      tr('Tu GitHub Token no es válido o ha caducado (HTTP 401).'),
      401,
      'unknown'
    );
  }
  if (step1Resp.status === 403 || step1Resp.status === 429) {
    const resetRaw = step1Resp.headers.get('x-ratelimit-reset');
    throw new GitHubApiError(
      tr('Se alcanzó el límite de peticiones de GitHub GraphQL.'),
      step1Resp.status,
      'rate_limit',
      resetRaw ? Number(resetRaw) * 1000 : null,
      'core'
    );
  }
  if (!step1Resp.ok) {
    throw new GitHubApiError(
      tr('Error consultando Saneamiento del Backlog en GitHub GraphQL (HTTP {0}).', step1Resp.status),
      step1Resp.status,
      'unknown'
    );
  }

  interface FirstNodeConn {
    issueCount?: number;
    nodes?: Array<{ createdAt?: string } | null>;
  }
  const step1Json = (await step1Resp.json()) as {
    data?: {
      rateLimit?: { cost?: number };
      firstBotPrimary?: FirstNodeConn;
      firstBotFallback?: FirstNodeConn;
      firstBatchPrimary?: FirstNodeConn;
      firstBatchFallback?: FirstNodeConn;
      openPrsRealNow?: { issueCount?: number };
      openIssuesNow?: { issueCount?: number };
      openBatchPrsNow?: { issueCount?: number };
      ownerRepos?: { repositories?: { nodes?: Array<OwnerRepoNode | null> } | null } | null;
    };
    errors?: Array<{ message?: string }>;
  };

  if (!step1Json.data && step1Json.errors?.length) {
    throw new GitHubApiError(
      step1Json.errors[0]?.message ?? tr('Error al consultar Saneamiento del Backlog en GraphQL.'),
      422,
      'unknown'
    );
  }

  const d1 = step1Json.data ?? {};
  let totalCost = Number(d1.rateLimit?.cost ?? 1);

  const primaryBotCount = d1.firstBotPrimary?.issueCount ?? 0;
  const fallbackBotCount = d1.firstBotFallback?.issueCount ?? 0;
  const useFallbackAuthor = primaryBotCount === 0 && fallbackBotCount > 0;
  const resolvedAuthor = useFallbackAuthor
    ? parsedBot.fallbackSearchAuthor
    : parsedBot.primarySearchAuthor;

  const firstBotCreatedStr = (
    useFallbackAuthor ? d1.firstBotFallback?.nodes?.[0] : d1.firstBotPrimary?.nodes?.[0]
  )?.createdAt;
  const botStartMs =
    firstBotCreatedStr && Number.isFinite(Date.parse(firstBotCreatedStr))
      ? Date.parse(firstBotCreatedStr)
      : null;

  const firstBatchCreatedStr = (
    useFallbackAuthor ? d1.firstBatchFallback?.nodes?.[0] : d1.firstBatchPrimary?.nodes?.[0]
  )?.createdAt;
  const mergeTrainStartMs =
    firstBatchCreatedStr && Number.isFinite(Date.parse(firstBatchCreatedStr))
      ? Date.parse(firstBatchCreatedStr)
      : null;

  const openPrsRealNow = Number(d1.openPrsRealNow?.issueCount ?? 0);
  const openIssuesNow = Number(d1.openIssuesNow?.issueCount ?? 0);
  const openBatchPrsNow = Number(d1.openBatchPrsNow?.issueCount ?? 0);

  // ==================== STEP 2: Exact Time-Series Buckets ====================
  const { specs: bucketSpecs, granularityLabel } = buildSanitationBucketGrid(safeFrom, safeTo);
  const bucketQueries: Record<string, string> = {};

  bucketSpecs.forEach((b, i) => {
    const bFrom = toGitHubSearchISO(b.startMs);
    const bTo = toGitHubSearchISO(b.endMs);
    bucketQueries[`b${i}_pc`] = buildSearchString([
      scopeQ,
      'is:pr',
      batchExcQ,
      `created:${bFrom}..${bTo}`,
    ]);
    bucketQueries[`b${i}_pm`] = buildSearchString([
      scopeQ,
      'is:pr',
      'is:merged',
      batchExcQ,
      `merged:${bFrom}..${bTo}`,
    ]);
    bucketQueries[`b${i}_pcl`] = buildSearchString([
      scopeQ,
      'is:pr',
      'is:closed',
      batchExcQ,
      `closed:${bFrom}..${bTo}`,
    ]);
    bucketQueries[`b${i}_ic`] = buildSearchString([
      scopeQ,
      'is:issue',
      `created:${bFrom}..${bTo}`,
    ]);
    bucketQueries[`b${i}_icl`] = buildSearchString([
      scopeQ,
      'is:issue',
      'is:closed',
      `closed:${bFrom}..${bTo}`,
    ]);
    if (batchIncQ) {
      bucketQueries[`b${i}_bp`] = buildSearchString([
        scopeQ,
        'is:pr',
        batchIncQ,
        `created:${bFrom}..${bTo}`,
      ]);
    }
  });

  // If the custom window ends significantly in the past (>1h before now), fetch post-window flow
  // so Vista B anchors accurately to `openAt(toMs)` instead of today's live open count
  const nowMs = Date.now();
  const isHistoricalWindow = nowMs - safeTo > 60 * 60 * 1000;
  if (isHistoricalWindow) {
    const afterFromISO = toGitHubSearchISO(safeTo + 1000);
    const afterToISO = toGitHubSearchISO(nowMs);
    bucketQueries.after_pc = buildSearchString([scopeQ, 'is:pr', batchExcQ, `created:${afterFromISO}..${afterToISO}`]);
    bucketQueries.after_pcl = buildSearchString([scopeQ, 'is:pr', 'is:closed', batchExcQ, `closed:${afterFromISO}..${afterToISO}`]);
    bucketQueries.after_ic = buildSearchString([scopeQ, 'is:issue', `created:${afterFromISO}..${afterToISO}`]);
    bucketQueries.after_icl = buildSearchString([scopeQ, 'is:issue', 'is:closed', `closed:${afterFromISO}..${afterToISO}`]);
  }

  const bucketRes = await runGraphQLSearchCounts(token, bucketQueries, options.signal);
  totalCost += bucketRes.cost;
  const bc = bucketRes.counts;

  const openPrsRealAtWindowEnd = isHistoricalWindow
    ? Math.max(0, openPrsRealNow - (bc.after_pc ?? 0) + (bc.after_pcl ?? 0))
    : openPrsRealNow;
  const openIssuesAtWindowEnd = isHistoricalWindow
    ? Math.max(0, openIssuesNow - (bc.after_ic ?? 0) + (bc.after_icl ?? 0))
    : openIssuesNow;

  const buckets: SanitationTimeBucket[] = bucketSpecs.map((b, i) => {
    const prsMerged = bc[`b${i}_pm`] ?? 0;
    const prsClosed = Math.max(prsMerged, bc[`b${i}_pcl`] ?? 0);
    return {
      startMs: b.startMs,
      endMs: b.endMs,
      label: b.label,
      fullRange: b.fullRange,
      prsCreated: bc[`b${i}_pc`] ?? 0,
      prsMerged,
      prsClosed,
      issuesCreated: bc[`b${i}_ic`] ?? 0,
      issuesClosed: bc[`b${i}_icl`] ?? 0,
      batchPrs: batchIncQ ? bc[`b${i}_bp`] ?? 0 : 0,
    };
  });

  const { repos, phaseSplitMs, cost } = await fetchSanitationMatrix({
    token, parsedScope, normalizedSelected, hasExplicitRepos, safeFrom, safeTo, fromISO, toISO,
    resolvedAuthor, batchExcQ, batchIncQ, botStartMs, bucketSpecs, options, openIssuesNow,
    ownerRepos: d1.ownerRepos?.repositories?.nodes ?? [],
  });
  totalCost += cost;

  const totalBatchPrsInRange = buckets.reduce((acc, b) => acc + b.batchPrs, 0);

  const report: BotBacklogSanitationReport = {
    botHandle: parsedBot.displayHandle,
    resolvedQueryAuthor: resolvedAuthor,
    scope: parsedScope.displayScope,
    selectedRepos: hasExplicitRepos ? normalizedSelected : undefined,
    batchPattern,
    fromMs: safeFrom,
    toMs: safeTo,
    fetchedAt: Date.now(),
    source: 'graphql',
    graphqlCost: totalCost,
    isDemo: false,
    granularityLabel,
    botStartMs,
    mergeTrainStartMs,
    phaseSplitMs,
    openPrsRealNow: openPrsRealAtWindowEnd,
    openIssuesNow: openIssuesAtWindowEnd,
    openBatchPrsNow,
    totalBatchPrsInRange,
    buckets,
    repos,
  };

  setCachedSanitationReport(cacheKey, report);
  return report;
}
