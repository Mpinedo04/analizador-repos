import { tr } from '../../i18n';
import type {
  AggregatedHistoryBucket, AggregatedHistoryBundle, PrFacts, RepoHistoryBundle, RepoIssueEvent,
  TimeRangeKey,
} from '../../types/github';
import {
  getCachedAggregatedHistory, getCachedHistory, getStoredToken, setCachedAggregatedHistory,
  setCachedHistory,
} from '../storage';
import { API_BASE, GitHubApiError, githubFetch } from './client';
import { toGitHubISORange } from './search';

export interface PrAccount {
  login: string;
  type?: string;
  __typename?: string;
}

export function isBot(account?: PrAccount | null): boolean | null {
  if (!account) return null;
  const type = account.type ?? account.__typename;
  if (type === 'Bot' || /\[bot\]$/i.test(account.login)) return true;
  return type === 'User' ? false : null;
}

export function prActor(account?: PrAccount | null): PrFacts['actor'] {
  return account?.login ? { login: account.login, bot: isBot(account) } : null;
}

export interface GitHubIssueListItem {
  number: number;
  created_at: string;
  closed_at: string | null;
  updated_at: string;
  pull_request?: { merged_at?: string | null };
  title: string;
  user?: PrAccount | null;
  closed_by?: PrAccount | null;
}

/**
 * Fetches TWO balanced Core API streams (no Search API quota consumed):
 * 1) `state=all&sort=created&direction=desc` — unbiased creation history
 * 2) `state=closed&sort=updated&direction=desc` — unbiased recent closures
 *
 * Deduplicates by issue number and calculates `reliableSinceMs`: the earliest
 * timestamp where BOTH streams have complete coverage, preventing survivorship bias.
 */
export async function fetchRepoHistoryEvents(
  owner: string,
  repo: string,
  options: { forceRefresh?: boolean; pagesPerStream?: number; signal?: AbortSignal } = {}
): Promise<RepoHistoryBundle> {
  const fullName = `${owner}/${repo}`;
  const hasToken = Boolean(getStoredToken());
  const defaultPages = hasToken ? 4 : 2;
  const pagesPerStream = Math.min(6, Math.max(1, options.pagesPerStream ?? defaultPages));
  const { forceRefresh = false, signal } = options;

  if (!forceRefresh) {
    const cached = getCachedHistory(fullName);
    if (cached && (cached.pagesPerStream ?? 2) >= pagesPerStream) {
      return cached;
    }
  }

  const fetchStream = async (query: string) => {
    const collected: GitHubIssueListItem[] = [];
    let streamTruncated = false;

    for (let page = 1; page <= pagesPerStream; page += 1) {
      const items = await githubFetch<GitHubIssueListItem[]>(
        `/repos/${owner}/${repo}/issues?${query}&per_page=100&page=${page}`,
        'core',
        signal
      );

      if (!Array.isArray(items) || items.length === 0) break;
      collected.push(...items);

      if (items.length < 100) {
        break;
      }
      if (page === pagesPerStream) {
        streamTruncated = true;
      }
    }

    return { collected, streamTruncated };
  };

  // Run the two streams in parallel (both use Core API, 60/h or 5000/h)
  const [createdStream, closedStream] = await Promise.all([
    fetchStream('state=all&sort=created&direction=desc'),
    fetchStream('state=closed&sort=updated&direction=desc'),
  ]);

  const byNumber = new Map<number, RepoIssueEvent>();
  const addItems = (items: GitHubIssueListItem[]) => {
    for (const item of items) {
      const createdAt = new Date(item.created_at).getTime();
      const closedAt = item.closed_at ? new Date(item.closed_at).getTime() : null;
      const updatedAt = new Date(item.updated_at).getTime();
      if (!Number.isFinite(createdAt)) continue;

      byNumber.set(item.number, {
        number: item.number,
        isPr: Boolean(item.pull_request),
        pr: item.pull_request ? {
          title: item.title,
          merged: item.pull_request.merged_at === undefined ? null : Boolean(item.pull_request.merged_at),
          authorBot: isBot(item.user),
          actor: prActor(item.closed_by),
        } : undefined,
        createdAt,
        closedAt: closedAt && Number.isFinite(closedAt) ? closedAt : null,
        updatedAt: Number.isFinite(updatedAt) ? updatedAt : createdAt,
      });
    }
  };

  addItems(createdStream.collected);
  addItems(closedStream.collected);

  const oldestCreatedMs = createdStream.collected.reduce<number>(
    (min, item) => Math.min(min, new Date(item.created_at).getTime()),
    Infinity
  );

  // For closed stream sorted by updated desc, the safe complete lower bound for closed_at
  // is the oldest updated_at returned (since closed_at <= updated_at for every closed issue)
  const oldestClosedUpdatedMs = closedStream.collected.reduce<number>(
    (min, item) => Math.min(min, new Date(item.updated_at).getTime()),
    Infinity
  );

  const createdFloor =
    createdStream.streamTruncated && Number.isFinite(oldestCreatedMs)
      ? oldestCreatedMs
      : 0;
  const closedFloor =
    closedStream.streamTruncated && Number.isFinite(oldestClosedUpdatedMs)
      ? oldestClosedUpdatedMs
      : 0;

  const reliableSinceMs = Math.max(createdFloor, closedFloor);
  const truncated = createdStream.streamTruncated || closedStream.streamTruncated;
  const events = Array.from(byNumber.values());

  const bundle: RepoHistoryBundle = {
    fullName,
    fetchedAt: Date.now(),
    events,
    sampledCount: events.length,
    createdSampled: createdStream.collected.length,
    closedSampled: closedStream.collected.length,
    pagesPerStream,
    reliableSinceMs,
    truncated,
    isDemo: false,
  };

  setCachedHistory(bundle);
  return bundle;
}

