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
    const result = await fetchActivity(names, 0, 1999, signal);
    expect(result.repos[0].partial).toBe(true);
    expect(result.repos[0].items).toHaveLength(1);
    expect(fetch.mock.calls[1][1].body).toContain('r1: search');
  });

  it('only asks for evidence used by each view, including the closing PR of an issue', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(reply(page([])))
      .mockResolvedValueOnce(reply(page([]), page([])));
    vi.stubGlobal('fetch', fetch);
    await fetchActivity(names, 0, 10000, signal);
    await fetchActivity(names, 0, 10000, signal, '');
    const [radar, impact] = fetch.mock.calls.map(([, options]) => JSON.parse(options.body).query as string);
    expect(radar).toContain('mergedBy');
    expect(radar).not.toMatch(/closer|author/);
    expect(radar.match(/timelineItems/g)).toHaveLength(2);
    expect(impact).not.toContain('mergedBy');
    expect(impact).toContain('title mergedAt author');
    expect(impact).toContain('stateReason');
    expect(impact.match(/timelineItems/g)).toHaveLength(2); // Issues only, in both streams
  });

  it('runs two full batches concurrently and applies duplicate updates in query order', async () => {
    let finish!: (value: Response) => void;
    const slow = new Promise<Response>(resolve => { finish = resolve; });
    const updated = { ...node, author: { login: 'updated', __typename: 'User' } };
    const fetch = vi.fn().mockReturnValueOnce(slow)
      .mockResolvedValueOnce(reply(page([updated]), page([node]), page([])));
    vi.stubGlobal('fetch', fetch);
    const pending = fetchActivity(['a/a', 'b/b', 'c/c'], 0, 10000, signal, '');
    expect(fetch).toHaveBeenCalledTimes(2);
    finish(reply(page([node]), page([node]), page([node])));
    const data = await pending;
    expect(data.cost).toBe(2);
    expect(data.repos.map(r => r.items.length)).toEqual([1, 1, 1]);
    expect(data.repos[1].items[0].author?.login).toBe('updated');
  });

  it('covers an oversized window down to the second without gaps, overlap or sampling', async () => {
    const ranges: number[][] = [];
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      const query = JSON.parse(String(init.body)).query as string;
      const pages = Array.from(query.matchAll(/closed:([\dT:Z-]+)\.\.([\dT:Z-]+)".*?after: (null|"next")/g),
        ([, start, end, cursor]) => {
          const lo = Date.parse(start) / 1000;
          const hi = Date.parse(end) / 1000;
          if (hi - lo === 1199) return page([], 'discarded', 1200);
          if (cursor === 'null') ranges.push([lo, hi]);
          const offset = lo + (cursor === 'null' ? 0 : 100);
          return page(Array.from({ length: 100 }, (_, i) => ({
            ...node, number: offset + i + 1, closedAt: new Date((offset + i) * 1000).toISOString(),
          })), cursor === 'null' ? 'next' : undefined, hi - lo + 1);
        });
      return reply(...pages);
    });
    vi.stubGlobal('fetch', fetch);
    const data = await fetchActivity(names, 0, 1199999, signal);
    expect(ranges).toEqual([[0,199], [200,399], [400,599], [600,799], [800,999], [1000,1199]]);
    expect(data.repos[0].items).toHaveLength(1200);
    expect(data.repos[0].partial).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(5);
  });

  it('flags missing items even when duplicate page entries add up to the expected total', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(reply(page([node], 'more', 2)))
      .mockResolvedValueOnce(reply(page([node], undefined, 2)));
    vi.stubGlobal('fetch', fetch);
    const data = await fetchActivity(names, 0, 10000, signal);
    expect(data.repos[0].items).toHaveLength(1);
    expect(data.repos[0].partial).toBe(true);
  });

  it('keeps the 32-call budget and marks every unfinished repository partial', async () => {
    let cursor = 0;
    const fetch = vi.fn(async () => {
      const next = page([], String(++cursor), 1000);
      return reply(next, next, next);
    });
    vi.stubGlobal('fetch', fetch);
    const data = await fetchActivity(['a/a', 'a/b', 'a/c', 'a/d', 'a/e', 'a/f'], 0, 10000, signal);
    expect(fetch).toHaveBeenCalledTimes(32);
    expect(data.cost).toBe(32);
    expect(data.repos.every(r => r.partial)).toBe(true);
  });

  it('cancels both requests on exit and never caches aborted results', async () => {
    const controller = new AbortController();
    const repos = ['a/a', 'b/b', 'c/c'];
    const fetch = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_, reject) => {
      init.signal!.addEventListener('abort', () => reject(init.signal!.reason));
    }));
    vi.stubGlobal('fetch', fetch);
    const pending = fetchActivity(repos, 0, 10000, controller.signal, '');
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetch.mock.calls.map(([, init]) => init.signal!.aborted)).toEqual([true, true]);
    fetch.mockImplementation(async () => reply(page([]), page([]), page([])));
    await fetchActivity(repos, 0, 10000, signal, '');
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('aborts the other batch on error and preserves the original message', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ errors: [{ message: 'unavailable' }] }))
      .mockImplementationOnce((_url: string, init: RequestInit) => new Promise((_, reject) => {
        init.signal!.addEventListener('abort', () => reject(init.signal!.reason));
      }));
    vi.stubGlobal('fetch', fetch);
    await expect(fetchActivity(['a/a', 'b/b', 'c/c'], 0, 10000, signal, '')).rejects.toThrow('unavailable');
    expect(fetch.mock.calls[1][1].signal.aborted).toBe(true);
  });

  it('flags a mismatch between an oversized search and its subwindows', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(reply(page([], 'more', 1001)))
      .mockResolvedValueOnce(reply(page([node]), page([])));
    vi.stubGlobal('fetch', fetch);
    const data = await fetchActivity(names, 0, 1999, signal);
    expect(data.repos[0].partial).toBe(true);
  });

  it('does not present a GraphQL error as zero closures or cache a failed request', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ errors: [{ message: 'unavailable' }] }))
      .mockResolvedValueOnce(reply(page([])));
    vi.stubGlobal('fetch', fetch);
    await expect(fetchActivity(names, 0, 1, signal)).rejects.toThrow('unavailable');
    expect((await fetchActivity(names, 0, 1, signal)).repos[0].partial).toBe(false);
  });
});
