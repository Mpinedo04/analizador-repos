import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchActivity } from './activity';
import { cachedActivity } from './storage';

const names = ['org/repo'];
const signal = new AbortController().signal;
const node = { __typename: 'PullRequest', number: 7, createdAt: new Date(5000).toISOString(),
  closedAt: new Date(7000).toISOString(), mergedAt: new Date(7000).toISOString(),
  author: { login: 'test', __typename: 'User' }, mergedBy: { login: 'robot', __typename: 'Bot' } };
const page = (nodes: unknown[], cursor?: string, issueCount = nodes.length) => ({
  nodes, issueCount, pageInfo: { hasNextPage: !!cursor, endCursor: cursor ?? null },
});
const reply = (...pages: ReturnType<typeof page>[]) => Response.json({
  data: { rateLimit: { cost: 1 }, ...Object.fromEntries(pages.map((p,i) => ['r' + i, p])) },
});
beforeEach(() => {
  cachedActivity.clear();
  vi.stubGlobal('localStorage', { getItem: () => 'mock' });
});
afterEach(() => vi.unstubAllGlobals());

describe('activity query', () => {
  it('paginates, deduplicates items across creation and closure, and caches by pattern', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(reply(page([node], 'more', 2), page([node])))
      .mockResolvedValueOnce(reply(page([{ ...node, number: 8, title: 'Integration batch' }], undefined, 2)))
      .mockResolvedValueOnce(reply(page([node])));
    vi.stubGlobal('fetch', fetch);
    const data = await fetchActivity(names, 0, 10000, signal, 'Integration batch');
    expect(data.repos[0].items).toHaveLength(1);
    expect(data.repos[0].partial).toBe(false);
    expect(data.cost).toBe(2);
    expect(fetch.mock.calls[1][1].body).toContain('more');
    await fetchActivity(names, 0, 10000, signal, 'Integration batch');
    expect(fetch).toHaveBeenCalledTimes(2);
    await fetchActivity(names, 0, 10000, signal);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('splits large search windows and flags missing nodes', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(reply(page([], 'more', 1300)))
      .mockResolvedValueOnce(reply(page([node]), page([null])));
    vi.stubGlobal('fetch', fetch);
    const result = await fetchActivity(names, 0, 20000, signal);
    expect(result.repos[0].partial).toBe(true);
    expect(result.repos[0].items).toHaveLength(1);
    expect(fetch.mock.calls[1][1].body).toContain('r1: search');
  });

  it('does not present a GraphQL error as zero closures or cache a failed request', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ errors: [{ message: 'unavailable' }] }))
      .mockResolvedValueOnce(reply(page([])));
    vi.stubGlobal('fetch', fetch);
    await expect(fetchActivity(names, 0, 1, signal)).rejects.toThrow('unavailable');
    expect((await fetchActivity(names, 0, 1, signal)).repos[0].partial).toBe(false);
  });
});