function buildBucketWindows(
  range: TimeRangeKey,
  repoCreatedAtISO: string,
  now: number
): Array<{ startMs: number; endMs: number }> {
  const HOUR_MS = 60 * 60 * 1000;
  const DAY_MS = 24 * HOUR_MS;
  const createdMs = Number.isFinite(new Date(repoCreatedAtISO).getTime())
    ? new Date(repoCreatedAtISO).getTime()
    : now - 365 * DAY_MS;
  const minStart = Math.min(createdMs, now - HOUR_MS);

  let start = now - 30 * DAY_MS;
  let bucketCount = 10;

  switch (range) {
    case '24h':
      start = Math.max(minStart, now - DAY_MS);
      bucketCount = 8; // 3h each
      break;
    case '3d':
      start = Math.max(minStart, now - 3 * DAY_MS);
      bucketCount = 9; // 8h each
      break;
    case '7d':
      start = Math.max(minStart, now - 7 * DAY_MS);
      bucketCount = 7; // 1d each
      break;
    case '30d':
      start = Math.max(minStart, now - 30 * DAY_MS);
      bucketCount = 10; // 3d each
      break;
    case 'all':
      start = minStart;
      bucketCount = 10;
      break;
  }

  const span = Math.max(HOUR_MS, now - start);
  const windows: Array<{ startMs: number; endMs: number }> = [];
  for (let i = 0; i < bucketCount; i += 1) {
    const rawStart = Math.round(start + (span * i) / bucketCount);
    const endMs =
      i === bucketCount - 1 ? now : Math.round(start + (span * (i + 1)) / bucketCount);
    const startMs = i === 0 ? rawStart : Math.min(endMs, rawStart + 1000);
    windows.push({ startMs, endMs });
  }
  return windows;
}

/**
 * Fetches 100% exact aggregated historical buckets via GitHub GraphQL API
 * (requires a Personal Access Token; uses ~2 points out of 5,000 GraphQL pts/h
 * and 0 REST Search API calls, even on repos with 100,000+ issues/PRs).
 */
