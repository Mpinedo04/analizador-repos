import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  analyzeRepository, fetchBotActivityReport, fetchBotBacklogSanitation,
  getRateLimitState, GitHubApiError, subscribeRateLimit,
} from './githubApi';

const now = Date.UTC(2026, 2, 20);
const createdAt = new Date(now - 3600000).toISOString();
const options = {
  botHandle: 'worker[bot]', scope: 'org/app', fromMs: now - 86400000, toMs: now,
};
const request = vi.fn<typeof fetch>();
const cache = new Map<string, string>();
const json = (body: unknown) => Response.json(body);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  cache.clear();
  cache.set('repopulse_github_token', 'fixture');
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => cache.get(key) ?? null,
    setItem: (key: string, value: string) => cache.set(key, value),
    removeItem: (key: string) => cache.delete(key),
  });
  vi.stubGlobal('fetch', request.mockReset());
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('public GitHub service contracts', () => {
  it('shares the rate limit state across repo analysis and subsequent reads', async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeRateLimit(listener);
    const queries: string[] = [];
    request.mockImplementation(async url => {
      const { pathname, searchParams } = new URL(String(url));
      if (pathname === '/repos/org/app') return Response.json({
        name: 'app', full_name: 'org/app', owner: { login: 'org' },
        stargazers_count: 100, created_at: createdAt, updated_at: createdAt,
      }, { headers: { 'x-ratelimit-remaining': '4700', 'x-ratelimit-limit': '5000', 'x-ratelimit-reset': '1893456000' } });
      if (pathname === '/search/issues') {
        queries.push(searchParams.get('q')!);
        return json({ total_count: queries.length });
      }
      return json([]);
    });
    try {
      const pending = analyzeRepository('org', 'app');
      await vi.runAllTimersAsync();
      const report = await pending;
      expect(report.metrics).toMatchObject({ openIssues: 1, openPrs: 2, created30d: 3, closed30d: 4, staleOpen60d: 5, mergedPrs30d: 6 });
      expect(queries[0]).toBe('repo:org/app is:issue is:open');
      expect(queries[5]).toContain('is:merged');
      expect(listener).toHaveBeenCalledWith(getRateLimitState());
      expect(getRateLimitState().core?.remaining).toBe(4700);
      const n = request.mock.calls.length;
      const cached = await analyzeRepository('org', 'app');
      expect(cached.fromCache).toBe(true);
      expect(cached.health).toEqual(report.health);
      expect(request).toHaveBeenCalledTimes(n);
    } finally { unsubscribe(); }
  });

  it('retries the bot login and credits a PR diff only once across GraphQL streams', async () => {
    const pr = { number: 12, title: 'Update', createdAt, mergedAt: createdAt, state: 'MERGED',
      repository: { nameWithOwner: 'org/app' }, additions: 13, deletions: 7 };
    const matches = { issueCount: 1, nodes: [pr] };
    request.mockResolvedValueOnce(json({ data: {} }))
      .mockResolvedValueOnce(json({ data: { prsCreated: matches, prsMerged: matches } }));
    const report = await fetchBotActivityReport(options);
    expect(report).toMatchObject({ source: 'graphql', resolvedQueryAuthor: 'worker',
      totals: { prsCreated: 1, prsMerged: 1, additions: 13, deletions: 7 } });
    expect(request.mock.calls.map(([,init]) => JSON.parse(String(init?.body)).variables.qPrsCreated))
      .toEqual([expect.stringContaining('author:app/worker'), expect.stringContaining('author:worker')]);
    expect((await fetchBotActivityReport(options)).fromCache).toBe(true);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('uses the REST search queue when no token is present', async () => {
    cache.clear();
    request.mockImplementation(async url => {
      const query = new URL(String(url)).searchParams.get('q')!;
      const items = query.includes('is:pr') && query.includes('created:') ? [{
        number: 10, title: 'Fix', repository_url: 'https://api.github.com/repos/org/app',
        state: 'open', created_at: createdAt, updated_at: createdAt, html_url: 'https://github.com/org/app/pull/10',
      }] : [];
      return json({ items, total_count: items.length });
    });
    const pending = fetchBotActivityReport(options);
    await vi.runAllTimersAsync();
    expect(await pending).toMatchObject({ source: 'rest', totals: { prsCreated: 1, prsMerged: 0, reposVisited: 1 } });
    expect(request).toHaveBeenCalledTimes(4);
  });

  it('keeps batch exclusions, time buckets and the selected repo matrix aligned', async () => {
    const bodies: string[] = [];
    request.mockImplementation(async (_, init) => {
      const body = String(init?.body);
      bodies.push(body);
      const data: Record<string, unknown> = { firstBotPrimary: { issueCount: 1, nodes: [{ createdAt }] } };
      for (const [,alias] of JSON.parse(body).query.matchAll(/(\w+): search\(/g)) {
        data[alias] = { issueCount: alias.endsWith('_pc') ? 4 : 1 };
      }
      return json({ data });
    });
    const report = await fetchBotBacklogSanitation({ ...options, selectedRepos: ['org/app'], batchPattern: 'Integration batch' });
    expect(bodies.join(' ')).toContain('NOT in:title');
    expect(report.buckets.length).toBeGreaterThan(1);
    expect(report.buckets[0]).toMatchObject({ prsCreated: 4, prsMerged: 1, prsClosed: 1 });
    expect(report.repos[0]).toMatchObject({ repoFullName: 'org/app', botRealPrs: 1 });
    expect(report.totalBatchPrsInRange).toBe(report.buckets.length);
  });

  it('uses the single-repository issue count when no explicit subset is selected', async () => {
    request.mockImplementation(async () => json({ data: { openIssuesNow: { issueCount: 11 } } }));
    const report = await fetchBotBacklogSanitation(options);
    expect(report.repos[0]).toMatchObject({ repoFullName: 'org/app', openIssues: 11 });
  });

  it('keeps exact totals separate from the event sample for high-volume activity', async () => {
    request.mockImplementation(async (_, init) => {
      const { query } = JSON.parse(String(init?.body));
      const data: Record<string, unknown> = {};
      for (const [, alias] of query.matchAll(/(\w+): search\(/g)) {
        data[alias] = { issueCount: alias === 'prsCreated' ? 200 : 1, nodes: [] };
      }
      return json({ data });
    });
    const report = await fetchBotActivityReport(options);
    expect(report.samplingStrategy).toBe('stratified');
    expect(report.totals.prsCreated).toBe(200);
    expect(report.exactTimeline?.buckets.length).toBeGreaterThan(0);
    expect(report.events).toEqual([]);
  });

  it('preserves error identity and refuses unauthenticated sanitation before any request', async () => {
    cache.clear();
    await expect(fetchBotBacklogSanitation(options)).rejects.toBeInstanceOf(GitHubApiError);
    expect(request).not.toHaveBeenCalled();
  });
});
