import type { Message } from '../../../i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSlidingIndicator } from '../../../hooks/useSlidingIndicator';
import { getLocCacheCount } from '../../../services/storage';
import type {
  AtlasFileEntry, AtlasRepoModel, AtlasSizeMetric, AtlasViewDimension, CachedGitTree,
  ProfileRepoItem,
} from '../../../types/github';
import type { GalleryLocation } from '../../../utils/atlasGalleryLayout';
import type { AtlasLayoutMode } from '../../../utils/atlasGridLayout';
import type { AtlasTourStop } from '../../../utils/atlasTour';
import type { CodeAtlasViewProps } from './studioTypes';

export function useStudioState({
  hasToken,
  watchlists,
  importableRepoNames,
  onOpenRadiography,
  onOpenTokenModal,
  onOpenShareCard,
  atlasBridgeRef,
}: CodeAtlasViewProps) {
  // Multi-repo loaded models
  const [repos, setRepos] = useState<AtlasRepoModel[]>([]);
  const [visibleRepoKeys, setVisibleRepoKeys] = useState<Set<string>>(() => new Set());
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());
  const [expandedClusterKeys, setExpandedClusterKeys] = useState<Set<string>>(() => new Set());
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [, setRevisionTick] = useState(0);

  // Visualization options
  const [dimension, setDimension] = useState<AtlasViewDimension>('2d');
  const [walkLocation, setWalkLocation] = useState<GalleryLocation>({ kind: 'lobby' });
  const [layoutMode, setLayoutMode] = useState<AtlasLayoutMode>('graph');
  const [gravityEnabled, setGravityEnabled] = useState(true);
  const [codeViewerTarget, setCodeViewerTarget] = useState<{
    repo: AtlasRepoModel;
    file: AtlasFileEntry;
  } | null>(null);
  const [webgl2DFailed, setWebgl2DFailed] = useState(false);
  const [baseMetric, setMetric] = useState<AtlasSizeMetric>('lines');
  const [showLabels, setShowLabels] = useState(true);
  const [autoRotate3D, setAutoRotate3D] = useState(true);
  const [languageFilter, setLanguageFilter] = useState<string | null>(null);
  const [depthFilter, setDepthFilter] = useState<number | null>(null);
  const [clustersOnlyFilter, setClustersOnlyFilter] = useState(false);
  const [xrayMode, setXrayMode] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [focusRequest, setFocusRequest] = useState<{ key: string; seq: number } | null>(null);
  const [fitSignal, setFitSignal] = useState(0);
  const [unpinSignal, setUnpinSignal] = useState(0);
  const [pinnedCount, setPinnedCount] = useState(0);

  // Guided Cinematic Tour state (2D & 3D) + Walk Auto-Tour signal
  const [tourStops, setTourStops] = useState<AtlasTourStop[]>([]);
  const [tourIndex, setTourIndex] = useState<number>(-1);
  const [tourPlaying, setTourPlaying] = useState(false);
  const [walkTourTrigger, setWalkTourTrigger] = useState(0);

  // Full-viewport studio chrome state (real fullscreen, collapsible inspector, bottom legend, inline add drawer)
  const atlasStageRef = useRef<HTMLDivElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const dimSlider = useSlidingIndicator<HTMLDivElement>(dimension, [repos.length, isFullscreen]);
  const metricSlider = useSlidingIndicator<HTMLDivElement>(baseMetric, [repos.length, isFullscreen]);
  const [inspectorOpen, setInspectorOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [legendOpen, setLegendOpen] = useState(() => window.innerWidth >= 768);
  const [showAllLegendTypes, setShowAllLegendTypes] = useState(false);
  const [addPanelOpen, setAddPanelOpen] = useState(false);

  const toggleFullscreen = useCallback(() => {
    setIsFullscreen((prev) => {
      const next = !prev;
      const el = atlasStageRef.current;
      if (next) {
        if (el && typeof el.requestFullscreen === 'function' && !document.fullscreenElement) {
          void el.requestFullscreen().catch(() => {
            // Fixed-viewport fallback stays active automatically
          });
        }
      } else {
        if (document.pointerLockElement) {
          document.exitPointerLock?.();
        }
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => {
            // Ignore
          });
        }
      }
      return next;
    });
  }, []);

  const enterWalkFpsFullscreen = useCallback(() => {
    setInspectorOpen(false);
    setIsFullscreen(true);
    const el = atlasStageRef.current;
    if (el && typeof el.requestFullscreen === 'function' && !document.fullscreenElement) {
      void el.requestFullscreen().catch(() => {
        // Fixed-viewport fallback stays active automatically
      });
    }
  }, []);

  const wasPointerLockedRef = useRef(false);
  const lastPointerUnlockAtRef = useRef(0);

  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement) {
        setIsFullscreen(false);
      }
    };
    const onPointerLockChange = () => {
      const locked = Boolean(document.pointerLockElement);
      if (wasPointerLockedRef.current && !locked) {
        lastPointerUnlockAtRef.current = performance.now();
      }
      wasPointerLockedRef.current = locked;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isFullscreen && !codeViewerTarget) {
        if (
          document.pointerLockElement ||
          performance.now() - lastPointerUnlockAtRef.current < 260 ||
          document.querySelector('[role="dialog"]')
        ) {
          return;
        }
        setIsFullscreen(false);
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => {});
        }
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('pointerlockchange', onPointerLockChange);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isFullscreen, codeViewerTarget]);

  // Inputs & Org multi-repo picker state
  const [repoInput, setRepoInput] = useState('');
  const [excludeInput, setExcludeInput] = useState('');
  const [orgInput, setOrgInput] = useState('');
  const [loadingRepo, setLoadingRepo] = useState(false);
  const [loadingLabel, setLoadingLabel] = useState<string | null>(null);
  const [hydratingSubtreeLabel, setHydratingSubtreeLabel] = useState<string | null>(null);
  const [topologyVersion, setTopologyVersion] = useState(0);
  const hydratingSubtreesRef = useRef<Set<string>>(new Set());
  const rawTreesByRepoRef = useRef<Map<string, CachedGitTree>>(new Map());
  const [formError, setFormError] = useState<Message | null>(null);
  const [apiError, setApiError] = useState<{
    message: string;
    isRateLimit: boolean;
    resetAt?: number | null;
  } | null>(null);

  const [orgPickerOpen, setOrgPickerOpen] = useState(false);
  const [orgPickerLoading, setOrgPickerLoading] = useState(false);
  const [orgPickerLogin, setOrgPickerLogin] = useState<string | null>(null);
  const [orgPickerRepos, setOrgPickerRepos] = useState<ProfileRepoItem[]>([]);
  const [orgSelected, setOrgSelected] = useState<Set<string>>(() => new Set());
  const [orgFilter, setOrgFilter] = useState('');
  const [orgHideForks, setOrgHideForks] = useState(true);
  const [orgHideArchived, setOrgHideArchived] = useState(true);
  const [orgSort, setOrgSort] = useState<'pushed' | 'stars' | 'name'>('pushed');

  const [locCacheCount, setLocCacheCount] = useState(() => getLocCacheCount());
  const [cacheNotice, setCacheNotice] = useState<string | null>(null);
  const walkImmersive = dimension === 'walk' && isFullscreen;

  return {
    hasToken, watchlists, importableRepoNames, onOpenRadiography, onOpenTokenModal,
    onOpenShareCard, atlasBridgeRef, repos, setRepos, visibleRepoKeys, setVisibleRepoKeys,
    expandedKeys, setExpandedKeys, expandedClusterKeys, setExpandedClusterKeys, selectedKey,
    setSelectedKey, setRevisionTick, dimension, setDimension, walkLocation, setWalkLocation,
    layoutMode, setLayoutMode, gravityEnabled, setGravityEnabled, codeViewerTarget,
    setCodeViewerTarget, webgl2DFailed, setWebgl2DFailed, baseMetric, setMetric, showLabels,
    setShowLabels, autoRotate3D, setAutoRotate3D, languageFilter, setLanguageFilter,
    depthFilter, setDepthFilter, clustersOnlyFilter, setClustersOnlyFilter, xrayMode,
    setXrayMode, searchQuery, setSearchQuery, focusRequest, setFocusRequest, fitSignal,
    setFitSignal, unpinSignal, setUnpinSignal, pinnedCount, setPinnedCount, tourStops,
    setTourStops, tourIndex, setTourIndex, tourPlaying, setTourPlaying, walkTourTrigger,
    setWalkTourTrigger, atlasStageRef, isFullscreen, dimSlider, metricSlider, inspectorOpen,
    setInspectorOpen, legendOpen, setLegendOpen, showAllLegendTypes, setShowAllLegendTypes,
    addPanelOpen, setAddPanelOpen, toggleFullscreen, enterWalkFpsFullscreen, repoInput,
    setRepoInput, excludeInput, setExcludeInput, orgInput, setOrgInput, loadingRepo,
    setLoadingRepo, loadingLabel, setLoadingLabel, hydratingSubtreeLabel,
    setHydratingSubtreeLabel, topologyVersion, setTopologyVersion, hydratingSubtreesRef,
    rawTreesByRepoRef, formError, setFormError, apiError, setApiError, orgPickerOpen,
    setOrgPickerOpen, orgPickerLoading, setOrgPickerLoading, orgPickerLogin, setOrgPickerLogin,
    orgPickerRepos, setOrgPickerRepos, orgSelected, setOrgSelected, orgFilter, setOrgFilter,
    orgHideForks, setOrgHideForks, orgHideArchived, setOrgHideArchived, orgSort, setOrgSort,
    locCacheCount, setLocCacheCount, cacheNotice, setCacheNotice, walkImmersive,
  };
}

export type StudioStateResult = ReturnType<typeof useStudioState>;
