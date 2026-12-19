import { tr, translateLabel, subscribeLanguage, getLanguage } from './i18n';
import { useSyncExternalStore, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CommandPaletteModal } from './components/CommandPaletteModal';
import { GuideSidebar } from './components/GuideSidebar';
import { ModePanel } from './components/ModePanel';
import { ShareCardModal } from './components/ShareCardModal';
import { recordRepo, clearSnapshots } from './services/snapshots';
import { Header } from './components/Header';
import { TokenModal } from './components/TokenModal';
import { BotMonitorView } from './components/bot/BotMonitorView';
import { CodeAtlasView, type AtlasCommandBridge } from './components/atlas/CodeAtlasView';
import { ComparatorView } from './components/comparator/ComparatorView';
import { ProfileExplorerView } from './components/profile/ProfileExplorerView';
import { RadiographyView } from './components/radiography/RadiographyView';
import {
  getDemoOrgAnalyses,
  getDemoProfileBundle,
  getDemoRepoAnalysis,
} from './data/demoData';
import {
  GitHubApiError,
  analyzeRepositoriesBatchGraphQL,
  analyzeRepository,
  fetchGitHubProfileAndRepos,
  fetchOrgTopRepos,
  getRateLimitState,
  subscribeRateLimit,
  syncRateLimit,
} from './services/githubApi';
import {
  addRecentRepo,
  clearAttentionTimelineCache,
  clearDegradedCachesOnTokenChange,
  clearDevelopersCache,
  clearHistoryCache,
  clearMotionCache,
  clearRepoCache,
  getCachedRepo,
  getRecentRepos,
  getStoredToken,
  getWatchlists,
  pruneExpiredCache,
  saveWatchlists,
  setStoredToken,
} from './services/storage';
import type {
  AppMode,
  AtlasRepoModel,
  AtlasSizeMetric,
  GitHubProfile,
  ProfileRepoItem,
  RateLimitState,
  RepoAnalysis,
  Watchlist,
} from './types/github';
import type { mergeRepoLanguages } from './utils/codeAtlas';
import { buildCommandItems } from './utils/commandPalette';
import { demoMode } from './utils/demoLinks';
import { parseRepoInput } from './utils/format';
import { calculateHealthScore } from './utils/healthScore';
import {
  buildAtlasShareCard,
  buildComparatorShareCard,
  buildRadiographyShareCard,
  type ShareCardPayload,
} from './utils/shareCardExport';

