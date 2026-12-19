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
}
const fields = `
  number createdAt closedAt author { __typename login }
  timelineItems(last: 1, itemTypes: [CLOSED_EVENT]) {
    nodes { ... on ClosedEvent {
      createdAt actor { __typename login }
      closer { __typename ... on PullRequest { title mergedAt author { __typename login } } }
    } }
  }`;
const nodes = `__typename
  ... on PullRequest { ${fields} title mergedAt mergedBy { __typename login } }
  ... on Issue { ${fields} stateReason }`;

function search(task: Task, index: number) {
  const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const q = 'repo:' + task.repo + (task.field === 'closed' ? ' is:closed' : '') +
    ' ' + task.field + ':' + iso(task.start) + '..' + iso(task.end);
  return `r${index}: search(type: ISSUE, query: ${JSON.stringify(q)}, first: 100, after: ${JSON.stringify(task.cursor ?? null)}) {
    issueCount pageInfo { hasNextPage endCursor } nodes { ${nodes} }
  }`;
}

export async function fetchActivity(names: string[], from: number, to: number, signal: AbortSignal,
  batchPattern?: string): Promise<ActivityReport> {
  const token = getStoredToken();
  if (!token) throw new Error(tr('Se necesita un token de GitHub.'));
  const repos = [...new Set(names)];
  const key = JSON.stringify([repos, from, to, batchPattern ?? null]);
  return cachedActivity(key, async () => {
    const results = new Map(repos.map(name => [name, new Map<number, ActivityNode>()]));
    const partial = new Set<string>();
    const queue: Task[] = [];
    for (const repo of repos) {
      queue.push({ repo, field: 'closed', start: from, end: to, seen: 0 });
      if (batchPattern !== undefined) queue.push({ repo, field: 'created', start: from, end: to, seen: 0 });
    }
    let cost = 0;
    // Rotate across repos, cap query cost and split periods above GitHub's 1000-result search ceiling.
    for (let call = 0; queue.length && call < 32; call++) {
      signal.throwIfAborted();
      const tasks = queue.splice(0, 3);
      const query = 'query { rateLimit { cost } ' + tasks.map(search).join('\n') + ' }';
      const response = await fetch('https://api.github.com/graphql', {
        method: 'POST', signal, body: JSON.stringify({ query }),
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      });
      if (!response.ok) throw new Error(response.status === 403 || response.status === 429
        ? tr('Se alcanzó el límite de GitHub.') : tr('Error en GitHub GraphQL (HTTP {0}).', response.status));
      const payload: { errors?: { message: string }[]; data?: { rateLimit: { cost: number } } & Record<string, Connection> } = await response.json();
      const data = payload.data;
      if (!data || payload.errors?.length) throw new Error(payload.errors?.[0]?.message ?? tr('GitHub no pudo completar el detalle de cierres.'));
      cost += data.rateLimit.cost;
      tasks.forEach((task, index) => {
        const page = data['r' + index];
        if (!page) throw new Error(tr('GitHub no pudo completar el detalle de cierres.'));
        const limit = Math.floor((task.start + task.end) / 2000) * 1000 + 999;
        if (!task.cursor && page.issueCount > 1000 && limit < task.end) {
          queue.push({ ...task, end: limit }, { ...task, start: limit + 1 });
          return;
        }
        const items = results.get(task.repo)!;
        for (const node of page.nodes) {
          if (!node?.number) { partial.add(task.repo); continue; }
          items.set(node.number, node);
        }
        const seen = task.seen + page.nodes.length;
        const cursor = page.pageInfo.endCursor;
        if (page.pageInfo.hasNextPage && cursor && cursor !== task.cursor && seen < 1000) {
          queue.push({ ...task, seen, cursor });
        } else if (seen < page.issueCount || page.pageInfo.hasNextPage) partial.add(task.repo);
      });
    }
    queue.forEach(t => partial.add(t.repo));
    signal.throwIfAborted();
    return { from, to, cost, repos: repos.map(name => ({
      name, partial: partial.has(name),
      items: [...results.get(name)!.values()].map(n => readActivity(n, batchPattern ?? '')).filter(i => i !== null),
    })) };
  }, result => result.repos.reduce((n, r) => n + r.items.length, 0));
}
