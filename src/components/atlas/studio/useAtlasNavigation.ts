import { tr } from '../../../i18n';
import { useCallback } from 'react';
import type { AtlasRepoModel } from '../../../types/github';
import {
  resolveInitialGalleryLocation, type GalleryLocation,
} from '../../../utils/atlasGalleryLayout';
import { makeNodeKey } from '../../../utils/codeAtlas';
import {
  MAX_BRANCH_EXPAND_ALL_DIRS, computeBranchCollapse, computeBranchExpandAll,
  computeBranchExpandOneLevel, type AtlasGraphNode,
} from '../../../utils/codeAtlasPhysics';
import type { StudioStateResult } from './useStudioState';
import type { StudioGraphResult } from './useStudioGraph';
import type { RepoLoadingResult } from './useRepoLoading';

export function useAtlasNavigation(state: StudioStateResult, model: StudioGraphResult, loading: RepoLoadingResult) {
  const {
    expandedKeys, setExpandedKeys, expandedClusterKeys, setExpandedClusterKeys, selectedKey,
    setSelectedKey, setDimension, setWalkLocation, setFocusRequest, setTourStops, setTourIndex,
    setTourPlaying, setCacheNotice,
  } = state;
  const { loaderRef, visibleRepos, reposByFullName, graph } = model;
  const { hydrateSubtreeOnDemand } = loading;

  const toggleExpandDir = useCallback(
    (repoFullName: string, dirPath: string) => {
      const key = makeNodeKey(repoFullName, 'dir', dirPath);
      const next = new Set(expandedKeys);
      if (next.has(key)) {
        // Collapsing a folder also collapses its nested descendants cleanly
        const prefix = `${repoFullName.toLowerCase()}::dir::${dirPath ? `${dirPath}/` : ''}`;
        next.delete(key);
        for (const k of next) {
          if (k.startsWith(prefix)) next.delete(k);
        }
      } else {
        next.add(key);
        const model = reposByFullName.get(repoFullName.toLowerCase());
        if (model && !model.isDemo && model.snapshotAt == null) {
          if (model.unexpandedTrees?.[dirPath]) {
            void hydrateSubtreeOnDemand(repoFullName, dirPath);
          } else if (model.dirs.get(dirPath)?.pending) {
            loaderRef.current?.enqueue(model, dirPath, true);
          }
        }
      }
      setExpandedKeys(next);
    },
    [expandedKeys, reposByFullName, hydrateSubtreeOnDemand]
  );

  const handleNodeClick = useCallback(
    (node: AtlasGraphNode) => {
      if (node.kind === 'cluster') {
        setExpandedClusterKeys((prev) => {
          const next = new Set(prev);
          next.add(node.key);
          return next;
        });
        return;
      }
      setSelectedKey(node.key);
      if ((node.kind === 'repo' || node.kind === 'dir') && node.expandable) {
        toggleExpandDir(node.repoFullName, node.path);
      }
    },
    [toggleExpandDir]
  );

  const handleSelectAndFocus = useCallback(
    (nodeKey: string, repoFullName: string, kind: 'dir' | 'file', path: string) => {
      // Ensure parent chain is expanded if user clicked an item inside Inspector
      const repoModel = reposByFullName.get(repoFullName.toLowerCase());
      if (repoModel) {
        const parts = path ? path.split('/') : [];
        const parentsToOpen: string[] = [];
        if (kind === 'file' || parts.length > 0) {
          parentsToOpen.push('');
          for (let i = 1; i < parts.length; i += 1) {
            parentsToOpen.push(parts.slice(0, i).join('/'));
          }
        }
        if (parentsToOpen.length > 0) {
          setExpandedKeys((prev) => {
            const next = new Set(prev);
            for (const p of parentsToOpen) {
              next.add(makeNodeKey(repoFullName, 'dir', p));
            }
            return next;
          });
        }
        if (kind === 'dir' && repoModel.unexpandedTrees?.[path]) {
          void hydrateSubtreeOnDemand(repoFullName, path);
        }
      }
      setSelectedKey(nodeKey);
      setFocusRequest((prev) => ({ key: nodeKey, seq: (prev?.seq ?? 0) + 1 }));
      const targetDir =
        kind === 'dir'
          ? path
          : path.includes('/')
            ? path.slice(0, path.lastIndexOf('/'))
            : '';
      setWalkLocation({ kind: 'dir', repoFullName, dirPath: targetDir, wing: 0 });
    },
    [reposByFullName, hydrateSubtreeOnDemand]
  );

  const handleNavigateWalkLocation = useCallback(
    (next: GalleryLocation) => {
      setWalkLocation(next);
      if (next.kind === 'dir') {
        const key = makeNodeKey(next.repoFullName, 'dir', next.dirPath);
        if (next.dirPath) {
          const parts = next.dirPath.split('/');
          const parentsToOpen = [''];
          for (let i = 1; i < parts.length; i += 1) {
            parentsToOpen.push(parts.slice(0, i).join('/'));
          }
          setExpandedKeys((prev) => {
            let changed = false;
            for (const p of parentsToOpen) {
              if (!prev.has(makeNodeKey(next.repoFullName, 'dir', p))) {
                changed = true;
                break;
              }
            }
            if (!changed) return prev;
            const updated = new Set(prev);
            for (const p of parentsToOpen) {
              updated.add(makeNodeKey(next.repoFullName, 'dir', p));
            }
            return updated;
          });
        }
        setSelectedKey(key);
        const model = reposByFullName.get(next.repoFullName.toLowerCase());
        if (model && !model.isDemo && model.snapshotAt == null) {
          if (model.unexpandedTrees?.[next.dirPath]) {
            void hydrateSubtreeOnDemand(next.repoFullName, next.dirPath);
          } else if (model.dirs.get(next.dirPath)?.pending) {
            loaderRef.current?.enqueue(model, next.dirPath, true);
          }
        }
      }
    },
    [reposByFullName, hydrateSubtreeOnDemand]
  );

  const handleEnterWalkMode = useCallback(() => {
    setFocusRequest(null);
    setTourPlaying(false);
    setTourIndex(-1);
    setTourStops([]);
    setDimension('walk');
    setWalkLocation((prev) => {
      if (
        prev.kind === 'dir' &&
        visibleRepos.some((r) => r.fullName.toLowerCase() === prev.repoFullName.toLowerCase())
      ) {
        return prev;
      }
      const selNode = selectedKey ? graph.nodeByKey.get(selectedKey) : null;
      if (selNode && selNode.path) {
        const folderPath =
          selNode.kind === 'file'
            ? selNode.path.includes('/')
              ? selNode.path.slice(0, selNode.path.lastIndexOf('/'))
              : ''
            : selNode.path;
        return resolveInitialGalleryLocation(visibleRepos, selNode.repoFullName, folderPath);
      }
      return resolveInitialGalleryLocation(visibleRepos);
    });
  }, [visibleRepos, selectedKey, graph.nodeByKey]);

  // Expand one additional level across all currently visible repos
  const handleExpandOneLevel = () => {
    const next = new Set(expandedKeys);
    const priorities = new Map<AtlasRepoModel, Set<string>>();
    const unexpandedCandidates: Array<{ repoFullName: string; dirPath: string }> = [];
    for (const node of graph.nodes) {
      if ((node.kind !== 'repo' && node.kind !== 'dir') || !node.expandable || node.expanded) continue;
      next.add(node.key);
      const model = reposByFullName.get(node.repoFullName.toLowerCase());
      if (model && !model.isDemo && model.snapshotAt == null) {
        if (model.unexpandedTrees?.[node.path]) {
          unexpandedCandidates.push({ repoFullName: node.repoFullName, dirPath: node.path });
        } else if (model.dirs.get(node.path)?.pending) {
          const paths = priorities.get(model) ?? new Set<string>();
          paths.add(node.path);
          priorities.set(model, paths);
        }
      }
    }
    if (next.size === expandedKeys.size) return;
    setExpandedKeys(next);
    for (const [repo, paths] of priorities) loaderRef.current?.enqueue(repo, paths, true);
    if (unexpandedCandidates.length > 0 && unexpandedCandidates.length <= 2) {
      for (const c of unexpandedCandidates) {
        void hydrateSubtreeOnDemand(c.repoFullName, c.dirPath);
      }
    }
  };

  const handleExpandBranchOneLevel = useCallback(
    (repoFullName: string, dirPath: string) => {
      const model = reposByFullName.get(repoFullName.toLowerCase());
      if (!model) return;
      const { nextExpandedKeys, newlyOpenedDirPaths } = computeBranchExpandOneLevel(
        model,
        dirPath,
        expandedKeys
      );
      if (newlyOpenedDirPaths.length === 0 && nextExpandedKeys.size === expandedKeys.size) return;
      setExpandedKeys(nextExpandedKeys);
      if (!model.isDemo && model.snapshotAt == null) {
        const unexpandedToHydrate: string[] = [];
        const pendingToEnqueue = new Set<string>();
        for (const p of newlyOpenedDirPaths) {
          if (model.unexpandedTrees?.[p]) {
            unexpandedToHydrate.push(p);
          } else if (model.dirs.get(p)?.pending) {
            pendingToEnqueue.add(p);
          }
        }
        if (pendingToEnqueue.size > 0) {
          loaderRef.current?.enqueue(model, pendingToEnqueue, true);
        }
        if (unexpandedToHydrate.length > 0 && unexpandedToHydrate.length <= 2) {
          for (const p of unexpandedToHydrate) {
            void hydrateSubtreeOnDemand(repoFullName, p);
          }
        }
      }
    },
    [reposByFullName, expandedKeys, hydrateSubtreeOnDemand]
  );

  const handleExpandBranchAll = useCallback(
    (repoFullName: string, dirPath: string) => {
      const model = reposByFullName.get(repoFullName.toLowerCase());
      if (!model) return;
      const { nextExpandedKeys, newlyOpenedDirPaths, hitSafetyCap } = computeBranchExpandAll(
        model,
        dirPath,
        expandedKeys,
        MAX_BRANCH_EXPAND_ALL_DIRS
      );
      if (newlyOpenedDirPaths.length === 0 && nextExpandedKeys.size === expandedKeys.size) return;
      setExpandedKeys(nextExpandedKeys);
      if (!model.isDemo && model.snapshotAt == null) {
        const pendingToEnqueue = new Set<string>();
        const unexpandedToHydrate: string[] = [];
        for (const p of newlyOpenedDirPaths) {
          if (model.unexpandedTrees?.[p]) {
            unexpandedToHydrate.push(p);
          } else if (model.dirs.get(p)?.pending) {
            pendingToEnqueue.add(p);
          }
        }
        if (pendingToEnqueue.size > 0) {
          loaderRef.current?.enqueue(model, pendingToEnqueue, true);
        }
        if (unexpandedToHydrate.length > 0 && unexpandedToHydrate.length <= 2) {
          for (const p of unexpandedToHydrate) {
            void hydrateSubtreeOnDemand(repoFullName, p);
          }
        }
      }
      if (hitSafetyCap) {
        setCacheNotice(
          tr('Se desplegaron {0} subcarpetas dentro de "{1}" (pulsa otra vez "Toda la rama" para abrir más sin saturar el lienzo).', newlyOpenedDirPaths.length, dirPath || model.name)
        );
        setTimeout(() => setCacheNotice(null), 4500);
      }
    },
    [reposByFullName, expandedKeys, hydrateSubtreeOnDemand]
  );

  const handleCollapseBranch = useCallback(
    (repoFullName: string, dirPath: string) => {
      const { nextExpandedKeys, nextExpandedClusterKeys } = computeBranchCollapse(
        repoFullName,
        dirPath,
        expandedKeys,
        expandedClusterKeys
      );
      setExpandedKeys(nextExpandedKeys);
      setExpandedClusterKeys(nextExpandedClusterKeys);
    },
    [expandedKeys, expandedClusterKeys]
  );

  return {
    handleNodeClick, handleSelectAndFocus, handleNavigateWalkLocation, handleEnterWalkMode,
    handleExpandOneLevel, handleExpandBranchOneLevel, handleExpandBranchAll,
    handleCollapseBranch,
  };
}

export type AtlasNavigationResult = ReturnType<typeof useAtlasNavigation>;
