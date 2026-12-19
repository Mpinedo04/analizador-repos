import { type Message, tr, translateLabel, locale } from '../../i18n';
import {
  AlertTriangle,
  ArrowUpRight,
  Bookmark,
  Box,
  Building2,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronsDown,
  Circle,
  Compass,
  EyeOff,
  Focus,
  FoldVertical,
  Folder,
  Footprints,
  ImageDown,
  Import,
  KeyRound,
  Layers,
  LayoutGrid,
  Loader2,
  Magnet,
  Maximize2,
  Minimize2,
  Package,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  PinOff,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  ScanEye,
  Search,
  Sparkles,
  Tag,
  Trash2,
  UnfoldVertical,
  X,
  Zap,
} from 'lucide-react';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildDemoAtlasFamily } from '../../data/demoAtlasData';
import { useSlidingIndicator } from '../../hooks/useSlidingIndicator';
import { CodeAtlasLoader } from '../../services/codeAtlasLoader';
import {
  GitHubApiError,
  fetchGitHubProfileAndRepos,
  fetchRepoGitTree,
  fetchRepoSubtree,
} from '../../services/githubApi';
import {
  clearLocCache,
  getCachedBlobLines,
  getLocCacheCount,
} from '../../services/storage';
import type {
  AtlasFileEntry,
  AtlasLineCountResult,
  AtlasRepoModel,
  AtlasSizeMetric,
  AtlasViewDimension,
  CachedGitTree,
  ProfileRepoItem,
  Watchlist,
} from '../../types/github';
import {
  resolveInitialGalleryLocation,
  type GalleryLocation,
} from '../../utils/atlasGalleryLayout';
import type { AtlasLayoutMode } from '../../utils/atlasGridLayout';
import {
  DEPTH_LEVEL_PALETTE,
  buildAtlasRepoModel,
  filterCachedGitTree,
  formatBytes,
  formatDirLinesLabel,
  formatExactInt,
  makeNodeKey,
  mergeRepoLanguages,
  mergeSubtreeIntoAtlasRepo,
  normalizeExcludedDir,
  normalizeExcludedDirsList,
  parseExcludedDirsInput,
  snapshotTreeFromRepoModel,
} from '../../utils/codeAtlas';
import { buildAtlasTourStops, type AtlasTourStop } from '../../utils/atlasTour';
import {
  MAX_BRANCH_EXPAND_ALL_DIRS,
  buildVisibleAtlasGraph,
  computeBranchCollapse,
  computeBranchExpandAll,
  computeBranchExpandOneLevel,
  getBranchExpansionState,
  type AtlasGraphNode,
} from '../../utils/codeAtlasPhysics';
import { formatCompactNumber, parseOrgInput, parseRepoInput } from '../../utils/format';
import { DemoSpotlight } from '../DemoSpotlight';
import { QueryPanel } from '../QueryPanel';
import { RateLimitBanner } from '../RateLimitBanner';
import { AtlasHistoryBar, HeatRanking } from './AtlasHistoryBar';
import { useAtlasHistory, useFrameTransition } from './useAtlasHistory';
import { AtlasCodeModal } from './AtlasCodeModal';
import { AtlasInspectorPanel } from './AtlasInspectorPanel';
import { CodeAtlas2DCanvas } from './CodeAtlas2DCanvas';

// Lazy-load Three.js WebGL canvases into an async chunk so initial page load stays fast
const CodeAtlas2DWebGLCanvas = lazy(() => import('./CodeAtlas2DWebGLCanvas'));
const CodeAtlas3DCanvas = lazy(() => import('./CodeAtlas3DCanvas'));
const CodeAtlasWalkCanvas = lazy(() => import('./CodeAtlasWalkCanvas'));

export interface AtlasSearchableItem {
  nodeKey: string;
  repoFullName: string;
  kind: 'dir' | 'file';
  path: string;
  name: string;
  detail: string;
}

export interface AtlasCommandBridge {
  hasRepos: boolean;
  dimension: AtlasViewDimension;
  layoutMode: AtlasLayoutMode;
  gravityEnabled: boolean;
  lens: 'size' | 'heat' | 'history';
  toggleDimension: () => void;
  openWalkMode: () => void;
  toggleLayoutMode: () => void;
  toggleGravity: () => void;
  openLens: (lens: 'size' | 'heat' | 'history') => void;
  startTour: () => void;
  loadDemo: () => void;
  focusItem: (item: AtlasSearchableItem) => void;
  getSearchableItems: () => AtlasSearchableItem[];
  openShareCard: () => void;
}

interface CodeAtlasViewProps {
  hasToken: boolean;
  watchlists: Watchlist[];
  /** Optional list of already-loaded repos from Comparator or Profile so user can import them in 1 click */
  importableRepoNames: string[];
  onOpenRadiography: (fullName: string, fromDemo?: boolean) => void;
  onOpenTokenModal: () => void;
  onOpenShareCard?: (
    visibleRepos: AtlasRepoModel[],
    merged: ReturnType<typeof mergeRepoLanguages>,
    metric: AtlasSizeMetric
  ) => void;
  atlasBridgeRef?: React.MutableRefObject<AtlasCommandBridge | null>;
}

const MAX_MULTI_REPOS = 12;

