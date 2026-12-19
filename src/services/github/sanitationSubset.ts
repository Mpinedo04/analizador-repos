import { tr } from '../../i18n';
import type { SanitationSubsetBuckets, SanitationTimeBucket } from '../../types/github';
import { buildExplicitReposQualifier, parseScopeInput } from '../../utils/botMonitor';
import {
  buildBatchExclusionQualifier, buildBatchInclusionQualifier, buildSanitationBucketGrid,
} from '../../utils/botSanitation';
import { getCachedSanitationSubset, getStoredToken, setCachedSanitationSubset } from '../storage';
import { GitHubApiError } from './client';
import { toGitHubSearchISO, buildSearchString, runGraphQLSearchCounts } from './search';

/**
 * Lightweight GraphQL helper (~3-4 pts, cached 15 min) that recalculates exact time-series
 * sanitation buckets and open queues for a filtered/soloed subset of repositories when the
 * user hides or isolates repos in live mode.
 */
export async function fetchSanitationSubsetBuckets(options: {
  scope: string;
  hasExplicitSelection?: boolean;
  visibleFullNames: string[];
  hiddenFullNames: string[];
  fromMs: number;
  toMs: number;
  batchPattern: string;
  forceRefresh?: boolean;
  signal?: AbortSignal;
}): Promise<SanitationSubsetBuckets> {
  const token = getStoredToken();
  if (!token) {
    throw new GitHubApiError(tr('Requiere GitHub Token para recalcular subconjuntos en GraphQL.'), 401, 'unknown');
  }

  const parsedScope = parseScopeInput(options.scope);
  const batchExcQ = buildBatchExclusionQualifier(options.batchPattern);
  const batchIncQ = buildBatchInclusionQualifier(options.batchPattern);

  let subsetScopeQ: string;
  if (options.visibleFullNames.length === 1) {
    subsetScopeQ = `repo:${options.visibleFullNames[0]}`;
  } else if (options.visibleFullNames.length > 1 && options.visibleFullNames.length <= 12) {
    // Match the exact visible repos in the Matrix 1:1 (never pull in unlisted org repos #13+)
    subsetScopeQ = buildExplicitReposQualifier(options.visibleFullNames);
  } else if (parsedScope.kind === 'org' && options.hiddenFullNames.length > 0) {
    const exclusions = options.hiddenFullNames.map((r) => `-repo:${r}`).join(' ');
    subsetScopeQ = `${parsedScope.qualifier} archived:false ${exclusions}`;
  } else {
    subsetScopeQ = parsedScope.qualifier;
  }

  const fromMin = Math.floor(options.fromMs / 60_000);
  const toMin = Math.floor(options.toMs / 60_000);
  const sig = `${subsetScopeQ.toLowerCase()}|${options.batchPattern.toLowerCase()}|${fromMin}|${toMin}`;

  if (!options.forceRefresh) {
    const cached = getCachedSanitationSubset(sig);
    if (cached) return cached;
  }

  const { specs: bucketSpecs } = buildSanitationBucketGrid(options.fromMs, options.toMs);
  const queries: Record<string, string> = {
    openPrsReal: buildSearchString([subsetScopeQ, 'is:pr', 'is:open', batchExcQ]),
    openIssues: buildSearchString([subsetScopeQ, 'is:issue', 'is:open']),
  };
  if (batchIncQ) {
    queries.openBatches = buildSearchString([subsetScopeQ, 'is:pr', 'is:open', batchIncQ]);
  }

  bucketSpecs.forEach((b, i) => {
    const bFrom = toGitHubSearchISO(b.startMs);
    const bTo = toGitHubSearchISO(b.endMs);
    queries[`b${i}_pc`] = buildSearchString([subsetScopeQ, 'is:pr', batchExcQ, `created:${bFrom}..${bTo}`]);
    queries[`b${i}_pm`] = buildSearchString([
      subsetScopeQ,
      'is:pr',
      'is:merged',
      batchExcQ,
      `merged:${bFrom}..${bTo}`,
    ]);
    queries[`b${i}_pcl`] = buildSearchString([
      subsetScopeQ,
      'is:pr',
      'is:closed',
      batchExcQ,
      `closed:${bFrom}..${bTo}`,
    ]);
    queries[`b${i}_ic`] = buildSearchString([subsetScopeQ, 'is:issue', `created:${bFrom}..${bTo}`]);
    queries[`b${i}_icl`] = buildSearchString([
      subsetScopeQ,
      'is:issue',
      'is:closed',
      `closed:${bFrom}..${bTo}`,
    ]);
    if (batchIncQ) {
      queries[`b${i}_bp`] = buildSearchString([subsetScopeQ, 'is:pr', batchIncQ, `created:${bFrom}..${bTo}`]);
    }
  });

  const nowMs = Date.now();
  const isHistoricalWindow = nowMs - options.toMs > 60 * 60 * 1000;
  if (isHistoricalWindow) {
    const afterFromISO = toGitHubSearchISO(options.toMs + 1000);
    const afterToISO = toGitHubSearchISO(nowMs);
    queries.after_pc = buildSearchString([subsetScopeQ, 'is:pr', batchExcQ, `created:${afterFromISO}..${afterToISO}`]);
    queries.after_pcl = buildSearchString([subsetScopeQ, 'is:pr', 'is:closed', batchExcQ, `closed:${afterFromISO}..${afterToISO}`]);
    queries.after_ic = buildSearchString([subsetScopeQ, 'is:issue', `created:${afterFromISO}..${afterToISO}`]);
    queries.after_icl = buildSearchString([subsetScopeQ, 'is:issue', 'is:closed', `closed:${afterFromISO}..${afterToISO}`]);
  }

  const res = await runGraphQLSearchCounts(token, queries, options.signal);
  const c = res.counts;

  const buckets: SanitationTimeBucket[] = bucketSpecs.map((b, i) => {
    const prsMerged = c[`b${i}_pm`] ?? 0;
    const prsClosed = Math.max(prsMerged, c[`b${i}_pcl`] ?? 0);
    return {
      startMs: b.startMs,
      endMs: b.endMs,
      label: b.label,
      fullRange: b.fullRange,
      prsCreated: c[`b${i}_pc`] ?? 0,
      prsMerged,
      prsClosed,
      issuesCreated: c[`b${i}_ic`] ?? 0,
      issuesClosed: c[`b${i}_icl`] ?? 0,
      batchPrs: batchIncQ ? c[`b${i}_bp`] ?? 0 : 0,
    };
  });

  const rawOpenPrs = c.openPrsReal ?? 0;
  const rawOpenIssues = c.openIssues ?? 0;
  const subset: SanitationSubsetBuckets = {
    signature: sig,
    fetchedAt: Date.now(),
    graphqlCost: res.cost,
    openPrsRealNow: isHistoricalWindow
      ? Math.max(0, rawOpenPrs - (c.after_pc ?? 0) + (c.after_pcl ?? 0))
      : rawOpenPrs,
    openIssuesNow: isHistoricalWindow
      ? Math.max(0, rawOpenIssues - (c.after_ic ?? 0) + (c.after_icl ?? 0))
      : rawOpenIssues,
    openBatchPrsNow: batchIncQ ? c.openBatches ?? 0 : 0,
    buckets,
  };

  setCachedSanitationSubset(sig, subset);
  return subset;
}
