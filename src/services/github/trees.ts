import { tr } from '../../i18n';
import type { CachedGitTree } from '../../types/github';
import { isPathExcluded, normalizeExcludedDirsList } from '../../utils/codeAtlas';
import { getCachedGitTree, getStoredToken, setCachedGitTree } from '../storage';
import {
  API_BASE, getRateLimitState, updateBucketFromHeaders, buildHeaders, githubFetch,
} from './client';
import type { GitHubRepoResponse } from './repository';
import {
  type GitHubTreeApiResponse, parseGitTreeEntries, type HydrateTruncatedTreeResult,
  hydrateTruncatedGitTree,
} from './treeHydration';

/**
 * Fetches a single repository subtree on demand (used when the user opens a folder
 * left in `unexpandedTrees` on a massive truncated repository).
 */
export async function fetchRepoSubtree(
  owner: string,
  repo: string,
  dirPath: string,
  treeSha: string,
  options: {
    excludedDirs?: readonly string[];
    signal?: AbortSignal;
    onProgress?: (label: string) => void;
  } = {}
): Promise<HydrateTruncatedTreeResult> {
  const { excludedDirs, signal, onProgress } = options;
  const cleanExcluded = normalizeExcludedDirsList(excludedDirs);
  const fetchTree = (sha: string, recursive: boolean) =>
    githubFetch<GitHubTreeApiResponse>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(sha)}${recursive ? '?recursive=1' : ''}`,
      'core',
      signal
    );

  onProgress?.(tr('Cargando carpeta {0}…', dirPath || `${owner}/${repo}`));
  const initialRes = await fetchTree(treeSha, true);
  const initialEntries = parseGitTreeEntries(initialRes.tree, dirPath);

  if (!initialRes.truncated) {
    return {
      entries:
        cleanExcluded.length > 0
          ? initialEntries.filter((e) => !isPathExcluded(e.path, cleanExcluded))
          : initialEntries,
      truncated: false,
      unexpandedTrees: {},
      callsUsed: 1,
    };
  }

  const token = getStoredToken();
  const defaultMaxCalls = token ? 24 : 8;
  const liveRemaining = getRateLimitState().core.remaining;
  const maxCalls = Number.isFinite(liveRemaining)
    ? Math.max(1, Math.min(defaultMaxCalls, Math.max(1, liveRemaining - 4)))
    : defaultMaxCalls;

  const hydrated = await hydrateTruncatedGitTree({
    rootTreeSha: initialRes.sha || treeSha,
    rootDirPath: dirPath,
    initialEntries,
    excludedDirs: cleanExcluded,
    maxCalls,
    concurrency: 3,
    signal,
    onProgress: ({ callsUsed, maxCalls: cap, currentDir }) => {
      onProgress?.(
        tr('Completando {0} ({1}/{2}): {3}…', dirPath || `${owner}/${repo}`, callsUsed, cap, currentDir)
      );
    },
    fetchTree,
  });

  return {
    ...hydrated,
    callsUsed: hydrated.callsUsed + 1,
  };
}

/**
 * Fetches the full recursive Git tree for a repository (cached 15 min).
 * Resolves the exact immutable `commitSha` and `isPrivate` flag so public repos can read
 * exact file contents via `raw.githubusercontent.com/{owner}/{repo}/{commitSha}/{path}`
 * with 0 API token quota consumption and 100% bit-for-bit fidelity.
 *
 * When GitHub returns `truncated: true` on massive repos, automatically hydrates the root
 * non-recursively and completes missing subtrees breadth-first so top-level folders after
 * a huge alphabetical subtree are never lost. Any folder in `excludedDirs` is skipped
 * before hydrating or counting.
 */
export async function fetchRepoGitTree(
  owner: string,
  repo: string,
  options: {
    ref?: string;
    excludedDirs?: readonly string[];
    forceRefresh?: boolean;
    signal?: AbortSignal;
    onProgress?: (label: string) => void;
  } = {}
): Promise<CachedGitTree> {
  const { ref: explicitRef, excludedDirs, forceRefresh = false, signal, onProgress } = options;
  const cleanExcluded = normalizeExcludedDirsList(excludedDirs);
  const requestedFullName = `${owner}/${repo}`;

  if (!forceRefresh) {
    const cached = getCachedGitTree(requestedFullName, explicitRef, cleanExcluded);
    if (cached) return cached;
  }

  let canonicalOwner = owner;
  let canonicalRepo = repo;
  let resolvedRef = explicitRef?.trim() || '';
  let commitSha: string | undefined;
  let isPrivate = false;

  const token = getStoredToken();

  // Fast 1-call metadata path with Token: fetches canonical owner/name, visibility, default branch AND commit SHA in 1 point
  if (!resolvedRef && token) {
    try {
      const cleanOwner = owner.replace(/"/g, '');
      const cleanRepo = repo.replace(/"/g, '');
      const query = `query {
        repository(owner: "${cleanOwner}", name: "${cleanRepo}") {
          owner { login }
          name
          isPrivate
          defaultBranchRef {
            name
            target { oid }
          }
        }
      }`;
      const gqlRes = await fetch(`${API_BASE}/graphql`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ query }),
        signal,
      });
      updateBucketFromHeaders('core', gqlRes.headers);
      if (gqlRes.ok) {
        const payload = (await gqlRes.json()) as {
          data?: {
            repository?: {
              owner?: { login?: string };
              name?: string;
              isPrivate?: boolean;
              defaultBranchRef?: { name?: string; target?: { oid?: string } } | null;
            } | null;
          };
        };
        const r = payload.data?.repository;
        if (r?.owner?.login && r.name) {
          canonicalOwner = r.owner.login;
          canonicalRepo = r.name;
          isPrivate = Boolean(r.isPrivate);
          resolvedRef = r.defaultBranchRef?.name || 'main';
          commitSha = r.defaultBranchRef?.target?.oid || undefined;
        }
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') throw err;
      // Fall back seamlessly to REST below
    }
  }

  if (!resolvedRef) {
    const repoInfo = await githubFetch<GitHubRepoResponse>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
      'core',
      signal
    );
    canonicalOwner = repoInfo.owner.login;
    canonicalRepo = repoInfo.name;
    isPrivate = Boolean(repoInfo.private);
    resolvedRef = repoInfo.default_branch || 'main';
  }

  const canonicalFullName = `${canonicalOwner}/${canonicalRepo}`;
  if (!forceRefresh && !explicitRef) {
    const cachedCanonical = getCachedGitTree(canonicalFullName, resolvedRef, cleanExcluded);
    if (cachedCanonical) return cachedCanonical;
  }

  // If we don't yet have the immutable commit SHA for a public repo, resolve it in 1 lightweight call
  // so raw.githubusercontent.com reads are locked bit-for-bit to this exact tree snapshot.
  if (!commitSha && !isPrivate) {
    try {
      const shaRes = await fetch(
        `${API_BASE}/repos/${encodeURIComponent(canonicalOwner)}/${encodeURIComponent(canonicalRepo)}/commits/${encodeURIComponent(resolvedRef)}`,
        {
          headers: {
            ...buildHeaders(),
            Accept: 'application/vnd.github.sha',
          },
          signal,
        }
      );
      updateBucketFromHeaders('core', shaRes.headers);
      if (shaRes.ok) {
        const shaText = (await shaRes.text()).trim();
        if (/^[a-fA-F0-9]{40}$/.test(shaText)) {
          commitSha = shaText;
        }
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') throw err;
      // Non-fatal: ref name still works cleanly as fallback
    }
  }

  const fetchTree = (sha: string, recursive: boolean) =>
    githubFetch<GitHubTreeApiResponse>(
      `/repos/${encodeURIComponent(canonicalOwner)}/${encodeURIComponent(canonicalRepo)}/git/trees/${encodeURIComponent(sha)}${recursive ? '?recursive=1' : ''}`,
      'core',
      signal
    );

  const treeTarget = commitSha || resolvedRef;
  const treeRes = await fetchTree(treeTarget, true);

  let entries = parseGitTreeEntries(treeRes.tree);
  let truncated = Boolean(treeRes.truncated);
  let unexpandedTrees: Record<string, string> | undefined;

  if (truncated) {
    const rootTreeSha = treeRes.sha || treeTarget;
    const defaultMaxCalls = token ? 40 : 14;
    const liveRemaining = getRateLimitState().core.remaining;
    const maxCalls = Number.isFinite(liveRemaining)
      ? Math.max(1, Math.min(defaultMaxCalls, Math.max(1, liveRemaining - 4)))
      : defaultMaxCalls;

    onProgress?.(
      cleanExcluded.length > 0
        ? tr('Árbol truncado en {0}: completando carpetas (omitiendo {1})…', canonicalFullName, cleanExcluded.join(', '))
        : tr('Árbol truncado por GitHub en {0}: completando carpetas raíz y subárboles…', canonicalFullName)
    );

    const hydrated = await hydrateTruncatedGitTree({
      rootTreeSha,
      rootDirPath: '',
      initialEntries: entries,
      excludedDirs: cleanExcluded,
      maxCalls,
      concurrency: 3,
      signal,
      onProgress: ({ callsUsed, maxCalls: cap, currentDir }) => {
        onProgress?.(
          tr('Completando árbol de {0} ({1}/{2}): {3}…', canonicalFullName, callsUsed, cap, currentDir)
        );
      },
      fetchTree,
    });

    entries = hydrated.entries;
    truncated = hydrated.truncated;
    if (Object.keys(hydrated.unexpandedTrees).length > 0) {
      unexpandedTrees = hydrated.unexpandedTrees;
    }
  } else if (cleanExcluded.length > 0) {
    entries = entries.filter((e) => !isPathExcluded(e.path, cleanExcluded));
  }

  const result: CachedGitTree = {
    fullName: canonicalFullName,
    owner: canonicalOwner,
    name: canonicalRepo,
    ref: resolvedRef,
    commitSha,
    isPrivate,
    fetchedAt: Date.now(),
    truncated,
    unexpandedTrees,
    excludedDirs: cleanExcluded.length > 0 ? cleanExcluded : undefined,
    entries,
  };

  setCachedGitTree(result, !explicitRef);
  return result;
}
