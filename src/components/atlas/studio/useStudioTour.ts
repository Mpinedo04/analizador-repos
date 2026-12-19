import { useCallback, useEffect } from 'react';
import type { AtlasLayoutMode } from '../../../utils/atlasGridLayout';
import { makeNodeKey } from '../../../utils/codeAtlas';
import { buildAtlasTourStops, type AtlasTourStop } from '../../../utils/atlasTour';
import type { StudioStateResult } from './useStudioState';
import type { StudioGraphResult } from './useStudioGraph';
import type { AtlasLegendResult } from './useAtlasLegend';

export function useStudioTour(state: StudioStateResult, model: StudioGraphResult, legend: AtlasLegendResult) {
  const {
    visibleRepoKeys, expandedKeys, setExpandedKeys, setExpandedClusterKeys, setSelectedKey,
    dimension, setLayoutMode, languageFilter, setLanguageFilter, depthFilter,
    clustersOnlyFilter, xrayMode, setXrayMode, setFocusRequest, setFitSignal, tourStops,
    setTourStops, tourIndex, setTourIndex, tourPlaying, setTourPlaying, setWalkTourTrigger,
  } = state;
  const { history, metric, visibleRepos } = model;
  const { portfolioMerged, fileNodeCount } = legend;

  // Guided Cinematic Tour helpers
  const activeTourStop =
    tourIndex >= 0 && tourIndex < tourStops.length ? tourStops[tourIndex] : null;

  const stopTour = useCallback(() => {
    setTourPlaying(false);
    setTourIndex(-1);
    setTourStops([]);
  }, []);

  const applyTourStop = useCallback((stop: AtlasTourStop) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      for (const k of stop.ancestorsToExpand) next.add(k);
      return next;
    });
    if (stop.kind === 'file') {
      const folderPath = stop.path.includes('/') ? stop.path.slice(0, stop.path.lastIndexOf('/')) : '';
      const clusterKey = makeNodeKey(stop.repoFullName, 'cluster', folderPath);
      setExpandedClusterKeys((prev) => new Set(prev).add(clusterKey));
    }
    setSelectedKey(stop.nodeKey);
    // Defer focus by 1 frame so newly expanded bodies exist before camera glides
    setTimeout(() => {
      setFocusRequest((prev) => ({ key: stop.nodeKey, seq: (prev?.seq ?? 0) + 1 }));
    }, 60);
  }, []);

  const handleStartTour = useCallback(() => {
    if (dimension === 'walk') {
      setWalkTourTrigger((n) => n + 1);
      return;
    }
    const stops = buildAtlasTourStops({
      repos: visibleRepos,
      visibleRepoKeys,
      metric,
      heat: history.heat,
      maxStops: 5,
    });
    if (stops.length === 0) return;
    setTourStops(stops);
    setTourIndex(0);
    setTourPlaying(true);
    applyTourStop(stops[0]);
  }, [dimension, visibleRepos, visibleRepoKeys, metric, history.heat, applyTourStop]);

  const handleStepTour = useCallback(
    (delta: number) => {
      if (tourStops.length === 0) return;
      const nextIdx = (tourIndex + delta + tourStops.length) % tourStops.length;
      setTourIndex(nextIdx);
      applyTourStop(tourStops[nextIdx]);
    },
    [tourStops, tourIndex, applyTourStop]
  );

  useEffect(() => {
    if (!tourPlaying || tourStops.length === 0 || tourIndex < 0) return;
    const timer = setTimeout(() => {
      if (tourIndex + 1 >= tourStops.length) {
        setTourPlaying(false);
        setFitSignal((n) => n + 1);
      } else {
        const nextIdx = tourIndex + 1;
        setTourIndex(nextIdx);
        applyTourStop(tourStops[nextIdx]);
      }
    }, 2800);
    return () => clearTimeout(timer);
  }, [tourPlaying, tourStops, tourIndex, applyTourStop]);

  // Cancel Tour cleanly on Escape
  useEffect(() => {
    if (tourIndex < 0) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') stopTour();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [tourIndex, stopTour]);

  // Toggle Rayos X isolation cleanly (intensifies dimming for language or level filter)
  const handleToggleXray = useCallback(() => {
    if (xrayMode) {
      setXrayMode(false);
      setLanguageFilter(null);
      return;
    }
    setXrayMode(true);
    if (!languageFilter && depthFilter === null && !clustersOnlyFilter && portfolioMerged.stats.length > 0) {
      setLanguageFilter(portfolioMerged.stats[0].language);
    }
  }, [xrayMode, languageFilter, depthFilter, clustersOnlyFilter, portfolioMerged.stats]);

  // Toggle size-sorted 2-section Grid layout (Folders + Files largest -> smallest)
  const handleToggleLayoutMode = useCallback(() => {
    setLayoutMode((prev) => {
      const next: AtlasLayoutMode = prev === 'grid' ? 'graph' : 'grid';
      if (next === 'grid' && fileNodeCount === 0 && visibleRepos.length > 0) {
        const totalFiles = visibleRepos.reduce((sum, r) => sum + r.files.size, 0);
        const expandAll = totalFiles <= 400;
        const nextExpanded = new Set(expandedKeys);
        for (const repo of visibleRepos) {
          for (const dir of repo.dirs.values()) {
            if (dir.childDirs.length === 0 && dir.childFiles.length === 0) continue;
            if (expandAll || dir.depth === 0) {
              nextExpanded.add(makeNodeKey(repo.fullName, 'dir', dir.path));
            }
          }
        }
        setExpandedKeys(nextExpanded);
      }
      return next;
    });
  }, [fileNodeCount, visibleRepos, expandedKeys]);

  return {
    activeTourStop, stopTour, handleStartTour, handleStepTour, handleToggleXray,
    handleToggleLayoutMode,
  };
}

export type StudioTourResult = ReturnType<typeof useStudioTour>;
