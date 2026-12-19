import { tr } from '../../../i18n';
import { useCallback } from 'react';
import { clearLocCache, getCachedBlobLines } from '../../../services/storage';
import type { AtlasLineCountResult, AtlasRepoModel, CachedGitTree } from '../../../types/github';
import {
  buildAtlasRepoModel, filterCachedGitTree, formatExactInt, makeNodeKey, normalizeExcludedDir,
  normalizeExcludedDirsList, snapshotTreeFromRepoModel,
} from '../../../utils/codeAtlas';
import { computeBranchCollapse } from '../../../utils/codeAtlasPhysics';
import type { StudioStateResult } from './useStudioState';
import type { StudioGraphResult } from './useStudioGraph';
import type { RepoLoadingResult } from './useRepoLoading';

export function useRepoActions(state: StudioStateResult, model: StudioGraphResult, loading: RepoLoadingResult) {
  const {
    repos, setRepos, setVisibleRepoKeys, expandedKeys, setExpandedKeys, expandedClusterKeys,
    setExpandedClusterKeys, setSelectedKey, setRevisionTick, walkLocation, setWalkLocation,
    setLanguageFilter, setDepthFilter, setClustersOnlyFilter, searchQuery, setSearchQuery,
    setFocusRequest, setFitSignal, setTopologyVersion, rawTreesByRepoRef, setApiError,
    setLocCacheCount, setCacheNotice,
  } = state;
  const { loaderRef, selectedRepos, graph, selectedNode } = model;
  const { loadRepositories } = loading;

  const rebuildModelWithExclusions = useCallback(
    (prevModel: AtlasRepoModel, rawTree: CachedGitTree, nextExcluded: string[]) => {
      const lookupPreservingExisting = (sha: string): AtlasLineCountResult | undefined => {
        const existingPaths = prevModel.bySha.get(sha);
        if (existingPaths) {
          for (const p of existingPaths) {
            const f = prevModel.files.get(p);
            if (f?.done) {
              return f.binary || f.symlink ? null : { lines: f.lines, nonBlank: f.nonBlank };
            }
          }
        }
        return getCachedBlobLines(sha);
      };

      const filteredTree = filterCachedGitTree(rawTree, nextExcluded);
      const nextModel = buildAtlasRepoModel(filteredTree, lookupPreservingExisting, prevModel.isDemo);
      const repoKey = prevModel.fullName.toLowerCase();

      if (!nextModel.isDemo) {
        loaderRef.current?.unregisterRepo(prevModel.fullName);
        loaderRef.current?.registerRepo(nextModel);
        loaderRef.current?.enqueue(nextModel, '', false);
      }

      setRepos((prev) =>
        prev.map((r) => (r.fullName.toLowerCase() === repoKey ? nextModel : r))
      );
      setTopologyVersion((v) => v + 1);
      setRevisionTick((n) => n + 1);
      return nextModel;
    },
    []
  );

  const handleExcludeFolder = useCallback(
    (repoFullName: string, dirPath: string) => {
      if (!dirPath) return;
      const repoKey = repoFullName.toLowerCase();
      const prevModel = repos.find((r) => r.fullName.toLowerCase() === repoKey);
      if (!prevModel) return;

      let rawTree = rawTreesByRepoRef.current.get(repoKey);
      if (!rawTree) {
        rawTree = snapshotTreeFromRepoModel(prevModel);
        rawTreesByRepoRef.current.set(repoKey, rawTree);
      }

      const nextExcluded = normalizeExcludedDirsList([...(prevModel.excludedDirs ?? []), dirPath]);
      rebuildModelWithExclusions(prevModel, rawTree, nextExcluded);

      // Collapse any open nodes inside the excluded branch
      const { nextExpandedKeys, nextExpandedClusterKeys } = computeBranchCollapse(
        prevModel.fullName,
        dirPath,
        expandedKeys,
        expandedClusterKeys
      );
      setExpandedKeys(nextExpandedKeys);
      setExpandedClusterKeys(nextExpandedClusterKeys);

      // If selection or Walk room was inside the omitted folder, step safely back to its parent
      const parentPath = dirPath.includes('/') ? dirPath.slice(0, dirPath.lastIndexOf('/')) : '';
      const dirPrefix = `${dirPath.toLowerCase()}/`;
      if (selectedNode && selectedNode.repoFullName.toLowerCase() === repoKey) {
        const selPathLower = selectedNode.path.toLowerCase();
        if (selPathLower === dirPath.toLowerCase() || selPathLower.startsWith(dirPrefix)) {
          setSelectedKey(makeNodeKey(prevModel.fullName, 'dir', parentPath));
        }
      }
      if (
        walkLocation.kind === 'dir' &&
        walkLocation.repoFullName.toLowerCase() === repoKey &&
        (walkLocation.dirPath.toLowerCase() === dirPath.toLowerCase() ||
          walkLocation.dirPath.toLowerCase().startsWith(dirPrefix))
      ) {
        setWalkLocation({ kind: 'dir', repoFullName: prevModel.fullName, dirPath: parentPath, wing: 0 });
      }

      setCacheNotice(tr('Carpeta "{0}" omitida en {1}.', dirPath, prevModel.fullName));
      setTimeout(() => setCacheNotice(null), 3500);
    },
    [repos, expandedKeys, expandedClusterKeys, selectedNode, walkLocation, rebuildModelWithExclusions]
  );

  const handleRestoreExcludedFolder = useCallback(
    (repoFullName: string, dirPattern: string | null) => {
      const repoKey = repoFullName.toLowerCase();
      const prevModel = repos.find((r) => r.fullName.toLowerCase() === repoKey);
      if (!prevModel) return;

      const currentExcluded = prevModel.excludedDirs ?? [];
      const nextExcluded =
        dirPattern === null
          ? []
          : currentExcluded.filter(
              (p) => normalizeExcludedDir(p) !== normalizeExcludedDir(dirPattern)
            );

      const rawTree = rawTreesByRepoRef.current.get(repoKey);
      const rawFetchedExcluded = new Set(
        (rawTree?.excludedDirs ?? []).map((p) => normalizeExcludedDir(p))
      );
      const restoredPatterns =
        dirPattern === null ? currentExcluded : [dirPattern];
      const wasSkippedAtFetch = restoredPatterns.some((p) =>
        rawFetchedExcluded.has(normalizeExcludedDir(p))
      );

      if (wasSkippedAtFetch && !prevModel.isDemo) {
        void loadRepositories([prevModel.fullName], {
          replace: false,
          excludedDirs: nextExcluded,
        });
        return;
      }

      if (rawTree) {
        rebuildModelWithExclusions(prevModel, rawTree, nextExcluded);
        setCacheNotice(
          dirPattern === null
            ? tr('Todas las carpetas omitidas restauradas en {0}.', prevModel.fullName)
            : tr('Carpeta "{0}" restaurada en {1}.', dirPattern, prevModel.fullName)
        );
        setTimeout(() => setCacheNotice(null), 3500);
      }
    },
    [repos, loadRepositories, rebuildModelWithExclusions]
  );

  const handleCollapseAll = () => {
    setExpandedKeys(new Set());
    setExpandedClusterKeys(new Set());
    setClustersOnlyFilter(false);
    setFitSignal((n) => n + 1);
  };

  const toggleRepoVisibility = (fullName: string) => {
    const key = fullName.toLowerCase();
    setVisibleRepoKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        if (selectedRepos.length > 1) next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const soloRepo = (fullName: string) => {
    setVisibleRepoKeys(new Set([fullName.toLowerCase()]));
    const rootKey = makeNodeKey(fullName, 'dir', '');
    setSelectedKey(rootKey);
    setFitSignal((n) => n + 1);
  };

  const removeRepo = (fullName: string) => {
    const key = fullName.toLowerCase();
    loaderRef.current?.unregisterRepo(fullName);
    rawTreesByRepoRef.current.delete(key);
    setRepos((prev) => prev.filter((r) => r.fullName.toLowerCase() !== key));
    setVisibleRepoKeys((prev) => {
      const next = new Set(prev);
      next.delete(key);
      if (!repos.some((r) => next.has(r.fullName.toLowerCase()))) {
        const first = repos.find((r) => r.fullName.toLowerCase() !== key);
        if (first) next.add(first.fullName.toLowerCase());
      }
      return next;
    });
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      for (const k of Array.from(next)) {
        if (k.startsWith(`${key}::`)) next.delete(k);
      }
      return next;
    });
  };

  const clearAllRepos = () => {
    loaderRef.current?.clearAll();
    rawTreesByRepoRef.current.clear();
    setRepos([]);
    setVisibleRepoKeys(new Set());
    setExpandedKeys(new Set());
    setExpandedClusterKeys(new Set());
    setSelectedKey(null);
    setLanguageFilter(null);
    setDepthFilter(null);
    setClustersOnlyFilter(false);
    setWalkLocation({ kind: 'lobby' });
    setSearchQuery('');
    setApiError(null);
  };

  const handleClearLocCache = () => {
    const cleared = clearLocCache();
    setLocCacheCount(0);
    setCacheNotice(tr('Caché de líneas vaciada ({0} SHAs eliminados).', formatExactInt(cleared)));
    setTimeout(() => setCacheNotice(null), 4000);
  };

  // Quick search Enter jumps directly to first matching visible node
  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return;
    const match = graph.nodes.find(
      (n) => n.name.toLowerCase().includes(q) || n.path.toLowerCase().includes(q)
    );
    if (match) {
      setSelectedKey(match.key);
      setFocusRequest((prev) => ({ key: match.key, seq: (prev?.seq ?? 0) + 1 }));
    }
  };

  return {
    handleExcludeFolder, handleRestoreExcludedFolder, handleCollapseAll, toggleRepoVisibility,
    soloRepo, removeRepo, clearAllRepos, handleClearLocCache, handleSearchKeyDown,
  };
}

export type RepoActionsResult = ReturnType<typeof useRepoActions>;
