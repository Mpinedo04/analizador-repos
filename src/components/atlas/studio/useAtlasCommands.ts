import { tr, translateLabel } from '../../../i18n';
import { useCallback, useEffect, useRef } from 'react';
import type { AtlasFileEntry, AtlasRepoModel } from '../../../types/github';
import { formatBytes, makeNodeKey } from '../../../utils/codeAtlas';
import type { AtlasGraphNode } from '../../../utils/codeAtlasPhysics';
import type { AtlasSearchableItem } from './studioTypes';
import type { StudioStateResult } from './useStudioState';
import type { StudioGraphResult } from './useStudioGraph';
import type { RepoLoadingResult } from './useRepoLoading';
import type { AtlasNavigationResult } from './useAtlasNavigation';
import type { AtlasLegendResult } from './useAtlasLegend';
import type { StudioTourResult } from './useStudioTour';

export function useAtlasCommands(
  state: StudioStateResult, model: StudioGraphResult, loading: RepoLoadingResult,
  navigation: AtlasNavigationResult, legend: AtlasLegendResult, tour: StudioTourResult,
) {
  const {
    onOpenShareCard, atlasBridgeRef, repos, setExpandedClusterKeys, setSelectedKey, dimension,
    setDimension, layoutMode, gravityEnabled, setGravityEnabled, setCodeViewerTarget,
    setFocusRequest,
  } = state;
  const { history, metric, visibleRepos, reposByFullName } = model;
  const { handleLoadDemoFamily } = loading;
  const { handleSelectAndFocus, handleEnterWalkMode } = navigation;
  const { portfolioMerged } = legend;
  const { handleStartTour, handleToggleLayoutMode } = tour;

  const walkResumeFpsRef = useRef<(() => void) | null>(null);
  const resumeFpsAfterViewerRef = useRef(false);

  const handleOpenFileCode = useCallback(
    (repo: AtlasRepoModel, file: AtlasFileEntry, options?: { wasFpsLocked?: boolean }) => {
      resumeFpsAfterViewerRef.current = Boolean(options?.wasFpsLocked);
      setCodeViewerTarget({ repo, file });
    },
    []
  );

  const handleCloseCodeViewer = useCallback(() => {
    const shouldResumeFps = resumeFpsAfterViewerRef.current;
    resumeFpsAfterViewerRef.current = false;
    setCodeViewerTarget(null);
    if (shouldResumeFps && dimension === 'walk') {
      walkResumeFpsRef.current?.();
    }
  }, [dimension]);

  const handleFileDoubleClick = useCallback(
    (node: AtlasGraphNode) => {
      if (node.kind !== 'file' || !node.fileEntry) return;
      const repo = reposByFullName.get(node.repoFullName.toLowerCase());
      if (!repo) return;
      setSelectedKey(node.key);
      setCodeViewerTarget({ repo, file: node.fileEntry });
    },
    [reposByFullName]
  );

  // Expose live Atlas bridge for global Ctrl+K Command Palette
  useEffect(() => {
    if (!atlasBridgeRef) return;
    atlasBridgeRef.current = {
      hasRepos: repos.length > 0,
      dimension,
      layoutMode,
      gravityEnabled,
      lens: history.lens,
      toggleDimension: () => {
        setFocusRequest(null);
        setDimension((d) => (d === '3d' ? '2d' : '3d'));
      },
      openWalkMode: () => {
        if (repos.length > 0) handleEnterWalkMode();
      },
      toggleLayoutMode: handleToggleLayoutMode,
      toggleGravity: () => setGravityEnabled((g) => !g),
      openLens: (lens) => {
        if (repos.length > 0) void history.open(lens);
      },
      startTour: () => {
        if (repos.length > 0) handleStartTour();
      },
      loadDemo: () => handleLoadDemoFamily(),
      focusItem: (item) => {
        if (item.kind === 'file') {
          const folder = item.path.includes('/') ? item.path.slice(0, item.path.lastIndexOf('/')) : '';
          setExpandedClusterKeys((prev) =>
            new Set(prev).add(makeNodeKey(item.repoFullName, 'cluster', folder))
          );
        }
        handleSelectAndFocus(item.nodeKey, item.repoFullName, item.kind, item.path);
      },
      getSearchableItems: () => {
        const out: AtlasSearchableItem[] = [];
        for (const repo of visibleRepos) {
          for (const dir of repo.dirs.values()) {
            if (dir.depth === 0 || dir.depth > 3) continue;
            out.push({
              nodeKey: makeNodeKey(repo.fullName, 'dir', dir.path),
              repoFullName: repo.fullName,
              kind: 'dir',
              path: dir.path,
              name: `${repo.name}/${dir.path}`,
              detail: tr('{0} archivos · {1}', dir.files, formatBytes(dir.size)),
            });
          }
          for (const file of repo.files.values()) {
            out.push({
              nodeKey: makeNodeKey(repo.fullName, 'file', file.path),
              repoFullName: repo.fullName,
              kind: 'file',
              path: file.path,
              name: file.name,
              detail: `${repo.name}/${file.path} · ${translateLabel(file.language)}`,
            });
          }
        }
        return out;
      },
      openShareCard: () => {
        if (visibleRepos.length > 0) {
          onOpenShareCard?.(visibleRepos, portfolioMerged, metric);
        }
      },
    };
  }, [
    atlasBridgeRef,
    repos.length,
    dimension,
    layoutMode,
    gravityEnabled,
    history,
    handleToggleLayoutMode,
    handleEnterWalkMode,
    handleStartTour,
    handleLoadDemoFamily,
    handleSelectAndFocus,
    visibleRepos,
    portfolioMerged,
    metric,
    onOpenShareCard,
  ]);

  return {
    walkResumeFpsRef, handleOpenFileCode, handleCloseCodeViewer, handleFileDoubleClick,
  };
}

export type AtlasCommandsResult = ReturnType<typeof useAtlasCommands>;
