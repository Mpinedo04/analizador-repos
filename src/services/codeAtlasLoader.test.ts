import { describe, expect, it, vi } from 'vitest';
import type { AtlasRepoModel, CachedGitTree } from '../types/github';
import { buildAtlasRepoModel } from '../utils/codeAtlas';
import { CodeAtlasLoader } from './codeAtlasLoader';
import { GitHubApiError, type GraphQLBlobFetchItem } from './githubApi';

function makeTestRepo(options: {
  fullName?: string;
  isPrivate?: boolean;
  commitSha?: string;
  fileCount: number;
}): AtlasRepoModel {
  const fullName = options.fullName ?? 'acme/demo';
  const [owner, name] = fullName.split('/');
  const tree: CachedGitTree = {
    fullName,
    owner,
    name,
    ref: 'main',
    commitSha: options.commitSha ?? 'a'.repeat(40),
    isPrivate: options.isPrivate ?? false,
    fetchedAt: Date.now(),
    truncated: false,
    entries: Array.from({ length: options.fileCount }, (_, i) => ({
      path: `src/file_${i}.ts`,
      mode: '100644',
      type: 'blob' as const,
      sha: `sha_${name}_${i}`,
      size: 120,
    })),
  };
  return buildAtlasRepoModel(tree, () => undefined, false);
}

async function flushMicrotasks(rounds = 12): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
  }
}