export default function App() {
  const language = useSyncExternalStore(subscribeLanguage, getLanguage);
  useLayoutEffect(() => {
    document.documentElement.lang = language;
    document.title = tr('RepoPulse · Salud real de repositorios GitHub');
  }, [language]);

  const [initialDemo] = useState(() => demoMode(window.location.search));
  const [mode, setMode] = useState<AppMode>(initialDemo ?? 'radiography');
  const lastMode = useRef(mode);
  const positions = useRef<Partial<Record<AppMode, number>>>({});
  const navigate = useCallback((next: AppMode, reset = false) => {
    positions.current[lastMode.current] = window.scrollY;
    if (reset) positions.current[next] = 0;
    setMode(next);
  }, []);
  useLayoutEffect(() => {
    lastMode.current = mode;
    window.scrollTo(0, positions.current[mode] ?? 0);
  }, [mode]);

  const [, refreshHistory] = useState(0);
  const handleClearHistory = () => {
    const cleared = clearSnapshots();
    refreshHistory(n => n + 1);
    return cleared;
  };
  const [rateLimit, setRateLimit] = useState<RateLimitState>(() => getRateLimitState());
  const [tokenModalOpen, setTokenModalOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [shareCardPayload, setShareCardPayload] = useState<ShareCardPayload | null>(null);
  const atlasBridgeRef = useRef<AtlasCommandBridge | null>(null);
  const pendingAtlasDemoRef = useRef(initialDemo === 'atlas');
  const [storedToken, setStoredTokenState] = useState<string>(() => getStoredToken());
  const [guideOpen, setGuideOpen] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('repopulse_guide_open');
      if (saved !== null) return saved === 'true';
    } catch {
      // Ignore storage errors
    }
    return false;
  });

  const handleToggleGuide = useCallback(() => {
    setGuideOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('repopulse_guide_open', String(next));
      } catch {
        // Ignore
      }
      return next;
    });
  }, []);

  // Mode 1: Radiography state
  const [radiographyAnalysis, setRadiographyAnalysis] = useState<RepoAnalysis | null>(null);
  const [recentRepos, setRecentRepos] = useState<string[]>(() => getRecentRepos());
  const radioAbortRef = useRef<AbortController | null>(null);

  // Mode 2: Comparator & Org Scanner state
  const [comparedRepos, setComparedRepos] = useState<RepoAnalysis[]>([]);
  const [watchlists, setWatchlists] = useState<Watchlist[]>(() => getWatchlists());
  const localizedWatchlists = useMemo(() => watchlists.map(list =>
    list.id.startsWith('preset-') ? { ...list, name: translateLabel(list.name) } : list
  ), [watchlists, language]);
  const [isBatchScanning, setIsBatchScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<{
    completed: number;
    total: number;
    label: string;
  } | null>(null);
  const [batchError, setBatchError] = useState<{
    message: string;
    isRateLimit: boolean;
    resetAt?: number | null;
  } | null>(null);
  const batchAbortRef = useRef<AbortController | null>(null);

  // Mode 3: Profile / User Explorer state
  const [profileData, setProfileData] = useState<GitHubProfile | null>(null);
  const [profileRepos, setProfileRepos] = useState<ProfileRepoItem[]>([]);
  const [profileAnalyses, setProfileAnalyses] = useState<Record<string, RepoAnalysis>>({});
  const [profileSelected, setProfileSelected] = useState<Set<string>>(() => new Set());
  const [profileActiveRepo, setProfileActiveRepo] = useState<string | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [isProfileAnalyzing, setIsProfileAnalyzing] = useState(false);
  const [profileProgress, setProfileProgress] = useState<{
    completed: number;
    total: number;
  } | null>(null);
  const [profileError, setProfileError] = useState<{
    message: string;
    isRateLimit: boolean;
    resetAt?: number | null;
  } | null>(null);
  const profileAbortRef = useRef<AbortController | null>(null);

  // Mode 4: Bot Monitor shortcut context
  const [botShortcutId, setBotShortcutId] = useState(0);
  const [botMonitorScope, setBotMonitorScope] = useState<string>('storytold');
  const [botMonitorHandle, setBotMonitorHandle] = useState<string>('autocraft-bot[bot]');

  const handleSaveToken = useCallback((token: string) => {
    setStoredToken(token);
    setStoredTokenState(token);
    clearDegradedCachesOnTokenChange();
    void syncRateLimit();
  }, []);

  // Propagate any fresh completed RepoAnalysis across Radiography, Profile, and Comparator
  const syncRepoAcrossModes = useCallback((completed: RepoAnalysis) => {
    if (completed.loadingPhase !== 'complete' || completed.isDemo) return;
    recordRepo(completed);
    const key = completed.fullName.toLowerCase();

    setRadiographyAnalysis((prev) =>
      prev && !prev.isDemo && prev.fullName.toLowerCase() === key ? completed : prev
    );
    setProfileAnalyses((prev) => {
      if (!prev[key] || prev[key].isDemo) return prev;
      return { ...prev, [key]: completed };
    });
    setComparedRepos((prev) => {
      const idx = prev.findIndex(
        (item) => !item.isDemo && item.fullName.toLowerCase() === key
      );
      if (idx === -1) return prev;
      const next = [...prev];
      next[idx] = completed;
      return next;
    });
  }, []);

  // Mode 1: Analyze single repository
  const handleAnalyzeSingle = useCallback(
    async (owner: string, repo: string, forceRefresh = false) => {
      radioAbortRef.current?.abort();
      const controller = new AbortController();
      radioAbortRef.current = controller;

      const fullName = `${owner}/${repo}`;
      if (forceRefresh) {
        clearRepoCache(fullName);
        clearHistoryCache(fullName);
        clearMotionCache(fullName);
        clearDevelopersCache(fullName);
        clearAttentionTimelineCache(fullName);
      }

      try {
        const completed = await analyzeRepository(owner, repo, {
          forceRefresh,
          includeMergedPrs: true,
          signal: controller.signal,
          onProgress: (partial) => {
            if (!controller.signal.aborted) {
              setRadiographyAnalysis(partial);
            }
          },
        });
        if (!controller.signal.aborted) {
          syncRepoAcrossModes(completed);
          setRecentRepos(addRecentRepo(completed.fullName));
          try {
            const url = new URL(window.location.href);
            url.searchParams.delete('demo');
            url.searchParams.set('repo', completed.fullName);
            window.history.replaceState({}, '', url.toString());
          } catch {
            // Ignore URL history errors
          }
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;

        if (err instanceof GitHubApiError) {
          setRadiographyAnalysis((prev) => ({
            fullName,
            loadingPhase: 'error',
            fromCache: false,
            cachedAt: null,
            isDemo: false,
            metadata: prev?.fullName.toLowerCase() === fullName.toLowerCase() ? prev.metadata : null,
            metrics: null,
            health: null,
            error: err.message,
            errorType: err.type,
            resetAt: err.resetAt,
          }));
        } else {
          setRadiographyAnalysis({
            fullName,
            loadingPhase: 'error',
            fromCache: false,
            cachedAt: null,
            isDemo: false,
            metadata: null,
            metrics: null,
            health: null,
            error: tr('Ocurrió un error inesperado al consultar GitHub.'),
            errorType: 'unknown',
          });
        }
      }
    },
    [syncRepoAcrossModes]
  );

  const handleLoadDemoSingle = useCallback((fullName?: string) => {
    radioAbortRef.current?.abort();
    setRadiographyAnalysis(getDemoRepoAnalysis(fullName));
  }, []);

  useEffect(() => {
    pruneExpiredCache();
    const unsubscribe = subscribeRateLimit(setRateLimit);
    // Live requests update the quota from their response headers.

    // Auto-load repository from ?repo=owner/repo URL parameter if present
    try {
      const repoParam = new URLSearchParams(window.location.search).get('repo');
      if (!initialDemo && repoParam) {
        const parsed = parseRepoInput(repoParam);
        if (parsed) {
          void handleAnalyzeSingle(parsed.owner, parsed.repo);
        }
      }
    } catch {
      // Ignore
    }

    return () => {
      unsubscribe();
      radioAbortRef.current?.abort();
      batchAbortRef.current?.abort();
      profileAbortRef.current?.abort();
    };
  }, [handleAnalyzeSingle, initialDemo]);

  // Helper to upsert a repo inside comparedRepos
  const upsertComparedRepo = useCallback((entry: RepoAnalysis) => {
    setComparedRepos((prev) => {
      const idx = prev.findIndex(
        (item) => item.fullName.toLowerCase() === entry.fullName.toLowerCase()
      );
      if (idx === -1) return [...prev, entry];
      const next = [...prev];
      next[idx] = entry;
      return next;
    });
  }, []);

  // Mode 2: Add a single repo to comparator
  const handleAddComparedRepo = useCallback(
    async (owner: string, repo: string) => {
      setBatchError(null);
      const fullName = `${owner}/${repo}`;
      const hasToken = Boolean(getStoredToken());

      try {
        const completed = await analyzeRepository(owner, repo, {
          includeMergedPrs: hasToken,
          onProgress: (partial) => upsertComparedRepo(partial),
        });
        syncRepoAcrossModes(completed);
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        const message =
          err instanceof GitHubApiError
            ? err.message
            : tr('No se pudo analizar el repositorio.');
        const isRateLimit = err instanceof GitHubApiError && err.type === 'rate_limit';
        const resetAt = err instanceof GitHubApiError ? err.resetAt : null;

        if (isRateLimit) {
          setBatchError({ message, isRateLimit: true, resetAt });
        }

        upsertComparedRepo({
          fullName,
          loadingPhase: 'error',
          fromCache: false,
          cachedAt: null,
          isDemo: false,
          metadata: null,
          metrics: null,
          health: null,
          error: message,
          errorType: isRateLimit ? 'rate_limit' : 'unknown',
          resetAt,
        });
      }
    },
    [upsertComparedRepo, syncRepoAcrossModes]
  );

  // Mode 2: Batch analyze a list of fullNames (used by Org Scanner and Watchlists)
  const runBatchAnalysis = useCallback(
    async (repoNames: string[], label: string, replaceExisting: boolean) => {
      batchAbortRef.current?.abort();
      const controller = new AbortController();
      batchAbortRef.current = controller;

      setBatchError(null);
      setIsBatchScanning(true);
      setScanProgress({ completed: 0, total: repoNames.length, label });

      const placeholders: RepoAnalysis[] = repoNames.map((name) => ({
        fullName: name,
        loadingPhase: 'idle',
        fromCache: false,
        cachedAt: null,
        isDemo: false,
        metadata: null,
        metrics: null,
        health: null,
        error: null,
      }));

      if (replaceExisting) {
        setComparedRepos(placeholders);
      } else {
        setComparedRepos((prev) => {
          const existing = new Set(prev.map((r) => r.fullName.toLowerCase()));
          const additions = placeholders.filter(
            (p) => !existing.has(p.fullName.toLowerCase())
          );
          return [...prev, ...additions];
        });
      }

      const hasToken = Boolean(getStoredToken());
      let completedCount = 0;

      // Fast path with token: batch via GitHub GraphQL (3 repos/call, 0 REST Search calls!)
      if (hasToken) {
        const parsedTargets = repoNames
          .map((name) => parseRepoInput(name))
          .filter((p): p is { owner: string; repo: string; fullName: string } => Boolean(p));

        try {
          await analyzeRepositoriesBatchGraphQL(parsedTargets, {
            signal: controller.signal,
            onRepoComplete: (result) => {
              if (controller.signal.aborted) return;
              upsertComparedRepo(result);
              syncRepoAcrossModes(result);
              completedCount += 1;
              setScanProgress({ completed: completedCount, total: repoNames.length, label });
            },
          });

          if (!controller.signal.aborted) {
            setIsBatchScanning(false);
            setScanProgress(null);
          }
          return;
        } catch (err) {
          if ((err as Error)?.name === 'AbortError') return;
          // Fall back gracefully to sequential REST if GraphQL rejects the token
          completedCount = 0;
        }
      }

      for (const fullName of repoNames) {
        if (controller.signal.aborted) break;
        const parsed = parseRepoInput(fullName);
        if (!parsed) {
          completedCount += 1;
          setScanProgress({ completed: completedCount, total: repoNames.length, label });
          continue;
        }

        try {
          const completed = await analyzeRepository(parsed.owner, parsed.repo, {
            includeMergedPrs: hasToken,
            signal: controller.signal,
            onProgress: (partial) => {
              if (!controller.signal.aborted) {
                upsertComparedRepo(partial);
              }
            },
          });
          if (!controller.signal.aborted) {
            syncRepoAcrossModes(completed);
          }
        } catch (err) {
          if ((err as Error)?.name === 'AbortError') break;

          if (err instanceof GitHubApiError && err.type === 'rate_limit') {
            setBatchError({
              message: tr('{0} Se detuvo el escaneo tras {1}/{2} repositorios.', err.message, completedCount, repoNames.length),
              isRateLimit: true,
              resetAt: err.resetAt,
            });
            upsertComparedRepo({
              fullName,
              loadingPhase: 'error',
              fromCache: false,
              cachedAt: null,
              isDemo: false,
              metadata: null,
              metrics: null,
              health: null,
              error: err.message,
              errorType: 'rate_limit',
              resetAt: err.resetAt,
            });
            break;
          }

          upsertComparedRepo({
            fullName,
            loadingPhase: 'error',
            fromCache: false,
            cachedAt: null,
            isDemo: false,
            metadata: null,
            metrics: null,
            health: null,
            error:
              err instanceof GitHubApiError
                ? err.message
                : tr('Error al consultar repositorio.'),
            errorType: err instanceof GitHubApiError ? err.type : 'unknown',
          });
        }

        completedCount += 1;
        setScanProgress({ completed: completedCount, total: repoNames.length, label });
      }

      if (!controller.signal.aborted) {
        setIsBatchScanning(false);
        setScanProgress(null);
      }
    },
    [upsertComparedRepo, syncRepoAcrossModes]
  );

  const handleScanOrg = useCallback(
    async (orgName: string) => {
      batchAbortRef.current?.abort();
      const controller = new AbortController();
      batchAbortRef.current = controller;

      setBatchError(null);
      setIsBatchScanning(true);
      setScanProgress({ completed: 0, total: 1, label: tr('Buscando repos de {0}', orgName) });

      try {
        const hasToken = Boolean(getStoredToken());
        const limit = hasToken ? 12 : 3;
        const orgRepos = await fetchOrgTopRepos(orgName, limit, controller.signal);

        if (orgRepos.length === 0) {
          setIsBatchScanning(false);
          setScanProgress(null);
          setBatchError({
            message: tr('No se encontraron repositorios públicos activos en "{0}".', orgName),
            isRateLimit: false,
          });
          return;
        }

        await runBatchAnalysis(
          orgRepos.map((r) => r.fullName),
          tr('Escaneando {0}', orgName),
          true
        );
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        setIsBatchScanning(false);
        setScanProgress(null);
        setBatchError({
          message:
            err instanceof GitHubApiError
              ? err.message
              : tr('No se pudo escanear la organización "{0}".', orgName),
          isRateLimit: err instanceof GitHubApiError && err.type === 'rate_limit',
          resetAt: err instanceof GitHubApiError ? err.resetAt : null,
        });
      }
    },
    [runBatchAnalysis]
  );

  const handleCancelScan = useCallback(() => {
    batchAbortRef.current?.abort();
    setIsBatchScanning(false);
    setScanProgress(null);
  }, []);

  const handleRemoveComparedRepo = useCallback((fullName: string) => {
    setComparedRepos((prev) =>
      prev.filter((r) => r.fullName.toLowerCase() !== fullName.toLowerCase())
    );
  }, []);

  const handleClearCompared = useCallback(() => {
    batchAbortRef.current?.abort();
    setIsBatchScanning(false);
    setScanProgress(null);
    setBatchError(null);
    setComparedRepos([]);
  }, []);

  const handleSaveWatchlist = useCallback(
    (name: string) => {
      const repos = comparedRepos
        .filter((r) => r.loadingPhase !== 'error')
        .map((r) => r.fullName);
      if (repos.length === 0) return;
      const nextList: Watchlist = {
        id: `wl-${Date.now()}`,
        name,
        repos,
        createdAt: Date.now(),
      };
      const updated = [nextList, ...watchlists];
      setWatchlists(updated);
      saveWatchlists(updated);
    },
    [comparedRepos, watchlists]
  );

  const handleDeleteWatchlist = useCallback(
    (id: string) => {
      const updated = watchlists.filter((w) => w.id !== id);
      setWatchlists(updated);
      saveWatchlists(updated);
    },
    [watchlists]
  );

  const handleLoadWatchlist = useCallback(
    (watchlist: Watchlist) => {
      void runBatchAnalysis(watchlist.repos, tr('Cargando "{0}"', watchlist.name), true);
    },
    [runBatchAnalysis]
  );

  const handleLoadDemoComparison = useCallback(() => {
    batchAbortRef.current?.abort();
    setIsBatchScanning(false);
    setScanProgress(null);
    setBatchError(null);
    setComparedRepos(getDemoOrgAnalyses('storytold'));
  }, []);

  const handleOpenRadiographyFromComparator = useCallback((analysis: RepoAnalysis) => {
    radioAbortRef.current?.abort();
    setRadiographyAnalysis(analysis);
    navigate('radiography', true);
  }, [navigate]);

  const comparedRepoNames = useMemo(
    () => new Set(comparedRepos.map((r) => r.fullName.toLowerCase())),
    [comparedRepos]
  );

  const handleAddCurrentToComparator = useCallback(
    (analysis: RepoAnalysis) => {
      const alreadyPresent = comparedRepos.some(
        (r) => r.fullName.toLowerCase() === analysis.fullName.toLowerCase()
      );
      // Always upsert so the comparator row gets the latest refreshed snapshot
      upsertComparedRepo(analysis);
      if (alreadyPresent) {
        navigate('comparator', true);
      }
    },
    [comparedRepos, upsertComparedRepo, navigate]
  );

  // Mode 3: Profile / User Explorer handlers
  const handleSearchProfile = useCallback(async (username: string) => {
    profileAbortRef.current?.abort();
    const controller = new AbortController();
    profileAbortRef.current = controller;

    setLoadingProfile(true);
    setProfileError(null);
    setIsProfileAnalyzing(false);
    setProfileProgress(null);

    try {
      const { profile, repos } = await fetchGitHubProfileAndRepos(
        username,
        controller.signal
      );
      if (controller.signal.aborted) return;

      // Hydrate any repos already present in the 15-min cache immediately
      const cachedMap: Record<string, RepoAnalysis> = {};
      for (const r of repos) {
        const cached = getCachedRepo(r.fullName);
        if (cached) {
          const health = calculateHealthScore({
            stars: cached.metadata.stars,
            openPrs: cached.metrics.openPrs,
            openIssues: cached.metrics.openIssues,
            created30d: cached.metrics.created30d,
            closed30d: cached.metrics.closed30d,
            staleOpen60d: cached.metrics.staleOpen60d,
          });
          cachedMap[r.fullName.toLowerCase()] = {
            fullName: cached.fullName,
            loadingPhase: 'complete',
            fromCache: true,
            cachedAt: cached.cachedAt,
            isDemo: false,
            metadata: cached.metadata,
            metrics: cached.metrics,
            health,
            error: null,
          };
        }
      }

      setProfileData(profile);
      setProfileRepos(repos);
      setProfileAnalyses(cachedMap);
      setProfileSelected(new Set());
      const firstCached = Object.values(cachedMap)[0]?.fullName ?? null;
      setProfileActiveRepo(firstCached);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setProfileError({
        message:
          err instanceof GitHubApiError
            ? err.message
            : tr('No se pudo cargar el perfil "{0}".', username),
        isRateLimit: err instanceof GitHubApiError && err.type === 'rate_limit',
        resetAt: err instanceof GitHubApiError ? err.resetAt : null,
      });
    } finally {
      if (!controller.signal.aborted) {
        setLoadingProfile(false);
      }
    }
  }, []);

  const handleLoadDemoProfile = useCallback(() => {
    profileAbortRef.current?.abort();
    const demo = getDemoProfileBundle();
    setProfileError(null);
    setLoadingProfile(false);
    setIsProfileAnalyzing(false);
    setProfileProgress(null);
    setProfileData(demo.profile);
    setProfileRepos(demo.repos);
    setProfileAnalyses(demo.analyses);
    setProfileSelected(new Set(demo.repos.map((r) => r.fullName.toLowerCase())));
    setProfileActiveRepo(demo.repos[0]?.fullName ?? null);
  }, []);

  useEffect(() => {
    if (initialDemo === 'radiography') handleLoadDemoSingle('storytold/craft-anything');
    if (initialDemo === 'profile') handleLoadDemoProfile();
    if (initialDemo === 'comparator') handleLoadDemoComparison();
  }, [initialDemo, handleLoadDemoSingle, handleLoadDemoProfile, handleLoadDemoComparison]);

  const handleToggleProfileSelect = useCallback((fullName: string) => {
    const key = fullName.toLowerCase();
    setProfileSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const handleSetProfileSelected = useCallback((names: string[]) => {
    setProfileSelected(new Set(names.map((n) => n.toLowerCase())));
  }, []);

  const handleAnalyzeProfileSelected = useCallback(async () => {
    const selectedFullNames = profileRepos
      .filter((r) => profileSelected.has(r.fullName.toLowerCase()))
      .map((r) => r.fullName);

    if (selectedFullNames.length === 0) return;
    if (profileData?.isDemo) {
      const results = selectedFullNames.map(getDemoRepoAnalysis);
      setProfileAnalyses(Object.fromEntries(results.map(item => [item.fullName.toLowerCase(), item])));
      setProfileActiveRepo(results[0].fullName);
      return;
    }

    profileAbortRef.current?.abort();
    const controller = new AbortController();
    profileAbortRef.current = controller;

    setProfileError(null);
    setIsProfileAnalyzing(true);
    setProfileProgress({ completed: 0, total: selectedFullNames.length });

    const hasToken = Boolean(getStoredToken());
    let completed = 0;

    const recordResult = (result: RepoAnalysis) => {
      setProfileAnalyses((prev) => ({
        ...prev,
        [result.fullName.toLowerCase()]: result,
      }));
      if (result.loadingPhase === 'complete') {
        syncRepoAcrossModes(result);
        setProfileActiveRepo((prev) => prev ?? result.fullName);
      }
    };

    // Fast path with token: GraphQL batch (3 repos/request, 0 Search REST calls)
    if (hasToken) {
      const targets = selectedFullNames
        .map((n) => parseRepoInput(n))
        .filter((p): p is { owner: string; repo: string; fullName: string } => Boolean(p));

      try {
        await analyzeRepositoriesBatchGraphQL(targets, {
          signal: controller.signal,
          onRepoComplete: (res) => {
            if (controller.signal.aborted) return;
            recordResult(res);
            completed += 1;
            setProfileProgress({ completed, total: selectedFullNames.length });
          },
        });
        if (!controller.signal.aborted) {
          setIsProfileAnalyzing(false);
          setProfileProgress(null);
        }
        return;
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        // Fallback to REST if GraphQL rejects the token
        completed = 0;
      }
    }

    for (const fullName of selectedFullNames) {
      if (controller.signal.aborted) break;
      const parsed = parseRepoInput(fullName);
      if (!parsed) {
        completed += 1;
        setProfileProgress({ completed, total: selectedFullNames.length });
        continue;
      }

      try {
        const res = await analyzeRepository(parsed.owner, parsed.repo, {
          includeMergedPrs: hasToken,
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          recordResult(res);
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') break;
        if (err instanceof GitHubApiError && err.type === 'rate_limit') {
          setProfileError({
            message: tr('{0} Se detuvo tras {1}/{2} repositorios.', err.message, completed, selectedFullNames.length),
            isRateLimit: true,
            resetAt: err.resetAt,
          });
          break;
        }
      }

      completed += 1;
      setProfileProgress({ completed, total: selectedFullNames.length });
    }

    if (!controller.signal.aborted) {
      setIsProfileAnalyzing(false);
      setProfileProgress(null);
    }
  }, [profileData, profileRepos, profileSelected, syncRepoAcrossModes]);

  const handleCancelProfileAnalysis = useCallback(() => {
    profileAbortRef.current?.abort();
    setIsProfileAnalyzing(false);
    setProfileProgress(null);
  }, []);

  const handleRefreshProfileSingleRepo = useCallback(
    async (owner: string, repo: string) => {
      const fullName = `${owner}/${repo}`;
      clearRepoCache(fullName);
      clearHistoryCache(fullName);
      clearMotionCache(fullName);
      clearDevelopersCache(fullName);
      clearAttentionTimelineCache(fullName);

      try {
        const res = await analyzeRepository(owner, repo, {
          forceRefresh: true,
          includeMergedPrs: true,
        });
        setProfileAnalyses((prev) => ({
          ...prev,
          [res.fullName.toLowerCase()]: res,
        }));
        syncRepoAcrossModes(res);
        setProfileActiveRepo(res.fullName);
      } catch (err) {
        if (err instanceof GitHubApiError) {
          setProfileError({
            message: err.message,
            isRateLimit: err.type === 'rate_limit',
            resetAt: err.resetAt,
          });
        }
      }
    },
    [syncRepoAcrossModes]
  );

  const handleSendProfileToComparator = useCallback((list: RepoAnalysis[]) => {
    setComparedRepos((prev) => {
      const map = new Map(prev.map((r) => [r.fullName.toLowerCase(), r]));
      list.forEach((item) => map.set(item.fullName.toLowerCase(), item));
      return Array.from(map.values());
    });
    navigate('comparator', true);
  }, [navigate]);

  const handleOpenBotMonitorForOrg = useCallback((orgLogin: string) => {
    setBotShortcutId(id => id + 1);
    setBotMonitorScope(orgLogin);
    setBotMonitorHandle(
      orgLogin.toLowerCase() === 'storytold' ? 'autocraft-bot[bot]' : 'dependabot[bot]'
    );
    navigate('bot', true);
  }, [navigate]);

  const handleOpenRepoFromBotMonitor = useCallback(
    (fullName: string, fromDemo?: boolean) => {
      navigate('radiography', true);
      if (fromDemo) {
        radioAbortRef.current?.abort();
        setRadiographyAnalysis(getDemoRepoAnalysis(fullName));
        return;
      }
      const parsed = parseRepoInput(fullName);
      if (parsed) {
        void handleAnalyzeSingle(parsed.owner, parsed.repo);
      }
    },
    [handleAnalyzeSingle, navigate]
  );

  // Unique non-demo repos currently open across other modes, ready to import into Tamaño repos
  const atlasImportableRepos = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    const push = (fullName: string | null | undefined, isDemo?: boolean) => {
      if (!fullName || isDemo) return;
      const key = fullName.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      list.push(fullName);
    };
    for (const r of comparedRepos) push(r.fullName, r.isDemo);
    for (const r of Object.values(profileAnalyses)) push(r.fullName, r.isDemo);
    if (radiographyAnalysis) push(radiographyAnalysis.fullName, radiographyAnalysis.isDemo);
    return list;
  }, [comparedRepos, profileAnalyses, radiographyAnalysis]);

  // Execute deferred Demo Atlas load right after switching into the Atlas tab for the first time
  useEffect(() => {
    if (mode === 'atlas' && pendingAtlasDemoRef.current && atlasBridgeRef.current) {
      pendingAtlasDemoRef.current = false;
      atlasBridgeRef.current.loadDemo();
    }
  }, [mode]);

  // Global Ctrl+K / ⌘K shortcut for the Command Palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleOpenShareCardRadiography = useCallback((analysis: RepoAnalysis) => {
    const payload = buildRadiographyShareCard(analysis);
    if (payload) setShareCardPayload(payload);
  }, []);

  const handleOpenShareCardComparator = useCallback((items: RepoAnalysis[]) => {
    const payload = buildComparatorShareCard(items);
    if (payload) setShareCardPayload(payload);
  }, []);

  const handleOpenShareCardAtlas = useCallback(
    (
      visibleRepos: AtlasRepoModel[],
      merged: ReturnType<typeof mergeRepoLanguages>,
      metric: AtlasSizeMetric
    ) => {
      const payload = buildAtlasShareCard(visibleRepos, merged, metric);
      if (payload) setShareCardPayload(payload);
    },
    []
  );

  const handleOpenShareCardCurrent = useCallback(() => {
    if (mode === 'radiography' && radiographyAnalysis?.loadingPhase === 'complete') {
      handleOpenShareCardRadiography(radiographyAnalysis);
      return;
    }
    if (mode === 'comparator' && comparedRepos.some((r) => r.loadingPhase === 'complete')) {
      handleOpenShareCardComparator(comparedRepos);
      return;
    }
    if (mode === 'atlas' && atlasBridgeRef.current?.hasRepos) {
      atlasBridgeRef.current.openShareCard();
      return;
    }
    if (mode === 'profile' && profileActiveRepo) {
      const active = profileAnalyses[profileActiveRepo.toLowerCase()];
      if (active?.loadingPhase === 'complete') {
        handleOpenShareCardRadiography(active);
      }
    }
  }, [
    mode,
    radiographyAnalysis,
    comparedRepos,
    profileActiveRepo,
    profileAnalyses,
    handleOpenShareCardRadiography,
    handleOpenShareCardComparator,
  ]);

  const handleOpenDemoAtlasFromPalette = useCallback(() => {
    if (atlasBridgeRef.current) {
      atlasBridgeRef.current.loadDemo();
    } else {
      pendingAtlasDemoRef.current = true;
    }
  }, []);

  const isAnyLoading =
    radiographyAnalysis?.loadingPhase === 'metadata' ||
    radiographyAnalysis?.loadingPhase === 'metrics' ||
    loadingProfile ||
    isProfileAnalyzing ||
    isBatchScanning;

  const paletteCommands = useMemo(() => {
    if (!commandPaletteOpen) return [];
    const bridge = atlasBridgeRef.current;
    const canExportShareCard =
      (mode === 'radiography' && Boolean(radiographyAnalysis?.loadingPhase === 'complete' && radiographyAnalysis.health)) ||
      (mode === 'comparator' && comparedRepos.some((r) => r.loadingPhase === 'complete' && r.health)) ||
      (mode === 'atlas' && Boolean(bridge?.hasRepos)) ||
      (mode === 'profile' &&
        Boolean(profileActiveRepo && profileAnalyses[profileActiveRepo.toLowerCase()]?.loadingPhase === 'complete'));

    return buildCommandItems({
      activeMode: mode,
      recentRepos,
      openRepos: atlasImportableRepos,
      atlasHasRepos: Boolean(bridge?.hasRepos),
      atlasDimension: bridge?.dimension,
      atlasLayoutMode: bridge?.layoutMode,
      atlasGravityEnabled: bridge?.gravityEnabled,
      atlasItems: bridge?.hasRepos ? bridge.getSearchableItems() : [],
      canExportShareCard,
      onNavigate: (nextMode) => navigate(nextMode),
      onOpenRepo: (fullName) => {
        const parsed = parseRepoInput(fullName);
        if (!parsed) return;
        navigate('radiography', true);
        void handleAnalyzeSingle(parsed.owner, parsed.repo);
      },
      onOpenToken: () => setTokenModalOpen(true),
      onToggleGuide: handleToggleGuide,
      onOpenShareCard: handleOpenShareCardCurrent,
      onLoadDemoRadiography: () => handleLoadDemoSingle('storytold/craft-anything'),
      onLoadDemoAtlas: handleOpenDemoAtlasFromPalette,
      onToggleAtlasDimension: bridge?.toggleDimension,
      onOpenAtlasWalk: bridge?.openWalkMode,
      onToggleAtlasLayout: bridge?.toggleLayoutMode,
      onToggleAtlasGravity: bridge?.toggleGravity,
      onOpenAtlasLens: bridge?.openLens,
      onStartAtlasTour: bridge?.startTour,
      onFocusAtlasItem: bridge?.focusItem,
    });
  }, [
    language,
    commandPaletteOpen,
    mode,
    radiographyAnalysis,
    comparedRepos,
    profileActiveRepo,
    profileAnalyses,
    recentRepos,
    atlasImportableRepos,
    navigate,
    handleAnalyzeSingle,
    handleToggleGuide,
    handleOpenShareCardCurrent,
    handleLoadDemoSingle,
    handleOpenDemoAtlasFromPalette,
  ]);

  return (
    <div className="flex min-h-screen flex-col pb-[calc(4.5rem+env(safe-area-inset-bottom))] sm:pb-0">
      <Header
        mode={mode}
        onModeChange={navigate}
        onCheckQuota={() => void syncRateLimit()}
        rateLimit={rateLimit}
        onOpenTokenModal={() => setTokenModalOpen(true)}
        guideOpen={guideOpen}
        onToggleGuide={handleToggleGuide}
        isBusy={isAnyLoading}
        onOpenCommandPalette={() => setCommandPaletteOpen(true)}
      />

      <div className="flex flex-1 items-start">
        <div className="flex min-h-[calc(100dvh-68px)] min-w-0 flex-1 flex-col">
          <main
            className={
              mode === 'atlas'
                ? 'rp-frame-atlas mx-auto flex-1 py-2.5 sm:py-3'
                : 'rp-frame mx-auto flex-1 py-5 sm:py-7'
            }
          >
            <ModePanel active={mode === 'radiography'}>
              <RadiographyView
                analysis={radiographyAnalysis}
                recentRepos={recentRepos}
                comparedRepoNames={comparedRepoNames}
                hasToken={Boolean(storedToken)}
                onAnalyze={handleAnalyzeSingle}
                onLoadDemo={handleLoadDemoSingle}
                onOpenTokenModal={() => setTokenModalOpen(true)}
                onAddToComparator={handleAddCurrentToComparator}
                onOpenShareCard={handleOpenShareCardRadiography}
              />
            </ModePanel>
            <ModePanel active={mode === 'profile'}>
              <ProfileExplorerView
                profile={profileData}
                repos={profileRepos}
                analyses={profileAnalyses}
                selectedRepoNames={profileSelected}
                activeRepoName={profileActiveRepo}
                loadingProfile={loadingProfile}
                isAnalyzing={isProfileAnalyzing}
                progress={profileProgress}
                error={profileError}
                hasToken={Boolean(storedToken)}
                comparedRepoNames={comparedRepoNames}
                onSearchProfile={handleSearchProfile}
                onLoadDemoProfile={handleLoadDemoProfile}
                onToggleSelectRepo={handleToggleProfileSelect}
                onSetSelectedRepos={handleSetProfileSelected}
                onAnalyzeSelected={handleAnalyzeProfileSelected}
                onCancelAnalysis={handleCancelProfileAnalysis}
                onSelectActiveRepo={setProfileActiveRepo}
                onRefreshSingleRepo={handleRefreshProfileSingleRepo}
                onSendAllToComparator={handleSendProfileToComparator}
                onAddSingleToComparator={handleAddCurrentToComparator}
                onOpenBotMonitor={handleOpenBotMonitorForOrg}
                onOpenTokenModal={() => setTokenModalOpen(true)}
                onOpenShareCard={handleOpenShareCardRadiography}
              />
            </ModePanel>
            <ModePanel active={mode === 'bot'}>
              <BotMonitorView
                initialDemo={initialDemo === 'bot'}
                hasToken={Boolean(storedToken)}
                shortcutId={botShortcutId}
                initialScope={botMonitorScope}
                initialBotHandle={botMonitorHandle}
                onOpenRepoRadiography={handleOpenRepoFromBotMonitor}
                onOpenTokenModal={() => setTokenModalOpen(true)}
              />
            </ModePanel>
            <ModePanel active={mode === 'comparator'}>
              <ComparatorView
                items={comparedRepos}
                watchlists={localizedWatchlists}
                rateLimit={rateLimit}
                isBatchScanning={isBatchScanning}
                scanProgress={scanProgress}
                batchError={batchError}
                onAddRepo={handleAddComparedRepo}
                onScanOrg={handleScanOrg}
                onCancelScan={handleCancelScan}
                onRemoveRepo={handleRemoveComparedRepo}
                onClearAll={handleClearCompared}
                onLoadWatchlist={handleLoadWatchlist}
                onSaveWatchlist={handleSaveWatchlist}
                onDeleteWatchlist={handleDeleteWatchlist}
                onOpenRadiography={handleOpenRadiographyFromComparator}
                onLoadDemoComparison={handleLoadDemoComparison}
                onOpenTokenModal={() => setTokenModalOpen(true)}
                onOpenShareCard={handleOpenShareCardComparator}
              />
            </ModePanel>
            <ModePanel active={mode === 'atlas'}>
              <CodeAtlasView
                hasToken={Boolean(storedToken)}
                watchlists={localizedWatchlists}
                importableRepoNames={atlasImportableRepos}
                onOpenRadiography={handleOpenRepoFromBotMonitor}
                onOpenTokenModal={() => setTokenModalOpen(true)}
                onOpenShareCard={handleOpenShareCardAtlas}
                atlasBridgeRef={atlasBridgeRef}
              />
            </ModePanel>
          </main>

          <footer className="text-xs text-zinc-500">
            <div className="rp-frame mx-auto flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/80 py-5">
              <span className="inline-flex items-center gap-2 font-semibold text-zinc-400">
                RepoPulse <span className="font-mono text-[11px] font-normal text-zinc-500">v2.1</span>
              </span>
              <span>{tr('Análisis local · Caché de 15 min · Ctrl+K paleta rápida')}</span>
            </div>
          </footer>
        </div>

        {guideOpen && (
          <GuideSidebar
            mode={mode}
            onNavigate={navigate}
            onClearHistory={handleClearHistory}
            hasToken={Boolean(storedToken)}
            onClose={handleToggleGuide}
            onOpenTokenModal={() => setTokenModalOpen(true)}
          />
        )}
      </div>

      {tokenModalOpen && (
        <TokenModal
          initialToken={storedToken}
          rateLimit={rateLimit}
          onClose={() => setTokenModalOpen(false)}
          onSaveToken={handleSaveToken}
        />
      )}

      {commandPaletteOpen && (
        <CommandPaletteModal
          commands={paletteCommands}
          onClose={() => setCommandPaletteOpen(false)}
        />
      )}

      {shareCardPayload && (
        <ShareCardModal
          payload={shareCardPayload}
          onClose={() => setShareCardPayload(null)}
        />
      )}
    </div>
  );
}
