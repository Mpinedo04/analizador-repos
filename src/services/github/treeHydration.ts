import type { GitTreeApiEntry } from '../../types/github';
import { isPathExcluded, normalizeExcludedDirsList } from '../../utils/codeAtlas';
import { GitHubApiError } from './client';

// ============================================================================
// Mode 5: Tamaño repos — Recursive Git Tree & Exact Blob Line Fetchers
// ============================================================================

export interface GitHubTreeApiResponse {
  sha?: string;
  truncated?: boolean;
  tree?: Array<{
    path?: string;
    mode?: string;
    type?: string;
    sha?: string;
    size?: number;
  }>;
}

export function parseGitTreeEntries(
  rawTree: GitHubTreeApiResponse['tree'],
  pathPrefix = ''
): GitTreeApiEntry[] {
  if (!Array.isArray(rawTree)) return [];
  const prefix = pathPrefix ? `${pathPrefix}/` : '';
  const out: GitTreeApiEntry[] = [];
  for (const item of rawTree) {
    if (
      item.path &&
      item.sha &&
      (item.type === 'blob' || item.type === 'tree' || item.type === 'commit')
    ) {
      out.push({
        path: prefix ? `${prefix}${item.path}` : item.path,
        mode: item.mode ?? (item.type === 'tree' ? '040000' : '100644'),
        type: item.type,
        sha: item.sha,
        size: typeof item.size === 'number' ? item.size : undefined,
      });
    }
  }
  return out;
}

interface TruncatedResponseContext {
  pathIndex: Map<string, number>;
  lastPath: string | null;
  spineDescendantCounts: Map<string, number>;
}

function buildTruncatedContext(
  entries: GitTreeApiEntry[],
  baseDirPath = ''
): TruncatedResponseContext {
  const pathIndex = new Map<string, number>();
  for (let i = 0; i < entries.length; i += 1) {
    pathIndex.set(entries[i].path, i);
  }
  const lastPath = entries.length > 0 ? entries[entries.length - 1].path : null;
  const spineDescendantCounts = new Map<string, number>();

  if (lastPath) {
    const parts = lastPath.split('/');
    const baseDepth = baseDirPath ? baseDirPath.split('/').length : 0;
    const spineDirs: string[] = [];
    for (let len = baseDepth + 1; len < parts.length; len += 1) {
      spineDirs.push(parts.slice(0, len).join('/'));
    }
    if (spineDirs.length > 0) {
      const prefixes = spineDirs.map((d) => `${d}/`);
      for (const e of entries) {
        for (let i = 0; i < spineDirs.length; i += 1) {
          if (e.path.startsWith(prefixes[i])) {
            spineDescendantCounts.set(
              spineDirs[i],
              (spineDescendantCounts.get(spineDirs[i]) ?? 0) + 1
            );
          }
        }
      }
    }
  }

  return { pathIndex, lastPath, spineDescendantCounts };
}

export interface HydrateTruncatedTreeParams {
  rootTreeSha: string;
  rootDirPath?: string;
  initialEntries: GitTreeApiEntry[];
  excludedDirs?: readonly string[];
  maxCalls: number;
  concurrency?: number;
  splitDescendantThreshold?: number;
  signal?: AbortSignal;
  onProgress?: (info: { callsUsed: number; maxCalls: number; completedDirs: number; pendingDirs: number; currentDir: string }) => void;
  fetchTree: (sha: string, recursive: boolean) => Promise<GitHubTreeApiResponse>;
}

export interface HydrateTruncatedTreeResult {
  entries: GitTreeApiEntry[];
  truncated: boolean;
  unexpandedTrees: Record<string, string>;
  callsUsed: number;
}

type HydrationTask =
  | {
      kind: 'split';
      dirPath: string;
      sha: string;
      depth: number;
      context: TruncatedResponseContext;
    }
  | {
      kind: 'recursive';
      dirPath: string;
      sha: string;
      depth: number;
    };

