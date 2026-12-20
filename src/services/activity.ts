import { tr } from '../i18n';
import { readActivity, type ActivityNode, type ActivityReport } from '../utils/attribution';
import { cachedActivity, getStoredToken } from './storage';

interface Connection {
  issueCount: number;
  nodes: (ActivityNode | null)[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
}
interface Task {
  repo: string;
  field: 'created' | 'closed';
  start: number;
  end: number;
  cursor?: string;
  seen: number;
  split?: boolean;
  coverage: { expected?: number; numbers: Set<number> };
}

const MAX_CALLS = 32;
const SEARCHES_PER_CALL = 3;

const account = '{ __typename login }';
const common = 'number createdAt closedAt';
const closeEvent = (includeCloser: boolean) => `
  timelineItems(last: 1, itemTypes: [CLOSED_EVENT]) {
    nodes { ... on ClosedEvent {
      createdAt actor ${account}
      ${includeCloser ? `closer { __typename ... on PullRequest { title mergedAt author ${account} } }` : ''}
    } }
  }`;

// Radar counts who closed or merged. Only Bot Impact attributes work to authors.
// Keep issue resolution evidence on both streams, even if a closure page is partial.
const radarFields = `__typename
  ... on PullRequest { ${common} mergedAt mergedBy ${account} ${closeEvent(false)} }
  ... on Issue { ${common} ${closeEvent(false)} }`;
const impactFields = `__typename
  ... on PullRequest { ${common} author ${account} title mergedAt }
  ... on Issue { ${common} author ${account} stateReason ${closeEvent(true)} }`;

function search(task: Task, index: number, fields: string) {
  const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const q = 'repo:' + task.repo + (task.field === 'closed' ? ' is:closed' : '') +
    ' ' + task.field + ':' + iso(task.start) + '..' + iso(task.end);
  return `r${index}: search(type: ISSUE, query: ${JSON.stringify(q)}, first: 100, after: ${JSON.stringify(task.cursor ?? null)}) {
    issueCount pageInfo { hasNextPage endCursor } nodes { ${fields} }
  }`;
}

async function fetchBatch(tasks: Task[], fields: string, token: string, signal: AbortSignal) {
  const query = 'query { rateLimit { cost } ' + tasks.map((task, i) => search(task, i, fields)).join('\n') + ' }';
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST', signal, body: JSON.stringify({ query }),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
  });
  if (!response.ok) throw new Error(response.status === 403 || response.status === 429
    ? tr('Se alcanzó el límite de GitHub.') : tr('Error en GitHub GraphQL (HTTP {0}).', response.status));
  const payload: { errors?: { message: string }[]; data?: { rateLimit: { cost: number } } & Record<string, Connection> } = await response.json();
  const data = payload.data;
  if (!data || payload.errors?.length) throw new Error(payload.errors?.[0]?.message ?? tr('GitHub no pudo completar el detalle de cierres.'));
  const pages = tasks.map((task, index) => {
    const page = data['r' + index];
    if (!page) throw new Error(tr('GitHub no pudo completar el detalle de cierres.'));
    return { task, page };
  });
  return { cost: data.rateLimit.cost, pages };
}

function collectPage(
  task: Task, page: Connection, items: Map<number, ActivityNode>,
  queue: Task[], partial: Set<string>, splitParts: number
) {
  // Track each stream separately before filtering batches or combining created and closed items.
  task.coverage.expected ??= page.issueCount;
  // A result above GitHub's 1,000-item ceiling must be searched again by time.
  // Fill both request slots on a small scope. Bisect nested or already busy
  // searches to avoid multiplying empty slices around bursts of activity.
  const first = Math.floor(task.start / 1000);
  const last = Math.floor(task.end / 1000);
  if (!task.cursor && page.issueCount > 1000 && first < last) {
    const seconds = last - first + 1;
    const parts = Math.min(seconds, task.split ? 2 : splitParts);
    for (let i = 0; i < parts; i++) {
      const start = (first + Math.floor(seconds * i / parts)) * 1000;
      const end = (first + Math.floor(seconds * (i + 1) / parts)) * 1000 - 1;
      queue.push({ ...task, start: Math.max(start, task.start), end: Math.min(end, task.end), split: true });
    }
    return;
  }
  for (const node of page.nodes) {
    if (!node?.number) { partial.add(task.repo); continue; }
    task.coverage.numbers.add(node.number);
    items.set(node.number, node);
  }
  const seen = task.seen + page.nodes.length;
  const cursor = page.pageInfo.endCursor;
  if (page.pageInfo.hasNextPage && cursor && cursor !== task.cursor && seen < 1000) {
    queue.push({ ...task, seen, cursor });
  } else if (seen < page.issueCount || page.pageInfo.hasNextPage) partial.add(task.repo);
}

export async function fetchActivity(names: string[], from: number, to: number, signal: AbortSignal,
  batchPattern?: string): Promise<ActivityReport> {
  signal.throwIfAborted();
  const token = getStoredToken();
  if (!token) throw new Error(tr('Se necesita un token de GitHub.'));
  const repos = [...new Set(names)];
  const key = JSON.stringify([repos, from, to, batchPattern ?? null]);
  return cachedActivity(key, async () => {
    const results = new Map(repos.map(name => [name, new Map<number, ActivityNode>()]));
    const partial = new Set<string>();
    const streams: Task[] = [];
    const searches: Task['field'][] = batchPattern === undefined ? ['closed'] : ['closed', 'created'];
    for (const repo of repos) {
      for (const field of searches) {
        streams.push({ repo, field, start: from, end: to, seen: 0, coverage: { numbers: new Set() } });
      }
    }
    const queue = [...streams];
    const fields = batchPattern === undefined ? radarFields : impactFields;
    const controller = new AbortController();
    const cancel = () => controller.abort(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
    let cost = 0;
    try {
      let remaining = MAX_CALLS;
      while (queue.length && remaining > 0) {
        signal.throwIfAborted();
        // Only parallelize full batches. A short tail may still be filled by the
        // preceding page's cursors. Keeping FIFO order preserves the 32-call coverage.
        const parallel = remaining >= 2 && queue.length >= 2 * SEARCHES_PER_CALL;
        const requests = Array.from({ length: parallel ? 2 : 1 }, () =>
          fetchBatch(queue.splice(0, SEARCHES_PER_CALL), fields, token, controller.signal));
        remaining -= requests.length;
        const batches = await Promise.all(requests);
        signal.throwIfAborted();
        // Use the same split for every independent stream in this round.
        const splitParts = !parallel && !queue.length ? 2 * SEARCHES_PER_CALL : 2;
        // Process in dispatch order even when the second response arrives first.
        for (const batch of batches) {
          cost += batch.cost;
          for (const { task, page } of batch.pages) {
            collectPage(task, page, results.get(task.repo)!, queue, partial, splitParts);
          }
        }
      }
    } catch (error) {
      controller.abort();
      throw error;
    } finally {
      signal.removeEventListener('abort', cancel);
    }
    queue.forEach(t => partial.add(t.repo));
    for (const { repo, coverage } of streams) {
      if (coverage.expected !== coverage.numbers.size) partial.add(repo);
    }
    signal.throwIfAborted();
    return { from, to, cost, repos: repos.map(name => ({
      name, partial: partial.has(name),
      items: [...results.get(name)!.values()].map(n => readActivity(n, batchPattern ?? '')).filter(i => i !== null),
    })) };
  }, result => result.repos.reduce((n, r) => n + r.items.length, 0));
}