export function CodeAtlasView({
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

  const loaderRef = useRef<CodeAtlasLoader | null>(null);
  if (!loaderRef.current) {
    loaderRef.current = new CodeAtlasLoader(() => {
      setRevisionTick((n) => n + 1);
      setLocCacheCount(getLocCacheCount());
    });
  }

  useEffect(() => {
    const loader = loaderRef.current;
    // StrictMode runs cleanup before mounting effects again. Renew the
    // aborted controller so the first real repo can still count lines.
    loader?.clearAll();
    return () => {
      loader?.dispose();
    };
  }, []);

  // When user saves a GitHub Token mid-session, unlock GraphQL batching automatically
  useEffect(() => {
    if (hasToken && loaderRef.current) {
      loaderRef.current.resetFailedState();
      loaderRef.current.setPaused(false);
      for (const r of repos) {
        if (!r.isDemo && (r.dirs.get('')?.pending ?? 0) > 0) {
          loaderRef.current.enqueue(r, '', false);
        }
      }
      setRevisionTick((n) => n + 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasToken]);

  const loaderStatus = loaderRef.current.getStatus();

  const selectedRepos = useMemo(
    () => repos.filter((r) => visibleRepoKeys.has(r.fullName.toLowerCase())),
    [repos, visibleRepoKeys]
  );
  const history = useAtlasHistory(selectedRepos, hasToken);
  const historical = history.date != null;
  const metric = historical ? 'bytes' : baseMetric;
  const visibleRepos = history.visible;
  const revisions = historical ? '' : visibleRepos.map((r) => r.revision).join(',');
  const reposByFullName = useMemo(
    () => new Map(visibleRepos.map((r) => [r.fullName.toLowerCase(), r])),
    [visibleRepos]
  );

  // Global exact progress counters across all loaded non-demo repos
  const globalProgress = useMemo(() => {
    let totalFiles = 0;
    let pendingFiles = 0;
    const truncatedRepos: Array<{ fullName: string; unexpandedCount: number }> = [];
    for (const r of repos) {
      const root = r.dirs.get('');
      if (!root) continue;
      totalFiles += root.files;
      pendingFiles += root.pending;
      if (r.truncated) {
        truncatedRepos.push({
          fullName: r.fullName,
          unexpandedCount: r.unexpandedTrees ? Object.keys(r.unexpandedTrees).length : 0,
        });
      }
    }
    const doneFiles = Math.max(0, totalFiles - pendingFiles);
    const pct = totalFiles > 0 ? Math.round((doneFiles / totalFiles) * 100) : 100;
    return { totalFiles, pendingFiles, doneFiles, pct, truncatedRepos };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repos, repos.map((r) => r.revision).join(','), topologyVersion]);

  // Decouple high-frequency line-count ticks from heavy 5k-node graph rebuilds while
  // keeping the header counter and Inspector 100% live:
  // - In `bytes` or historical mode, line counting never affects graph geometry at all.
  // - In `lines`/`nonBlank` mode on large expanded graphs (>300 nodes) with active streaming,
  //   coalesce visual graph refreshes to 1200ms and flush immediately on finish, pause, or expand.
  const rawGraphRevisions =
    historical ? '' : metric === 'bytes' ? `t:${topologyVersion}` : `${revisions}|t:${topologyVersion}`;
  const [graphRevisions, setGraphRevisions] = useState(rawGraphRevisions);
  const lastGraphSyncAtRef = useRef(0);
  const lastGraphNodeCountRef = useRef(0);

  useEffect(() => {
    if (rawGraphRevisions === graphRevisions) return;
    const isLargeStreaming =
      rawGraphRevisions !== '' &&
      globalProgress.pendingFiles > 0 &&
      !loaderStatus.paused &&
      (lastGraphNodeCountRef.current > 300 || expandedKeys.size > 12);

    if (!isLargeStreaming) {
      lastGraphSyncAtRef.current = performance.now();
      setGraphRevisions(rawGraphRevisions);
      return;
    }

    const elapsed = performance.now() - lastGraphSyncAtRef.current;
    const delay = Math.max(0, 1200 - elapsed);
    const timer = setTimeout(() => {
      lastGraphSyncAtRef.current = performance.now();
      setGraphRevisions(rawGraphRevisions);
    }, delay);
    return () => clearTimeout(timer);
  }, [
    rawGraphRevisions,
    graphRevisions,
    globalProgress.pendingFiles,
    loaderStatus.paused,
    expandedKeys.size,
  ]);

  const graph = useMemo(() => {
    const built = buildVisibleAtlasGraph({
      repos: visibleRepos,
      visibleRepoKeys,
      expandedKeys,
      expandedClusterKeys,
      metric,
      heat: history.heat,
      scale: historical ? history.timeline : undefined,
    });
    lastGraphNodeCountRef.current = built.nodes.length;
    return built;
  }, [
    locale,
    visibleRepos,
    graphRevisions,
    topologyVersion,
    visibleRepoKeys,
    expandedKeys,
    expandedClusterKeys,
    metric,
    history.heat,
    historical,
    history.timeline,
  ]);
  const drawing = useFrameTransition(graph, history.date);
  useEffect(() => {
    setFocusRequest(null);
    setFitSignal((n) => n + 1);
  }, [historical]);

  // Show the first level of a manageable tree on first entering playback.
  useEffect(() => {
    if (!historical) return;
    const first = visibleRepos[0];
    const root = first?.dirs.get('');
    if (root && root.childFiles.length + root.childDirs.length <= 20) {
      setExpandedKeys((prev) => new Set(prev).add(makeNodeKey(first.fullName, 'dir', '')));
    }
  }, [historical]);
  useEffect(() => {
    if (!historical) return;
    const timer = setTimeout(() => setFitSignal((n) => n + 1), 460);
    return () => clearTimeout(timer);
  }, [historical, visibleRepos.length, history.position === history.last]);

  const selectedNode = selectedKey ? graph.nodeByKey.get(selectedKey) ?? null : null;
  const selectedDirRepo =
    selectedNode && (selectedNode.kind === 'dir' || selectedNode.kind === 'repo')
      ? reposByFullName.get(selectedNode.repoFullName.toLowerCase()) ?? null
      : null;
  const selectedBranchState = useMemo(() => {
    if (!selectedDirRepo || !selectedNode || (selectedNode.kind !== 'dir' && selectedNode.kind !== 'repo')) {
      return null;
    }
    return getBranchExpansionState(selectedDirRepo, selectedNode.path, expandedKeys);
  }, [selectedDirRepo, selectedDirRepo?.revision, selectedNode, expandedKeys]);

  // Load 1 or multiple real GitHub repositories and add them to the floating space
  const loadRepositories = useCallback(
    async (
      fullNames: string[],
      options: { replace?: boolean; excludedDirs?: string[] } = {}
    ) => {
      const { replace = false, excludedDirs } = options;
      const cleanExcluded = normalizeExcludedDirsList(excludedDirs);
      const targets = fullNames
        .map((n) => parseRepoInput(n))
        .filter((p): p is { owner: string; repo: string; fullName: string } => Boolean(p))
        .slice(0, MAX_MULTI_REPOS);

      if (targets.length === 0) return;

      setApiError(null);
      setFormError(null);
      setLoadingRepo(true);

      if (replace) {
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
      }

      const loadedBatch: AtlasRepoModel[] = [];
      let lastError: { message: string; isRateLimit: boolean; resetAt?: number | null } | null = null;

      for (let i = 0; i < targets.length; i += 1) {
        const t = targets[i];
        setLoadingLabel(
          targets.length > 1
            ? tr('Cargando árbol {0}/{1}: {2}', i + 1, targets.length, t.fullName)
            : cleanExcluded.length > 0
              ? tr('Cargando {0} (omitiendo {1})…', t.fullName, cleanExcluded.join(', '))
              : tr('Cargando árbol de {0}…', t.fullName)
        );
        try {
          const tree = await fetchRepoGitTree(t.owner, t.repo, {
            excludedDirs: cleanExcluded,
            onProgress: (msg) => setLoadingLabel(msg),
          });
          rawTreesByRepoRef.current.set(tree.fullName.toLowerCase(), tree);
          const model = buildAtlasRepoModel(tree, getCachedBlobLines, false);
          loadedBatch.push(model);
          loaderRef.current?.unregisterRepo(model.fullName);
          loaderRef.current?.registerRepo(model);
          loaderRef.current?.enqueue(model, '', false);
        } catch (err) {
          const isRateLimit = err instanceof GitHubApiError && err.type === 'rate_limit';
          lastError = {
            message:
              err instanceof GitHubApiError
                ? err.message
                : tr('No se pudo cargar el árbol de "{0}".', t.fullName),
            isRateLimit,
            resetAt: err instanceof GitHubApiError ? err.resetAt : null,
          };
          if (isRateLimit) break;
        }
      }

      if (loadedBatch.length > 0) {
        setRepos((prev) => {
          // Drop demo repos automatically when user loads live GitHub repos (unless already live)
          const base = replace ? [] : prev.filter((r) => !r.isDemo);
          const byKey = new Map(base.map((r) => [r.fullName.toLowerCase(), r]));
          for (const m of loadedBatch) {
            byKey.set(m.fullName.toLowerCase(), m);
          }
          return Array.from(byKey.values()).slice(0, MAX_MULTI_REPOS);
        });

        setVisibleRepoKeys((prev) => {
          const next = new Set(replace ? [] : prev);
          if (!replace) {
            // Remove old demo keys if switching to live
            for (const r of repos) {
              if (r.isDemo) next.delete(r.fullName.toLowerCase());
            }
          }
          for (const m of loadedBatch) {
            next.add(m.fullName.toLowerCase());
          }
          return next;
        });

        const firstKey = makeNodeKey(loadedBatch[0].fullName, 'dir', '');
        setSelectedKey((prev) => (replace || !prev ? firstKey : prev));
        setTopologyVersion((v) => v + 1);
        setAddPanelOpen(false);
        setFitSignal((n) => n + 1);
      }

      if (lastError) {
        setApiError(lastError);
      }

      setLoadingRepo(false);
      setLoadingLabel(null);
      setLocCacheCount(getLocCacheCount());
    },
    [repos]
  );

  const handleLoadDemoFamily = useCallback(() => {
    loaderRef.current?.clearAll();
    rawTreesByRepoRef.current.clear();
    const demoRepos = buildDemoAtlasFamily();
    setApiError(null);
    setAddPanelOpen(false);
    setPinnedCount(0);
    setFormError(null);
    setOrgPickerOpen(false);
    setRepos(demoRepos);
    setVisibleRepoKeys(new Set(demoRepos.map((r) => r.fullName.toLowerCase())));
    setExpandedKeys(new Set());
    setExpandedClusterKeys(new Set());
    setLanguageFilter(null);
    setDepthFilter(null);
    setClustersOnlyFilter(false);
    setWalkLocation({ kind: 'lobby' });
    setSearchQuery('');
    setSelectedKey(makeNodeKey(demoRepos[0].fullName, 'dir', ''));
    setFitSignal((n) => n + 1);
  }, []);

  const handleAddSingleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseRepoInput(repoInput);
    if (!parsed) {
      setFormError('Escribe un repositorio válido como owner/repo o pega su URL de GitHub.');
      return;
    }
    const excludedDirs = parseExcludedDirsInput(excludeInput);
    setRepoInput('');
    void loadRepositories([parsed.fullName], { replace: false, excludedDirs });
  };

  const handleSearchOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseOrgInput(orgInput);
    if (!parsed) {
      setFormError('Escribe un usuario u organización válidos (ej. storytold, vercel).');
      return;
    }
    setFormError(null);
    setApiError(null);
    setOrgPickerLoading(true);
    setOrgPickerOpen(true);

    try {
      const { profile, repos: listed } = await fetchGitHubProfileAndRepos(parsed);
      setOrgPickerLogin(profile.login);
      setOrgPickerRepos(listed);
      // Pre-select top 4 active non-fork non-archived repos for immediate convenience
      const defaults = listed
        .filter((r) => !r.isFork && !r.archived)
        .slice(0, 4)
        .map((r) => r.fullName.toLowerCase());
      setOrgSelected(new Set(defaults));
    } catch (err) {
      setApiError({
        message:
          err instanceof GitHubApiError
            ? err.message
            : tr('No se pudieron listar los repos de "{0}".', parsed),
        isRateLimit: err instanceof GitHubApiError && err.type === 'rate_limit',
        resetAt: err instanceof GitHubApiError ? err.resetAt : null,
      });
      setOrgPickerOpen(false);
    } finally {
      setOrgPickerLoading(false);
    }
  };

  const filteredOrgRepos = useMemo(() => {
    const q = orgFilter.trim().toLowerCase();
    return orgPickerRepos
      .filter((r) => {
        if (orgHideForks && r.isFork) return false;
        if (orgHideArchived && r.archived) return false;
        if (!q) return true;
        return (
          r.name.toLowerCase().includes(q) ||
          (r.description ?? '').toLowerCase().includes(q) ||
          (r.language ?? '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (orgSort === 'stars') return b.stars - a.stars;
        if (orgSort === 'name') return a.name.localeCompare(b.name);
        return new Date(b.pushedAt).getTime() - new Date(a.pushedAt).getTime();
      });
  }, [orgPickerRepos, orgFilter, orgHideForks, orgHideArchived, orgSort]);

  const handleLoadOrgSelected = () => {
    const chosen = orgPickerRepos
      .filter((r) => orgSelected.has(r.fullName.toLowerCase()))
      .map((r) => r.fullName)
      .slice(0, MAX_MULTI_REPOS);
    if (chosen.length === 0) return;
    setOrgPickerOpen(false);
    void loadRepositories(chosen, { replace: false });
  };

  const hydrateSubtreeOnDemand = useCallback(
    async (repoFullName: string, dirPath: string) => {
      const model = reposByFullName.get(repoFullName.toLowerCase());
      if (!model || model.isDemo || model.snapshotAt != null) return;
      const treeSha = model.unexpandedTrees?.[dirPath];
      if (!treeSha) return;

      const dedupeKey = `${model.fullName.toLowerCase()}::${dirPath}`;
      if (hydratingSubtreesRef.current.has(dedupeKey)) return;
      hydratingSubtreesRef.current.add(dedupeKey);
      setHydratingSubtreeLabel(tr('Cargando subárbol {0}…', dirPath || model.fullName));

      try {
        const res = await fetchRepoSubtree(model.owner, model.name, dirPath, treeSha, {
          excludedDirs: model.excludedDirs,
          onProgress: (msg) => setHydratingSubtreeLabel(msg),
        });
        const stillIrreducible = res.truncated && Object.keys(res.unexpandedTrees).length === 0;
        mergeSubtreeIntoAtlasRepo(
          model,
          dirPath,
          res.entries,
          res.unexpandedTrees,
          getCachedBlobLines,
          stillIrreducible
        );
        // Keep rawTree snapshot in sync so excluding/restoring folders preserves hydrated subtrees
        const repoKey = model.fullName.toLowerCase();
        const existingRaw = rawTreesByRepoRef.current.get(repoKey);
        if (existingRaw) {
          const entryMap = new Map(existingRaw.entries.map((e) => [e.path, e]));
          for (const e of res.entries) entryMap.set(e.path, e);
          const nextRawUnexpanded: Record<string, string> = { ...(existingRaw.unexpandedTrees ?? {}) };
          delete nextRawUnexpanded[dirPath];
          for (const [k, v] of Object.entries(res.unexpandedTrees)) nextRawUnexpanded[k] = v;
          const remaining = Object.keys(nextRawUnexpanded);
          rawTreesByRepoRef.current.set(repoKey, {
            ...existingRaw,
            entries: Array.from(entryMap.values()),
            unexpandedTrees: remaining.length > 0 ? nextRawUnexpanded : undefined,
            truncated: stillIrreducible || remaining.length > 0,
          });
        }
        loaderRef.current?.enqueue(model, dirPath, true);
        setTopologyVersion((v) => v + 1);
        setRevisionTick((n) => n + 1);
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError') {
          setApiError({
            message:
              err instanceof GitHubApiError
                ? err.message
                : tr('No se pudo completar la carpeta "{0}".', dirPath || model.fullName),
            isRateLimit: err instanceof GitHubApiError && err.type === 'rate_limit',
            resetAt: err instanceof GitHubApiError ? err.resetAt : null,
          });
        }
      } finally {
        hydratingSubtreesRef.current.delete(dedupeKey);
        if (hydratingSubtreesRef.current.size === 0) {
          setHydratingSubtreeLabel(null);
        }
      }
    },
    [reposByFullName]
  );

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

  const hasRepos = repos.length > 0;
  const portfolioMerged = useMemo(
    () => mergeRepoLanguages(visibleRepos, metric),
    [visibleRepos, metric, revisions]
  );

  // Surface BOTH top metric types AND prominent non-text asset types (Imágenes, Modelos 3D, HDRI, Unreal…)
  // right in the bottom legend HUD even while in Líneas mode, with an expand toggle when > 10 types exist.
  const hudTypeStats = useMemo(() => {
    const all = portfolioMerged.stats;
    if (showAllLegendTypes || all.length <= 10) return all;

    const picked: typeof all = [];
    const seen = new Set<string>();
    const add = (item: (typeof all)[number]) => {
      if (!seen.has(item.language)) {
        seen.add(item.language);
        picked.push(item);
      }
    };

    if (languageFilter) {
      const active = all.find((s) => s.language === languageFilter);
      if (active) add(active);
    }

    for (const item of all.slice(0, 6)) add(item);
    // Include major asset categories (e.g. Imágenes, Modelos 3D, HDRI, Unreal) that have >= 1.5% of files
    const majorAssets = all
      .filter((s) => !seen.has(s.language) && s.percentage === 0 && (s.filePercentage >= 1.5 || s.bytes >= 512 * 1024))
      .sort((a, b) => b.files - a.files || b.bytes - a.bytes);
    for (const item of majorAssets.slice(0, 4)) {
      if (picked.length >= 10) break;
      add(item);
    }
    for (const item of all) {
      if (picked.length >= 10) break;
      add(item);
    }
    return picked;
  }, [portfolioMerged.stats, showAllLegendTypes, languageFilter]);

  const sphereCount = useMemo(
    () => graph.nodes.filter((n) => n.kind === 'repo' || n.kind === 'dir').length,
    [graph.nodes]
  );
  const fileNodeCount = useMemo(
    () => graph.nodes.filter((n) => n.kind === 'file').length,
    [graph.nodes]
  );
  const { clusterCount, clusterHiddenTotal } = useMemo(() => {
    let count = 0;
    let hidden = 0;
    for (const n of graph.nodes) {
      if (n.kind === 'cluster') {
        count += 1;
        hidden += n.clusterCount ?? 0;
      }
    }
    return { clusterCount: count, clusterHiddenTotal: hidden };
  }, [graph.nodes]);

  // Auto-clear collapsed packs filter cleanly once the user expands the last remaining pack
  useEffect(() => {
    if (clustersOnlyFilter && clusterCount === 0) {
      setClustersOnlyFilter(false);
    }
  }, [clustersOnlyFilter, clusterCount]);

  const handleToggleClustersFilter = useCallback(() => {
    setClustersOnlyFilter((prev) => {
      const next = !prev;
      if (next) {
        setLanguageFilter(null);
        setDepthFilter(null);
      }
      return next;
    });
  }, []);
  const totalVisibleBytes = useMemo(
    () => visibleRepos.reduce((s, r) => s + (r.dirs.get('')?.size ?? 0), 0),
    [visibleRepos]
  );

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

  const multiRepoLoaderSection = (
    <section
      className={
        hasRepos
          ? 'border-t border-zinc-800/80 bg-[#0d0d13] p-3.5'
          : 'rounded-2xl border border-zinc-800/90 bg-[#111114] p-4 sm:p-5'
      }
    >
      {hasRepos && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="font-semibold text-zinc-100">{tr('Añadir o cambiar repositorios')}</span>
            <button
              type="button"
              onClick={handleLoadDemoFamily}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-300 hover:text-indigo-200"
            >
              <Sparkles className="h-3 w-3" />
              {tr('Cargar demo (5 repos storytold)')}
            </button>
            {importableRepoNames.length > 0 && (
              <button
                type="button"
                onClick={() => void loadRepositories(importableRepoNames, { replace: false })}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-300 hover:text-sky-200"
              >
                <Import className="h-3 w-3" />
                {tr('Traer')} {importableRepoNames.length}{' '}
                {importableRepoNames.length === 1 ? tr('repo abierto') : tr('repos abiertos')}
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setAddPanelOpen(false)}
            aria-label={tr('Cerrar selector de repositorios')}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 px-2 py-1 text-[11px] text-zinc-400 hover:border-zinc-700 hover:text-white"
          >
            <X className="h-3 w-3" />
            {tr('Cerrar')}
          </button>
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Add individual repository (accumulates cleanly!) */}
            <form
              onSubmit={handleAddSingleSubmit}
              className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3.5"
            >
              <label
                htmlFor="atlas-repo-input"
                className="mb-2 block text-xs font-medium text-zinc-300"
              >
                {tr('Añadir repositorio al espacio (puedes meter varios)')}
              </label>
              <div className="flex gap-2">
                <input
                  id="atlas-repo-input"
                  type="text"
                  value={repoInput}
                  onChange={(e) => {
                    setRepoInput(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder={tr('owner/repo o URL de GitHub…')}
                  className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={loadingRepo}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-500 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-indigo-400 disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {tr('Añadir')}
                </button>
              </div>
              <div className="mt-2.5">
                <label
                  htmlFor="atlas-exclude-input"
                  className="mb-1 flex items-center gap-1.5 text-[11px] text-zinc-400"
                >
                  <EyeOff className="h-3 w-3 text-rose-400" />
                  {tr('Omitir carpetas al cargar')} <span className="text-zinc-500">{tr('(opcional)')}</span>
                </label>
                <input
                  id="atlas-exclude-input"
                  type="text"
                  value={excludeInput}
                  onChange={(e) => setExcludeInput(e.target.value)}
                  placeholder={tr('ej. lean, vendor, dist (separadas por coma)')}
                  className="w-full rounded-lg border border-zinc-800/90 bg-zinc-900/90 px-2.5 py-1.5 font-mono text-[11px] text-zinc-100 placeholder-zinc-500 focus:border-rose-400/60 focus:outline-none"
                />
                <p className="mt-1 text-[10px] text-zinc-500">
                  {tr('Ideal para repos gigantes: las carpetas indicadas ni se descargan ni se cuentan. También puedes omitir cualquier carpeta luego desde el mapa o el Inspector.')}
                </p>
              </div>
            </form>

            {/* Load multiple repos from any Organization / User via Checkbox Picker */}
            <form
              onSubmit={handleSearchOrg}
              className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3.5"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <label
                  htmlFor="atlas-org-input"
                  className="text-xs font-medium text-zinc-300"
                >
                  {tr('Elegir varios repos de una organización o usuario')}
                </label>
                {!hasToken && (
                  <button
                    type="button"
                    onClick={onOpenTokenModal}
                    className="inline-flex items-center gap-1 text-[11px] text-amber-400 hover:underline"
                  >
                    <KeyRound className="h-3 w-3" />
                    {tr('Token recomendado')}
                  </button>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  id="atlas-org-input"
                  type="text"
                  value={orgInput}
                  onChange={(e) => {
                    setOrgInput(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder={tr('Ej. storytold, vercel, tailwindlabs…')}
                  className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={orgPickerLoading}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3.5 py-2 text-xs font-medium text-indigo-200 transition-colors hover:bg-indigo-500/25 disabled:opacity-50"
                >
                  {orgPickerLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Building2 className="h-3.5 w-3.5" />
                  )}
                  {tr('Elegir repos')}
                </button>
              </div>
            </form>
          </div>

          {/* Saved Watchlists Quick Loaders */}
          {watchlists.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-zinc-800/70 pt-3 text-[11px]">
              <span className="inline-flex items-center gap-1 text-zinc-500">
                <Bookmark className="h-3 w-3" />
                {tr('Tus listas:')}
              </span>
              {watchlists.map((wl) => (
                <button
                  key={wl.id}
                  type="button"
                  disabled={loadingRepo}
                  onClick={() => void loadRepositories(wl.repos, { replace: false })}
                  className="rounded-lg border border-zinc-800 bg-zinc-950/70 px-2.5 py-1 text-zinc-300 transition-colors hover:border-indigo-500/40 hover:text-indigo-200 disabled:opacity-50"
                >
                  {wl.name}{' '}
                  <span className="font-mono text-[10px] text-zinc-500">({wl.repos.length})</span>
                </button>
              ))}
            </div>
          )}

          {formError && <p className="mt-2.5 text-xs text-rose-400">{tr(formError)}</p>}

          {/* Collapsible Org Multi-Repo Checkbox Selector */}
          {orgPickerOpen && (
            <div className="mt-4 rounded-xl border border-indigo-500/30 bg-zinc-950/80 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-zinc-100">
                  {orgPickerLoading
                    ? tr('Listando repositorios…')
                    : tr('Repositorios de @{0} ({1})', orgPickerLogin ?? '', filteredOrgRepos.length)}
                </div>
                <button
                  type="button"
                  onClick={() => setOrgPickerOpen(false)}
                  className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-zinc-200"
                >
                  {tr('Cerrar')}
                  <ChevronUp className="h-3.5 w-3.5" />
                </button>
              </div>

              {orgPickerLoading ? (
                <div className="flex h-28 items-center justify-center gap-2 text-xs text-indigo-300">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {tr('Consultando repositorios públicos…')}
                </div>
              ) : (
                <>
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={orgFilter}
                        onChange={(e) => setOrgFilter(e.target.value)}
                        placeholder={tr('Filtrar por nombre o lenguaje…')}
                        className="w-44 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                      />
                      <select
                        value={orgSort}
                        onChange={(e) => setOrgSort(e.target.value as 'pushed' | 'stars' | 'name')}
                        className="rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-200"
                      >
                        <option value="pushed">{tr('Último push')}</option>
                        <option value="stars">{tr('Más estrellas')}</option>
                        <option value="name">A–Z</option>
                      </select>
                      <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-zinc-300">
                        <input
                          type="checkbox"
                          checked={orgHideForks}
                          onChange={(e) => setOrgHideForks(e.target.checked)}
                          className="accent-indigo-500"
                        />
                        {tr('Sin forks')}
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-zinc-300">
                        <input
                          type="checkbox"
                          checked={orgHideArchived}
                          onChange={(e) => setOrgHideArchived(e.target.checked)}
                          className="accent-indigo-500"
                        />
                        {tr('Sin archivados')}
                      </label>
                    </div>

                    <div className="flex items-center gap-1.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() =>
                          setOrgSelected(
                            new Set(filteredOrgRepos.slice(0, 5).map((r) => r.fullName.toLowerCase()))
                          )
                        }
                        className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-zinc-300 hover:border-indigo-500/40"
                      >
                        Top 5
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setOrgSelected(
                            new Set(filteredOrgRepos.slice(0, 8).map((r) => r.fullName.toLowerCase()))
                          )
                        }
                        className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-zinc-300 hover:border-indigo-500/40"
                      >
                        Top 8
                      </button>
                      <button
                        type="button"
                        onClick={() => setOrgSelected(new Set())}
                        className="rounded border border-zinc-800 px-2 py-0.5 text-zinc-400 hover:text-rose-300"
                      >
                        {tr('Limpiar')}
                      </button>
                    </div>
                  </div>

                  <div className="mt-2.5 grid max-h-[210px] grid-cols-1 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
                    {filteredOrgRepos.map((repo) => {
                      const key = repo.fullName.toLowerCase();
                      const checked = orgSelected.has(key);
                      return (
                        <button
                          key={repo.fullName}
                          type="button"
                          onClick={() =>
                            setOrgSelected((prev) => {
                              const next = new Set(prev);
                              if (next.has(key)) next.delete(key);
                              else if (next.size < MAX_MULTI_REPOS) next.add(key);
                              return next;
                            })
                          }
                          aria-pressed={checked}
                          className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors ${
                            checked
                              ? 'border-indigo-500/60 bg-indigo-500/15 text-white'
                              : 'border-zinc-800/80 bg-zinc-900/60 text-zinc-300 hover:border-zinc-700'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border ${
                                checked
                                  ? 'border-indigo-400 bg-indigo-500 text-white'
                                  : 'border-zinc-700 bg-zinc-950'
                              }`}
                            >
                              {checked && <Check className="h-2.5 w-2.5" />}
                            </span>
                            <span className="truncate font-mono text-[11px]">{repo.name}</span>
                          </div>
                          <span className="shrink-0 font-mono text-[10px] text-zinc-500">
                            {repo.language ?? ''} · {formatCompactNumber(repo.stars)}★
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/70 pt-2.5">
                    <span className="text-[11px] text-zinc-400">
                      <strong className="font-mono text-zinc-100">{orgSelected.size}</strong> {tr('seleccionados (máx.')} {MAX_MULTI_REPOS} {tr('a la vez)')}
                    </span>
                    <button
                      type="button"
                      disabled={orgSelected.size === 0 || loadingRepo}
                      onClick={handleLoadOrgSelected}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-40"
                    >
                      {tr('Cargar seleccionados (')}{orgSelected.size})
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </section>
  );

  // Empty Landing State: centered balanced view matching the rest of RepoPulse
  if (!hasRepos) {
    return (
      <div className="mx-auto max-w-[1160px] space-y-5 py-2.5">
        <QueryPanel
          mode="atlas"
          demoLabel={tr('Probar demo (5 repos storytold)')}
          onDemo={handleLoadDemoFamily}
          result={null}
          title={tr('Tamaño de repositorios')}
          editLabel={tr('Añadir o cambiar repos')}
          actions={
            importableRepoNames.length > 0 ? (
              <button
                type="button"
                onClick={() => void loadRepositories(importableRepoNames, { replace: false })}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-300 hover:text-sky-200"
              >
                <Import className="h-3.5 w-3.5" />
                {tr('Traer')} {importableRepoNames.length}{' '}
                {importableRepoNames.length === 1 ? tr('repo abierto') : tr('repos abiertos')}
              </button>
            ) : undefined
          }
        >
          {multiRepoLoaderSection}
        </QueryPanel>

        {loadingRepo && loadingLabel && (
          <div className="flex items-center gap-2.5 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-4 py-2.5 text-xs text-indigo-200">
            <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
            <span>{loadingLabel}</span>
          </div>
        )}

        {apiError && (
          <RateLimitBanner
            message={apiError.message}
            isRateLimit={apiError.isRateLimit}
            resetAt={apiError.resetAt}
            onOpenTokenModal={onOpenTokenModal}
            onLoadDemo={handleLoadDemoFamily}
          />
        )}

        {!loadingRepo && <DemoSpotlight mode="atlas" onOpen={handleLoadDemoFamily} />}
      </div>
    );
  }

  const walkImmersive = dimension === 'walk' && isFullscreen;

  // Active Edge-to-Edge Studio Cockpit (uses nearly 100% of screen width & height + real Fullscreen!)
  return (
    <div
      ref={atlasStageRef}
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 flex h-screen w-screen flex-col overflow-hidden bg-[#08080d]'
          : 'flex h-[calc(100dvh-100px)] max-sm:h-[calc(100dvh-148px)] min-h-[620px] w-full flex-col overflow-hidden rounded-2xl border border-zinc-800/90 bg-[#0b0b10] shadow-2xl'
      }
    >
      {/* Unified Compact Top Studio Header (hidden completely in immersive Walk fullscreen) */}
      {!walkImmersive && (
      <div className="max-h-[55%] shrink-0 overflow-y-auto border-b border-zinc-800/80 bg-[#101016]">
        {/* Row 1: Loaded Repo Chips + Exact Counting Status + Add/Clear */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/60 px-3 py-1.5">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto sm:basis-72 sm:flex-wrap">
            {repos.every((r) => r.isDemo) && (
              <span className="inline-flex items-center gap-1 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[10px] font-medium text-indigo-300">
                <Sparkles className="h-3 w-3" />
                Demo
              </span>
            )}

            {repos.map((repo) => {
              const key = repo.fullName.toLowerCase();
              const isVisible = visibleRepoKeys.has(key);
              const root = (historical ? reposByFullName.get(key) : repo)?.dirs.get('');
              const isExact = (root?.pending ?? 0) === 0;
              return (
                <div
                  key={repo.fullName}
                  className={`inline-flex shrink-0 items-center rounded-lg border text-[11px] transition-colors ${
                    isVisible
                      ? 'border-zinc-700/90 bg-zinc-950/90 text-zinc-100'
                      : 'border-zinc-800/70 bg-zinc-950/40 text-zinc-500 opacity-55'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggleRepoVisibility(repo.fullName)}
                    onDoubleClick={() => soloRepo(repo.fullName)}
                    title={tr('Clic: ocultar/mostrar · Doble clic: aislar')}
                    aria-pressed={isVisible}
                    className="inline-flex items-center gap-1.5 px-2 py-1"
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{
                        backgroundColor: '#818cf8',
                        opacity: isVisible ? 1 : 0.35,
                      }}
                    />
                    <span className={`font-mono font-semibold ${!isVisible ? 'line-through' : ''}`}>
                      {repo.name}
                    </span>
                    {root && (
                      <span
                        title={formatDirLinesLabel(root, metric)}
                        className="font-mono text-[10px] tabular-nums text-zinc-400"
                      >
                        {metric === 'bytes'
                          ? formatBytes(root.size)
                          : `${formatExactInt(metric === 'nonBlank' ? root.nonBlank : root.lines)}${root.pending > 0 ? '+' : ''}`}
                      </span>
                    )}
                    {historical ? (
                      !root && isVisible && <span className="text-[10px] text-zinc-500">{tr('Sin versión')}</span>
                    ) : isExact ? (
                      <CheckCircle2
                        className="h-3 w-3 text-emerald-400"
                        aria-label={tr('100% exacto')}
                      />
                    ) : (
                      <Loader2
                        className="h-3 w-3 animate-spin text-amber-300"
                        aria-label={tr('Contando líneas exactas')}
                      />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenRadiography(repo.fullName, repo.isDemo)}
                    title={tr('Abrir Radiografía de {0}', repo.fullName)}
                    aria-label={tr('Abrir Radiografía de {0}', repo.fullName)}
                    className="border-l border-zinc-800 px-1 py-1 text-zinc-500 hover:text-indigo-300"
                  >
                    <ArrowUpRight className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeRepo(repo.fullName)}
                    title={tr('Quitar {0}', repo.fullName)}
                    aria-label={tr('Quitar {0}', repo.fullName)}
                    className="border-l border-zinc-800 px-1 py-1 text-zinc-500 hover:text-rose-400"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              );
            })}

            {selectedRepos.length < repos.length && (
              <button
                type="button"
                onClick={() => {
                  setVisibleRepoKeys(new Set(repos.map((r) => r.fullName.toLowerCase())));
                  setFitSignal((n) => n + 1);
                }}
                className="rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-2 py-1 text-[10px] font-medium text-indigo-200 hover:bg-indigo-500/25"
              >
                {tr('Ver todos (')}{repos.length})
              </button>
            )}
          </div>

          <div className="flex max-w-full shrink-0 flex-wrap items-center gap-1.5">
            {/* Compact live exact LOC progress & cache controls */}
            {!historical && !repos.every((r) => r.isDemo) && (
              <div className="flex items-center gap-1.5 text-[11px]">
                {globalProgress.pendingFiles === 0 ? (
                  <span className="hidden items-center gap-1 font-medium text-emerald-300 xl:inline-flex">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {tr('100% exacto')}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-amber-200">
                    {!loaderStatus.paused && !loaderStatus.rateLimited ? (
                      <span className="relative flex h-2 w-2 items-center justify-center">
                        <span className="rp-radar-ping absolute inline-flex h-full w-full rounded-full bg-indigo-400" />
                        <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-indigo-400" />
                      </span>
                    ) : (
                      <AlertTriangle className="h-3 w-3 text-amber-400" />
                    )}
                    <span className="font-mono text-[10px]">
                      {formatExactInt(globalProgress.doneFiles)}/{formatExactInt(globalProgress.totalFiles)} ({globalProgress.pct}%)
                    </span>
                  </span>
                )}

                {history.lens !== 'size' ? null : loaderStatus.transport === 'raw_cdn' ? (
                  <span
                    title={tr('Lectura exacta vía raw.githubusercontent.com fijada al commit del árbol (Archivos sin cuota)')}
                    className="hidden items-center gap-0.5 font-mono text-[10px] text-emerald-400/90 xl:inline-flex"
                  >
                    <Zap className="h-3 w-3" />
                    {tr('Archivos sin cuota')}
                  </span>
                ) : loaderStatus.transport === 'graphql' ? (
                  <span
                    title={tr('Lectura exacta en lotes GraphQL serializados (~40 blobs por punto)')}
                    className="hidden items-center gap-0.5 font-mono text-[10px] text-emerald-400/80 xl:inline-flex"
                  >
                    <Zap className="h-3 w-3" />
                    GQL
                  </span>
                ) : null}

                {globalProgress.pendingFiles > 0 && (
                  !hasToken && loaderStatus.unauthBudgetLeft <= 0 ? (
                    <>
                      <button
                        type="button"
                        onClick={() => loaderRef.current?.grantExtraUnauthBudget(20)}
                        className="rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-[10px] font-medium text-amber-200 hover:bg-amber-500/25"
                      >
                        {tr('+20 archivos')}
                      </button>
                      <button
                        type="button"
                        onClick={onOpenTokenModal}
                        className="inline-flex items-center gap-1 rounded-md bg-indigo-500 px-2 py-1 text-[10px] font-medium text-white hover:bg-indigo-400"
                      >
                        <KeyRound className="h-3 w-3" />
                        Token
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        loaderRef.current?.setPaused(
                          !(loaderStatus.paused || loaderStatus.rateLimited)
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-[10px] text-zinc-200 hover:border-indigo-500/40"
                    >
                      {loaderStatus.paused || loaderStatus.rateLimited ? (
                        <Play className="h-3 w-3" />
                      ) : (
                        <Pause className="h-3 w-3" />
                      )}
                      {loaderStatus.paused || loaderStatus.rateLimited ? tr('Reanudar') : tr('Pausar')}
                    </button>
                  )
                )}

                <button
                  type="button"
                  onClick={handleClearLocCache}
                  title={tr('Vacía los conteos exactos guardados por SHA en este navegador')}
                  className="rounded-md border border-zinc-800 bg-zinc-950/70 px-2 py-1 text-[10px] text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                >
                  {tr('Caché (')}{formatExactInt(locCacheCount)})
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setAddPanelOpen((v) => !v)}
              aria-expanded={addPanelOpen}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                addPanelOpen
                  ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200'
                  : 'border-zinc-700/80 bg-zinc-900 text-zinc-200 hover:border-indigo-500/40 hover:text-white'
              }`}
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="sr-only sm:not-sr-only">{tr('Añadir repos')}</span>
            </button>
            <button
              type="button"
              onClick={clearAllRepos}
              aria-label={tr('Vaciar espacio')} title={tr('Vaciar espacio y volver al inicio')}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 px-2 py-1 text-[11px] text-zinc-400 transition-colors hover:border-rose-500/35 hover:text-rose-300"
            >
              <Trash2 className="h-3 w-3" />
              <span className="hidden sm:inline">{tr('Vaciar')}</span>
            </button>
          </div>
        </div>

        {/* Row 2: Main Interactive Controls + Real Fullscreen + Collapsible Inspector Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
          <div className="flex flex-wrap items-center gap-1.5 max-sm:w-full max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:[&>*]:shrink-0">
            {/* 2D vs 3D WebGL Switcher with sliding pill */}
            <div
              ref={dimSlider.containerRef}
              className="relative inline-flex items-center rounded-lg border border-zinc-800 bg-zinc-950/90 p-0.5 text-[11px]"
            >
              <span
                aria-hidden="true"
                className="rp-slide-pill bg-indigo-500 shadow-sm"
                style={dimSlider.indicatorStyle}
              />
              <button
                type="button"
                data-slide-key="2d"
                onClick={() => { setFocusRequest(null); setDimension('2d'); }}
                aria-pressed={dimension === '2d'}
                className={`relative z-10 inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-semibold transition-colors ${
                  dimension === '2d'
                    ? 'text-white'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Circle className="h-3 w-3" />
                2D
              </button>
              <button
                type="button"
                data-slide-key="3d"
                onClick={() => { setFocusRequest(null); setDimension('3d'); }}
                aria-pressed={dimension === '3d'}
                className={`relative z-10 inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-semibold transition-colors ${
                  dimension === '3d'
                    ? 'text-white'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Box className="h-3 w-3" />
                3D
              </button>
              <button
                type="button"
                data-slide-key="walk"
                onClick={handleEnterWalkMode}
                aria-pressed={dimension === 'walk'}
                title={tr('Recorrer el repositorio en primera persona por habitaciones, cuadros de imágenes y monolitos de código')}
                className={`relative z-10 inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-semibold transition-colors ${
                  dimension === 'walk'
                    ? 'text-white'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Footprints className="h-3 w-3" />
                {tr('Recorrer')}
              </button>
            </div>

            {/* Exact Metric Selector (Lines | Non-Blank | Real Bytes) with sliding pill */}
            <div
              ref={metricSlider.containerRef}
              className="relative inline-flex items-center rounded-lg border border-zinc-800 bg-zinc-950/80 p-0.5 text-[11px]"
            >
              <span
                aria-hidden="true"
                className="rp-slide-pill bg-zinc-800"
                style={metricSlider.indicatorStyle}
              />
              {([
                ['lines', tr('Líneas')],
                ['nonBlank', tr('Sin vacías')],
                ['bytes', 'Bytes'],
                ['files', tr('Archivos')],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  data-slide-key={key}
                  onClick={() => setMetric(key)}
                  disabled={historical && key !== 'bytes'}
                  title={
                    historical
                      ? tr('La evolución muestra el tamaño de cada versión en bytes')
                      : key === 'files'
                        ? tr('Porcentaje y tamaño por número total de archivos (incluye imágenes, 3D, HDRI, código…)')
                        : undefined
                  }
                  className={`relative z-10 rounded-md px-2 py-1 font-medium transition-colors disabled:opacity-40 ${
                    metric === key
                      ? 'text-zinc-100'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {dimension !== 'walk' && (
              <>
                <button
                  type="button"
                  onClick={handleToggleLayoutMode}
                  aria-pressed={layoutMode === 'grid'}
                  title={
                    layoutMode === 'grid'
                      ? tr('Volver al mapa flotante interactivo (constelación)')
                      : tr('Ordenar carpetas (bolas) y archivos (cuadrados) en cuadrícula de mayor a menor')
                  }
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                    layoutMode === 'grid'
                      ? 'border-sky-400/55 bg-sky-500/20 text-sky-100'
                      : 'border-zinc-800 bg-zinc-950/70 text-zinc-300 hover:border-sky-400/40 hover:text-sky-200'
                  }`}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                  {tr('Ordenar por tamaño')}
                </button>

                <button
                  type="button"
                  onClick={handleExpandOneLevel}
                  title={tr('Desplegar un nivel de subcarpetas en todos los repos visibles')}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950/70 px-2 py-1 text-[11px] font-medium text-zinc-300 hover:border-indigo-500/40 hover:text-indigo-200"
                >
                  <UnfoldVertical className="h-3.5 w-3.5" />
                  {tr('Desplegar')}
                </button>

                {expandedKeys.size > 0 && (
                  <button
                    type="button"
                    onClick={handleCollapseAll}
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950/70 px-2 py-1 text-[11px] font-medium text-zinc-300 hover:border-zinc-700 hover:text-white"
                  >
                    <FoldVertical className="h-3.5 w-3.5" />
                    {tr('Colapsar')}
                  </button>
                )}

                {(clusterCount > 0 || clustersOnlyFilter) && (
                  <button
                    type="button"
                    onClick={handleToggleClustersFilter}
                    aria-pressed={clustersOnlyFilter}
                    title={
                      clustersOnlyFilter
                        ? tr('Mostrando solo las cajitas de packs sin desplegar (+N). Pulsa para volver a ver todo')
                        : tr('Filtrar y resaltar {0} {1} (+{2} archivos ocultos) para abrirlos manualmente', clusterCount, clusterCount === 1 ? tr('pack sin desplegar') : tr('packs sin desplegar'), formatExactInt(clusterHiddenTotal))
                    }
                    className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                      clustersOnlyFilter
                        ? 'border-amber-400/60 bg-amber-500/20 text-amber-100'
                        : 'border-amber-500/35 bg-amber-500/10 text-amber-200 hover:border-amber-400/55 hover:bg-amber-500/15'
                    }`}
                  >
                    <Package className="h-3.5 w-3.5" />
                    {tr('Packs +N (')}{clusterCount})
                  </button>
                )}

                {pinnedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setUnpinSignal((n) => n + 1)}
                    title={tr('Soltar las bolas que has movido manualmente para que vuelvan a ordenarse solas')}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25"
                  >
                    <PinOff className="h-3 w-3" />
                    {tr('Soltar fijos (')}{pinnedCount})
                  </button>
                )}

                {layoutMode === 'graph' && (
                  <button
                    type="button"
                    onClick={() => setGravityEnabled((v) => !v)}
                    aria-pressed={gravityEnabled}
                    title={
                      gravityEnabled
                        ? tr('Gravedad central activa: atrae suavemente las bolas hacia el origen. Pulsa para dejarlas flotar libres')
                        : tr('Gravedad desactivada: las bolas flotan libres donde se despliegan sin volver al centro')
                    }
                    className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                      gravityEnabled
                        ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200'
                        : 'border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:border-indigo-500/35 hover:text-zinc-200'
                    }`}
                  >
                    <Magnet className="h-3 w-3" />
                    {tr('Gravedad')}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setShowLabels((v) => !v)}
                  aria-pressed={showLabels}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                    showLabels
                      ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200'
                      : 'border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Tag className="h-3 w-3" />
                  {tr('Etiquetas')}
                </button>

                {dimension === '3d' && (
                  <button
                    type="button"
                    onClick={() => setAutoRotate3D((v) => !v)}
                    aria-pressed={autoRotate3D}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                      autoRotate3D
                        ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
                        : 'border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <RotateCw className="h-3 w-3" />
                    {tr('Auto-rotar')}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setFitSignal((n) => n + 1)}
                  title={tr('Centrar y encuadrar todos los nodos en el lienzo')}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950/70 px-2 py-1 text-[11px] font-medium text-zinc-300 hover:border-zinc-700 hover:text-white"
                >
                  <Focus className="h-3 w-3" />
                  {tr('Encuadrar')}
                </button>

                <button
                  type="button"
                  onClick={() => (activeTourStop ? stopTour() : handleStartTour())}
                  aria-pressed={Boolean(activeTourStop)}
                  title={tr('Tour guiado automático por los módulos más grandes o archivos más calientes')}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                    activeTourStop
                      ? 'border-violet-400/50 bg-violet-500/20 text-violet-200'
                      : 'border-zinc-800 bg-zinc-950/70 text-zinc-300 hover:border-violet-400/40 hover:text-violet-200'
                  }`}
                >
                  <Compass className="h-3 w-3" />
                  Tour
                </button>

                <button
                  type="button"
                  onClick={handleToggleXray}
                  aria-pressed={xrayMode}
                  title={tr('Modo Rayos X: aísla el lenguaje seleccionado atenuando el resto del árbol')}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                    xrayMode
                      ? 'border-cyan-400/50 bg-cyan-500/20 text-cyan-200'
                      : 'border-zinc-800 bg-zinc-950/70 text-zinc-300 hover:border-cyan-400/40 hover:text-cyan-200'
                  }`}
                >
                  <ScanEye className="h-3 w-3" />
                  {tr('Rayos X')}
                </button>
              </>
            )}

            {onOpenShareCard && (
              <button
                type="button"
                onClick={() => onOpenShareCard(visibleRepos, portfolioMerged, metric)}
                title={tr('Generar tarjeta visual 3D en PNG para compartir')}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950/70 px-2 py-1 text-[11px] font-medium text-zinc-300 hover:border-indigo-400/40 hover:text-indigo-200"
              >
                <ImageDown className="h-3 w-3" />
                <span className="hidden xl:inline">{tr('Tarjeta PNG')}</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {/* Quick node search */}
            <div className="relative w-[135px] sm:w-[155px] xl:w-[195px]">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder={tr('Buscar…')}
                aria-label={tr('Buscar carpeta o archivo en el mapa')}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 py-1 pl-7 pr-6 text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label={tr('Limpiar búsqueda')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setInspectorOpen((v) => !v)}
              aria-pressed={inspectorOpen}
              title={inspectorOpen ? tr('Ocultar panel Inspector (más espacio para el mapa)') : tr('Mostrar panel Inspector')}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                inspectorOpen
                  ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200'
                  : 'border-zinc-800 bg-zinc-950/70 text-zinc-300 hover:border-zinc-700 hover:text-white'
              }`}
            >
              {inspectorOpen ? (
                <PanelRightClose className="h-3.5 w-3.5" />
              ) : (
                <PanelRightOpen className="h-3.5 w-3.5" />
              )}
              <span className="hidden md:inline">Inspector</span>
            </button>

            <button
              type="button"
              onClick={toggleFullscreen}
              aria-pressed={isFullscreen}
              title={isFullscreen ? tr('Salir de pantalla completa (Esc)') : tr('Pantalla completa')}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                isFullscreen
                  ? 'border-indigo-500/50 bg-indigo-500 text-white'
                  : 'border-zinc-800 bg-zinc-950/70 text-zinc-300 hover:border-indigo-500/40 hover:text-white'
              }`}
            >
              {isFullscreen ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
              <span className="hidden xl:inline">
                {isFullscreen ? tr('Salir') : tr('Pantalla completa')}
              </span>
            </button>
          </div>
        </div>

        <AtlasHistoryBar state={history} />

        {/* Contextual Selected-Branch Controls (expand/collapse strictly inside selected folder, or omit it) */}
        {dimension !== 'walk' &&
          selectedNode &&
          selectedNode.kind === 'dir' &&
          selectedDirRepo &&
          selectedBranchState && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/70 bg-[#10101a] px-3 py-1.5 text-[11px]">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                {tr('Rama:')}
              </span>
              <span
                className="inline-flex min-w-0 items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold text-zinc-100"
                style={{
                  borderColor: `${selectedNode.color}55`,
                  backgroundColor: `${selectedNode.color}18`,
                }}
              >
                <Folder className="h-3 w-3 shrink-0" style={{ color: selectedNode.color }} />
                <span className="truncate max-w-[220px] sm:max-w-[360px]">
                  {selectedNode.path}
                </span>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {selectedBranchState.canExpandMore && (
                <button
                  type="button"
                  onClick={() =>
                    handleExpandBranchOneLevel(selectedNode.repoFullName, selectedNode.path)
                  }
                  title={tr('Desplegar +1 nivel solo dentro de "{0}" sin tocar el resto del repo ({1}{2} subcarpetas disponibles)', selectedNode.path, selectedBranchState.remainingDirsCount, selectedBranchState.hasMoreThanCap ? '+' : '')}
                  className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/45 bg-indigo-500/15 px-2 py-0.5 text-[11px] font-medium text-indigo-100 transition-colors hover:bg-indigo-500/25"
                >
                  <UnfoldVertical className="h-3 w-3" />
                  {selectedBranchState.isExpanded ? tr('Desplegar +1') : tr('Desplegar')}
                </button>
              )}
              {selectedBranchState.remainingDirsCount > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    handleExpandBranchAll(selectedNode.repoFullName, selectedNode.path)
                  }
                  title={tr('Desplegar toda la ramificación dentro de "{0}" sin abrir carpetas hermanas', selectedNode.path)}
                  className="inline-flex items-center gap-1 rounded-lg border border-violet-500/45 bg-violet-500/15 px-2 py-0.5 text-[11px] font-medium text-violet-100 transition-colors hover:bg-violet-500/25"
                >
                  <ChevronsDown className="h-3 w-3" />
                  {tr('Toda la rama')}
                </button>
              )}
              {selectedBranchState.isExpanded && (
                <button
                  type="button"
                  onClick={() =>
                    handleCollapseBranch(selectedNode.repoFullName, selectedNode.path)
                  }
                  title={tr('Colapsar "{0}" y todas sus subcarpetas', selectedNode.path)}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[11px] font-medium text-zinc-200 transition-colors hover:border-zinc-600 hover:text-white"
                >
                  <FoldVertical className="h-3 w-3" />
                  {tr('Colapsar rama')}
                </button>
              )}
              {!historical && (
                <button
                  type="button"
                  onClick={() =>
                    handleExcludeFolder(selectedNode.repoFullName, selectedNode.path)
                  }
                  title={tr('Omitir "{0}" y todos sus archivos y subcarpetas del análisis', selectedNode.path)}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2 py-0.5 text-[11px] font-medium text-rose-200 transition-colors hover:border-rose-400/60 hover:bg-rose-500/20"
                >
                  <EyeOff className="h-3 w-3" />
                  {tr('Omitir carpeta')}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Inline notices (loading, subtree hydration, omitted folders, rate-limit, truncated, cache cleared) */}
        {(loadingRepo ||
          hydratingSubtreeLabel ||
          apiError ||
          cacheNotice ||
          loaderStatus.rateLimited ||
          globalProgress.truncatedRepos.length > 0 ||
          (!historical && visibleRepos.some((r) => r.excludedDirs && r.excludedDirs.length > 0))) && (
          <div className="space-y-1.5 border-t border-zinc-800/70 bg-[#0d0d14] px-3 py-2 text-[11px]">
            {loadingRepo && loadingLabel && (
              <div className="flex items-center gap-2 text-indigo-200">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" />
                <span>{loadingLabel}</span>
              </div>
            )}
            {!loadingRepo && hydratingSubtreeLabel && (
              <div className="flex items-center gap-2 text-sky-200">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
                <span>{hydratingSubtreeLabel}</span>
              </div>
            )}
            {apiError && (
              <RateLimitBanner
                message={apiError.message}
                isRateLimit={apiError.isRateLimit}
                resetAt={apiError.resetAt}
                onOpenTokenModal={onOpenTokenModal}
                onLoadDemo={handleLoadDemoFamily}
              />
            )}
            {cacheNotice && <p className="text-emerald-300">{cacheNotice}</p>}
            {loaderStatus.rateLimited && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-amber-200">
                <span>
                  {tr('⚠ Límite de la API alcanzado: los totales de líneas aún están incompletos (bytes sí es 100% exacto).')}
                </span>
                {!hasToken && (
                  <button
                    type="button"
                    onClick={onOpenTokenModal}
                    className="rounded-md bg-indigo-500 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-indigo-400"
                  >
                    {tr('Conectar Token')}
                  </button>
                )}
              </div>
            )}
            {!historical && visibleRepos.some((r) => r.excludedDirs && r.excludedDirs.length > 0) && (
              <div className="flex flex-wrap items-center gap-1.5 text-rose-200">
                <span className="inline-flex items-center gap-1 font-medium text-rose-300">
                  <EyeOff className="h-3 w-3" />
                  {tr('Carpetas omitidas:')}
                </span>
                {visibleRepos.flatMap((r) =>
                  (r.excludedDirs ?? []).map((pat) => (
                    <span
                      key={`${r.fullName}::${pat}`}
                      className="inline-flex items-center gap-1 rounded-md border border-rose-500/35 bg-rose-500/10 px-1.5 py-0.5 font-mono text-[10px] text-rose-100"
                    >
                      {visibleRepos.length > 1 && (
                        <span className="text-rose-300/80">{r.name}:</span>
                      )}
                      {pat}
                      <button
                        type="button"
                        onClick={() => handleRestoreExcludedFolder(r.fullName, pat)}
                        title={tr('Volver a incluir "{0}" en {1}', pat, r.fullName)}
                        aria-label={tr('Restaurar {0} en {1}', pat, r.fullName)}
                        className="rounded text-rose-300 hover:bg-rose-500/25 hover:text-white"
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </span>
                  ))
                )}
                {visibleRepos.reduce((sum, r) => sum + (r.excludedDirs?.length ?? 0), 0) > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      for (const r of visibleRepos) {
                        if (r.excludedDirs?.length) {
                          handleRestoreExcludedFolder(r.fullName, null);
                        }
                      }
                    }}
                    className="inline-flex items-center gap-1 text-[10px] text-rose-300 hover:text-white hover:underline"
                  >
                    <RotateCcw className="h-2.5 w-2.5" />
                    {tr('Restaurar todas')}
                  </button>
                )}
              </div>
            )}
            {globalProgress.truncatedRepos.length > 0 && (
              <p className="text-amber-200">
                {tr('⚠ Repositorio enorme (raíz completa, algunas subcarpetas profundas bajo demanda):')}{' '}
                {globalProgress.truncatedRepos.map((r, idx) => (
                  <span key={r.fullName}>
                    {idx > 0 && ', '}
                    <span className="font-mono">{r.fullName}</span>
                    {r.unexpandedCount > 0 && (
                      <span className="text-amber-300/90">
                        {' '}
                        ({r.unexpandedCount} {r.unexpandedCount === 1 ? tr('carpeta') : tr('carpetas')} {tr('al hacer clic)')}
                      </span>
                    )}
                  </span>
                ))}
                .
              </p>
            )}
          </div>
        )}

        {/* Collapsible inline Multi-Repo Add / Org Picker drawer */}
        {addPanelOpen && (
          <div className="max-h-[48vh] overflow-y-auto">{multiRepoLoaderSection}</div>
        )}
      </div>
      )}

      {/* Main Edge-to-Edge Split Stage: Full-Height 2D/3D Canvas + Collapsible Docked Inspector */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Interactive 2D/3D Canvas Pane (takes 100% height & remaining/full width) */}
        <div className="relative h-full min-w-0 flex-1 [container-type:inline-size]">
          {dimension === '2d' ? (
            webgl2DFailed ? (
              <CodeAtlas2DCanvas
                graph={drawing}
                reposByFullName={reposByFullName}
                metric={metric}
                selectedKey={selectedKey}
                languageFilter={languageFilter}
                depthFilter={history.heat ? null : depthFilter}
                clustersOnlyFilter={clustersOnlyFilter}
                searchQuery={searchQuery}
                showLabels={showLabels}
                focusRequest={focusRequest}
                fitSignal={fitSignal}
                unpinSignal={unpinSignal}
                isFullscreen={isFullscreen}
                layoutMode={layoutMode}
                gravityEnabled={gravityEnabled}
                xrayActive={xrayMode}
                onUserInteract={stopTour}
                onToggleFullscreen={toggleFullscreen}
                onPinnedCountChange={setPinnedCount}
                onNodeClick={handleNodeClick}
                onFileDoubleClick={handleFileDoubleClick}
              />
            ) : (
              <Suspense
                fallback={
                  <CodeAtlas2DCanvas
                    graph={drawing}
                    reposByFullName={reposByFullName}
                    metric={metric}
                    selectedKey={selectedKey}
                    languageFilter={languageFilter}
                    depthFilter={history.heat ? null : depthFilter}
                    clustersOnlyFilter={clustersOnlyFilter}
                    searchQuery={searchQuery}
                    showLabels={showLabels}
                    focusRequest={focusRequest}
                    fitSignal={fitSignal}
                    unpinSignal={unpinSignal}
                    isFullscreen={isFullscreen}
                    layoutMode={layoutMode}
                    gravityEnabled={gravityEnabled}
                    xrayActive={xrayMode}
                    onUserInteract={stopTour}
                    onToggleFullscreen={toggleFullscreen}
                    onPinnedCountChange={setPinnedCount}
                    onNodeClick={handleNodeClick}
                    onFileDoubleClick={handleFileDoubleClick}
                  />
                }
              >
                <CodeAtlas2DWebGLCanvas
                  graph={drawing}
                  reposByFullName={reposByFullName}
                  metric={metric}
                  selectedKey={selectedKey}
                  languageFilter={languageFilter}
                  depthFilter={history.heat ? null : depthFilter}
                  clustersOnlyFilter={clustersOnlyFilter}
                  searchQuery={searchQuery}
                  showLabels={showLabels}
                  focusRequest={focusRequest}
                  fitSignal={fitSignal}
                  unpinSignal={unpinSignal}
                  isFullscreen={isFullscreen}
                  layoutMode={layoutMode}
                  gravityEnabled={gravityEnabled}
                  xrayActive={xrayMode}
                  onUserInteract={stopTour}
                  onToggleFullscreen={toggleFullscreen}
                  onPinnedCountChange={setPinnedCount}
                  onNodeClick={handleNodeClick}
                  onFileDoubleClick={handleFileDoubleClick}
                  onFallbackToCanvas={() => setWebgl2DFailed(true)}
                />
              </Suspense>
            )
          ) : dimension === 'walk' ? (
            <Suspense
              fallback={
                <div className="flex h-full w-full flex-col items-center justify-center gap-2.5 bg-[#08080e] text-xs text-indigo-300">
                  <Loader2 className="h-6 w-6 animate-spin" />
                  <span>{tr('Cargando galería 3D en primera persona…')}</span>
                </div>
              }
            >
              <CodeAtlasWalkCanvas
                visibleRepos={visibleRepos}
                reposByFullName={reposByFullName}
                location={walkLocation}
                metric={metric}
                languageFilter={languageFilter}
                searchQuery={searchQuery}
                heat={history.heat}
                heatActive={history.lens === 'heat'}
                heatLoading={Boolean(history.progress)}
                onToggleHeat={() => history.open(history.lens === 'heat' ? 'size' : 'heat')}
                tourTriggerSignal={walkTourTrigger}
                isFullscreen={isFullscreen}
                inspectorOpen={inspectorOpen}
                onNavigateLocation={handleNavigateWalkLocation}
                onSelectFile={(repoFullName, file) =>
                  setSelectedKey(makeNodeKey(repoFullName, 'file', file.path))
                }
                onOpenFile={handleOpenFileCode}
                resumeFpsRef={walkResumeFpsRef}
                onToggleInspector={() => setInspectorOpen((v) => !v)}
                onEnterFpsFullscreen={enterWalkFpsFullscreen}
                onToggleFullscreen={toggleFullscreen}
                onFallbackTo2D={() => setDimension('2d')}
              />
            </Suspense>
          ) : (
            <Suspense
              fallback={
                <div className="flex h-full w-full flex-col items-center justify-center gap-2.5 bg-[#08080e] text-xs text-indigo-300">
                  <Loader2 className="h-6 w-6 animate-spin" />
                  <span>{tr('Cargando motor 3D WebGL (Three.js)…')}</span>
                </div>
              }
            >
              <CodeAtlas3DCanvas
                graph={drawing}
                reposByFullName={reposByFullName}
                metric={metric}
                selectedKey={selectedKey}
                languageFilter={languageFilter}
                depthFilter={history.heat ? null : depthFilter}
                clustersOnlyFilter={clustersOnlyFilter}
                searchQuery={searchQuery}
                showLabels={showLabels}
                autoRotate={autoRotate3D}
                focusRequest={focusRequest}
                fitSignal={fitSignal}
                unpinSignal={unpinSignal}
                isFullscreen={isFullscreen}
                layoutMode={layoutMode}
                gravityEnabled={gravityEnabled}
                xrayActive={xrayMode}
                onUserInteract={stopTour}
                onToggleFullscreen={toggleFullscreen}
                onPinnedCountChange={setPinnedCount}
                onNodeClick={handleNodeClick}
                onFileDoubleClick={handleFileDoubleClick}
                onFallbackTo2D={() => setDimension('2d')}
              />
            </Suspense>
          )}

          {/* Floating Guided Tour HUD */}
          {activeTourStop && (
            <div className="pointer-events-auto absolute left-1/2 top-12 z-20 flex w-[min(460px,calc(100%-1.5rem))] -translate-x-1/2 items-center justify-between gap-3 rounded-xl border border-violet-400/40 bg-[#0d0d16]/92 px-3 py-2 text-xs shadow-2xl backdrop-blur-md">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: activeTourStop.accentColor }}
                  />
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-violet-300">
                    Tour {tourIndex + 1}/{tourStops.length}
                  </span>
                  <span className="truncate font-mono text-xs font-semibold text-zinc-100">
                    {activeTourStop.title}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-[11px] text-zinc-400">
                  {activeTourStop.caption}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleStepTour(-1)}
                  aria-label={tr('Parada anterior del tour')}
                  className="rounded-md border border-zinc-800 bg-zinc-900/80 p-1 text-zinc-300 hover:border-zinc-700 hover:text-white"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setTourPlaying((p) => !p)}
                  aria-label={tourPlaying ? tr('Pausar tour') : tr('Reanudar tour')}
                  className="rounded-md border border-violet-400/40 bg-violet-500/20 p-1 text-violet-200 hover:bg-violet-500/30"
                >
                  {tourPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => handleStepTour(1)}
                  aria-label={tr('Siguiente parada del tour')}
                  className="rounded-md border border-zinc-800 bg-zinc-900/80 p-1 text-zinc-300 hover:border-zinc-700 hover:text-white"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={stopTour}
                  aria-label={tr('Cerrar tour')}
                  className="rounded-md p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Integrated Translucent Bottom Visual Legend HUD (hidden in immersive Walk fullscreen) */}
          {!walkImmersive && (
          <div className="pointer-events-none absolute bottom-2.5 left-3 right-3 z-20 flex items-end justify-between gap-2">
            {legendOpen ? (
              <div className="pointer-events-auto flex max-h-[105px] max-w-full flex-wrap overflow-y-auto items-center gap-x-3 gap-y-1.5 rounded-xl border border-zinc-800/90 bg-[#0c0c13]/95 px-3 py-1.5 text-[10px] shadow-xl backdrop-blur-md">
                {!history.heat && dimension !== 'walk' && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="mr-0.5 font-semibold text-zinc-400">{tr('Bolas (niveles):')}</span>
                  {DEPTH_LEVEL_PALETTE.slice(
                    0,
                    graph.nodes.some((n) => (n.kind === 'dir' || n.kind === 'repo') && n.depth >= 6) ? 7 : 6
                  ).map((lvl) => {
                    const isActive = depthFilter === lvl.depth;
                    return (
                      <button
                        key={lvl.depth}
                        type="button"
                        onClick={() => {
                          setClustersOnlyFilter(false);
                          setDepthFilter(isActive ? null : lvl.depth);
                        }}
                        aria-pressed={isActive}
                        style={{
                          borderColor: isActive ? lvl.color : undefined,
                        }}
                        title={tr('Filtrar solo {0}', lvl.label)}
                        className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 transition-colors ${
                          isActive
                            ? 'bg-zinc-800 text-white'
                            : 'border-zinc-800/90 bg-zinc-950/70 text-zinc-300 hover:border-zinc-700'
                        }`}
                      >
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: lvl.color }}
                        />
                        {lvl.short}
                      </button>
                    );
                  })}
                  {depthFilter !== null && (
                    <button
                      type="button"
                      onClick={() => setDepthFilter(null)}
                      title={tr('Quitar filtro de nivel')}
                      className="inline-flex items-center gap-0.5 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-1.5 py-0.5 text-indigo-200 hover:bg-indigo-500/25"
                    >
                      <X className="h-2.5 w-2.5" />
                      {tr('Quitar nivel')}
                    </button>
                  )}
                </div>

                )}
                {(clusterCount > 0 || clustersOnlyFilter) && dimension !== 'walk' && (
                  <>
                    <span className="hidden h-3 w-px bg-zinc-800 sm:inline-block" />
                    <button
                      type="button"
                      onClick={handleToggleClustersFilter}
                      aria-pressed={clustersOnlyFilter}
                      title={tr('Resaltar solo los {0} packs de archivos sin desplegar (+{1} archivos ocultos)', clusterCount, formatExactInt(clusterHiddenTotal))}
                      className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 transition-colors ${
                        clustersOnlyFilter
                          ? 'border-amber-400/70 bg-amber-500/20 text-amber-100'
                          : 'border-amber-500/35 bg-zinc-950/70 text-amber-200 hover:border-amber-400/55'
                      }`}
                    >
                      <Package className="h-2.5 w-2.5" />
                      {tr('Packs +N (')}{clusterCount})
                      {clustersOnlyFilter && <X className="h-2.5 w-2.5" />}
                    </button>
                  </>
                )}
                {portfolioMerged.stats.length > 0 && (
                  <>
                    {!history.heat && dimension !== 'walk' && (
                      <span className="hidden h-3 w-px bg-zinc-800 sm:inline-block" />
                    )}
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="mr-0.5 font-semibold text-zinc-400">{tr('Tipos:')}</span>
                      {hudTypeStats.map((lang) => {
                        const isActive = languageFilter === lang.language;
                        const pctLabel =
                          metric === 'files'
                            ? `${lang.percentage.toFixed(1)}%`
                            : lang.percentage > 0
                              ? `${lang.percentage.toFixed(1)}%`
                              : tr('{0}% arch.', lang.filePercentage.toFixed(1));
                        return (
                          <button
                            key={`hud-lang-${translateLabel(lang.language)}`}
                            type="button"
                            onClick={() => {
                              setClustersOnlyFilter(false);
                              setLanguageFilter(isActive ? null : lang.language);
                            }}
                            aria-pressed={isActive}
                            title={tr('{0} · {1} archivos ({2}% del total) · {3}{4}', translateLabel(lang.language), formatExactInt(lang.files), lang.filePercentage.toFixed(1), formatBytes(lang.bytes), lang.lines > 0 ? tr(' · {0} líneas', formatExactInt(lang.lines)) : '')}
                            style={{
                              borderColor: isActive ? lang.color : undefined,
                            }}
                            className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 transition-colors ${
                              isActive
                                ? 'bg-zinc-800 text-white'
                                : 'border-zinc-800/90 bg-zinc-950/70 text-zinc-300 hover:border-zinc-700'
                            }`}
                          >
                            <span
                              className="h-2 w-2 rounded-[2px]"
                              style={{ backgroundColor: lang.color }}
                            />
                            <span>{translateLabel(lang.language)}</span>
                            <span className="font-mono text-zinc-400">{pctLabel}</span>
                          </button>
                        );
                      })}
                      {portfolioMerged.stats.length > 10 && (
                        <button
                          type="button"
                          onClick={() => setShowAllLegendTypes((v) => !v)}
                          className="rounded-md border border-zinc-800 bg-zinc-950/80 px-1.5 py-0.5 font-mono text-zinc-400 hover:border-zinc-700 hover:text-zinc-100"
                        >
                          {showAllLegendTypes
                            ? tr('Menos')
                            : tr('+{0} más', portfolioMerged.stats.length - hudTypeStats.length)}
                        </button>
                      )}
                      {languageFilter && (
                        <button
                          type="button"
                          onClick={() => setLanguageFilter(null)}
                          className="inline-flex items-center gap-0.5 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-1.5 py-0.5 text-indigo-200 hover:bg-indigo-500/25"
                        >
                          <X className="h-2.5 w-2.5" />
                          {tr('Quitar filtro')}
                        </button>
                      )}
                    </div>
                  </>
                )}

                <span className="hidden h-3 w-px bg-zinc-800 xl:inline-block" />
                <span className="hidden font-mono text-zinc-500 xl:inline">
                  {graph.nodes.length} {tr('nodos (')}{sphereCount} {tr('bolas ·')} {fileNodeCount} {tr('archivos) ·')}{' '}
                  {formatBytes(totalVisibleBytes)}
                </span>

                <button
                  type="button"
                  onClick={() => setLegendOpen(false)}
                  title={tr('Minimizar leyenda')}
                  aria-label={tr('Minimizar leyenda visual')}
                  className="ml-auto rounded px-1 py-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setLegendOpen(true)}
                className="pointer-events-auto inline-flex items-center gap-1.5 rounded-lg border border-zinc-800/90 bg-[#0c0c13]/85 px-2.5 py-1 text-[10px] font-medium text-zinc-300 shadow-lg backdrop-blur-md hover:border-indigo-500/40 hover:text-white"
              >
                <Layers className="h-3 w-3 text-indigo-400" />
                {tr('Leyenda')}
                {historical && (
                  <span className="flex h-1.5 w-24 overflow-hidden rounded-full">
                    {portfolioMerged.stats.map((stat) =>
                      <span key={stat.language} style={{ width: stat.percentage + '%', backgroundColor: stat.color }} />)}
                  </span>
                )}
              </button>
            )}
          </div>
          )}
        </div>

        {/* Collapsible Right Docked Inspector Rail (scrollable flush within viewport height) */}
        {inspectorOpen && (
          <aside
            aria-label={tr('Inspector de repositorios y carpetas')}
            className="absolute inset-y-0 right-0 z-30 flex w-[min(350px,92vw)] shrink-0 flex-col border-l border-zinc-800/90 bg-[#0f0f15]/98 shadow-2xl backdrop-blur-md lg:static lg:z-auto lg:w-[330px] lg:shadow-none xl:w-[360px]"
          >
            <div
              className={`flex shrink-0 items-center justify-between border-b border-zinc-800/80 px-3.5 py-2 ${
                walkImmersive ? '' : 'lg:hidden'
              }`}
            >
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-zinc-200">
                Inspector
                {walkImmersive && (
                  <kbd className="rounded border border-zinc-700/80 bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] font-normal text-zinc-400">
                    I
                  </kbd>
                )}
              </span>
              <button
                type="button"
                onClick={() => setInspectorOpen(false)}
                aria-label={tr('Ocultar inspector')}
                title={tr('Ocultar inspector (tecla I)')}
                className="rounded-md p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {history.heat && <HeatRanking repos={visibleRepos} heat={history.heat} focus={(repo, path) => {
                const folder = repo.files.get(path)?.dir ?? '';
                const cluster = makeNodeKey(repo.fullName, 'cluster', folder);
                setExpandedClusterKeys((prev) => new Set(prev).add(cluster));
                handleSelectAndFocus(makeNodeKey(repo.fullName, 'file', path), repo.fullName, 'file', path);
                if (window.innerWidth < 1024) setInspectorOpen(false);
              }} />}
              <AtlasInspectorPanel
                visibleRepos={visibleRepos}
                portfolioMerged={portfolioMerged}
                selectedNode={selectedNode ?? graph.nodes[0] ?? null}
                reposByFullName={reposByFullName}
                expandedKeys={expandedKeys}
                metric={metric}
                languageFilter={languageFilter}
                onSelectLanguageFilter={(lang) => {
                  if (lang) setClustersOnlyFilter(false);
                  setLanguageFilter(lang);
                }}
                onExpandBranchOneLevel={handleExpandBranchOneLevel}
                onExpandBranchAll={handleExpandBranchAll}
                onCollapseBranch={handleCollapseBranch}
                onSelectAndFocus={handleSelectAndFocus}
                onFocusCurrent={(key) =>
                  setFocusRequest((prev) => ({ key, seq: (prev?.seq ?? 0) + 1 }))
                }
                onCountFolderNow={(repoFullName, dirPath) => {
                  const model = reposByFullName.get(repoFullName.toLowerCase());
                  if (model && model.snapshotAt == null) {
                    loaderRef.current?.setPaused(false);
                    loaderRef.current?.enqueue(model, dirPath, true);
                    setRevisionTick((n) => n + 1);
                  }
                }}
                onOpenRadiography={onOpenRadiography}
                onHydrateSubtree={(repoFullName, dirPath) => {
                  void hydrateSubtreeOnDemand(repoFullName, dirPath);
                }}
                onExcludeFolder={handleExcludeFolder}
                onRestoreExcludedFolder={handleRestoreExcludedFolder}
                onOpenFileCode={handleOpenFileCode}
              />
            </div>
          </aside>
        )}
      </div>

      {codeViewerTarget && (
        <AtlasCodeModal
          repo={codeViewerTarget.repo}
          file={codeViewerTarget.file}
          closeOnKeyE={dimension === 'walk'}
          onClose={handleCloseCodeViewer}
        />
      )}
    </div>
  );
}