describe('CodeAtlasLoader (zero-loop & quota protection)', () => {
  it('prioritizes all expanded paths in one pass without duplicating queued blobs', async () => {
    const repo = makeTestRepo({ fileCount: 20 });
    const paths: string[] = [];
    const loader = new CodeAtlasLoader(() => {}, {
      fetchBlobRawCDN: async (_owner, _repo, _ref, path) => {
        paths.push(path);
        return 'one line';
      },
      getStoredToken: () => '',
      setCachedBlobLinesBatch: vi.fn(),
    });
    loader.setPaused(true);
    loader.enqueue(repo);
    const priority = new Set(['src/file_13.ts', 'src/file_19.ts']);
    loader.enqueue(repo, priority, true);
    loader.setPaused(false);
    await flushMicrotasks();
    loader.dispose();
    expect(new Set(paths.slice(0, 2))).toEqual(priority);
    expect(paths).toHaveLength(20);
    expect(new Set(paths).size).toBe(20);
    expect(repo.dirs.get('')?.lines).toBe(20);
  });

  it('counts public repos 100% via raw.githubusercontent.com with 0 API calls (even without token)', async () => {
    const repo = makeTestRepo({ isPrivate: false, fileCount: 8, commitSha: '1234'.repeat(10) });

    const fetchRawCDN = vi.fn(async (_o, _r, ref, path) => {
      expect(ref).toBe('1234'.repeat(10));
      return `// ${path}\nconst x = 1;\n`;
    });
    const fetchGql = vi.fn(async () => new Map<string, GraphQLBlobFetchItem>());
    const fetchRest = vi.fn(async () => '');
    const cacheWrites = vi.fn();

    const loader = new CodeAtlasLoader(() => {}, {
      fetchBlobRawCDN: fetchRawCDN,
      fetchBlobsBatchGraphQL: fetchGql,
      fetchBlobRawREST: fetchRest,
      getStoredToken: () => '',
      getRateLimitRemaining: () => ({ remaining: 60, resetAt: null }),
      setCachedBlobLinesBatch: cacheWrites,
      graphqlSpacingMs: 0,
    });

    loader.enqueue(repo, '', false);
    await flushMicrotasks();

    expect(fetchRawCDN).toHaveBeenCalledTimes(8);
    expect(fetchGql).not.toHaveBeenCalled();
    expect(fetchRest).not.toHaveBeenCalled();
    expect(repo.dirs.get('')!.pending).toBe(0);
    expect(repo.dirs.get('')!.lines).toBe(16); // 8 files * 2 lines
    loader.dispose();
  });

  it('NEVER enters an infinite retry loop when GraphQL returns null for a blob (even if REST also fails)', async () => {
    const repo = makeTestRepo({ isPrivate: true, fileCount: 3 });

    const fetchGql = vi.fn(async (_o: string, _r: string, shas: string[]) => {
      // Only return file 0; simulate GraphQL returning `null` for files 1 & 2!
      const map = new Map<string, GraphQLBlobFetchItem>();
      if (shas.includes('sha_demo_0')) {
        map.set('sha_demo_0', { sha: 'sha_demo_0', isBinary: false, text: 'a\nb\nc\n' });
      }
      return map;
    });
    const fetchRest = vi.fn(async (_o: string, _r: string, sha: string) => {
      if (sha === 'sha_demo_1') return 'single\nline\n';
      // File 2 fails on REST too (404) — must NEVER be retried again!
      throw new GitHubApiError('Not found', 404, 'not_found');
    });

    const loader = new CodeAtlasLoader(() => {}, {
      fetchBlobRawCDN: vi.fn(async () => ''),
      fetchBlobsBatchGraphQL: fetchGql,
      fetchBlobRawREST: fetchRest,
      getStoredToken: () => 'ghp_test',
      getRateLimitRemaining: () => ({ remaining: 4999, resetAt: null }),
      setCachedBlobLinesBatch: vi.fn(),
      graphqlSpacingMs: 0,
    });

    loader.enqueue(repo, '', false);
    await flushMicrotasks(20);

    // GraphQL must have been called EXACTLY ONCE (never re-queuing missing blobs into GraphQL!)
    expect(fetchGql).toHaveBeenCalledTimes(1);
    // REST fallback called ONCE per missing blob (sha_demo_1 and sha_demo_2), then stops forever
    expect(fetchRest).toHaveBeenCalledTimes(2);
    expect(repo.files.get('src/file_0.ts')!.lines).toBe(3);
    expect(repo.files.get('src/file_1.ts')!.lines).toBe(2);
    expect(repo.files.get('src/file_2.ts')!.done).toBe(false);
    expect(loader.getStatus().activeRequests).toBe(0);
    expect(loader.getStatus().queuedBlobs).toBe(0);
    loader.dispose();
  });

  it('serializes GraphQL batches (max 1 in flight) and throttles REST fallback (max 2 concurrent) on GraphQL error', async () => {
    // 50 files -> 2 GraphQL batches (40 + 10)
    const repo = makeTestRepo({ isPrivate: true, fileCount: 50 });

    let inFlightGql = 0;
    let maxInFlightGql = 0;
    let gqlCallIdx = 0;

    const fetchGql = vi.fn(async (_o: string, _r: string, shas: string[]) => {
      gqlCallIdx += 1;
      inFlightGql += 1;
      maxInFlightGql = Math.max(maxInFlightGql, inFlightGql);
      await new Promise((r) => setTimeout(r, 10));
      inFlightGql -= 1;

      if (gqlCallIdx === 2) {
        // Second batch (10 blobs) fails non-rate-limit -> must drain via throttled REST (<=2 concurrent)
        throw new GitHubApiError('Oversized response', 502, 'unknown');
      }
      const map = new Map<string, GraphQLBlobFetchItem>();
      for (const sha of shas) {
        map.set(sha, { sha, isBinary: false, text: 'line1\n' });
      }
      return map;
    });

    let inFlightRest = 0;
    let maxInFlightRest = 0;
    const fetchRest = vi.fn(async () => {
      inFlightRest += 1;
      maxInFlightRest = Math.max(maxInFlightRest, inFlightRest);
      await new Promise((r) => setTimeout(r, 8));
      inFlightRest -= 1;
      return 'rest1\n';
    });

    const loader = new CodeAtlasLoader(() => {}, {
      fetchBlobRawCDN: vi.fn(async () => ''),
      fetchBlobsBatchGraphQL: fetchGql,
      fetchBlobRawREST: fetchRest,
      getStoredToken: () => 'ghp_test',
      getRateLimitRemaining: () => ({ remaining: 4999, resetAt: null }),
      setCachedBlobLinesBatch: vi.fn(),
      graphqlSpacingMs: 5,
    });

    loader.enqueue(repo, '', false);
    await flushMicrotasks(40);

    expect(fetchGql).toHaveBeenCalledTimes(2);
    expect(maxInFlightGql).toBe(1);
    expect(fetchRest).toHaveBeenCalledTimes(10);
    expect(maxInFlightRest).toBeLessThanOrEqual(2);
    expect(repo.dirs.get('')!.pending).toBe(0);
    expect(repo.dirs.get('')!.lines).toBe(50);
    loader.dispose();
  });

  it('pauses immediately on GraphQL secondary rate limit and resumes cleanly without losing blobs', async () => {
    const repo = makeTestRepo({ isPrivate: true, fileCount: 4 });
    let shouldFail = true;

    const fetchGql = vi.fn(async (_o: string, _r: string, shas: string[]) => {
      if (shouldFail) {
        throw new GitHubApiError('Secondary rate limit', 403, 'rate_limit', Date.now() + 60_000, 'core');
      }
      const map = new Map<string, GraphQLBlobFetchItem>();
      for (const sha of shas) {
        map.set(sha, { sha, isBinary: false, text: 'ok\n' });
      }
      return map;
    });

    const loader = new CodeAtlasLoader(() => {}, {
      fetchBlobRawCDN: vi.fn(async () => ''),
      fetchBlobsBatchGraphQL: fetchGql,
      fetchBlobRawREST: vi.fn(async () => ''),
      getStoredToken: () => 'ghp_test',
      getRateLimitRemaining: () => ({ remaining: 4000, resetAt: null }),
      setCachedBlobLinesBatch: vi.fn(),
      graphqlSpacingMs: 0,
    });

    loader.enqueue(repo, '', false);
    await flushMicrotasks(10);

    // Must stop after 1 hit (no spin loop!)
    expect(fetchGql).toHaveBeenCalledTimes(1);
    expect(loader.getStatus().rateLimited).toBe(true);
    expect(loader.getStatus().queuedBlobs).toBe(4);

    // Resume after cooldown -> finishes all 4 files cleanly
    shouldFail = false;
    loader.setPaused(false);
    await flushMicrotasks(10);

    expect(fetchGql).toHaveBeenCalledTimes(2);
    expect(loader.getStatus().rateLimited).toBe(false);
    expect(repo.dirs.get('')!.pending).toBe(0);
    expect(repo.dirs.get('')!.lines).toBe(4);
    loader.dispose();
  });

  it('demotes a repo from raw CDN to GraphQL cleanly if initial raw CDN requests return 404', async () => {
    const repo = makeTestRepo({ isPrivate: false, fileCount: 10 });

    const fetchRawCDN = vi.fn(async () => {
      throw new GitHubApiError('Not found on raw CDN', 404, 'not_found');
    });
    const fetchGql = vi.fn(async (_o: string, _r: string, shas: string[]) => {
      const map = new Map<string, GraphQLBlobFetchItem>();
      for (const sha of shas) {
        map.set(sha, { sha, isBinary: false, text: 'a\nb\n' });
      }
      return map;
    });

    const loader = new CodeAtlasLoader(() => {}, {
      fetchBlobRawCDN: fetchRawCDN,
      fetchBlobsBatchGraphQL: fetchGql,
      fetchBlobRawREST: vi.fn(async () => ''),
      getStoredToken: () => 'ghp_test',
      getRateLimitRemaining: () => ({ remaining: 4999, resetAt: null }),
      setCachedBlobLinesBatch: vi.fn(),
      graphqlSpacingMs: 0,
    });

    loader.enqueue(repo, '', false);
    await flushMicrotasks(15);

    // First wave (up to 6 concurrent) discovers 404 and demotes the remaining 4 without hitting raw CDN for them
    expect(fetchRawCDN.mock.calls.length).toBeLessThanOrEqual(6);
    expect(fetchGql).toHaveBeenCalled();
    expect(repo.dirs.get('')!.pending).toBe(0);
    expect(repo.dirs.get('')!.lines).toBe(20);
    loader.dispose();
  });
});
