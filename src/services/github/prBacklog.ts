import { tr } from '../../i18n';
import type { PrBacklog, PrDay, PrDayDetail, RepoIssueEvent, RepoMetadata } from '../../types/github';
import { DEFAULT_BATCH_PATTERN, buildBatchExclusionQualifier } from '../../utils/botSanitation';
import { analyzeClosures, batchReferences, prWindows } from '../../utils/prBacklog';
import { getCachedPrData, getStoredToken, setCachedPrData } from '../storage';
import { API_BASE, GitHubApiError, githubFetch } from './client';
import {
  toGitHubISOTimestamp, toGitHubISORange, buildSearchString, runGraphQLSearchCounts,
} from './search';
import { type PrAccount, isBot, prActor } from './history';

function prQuery(fullName: string, excludeBatches: boolean) {
  return buildSearchString([
    `repo:${fullName} is:pr`,
    excludeBatches ? buildBatchExclusionQualifier(DEFAULT_BATCH_PATTERN) : '',
  ]);
}

export async function fetchPrBacklog(
  metadata: RepoMetadata, until: string, excludeBatches: boolean, signal?: AbortSignal
): Promise<PrBacklog> {
  const token = getStoredToken();
  if (!token) throw new GitHubApiError(tr('Se necesita un token de GitHub.'), 401, 'unknown');
  const key = `${metadata.fullName.toLowerCase()}:days:${until}:${excludeBatches}`;
  const cached = getCachedPrData<PrBacklog>(key);
  if (cached) return cached;

  const fetchedAt = Date.now();
  const windows = prWindows(until, fetchedAt, Date.parse(metadata.createdAt));
  if (!windows.length) throw new Error(tr('Elige una fecha desde la creación del repositorio hasta hoy.'));
  const base = prQuery(metadata.fullName, excludeBatches);
  // PRs still open now plus those that closed after the cutoff, excluding later creations.
  const cutoff = toGitHubISOTimestamp(windows[windows.length - 1].endMs);
  const queries: Record<string, string> = {
    open: `${base} is:open created:<=${cutoff}`,
    later: `${base} is:closed created:<=${cutoff} closed:>${cutoff}`,
  };
  windows.forEach((w, i) => {
    const span = toGitHubISORange(w.startMs, w.endMs);
    queries['in' + i] = `${base} created:${span}`;
    queries['out' + i] = `${base} is:closed closed:${span}`;
    queries['merged' + i] = `${base} is:merged closed:${span}`;
  });
  const { counts } = await runGraphQLSearchCounts(token, queries, signal, true);
  const days = windows.map((w, i) => {
    const closed = counts['out' + i];
    const merged = counts['merged' + i];
    if (merged > closed) throw new Error(tr('GitHub devolvió cifras incompatibles. Vuelve a intentarlo.'));
    return { ...w, created: counts['in' + i], closed, merged };
  });
  const result = { fetchedAt, openAtEnd: counts.open + counts.later, days };
  setCachedPrData(key, result);
  return result;
}

interface PrNode {
  number: number;
  title: string;
  createdAt: string;
  closedAt: string | null;
  mergedAt: string | null;
  author: PrAccount | null;
  mergedBy: PrAccount | null;
  timelineItems: { nodes: { actor: PrAccount | null; createdAt: string }[] };
  commits: { totalCount: number };
  files?: { nodes: { path: string }[] } | null;
}

const PR_CLOSURES_QUERY = `query($q: String!, $cursor: String) {
  search(type: ISSUE, query: $q, first: 100, after: $cursor) {
    issueCount
    pageInfo { hasNextPage endCursor }
    nodes { ... on PullRequest {
      number title createdAt closedAt mergedAt
      author { __typename login }
      mergedBy { __typename login }
      commits { totalCount }
      files(first: 5) { nodes { path } }
      timelineItems(last: 1, itemTypes: [CLOSED_EVENT]) {
        nodes { ... on ClosedEvent { createdAt actor { __typename login } } }
      }
    } }
  }
}`;

export async function fetchPrDayDetail(
  fullName: string, day: PrDay, excludeBatches: boolean, signal?: AbortSignal,
  onProgress?: (loaded: number) => void
): Promise<PrDayDetail> {
  const token = getStoredToken();
  if (!token) throw new GitHubApiError(tr('Se necesita un token de GitHub.'), 401, 'unknown');
  const span = toGitHubISORange(day.startMs, day.endMs);
  const key = `${fullName.toLowerCase()}:closures:${span}:${excludeBatches}`;
  const cached = getCachedPrData<PrDayDetail>(key);
  if (cached) return cached;
  const q = `${prQuery(fullName, excludeBatches)} is:closed closed:${span}`;
  const events = new Map<number, RepoIssueEvent>();
  let total = 0;
  let cursor: string | null = null;
  let more = false;
  // GitHub Search only exposes the first 1000 results. Never extrapolate missing closures.
  for (let page = 0; page < 10; page++) {
    const response = await fetch(`${API_BASE}/graphql`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: PR_CLOSURES_QUERY, variables: { q, cursor } }),
      signal,
    });
    if (!response.ok) {
      const limited = response.status === 403 || response.status === 429;
      throw new GitHubApiError(limited ? tr('Se alcanzó el límite de GitHub.') : tr('No se pudieron consultar los cierres en GitHub.'),
        response.status, limited ? 'rate_limit' : 'network');
    }
    const result: {
      errors?: unknown[];
      data?: { search: { issueCount: number; nodes: (PrNode | null)[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } };
    } = await response.json();
    const search = result.data?.search;
    if (result.errors?.length || !search) throw new Error(tr('GitHub no pudo completar el detalle de cierres.'));
    total = search.issueCount;
    for (const node of search.nodes) {
      if (!node?.closedAt) continue;
      const closedAt = Date.parse(node.closedAt);
      const createdAt = Date.parse(node.createdAt);
      if (!(closedAt >= day.startMs && closedAt <= day.endMs && createdAt <= closedAt)) continue;
      const close = node.timelineItems.nodes[0];
      // GitHub can record the ClosedEvent a few seconds after closedAt.
      const actor = node.mergedBy ?? (close && Math.abs(Date.parse(close.createdAt) - closedAt) <= 5000 ? close.actor : null);
      events.set(node.number, {
        number: node.number, createdAt, closedAt, updatedAt: closedAt, isPr: true,
        pr: {
          title: node.title, merged: Boolean(node.mergedAt), authorBot: isBot(node.author),
          actor: prActor(actor), commits: node.commits.totalCount,
          infra: node.files?.nodes.some(f => /^\.github\/(workflows\/|actions\/|CODEOWNERS$)/.test(f.path)),
        },
      });
    }
    onProgress?.(events.size);
    more = search.pageInfo.hasNextPage;
    cursor = search.pageInfo.endCursor;
    if (!more || !cursor) break;
  }
  const truncated = more || total !== events.size || total !== day.closed;
  const detail = { fetchedAt: Date.now(), events: [...events.values()], total, truncated };
  // Only inspect the largest integration PR inside the peak, never one call per closure.
  const batch = analyzeClosures(detail.events).peak?.batch;
  if (batch?.number && batch.pr) {
    try {
      const item = await githubFetch<{ body?: string | null }>(
        `/repos/${fullName}/issues/${batch.number}`, 'core', signal
      );
      batch.pr.batchRefs = batchReferences(item.body ?? '', fullName);
    } catch (error) {
      if (signal?.aborted) throw error;
      // The measured burst is still useful if GitHub withholds the description.
    }
  }
  if (!truncated) setCachedPrData(key, detail);
  return detail;
}