/**
 * Hydrates a truncated GitHub `/git/trees/:sha?recursive=1` response using BFS + spine splitting:
 *
 * 1. Fetches the truncated root (or subtree) **non-recursively** so 100% of direct siblings are
 *    guaranteed to appear (e.g. `preprints/` and `reasoning_traces/` after a huge `lean/` folder).
 * 2. Exploits Git's pre-order DFS tree traversal invariant: any earlier sibling tree `c_i` that
 *    appeared in the truncated response BEFORE a strictly later sibling `c_j` (`j > i`) was
 *    already 100% traversed and is skipped with 0 extra calls.
 * 3. Walks down the single active truncation spine with lightweight non-recursive calls when a
 *    directory already holds many entries (`>= splitDescendantThreshold`), avoiding redundant
 *    multi-MB `?recursive=1` downloads that would just truncate again.
 * 4. Fetches all missing / small sibling subtrees with `?recursive=1` breadth-first (shallowest
 *    first, bounded concurrency, strict `maxCalls` budget). Any directories left unfinished when
 *    budget or rate-limit is reached are returned in `unexpandedTrees` (`dirPath -> treeSha`)
 *    for on-demand hydration when the user opens them.
 */
export async function hydrateTruncatedGitTree(
  params: HydrateTruncatedTreeParams
): Promise<HydrateTruncatedTreeResult> {
  const {
    rootTreeSha,
    rootDirPath = '',
    initialEntries,
    excludedDirs,
    maxCalls,
    concurrency = 3,
    splitDescendantThreshold = 1000,
    signal,
    onProgress,
    fetchTree,
  } = params;

  const cleanExcluded = normalizeExcludedDirsList(excludedDirs);
  const mergedEntries = new Map<string, GitTreeApiEntry>();
  for (const entry of initialEntries) {
    if (!isPathExcluded(entry.path, cleanExcluded)) {
      mergedEntries.set(entry.path, entry);
    }
  }

  const unexpandedTrees: Record<string, string> = {};
  let sawIrreducibleTruncation = false;
  let callsUsed = 0;
  let completedDirs = 0;
  let stopDueToRateLimit = false;

  const baseDepth = rootDirPath ? rootDirPath.split('/').length : 0;
  const queue: HydrationTask[] = [
    {
      kind: 'split',
      dirPath: rootDirPath,
      sha: rootTreeSha,
      depth: baseDepth,
      context: buildTruncatedContext(initialEntries, rootDirPath),
    },
  ];

  const popNextTask = (): HydrationTask | undefined => {
    if (queue.length === 0) return undefined;
    let bestIdx = 0;
    for (let i = 1; i < queue.length; i += 1) {
      const a = queue[i];
      const b = queue[bestIdx];
      if (a.depth !== b.depth) {
        if (a.depth < b.depth) bestIdx = i;
      } else if (a.kind !== b.kind && a.kind === 'recursive') {
        // Hydrate normal sibling folders at the same depth before splitting deep spines
        bestIdx = i;
      }
    }
    const [picked] = queue.splice(bestIdx, 1);
    return picked;
  };

  const reserveCall = (): boolean => {
    if (stopDueToRateLimit || callsUsed >= maxCalls) return false;
    callsUsed += 1;
    return true;
  };

  const processSplitChildren = (
    depth: number,
    directEntries: GitTreeApiEntry[],
    context: TruncatedResponseContext
  ) => {
    // Precompute the max index in `context.pathIndex` seen strictly AFTER position `i`
    const maxIndexAfter = new Array<number>(directEntries.length).fill(-1);
    let runningMax = -1;
    for (let i = directEntries.length - 1; i >= 0; i -= 1) {
      maxIndexAfter[i] = runningMax;
      const idx = context.pathIndex.get(directEntries[i].path);
      if (idx !== undefined && idx > runningMax) {
        runningMax = idx;
      }
    }

    for (let i = 0; i < directEntries.length; i += 1) {
      const entry = directEntries[i];
      if (entry.type !== 'tree') continue;
      if (isPathExcluded(entry.path, cleanExcluded)) continue;

      const myIdx = context.pathIndex.get(entry.path);
      // Proven 100% complete by Git's pre-order DFS traversal: a strictly later sibling appeared after it
      if (myIdx !== undefined && maxIndexAfter[i] > myIdx) {
        continue;
      }

      const isOnTruncationSpine =
        context.lastPath !== null &&
        context.lastPath.startsWith(`${entry.path}/`) &&
        (context.spineDescendantCounts.get(entry.path) ?? 0) >= splitDescendantThreshold;

      if (isOnTruncationSpine) {
        queue.push({
          kind: 'split',
          dirPath: entry.path,
          sha: entry.sha,
          depth: depth + 1,
          context,
        });
      } else {
        queue.push({
          kind: 'recursive',
          dirPath: entry.path,
          sha: entry.sha,
          depth: depth + 1,
        });
      }
    }
  };

  let inFlight = 0;
  let fatalAbortError: unknown = null;

  await new Promise<void>((resolve) => {
    let settled = false;
    const finishIfDone = () => {
      if (settled) return;
      if (inFlight === 0 && (fatalAbortError !== null || stopDueToRateLimit || queue.length === 0 || callsUsed >= maxCalls)) {
        // Any task remaining in queue becomes an on-demand unexpanded subtree
        while (queue.length > 0) {
          const leftover = queue.shift()!;
          unexpandedTrees[leftover.dirPath] = leftover.sha;
        }
        settled = true;
        resolve();
      }
    };

    const schedule = () => {
      if (settled) return;
      while (inFlight < Math.max(1, concurrency) && queue.length > 0 && !stopDueToRateLimit && fatalAbortError === null) {
        if (signal?.aborted) {
          fatalAbortError = Object.assign(new Error('Aborted'), { name: 'AbortError' });
          break;
        }
        if (!reserveCall()) break;

        const task = popNextTask();
        if (!task) break;

        inFlight += 1;
        onProgress?.({
          callsUsed,
          maxCalls,
          completedDirs,
          pendingDirs: queue.length + inFlight,
          currentDir: task.dirPath || '/',
        });

        void (async () => {
          try {
            if (task.kind === 'split') {
              const res = await fetchTree(task.sha, false);
              const directEntries = parseGitTreeEntries(res.tree, task.dirPath);
              for (const entry of directEntries) {
                if (!isPathExcluded(entry.path, cleanExcluded)) {
                  mergedEntries.set(entry.path, entry);
                }
              }
              if (res.truncated) {
                sawIrreducibleTruncation = true;
              }
              processSplitChildren(task.depth, directEntries, task.context);
              completedDirs += 1;
            } else {
              const res = await fetchTree(task.sha, true);
              const subEntries = parseGitTreeEntries(res.tree, task.dirPath);
              for (const entry of subEntries) {
                if (!isPathExcluded(entry.path, cleanExcluded)) {
                  mergedEntries.set(entry.path, entry);
                }
              }
              if (!res.truncated) {
                completedDirs += 1;
              } else {
                // This subtree itself exceeded GitHub's ~7 MB / 100k limit -> split it one level deeper
                queue.push({
                  kind: 'split',
                  dirPath: task.dirPath,
                  sha: res.sha || task.sha,
                  depth: task.depth,
                  context: buildTruncatedContext(subEntries, task.dirPath),
                });
              }
            }
          } catch (err) {
            if ((err as Error)?.name === 'AbortError' || signal?.aborted) {
              fatalAbortError = err;
            } else if (err instanceof GitHubApiError && err.type === 'rate_limit') {
              stopDueToRateLimit = true;
              unexpandedTrees[task.dirPath] = task.sha;
            } else {
              // Keep partial progress and leave only this folder unexpanded for retry on demand
              unexpandedTrees[task.dirPath] = task.sha;
            }
          } finally {
            inFlight -= 1;
            if (fatalAbortError === null) {
              schedule();
            }
            finishIfDone();
          }
        })();
      }
      finishIfDone();
    };

    schedule();
  });

  if (fatalAbortError !== null) {
    throw fatalAbortError;
  }

  return {
    entries: Array.from(mergedEntries.values()),
    truncated: sawIrreducibleTruncation || Object.keys(unexpandedTrees).length > 0,
    unexpandedTrees,
    callsUsed,
  };
}
