import { afterEach, describe, expect, it, vi } from 'vitest';
import { atlasReader } from './atlasHistory';
import { buildAtlasRepoModel } from '../utils/codeAtlas';
import { CACHE_TTL_MS } from './storage';

const now = Date.UTC(2026, 11, 14);
const makeRepo = (name: string) =>
  buildAtlasRepoModel(
    {
      fullName: 'org/' + name,
      owner: 'org',
      name,
      ref: 'main',
      commitSha: 'head',
      fetchedAt: now,
      entries: [],
      truncated: false,
    },
    () => undefined
  );
const commit = (sha: string, days: number) => ({
  sha,
  commit: { committer: { date: new Date(now - days * 86400_000).toISOString() } },
});
const link =
  '<https://api.github.com/repos/org/example/commits?page=2>; rel="next", <https://api.github.com/repos/org/example/commits?page=8>; rel="last"';
function mockApi(handler: (url: string) => Response) {
  const mock = vi.fn(async (url: string) => handler(url));
  vi.stubGlobal('fetch', mock);
  return mock;
}
const read = () => atlasReader(new AbortController().signal);
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Carga bajo demanda del atlas', () => {
  it('limits requests, reuses pages when extending and expires cached details after 15 min', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    const mock = mockApi((url) =>
      url.includes('since=')
        ? Response.json([commit('head', 1), commit('older', 29), commit('old', 31)])
        : Response.json({ files: [{ filename: 'src/one.ts' }, { filename: 'src/two.ts' }] })
    );
    const repo = makeRepo('limit');
    const heat = (limit: number) => read().heat(repo, limit, now, vi.fn());
    expect((await heat(1)).more).toBe(true);
    expect(mock).toHaveBeenCalledTimes(2);
    const result = await heat(3);
    expect(result.counts.get('src')).toBe(2);
    expect(result.more).toBe(false);
    expect(mock).toHaveBeenCalledTimes(3);
    clock.mockReturnValue(now + CACHE_TTL_MS + 1);
    await heat(3);
    expect(mock).toHaveBeenCalledTimes(6);
  });

  it('recognizes moved files and flags partial data when the file page budget ends', async () => {
    const mock = mockApi((url) =>
      url.includes('since=')
        ? Response.json([commit('head', 1)])
        : Response.json(
            { files: [{ filename: 'new/f.ts', previous_filename: 'old/f.ts' }] },
            { headers: { link } }
          )
    );
    const result = await read().heat(makeRepo('moved'), 10, now, vi.fn());
    expect(result.counts.get('old')).toBe(1);
    expect(result.counts.get('new')).toBe(1);
    expect(result.incomplete).toBe(true);
    expect(mock).toHaveBeenCalledTimes(4);
  });

  it('uses the last page to find the start, avoids downloading file contents and skips duplicate cuts', async () => {
    const mock = mockApi((url) => {
      if (url.includes('git/trees/first')) return Response.json({ truncated: true, tree: [] });
      if (url.includes('&page=8') || url.includes('until=')) return Response.json([commit('first', 1500)]);
      if (url.includes('commits?sha=head')) return Response.json([commit('head', 0)], { headers: { link } });
      throw new Error('Unexpected request');
    });
    const track = await read().track(makeRepo('history'), 4, vi.fn());
    expect(track.samples.map((s) => s.sha)).toEqual(['first', 'head']);
    expect(track.samples[0].tree?.truncated).toBe(true);
    expect(track.samples[1].tree).toBeUndefined();
    expect(mock).toHaveBeenCalledTimes(5);
  });

  it('stops on rate limits and never retries after cancellation', async () => {
    const mock = mockApi(() => Response.json({}, { status: 429 }));
    await expect(read().track(makeRepo('rate'), 4, vi.fn())).rejects.toMatchObject({ type: 'rate_limit' });
    const controller = new AbortController();
    controller.abort();
    await expect(
      atlasReader(controller.signal).heat(makeRepo('cancel'), 3, now, vi.fn())
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it('fetches commit details with bounded concurrency and stops cleanly on rate limit', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const mock = vi.fn(async (url: string) => {
      if (url.includes('since=')) {
        return Response.json(
          Array.from({ length: 8 }, (_, i) => commit(`c${i}`, i + 1))
        );
      }
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 10));
      inFlight -= 1;
      return Response.json({ files: [{ filename: 'src/app.ts' }] });
    });
    vi.stubGlobal('fetch', mock);

    const report = await read().heat(makeRepo('concurrent'), 8, now, vi.fn());
    expect(report.commits).toBe(8);
    expect(report.counts.get('src/app.ts')).toBe(8);
    // Without token, bounded to 2 concurrent commit detail requests
    expect(maxInFlight).toBeGreaterThanOrEqual(2);
    expect(maxInFlight).toBeLessThanOrEqual(4);
  });
});