export async function fetchAggregatedHistoryGraphQL(
  owner: string,
  repo: string,
  range: TimeRangeKey,
  repoCreatedAtISO: string,
  options: { forceRefresh?: boolean; signal?: AbortSignal } = {}
): Promise<AggregatedHistoryBundle> {
  const token = getStoredToken();
  if (!token) {
    throw new GitHubApiError(tr('GraphQL requiere un GitHub Token.'), 401, 'unknown');
  }

  const fullName = `${owner}/${repo}`;
  const { forceRefresh = false, signal } = options;

  if (!forceRefresh) {
    const cached = getCachedAggregatedHistory(fullName, range);
    if (cached) return cached;
  }

  const now = Date.now();
  const windows = buildBucketWindows(range, repoCreatedAtISO, now);
  const repoFilter = `repo:${fullName}`;

  const runChunk = async (
    chunk: Array<{ startMs: number; endMs: number }>,
    offset: number
  ): Promise<{ buckets: AggregatedHistoryBucket[]; cost: number }> => {
    const aliasBlocks = chunk.map((w, localIdx) => {
      const idx = offset + localIdx;
      const span = toGitHubISORange(w.startMs, w.endMs);
      return [
        `b${idx}_c: search(query: "${repoFilter} created:${span}", type: ISSUE, first: 1) { issueCount }`,
        `b${idx}_x: search(query: "${repoFilter} is:closed closed:${span}", type: ISSUE, first: 1) { issueCount }`,
        `b${idx}_pc: search(query: "${repoFilter} is:pr created:${span}", type: ISSUE, first: 1) { issueCount }`,
        `b${idx}_px: search(query: "${repoFilter} is:pr is:closed closed:${span}", type: ISSUE, first: 1) { issueCount }`,
      ].join('\n');
    });

    const query = `query {\n  rateLimit { cost remaining limit }\n  ${aliasBlocks.join('\n  ')}\n}`;

    const response = await fetch(`${API_BASE}/graphql`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query }),
      signal,
    });

    if (!response.ok) {
      throw new GitHubApiError(
        tr('Error en GitHub GraphQL (HTTP {0}).', response.status),
        response.status,
        response.status === 403 || response.status === 429 ? 'rate_limit' : 'unknown'
      );
    }

    const payload = (await response.json()) as {
      data?: Record<string, { issueCount?: number; cost?: number }>;
      errors?: Array<{ message?: string }>;
    };

    if (payload.errors?.length && !payload.data) {
      throw new GitHubApiError(
        payload.errors[0]?.message ?? tr('Error en consulta GraphQL.'),
        422,
        'unknown'
      );
    }

    const data = payload.data ?? {};
    const cost = Number(data.rateLimit?.cost ?? 1);

    const buckets: AggregatedHistoryBucket[] = chunk.map((w, localIdx) => {
      const idx = offset + localIdx;
      const created = Number(data[`b${idx}_c`]?.issueCount ?? 0);
      const closed = Number(data[`b${idx}_x`]?.issueCount ?? 0);
      const prsCreated = Math.min(created, Number(data[`b${idx}_pc`]?.issueCount ?? 0));
      const prsClosed = Math.min(closed, Number(data[`b${idx}_px`]?.issueCount ?? 0));
      return {
        startMs: w.startMs,
        endMs: w.endMs,
        created,
        closed,
        prsCreated,
        prsClosed,
      };
    });

    return { buckets, cost };
  };

  // Split into 2 compact parallel chunks (<= 20 aliases each) for speed & timeout safety
  const mid = Math.ceil(windows.length / 2);
  const [firstHalf, secondHalf] = await Promise.all([
    runChunk(windows.slice(0, mid), 0),
    windows.length > mid
      ? runChunk(windows.slice(mid), mid)
      : Promise.resolve({ buckets: [], cost: 0 }),
  ]);

  const bundle: AggregatedHistoryBundle = {
    fullName,
    range,
    fetchedAt: now,
    buckets: [...firstHalf.buckets, ...secondHalf.buckets],
    graphqlCost: firstHalf.cost + secondHalf.cost,
  };

  setCachedAggregatedHistory(bundle);
  return bundle;
}
