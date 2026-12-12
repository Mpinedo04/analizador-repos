import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  Bot,
  Calendar,
  CheckCircle2,
  Clock,
  Code2,
  ExternalLink,
  Focus,
  GitMerge,
  GitPullRequest,
  KeyRound,
  ListChecks,
  Loader2,
  MessageSquare,
  Radar,
  RefreshCw,
  RotateCcw,
  Route,
  Search,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  GitHubApiError,
  fetchBotActivityReport,
  fetchBotBacklogSanitation,
  fetchGitHubProfileAndRepos,
  fetchSanitationSubsetBuckets,
} from '../../services/githubApi';
import type {
  BotBacklogSanitationReport,
  BotMonitorReport,
  BotRangePreset,
  ProfileRepoItem,
  SanitationSubsetBuckets,
} from '../../types/github';
import {
  BOT_REPO_PALETTE,
  MAX_MANUAL_BOT_REPOS,
  buildDemoBotMonitorReport,
  computeBotRepoSummaries,
  computeBotTransitions,
  formatDurationSpanish,
  formatEventDateTime,
  fromDateTimeLocalValue,
  getDemoBotOrgRepos,
  getPresetWindowMs,
  hydrateExactRepoSummaries,
  normalizeSelectedRepos,
  parseScopeInput,
  toDateTimeLocalValue,
} from '../../utils/botMonitor';
import {
  DEFAULT_BATCH_PATTERN,
  buildDemoBacklogSanitationReport,
} from '../../utils/botSanitation';
import { formatCompactNumber, formatRelativeDate } from '../../utils/format';
import { BotChanges } from '../Changes';
import { ModePanel } from '../ModePanel';
import { QueryPanel } from '../QueryPanel';
import { recordBot } from '../../services/snapshots';
import { RateLimitBanner } from '../RateLimitBanner';
import { InfoTooltip } from '../Tooltip';
import { BotBacklogSanitation } from './BotBacklogSanitation';
import { BotRepoPicker } from './BotRepoPicker';
import { BotRouteMap } from './BotRouteMap';
import { BotTimelineChart } from './BotTimelineChart';
import { BotWorkLog } from './BotWorkLog';

interface BotMonitorViewProps {
  hasToken: boolean;
  shortcutId: number;
  initialScope?: string;
  initialBotHandle?: string;
  onOpenRepoRadiography: (fullName: string, fromDemo?: boolean) => void;
  onOpenTokenModal: () => void;
}

type MonitorTab = 'sanitation' | 'route' | 'timeline' | 'worklog';

const RANGE_PRESETS: Array<{ key: Exclude<BotRangePreset, 'custom'>; label: string }> = [
  { key: '6h', label: '6 h' },
  { key: '24h', label: '24 h' },
  { key: '3d', label: '3 días' },
  { key: '7d', label: '1 semana' },
  { key: '14d', label: '2 semanas' },
  { key: '30d', label: '1 mes' },
  { key: '90d', label: '3 meses' },
  { key: '6m', label: '6 meses' },
];

export function BotMonitorView({
  hasToken,
  shortcutId,
  initialScope,
  initialBotHandle,
  onOpenRepoRadiography,
  onOpenTokenModal,
}: BotMonitorViewProps) {
  const defaultWindow = useMemo(() => getPresetWindowMs('30d'), []);

  const [botInput, setBotInput] = useState(initialBotHandle || 'autocraft-bot[bot]');
  const [scopeInput, setScopeInput] = useState(initialScope ?? 'storytold');
  const [rangePreset, setRangePreset] = useState<BotRangePreset>('30d');
  const [fromValue, setFromValue] = useState(() => toDateTimeLocalValue(defaultWindow.fromMs));
  const [toValue, setToValue] = useState(() => toDateTimeLocalValue(defaultWindow.toMs));
  const [validationError, setValidationError] = useState<string | null>(null);

  const [reportRange, setReportRange] = useState<BotRangePreset>('30d');
  const [report, setReport] = useState<BotMonitorReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{
    message: string;
    isRateLimit: boolean;
    resetAt?: number | null;
  } | null>(null);

  const [activeTab, setActiveTab] = useState<MonitorTab>('sanitation');
  const [hoveredRepoFullName, setHoveredRepoFullName] = useState<string | null>(null);
  const [visibleRepos, setVisibleRepos] = useState<Set<string>>(() => new Set());

  // Backlog Sanitation tab state (shares unified visibleRepos + hoveredRepoFullName)
  const [batchPattern, setBatchPattern] = useState<string>(DEFAULT_BATCH_PATTERN);
  const [sanitationReport, setSanitationReport] = useState<BotBacklogSanitationReport | null>(null);
  const [loadingSanitation, setLoadingSanitation] = useState(false);
  const [sanitationError, setSanitationError] = useState<string | null>(null);
  const [subsetState, setSubsetState] = useState<{
    sig: string;
    data: SanitationSubsetBuckets;
  } | null>(null);
  const [loadingSubset, setLoadingSubset] = useState(false);
  const [subsetError, setSubsetError] = useState<string | null>(null);
  const [subsetRetryTick, setSubsetRetryTick] = useState(0);

  // Manual pre-analysis repository selector state (for organization/owner scopes)
  const [orgCatalog, setOrgCatalog] = useState<ProfileRepoItem[]>([]);
  const [orgCatalogMode, setOrgCatalogMode] = useState<'live' | 'demo' | null>(null);
  const [loadingOrgCatalog, setLoadingOrgCatalog] = useState(false);
  const [orgCatalogError, setOrgCatalogError] = useState<string | null>(null);
  const [pickerExpanded, setPickerExpanded] = useState(false);
  const [manualSelectedRepos, setManualSelectedRepos] = useState<string[]>([]);

  const abortRef = useRef<AbortController | null>(null);
  const sanitationAbortRef = useRef<AbortController | null>(null);
  const subsetAbortRef = useRef<AbortController | null>(null);
  const orgCatalogAbortRef = useRef<AbortController | null>(null);
  const lastSanitationKeyRef = useRef<string>('');
  const pendingForceSanitationRef = useRef<boolean>(false);

  const parsedScopeInput = useMemo(() => parseScopeInput(scopeInput), [scopeInput]);
  const currentOrgLower =
    parsedScopeInput.kind === 'org' ? parsedScopeInput.displayScope.toLowerCase() : '';
  const prevOrgLowerRef = useRef<string>(currentOrgLower);

  // Sync when navigated from Profile Explorer shortcut
  useEffect(() => {
    if (initialScope !== undefined) {
      setScopeInput(initialScope);
    }
    if (initialBotHandle) {
      setBotInput(initialBotHandle);
    }
    setValidationError(null);
  }, [initialScope, initialBotHandle, shortcutId]);

  // Reset manual repo selection & org catalog whenever the user switches to a different org/scope
  useEffect(() => {
    if (prevOrgLowerRef.current !== currentOrgLower) {
      prevOrgLowerRef.current = currentOrgLower;
      orgCatalogAbortRef.current?.abort();
      setOrgCatalog([]);
      setOrgCatalogMode(null);
      setLoadingOrgCatalog(false);
      setOrgCatalogError(null);
      setPickerExpanded(false);
      setManualSelectedRepos([]);
    }
  }, [currentOrgLower]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      sanitationAbortRef.current?.abort();
      subsetAbortRef.current?.abort();
      orgCatalogAbortRef.current?.abort();
    };
  }, []);

  const parsedRangeMs = useMemo(() => {
    const f = fromDateTimeLocalValue(fromValue);
    const t = fromDateTimeLocalValue(toValue);
    if (f === null || t === null) return null;
    return { fromMs: f, toMs: t };
  }, [fromValue, toValue]);

  const executeLiveMonitor = useCallback(
    async (
      targetBot: string,
      targetScope: string,
      fromMs: number,
      toMs: number,
      forceRefresh = false,
      selectedReposOverride?: string[],
      submittedRange = rangePreset
    ) => {
      if (!targetBot.trim()) {
        setValidationError('Introduce el nombre del bot o usuario (ej. autocraft-bot[bot]).');
        return;
      }
      if (fromMs >= toMs) {
        setValidationError('La fecha «Desde» debe ser anterior a la fecha «Hasta».');
        return;
      }

      const parsedTargetScope = parseScopeInput(targetScope);
      const effectiveSelected =
        parsedTargetScope.kind === 'org'
          ? normalizeSelectedRepos(selectedReposOverride ?? manualSelectedRepos)
          : [];

      // If catalog was loaded from offline Demo, clear it so opening picker in Live mode fetches GitHub repos
      if (orgCatalogMode === 'demo') {
        setOrgCatalog([]);
        setOrgCatalogMode(null);
        setOrgCatalogError(null);
      }

      setValidationError(null);
      setError(null);
      setSanitationError(null);
      setSanitationReport(null);
      setSubsetState(null);
      setSubsetError(null);
      lastSanitationKeyRef.current = '';
      pendingForceSanitationRef.current = forceRefresh;
      abortRef.current?.abort();
      sanitationAbortRef.current?.abort();
      subsetAbortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);

      try {
        const res = await fetchBotActivityReport({
          botHandle: targetBot,
          scope: targetScope,
          fromMs,
          toMs,
          selectedRepos: effectiveSelected.length > 0 ? effectiveSelected : undefined,
          forceRefresh,
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          recordBot(res, submittedRange);
          setReportRange(submittedRange);
          setReport(res);
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        setError({
          message:
            err instanceof GitHubApiError
              ? err.message
              : 'No se pudo consultar la actividad del bot en GitHub.',
          isRateLimit: err instanceof GitHubApiError && err.type === 'rate_limit',
          resetAt: err instanceof GitHubApiError ? err.resetAt : null,
        });
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    },
    [manualSelectedRepos, orgCatalogMode, rangePreset]
  );

  const loadDemoForRange = useCallback(
    (
      fromMs: number,
      toMs: number,
      scopeOverride?: string,
      botOverride?: string,
      patternOverride?: string,
      selectedReposOverride?: string[]
    ) => {
      abortRef.current?.abort();
      sanitationAbortRef.current?.abort();
      subsetAbortRef.current?.abort();
      orgCatalogAbortRef.current?.abort();
      setLoading(false);
      setLoadingSanitation(false);
      setLoadingSubset(false);
      setLoadingOrgCatalog(false);
      setError(null);
      setSanitationError(null);
      setOrgCatalogError(null);
      setValidationError(null);
      setSubsetState(null);
      setSubsetError(null);
      const nextBot = botOverride ?? 'autocraft-bot[bot]';
      const nextScope = scopeOverride ?? 'storytold';
      const nextPattern = patternOverride ?? batchPattern;
      const parsedNextScope = parseScopeInput(nextScope);
      const effectiveSelected =
        parsedNextScope.kind === 'org'
          ? normalizeSelectedRepos(selectedReposOverride ?? manualSelectedRepos)
          : [];

      setBotInput(nextBot);
      setScopeInput(nextScope);
      if (parsedNextScope.kind === 'org') {
        setOrgCatalog(getDemoBotOrgRepos(parsedNextScope.displayScope));
        setOrgCatalogMode('demo');
      }
      setReport(
        buildDemoBotMonitorReport(
          fromMs,
          toMs,
          nextScope,
          nextBot,
          effectiveSelected.length > 0 ? effectiveSelected : undefined
        )
      );
      setSanitationReport(
        buildDemoBacklogSanitationReport({
          fromMs,
          toMs,
          scope: nextScope,
          botHandle: nextBot,
          batchPattern: nextPattern,
          selectedRepos: effectiveSelected.length > 0 ? effectiveSelected : undefined,
        })
      );
    },
    [batchPattern, manualSelectedRepos]
  );

  const isSameDemoOrg = Boolean(
    report?.isDemo &&
      parsedScopeInput.kind === 'org' &&
      parsedScopeInput.displayScope.toLowerCase() === (report.scope || 'storytold').toLowerCase()
  );

  const handleOpenRepoPicker = useCallback(async () => {
    if (parsedScopeInput.kind !== 'org' || !parsedScopeInput.displayScope) return;
    const orgName = parsedScopeInput.displayScope;

    if (isSameDemoOrg) {
      setOrgCatalog(getDemoBotOrgRepos(orgName));
      setOrgCatalogMode('demo');
      setOrgCatalogError(null);
      setPickerExpanded(true);
      return;
    }

    orgCatalogAbortRef.current?.abort();
    const controller = new AbortController();
    orgCatalogAbortRef.current = controller;
    setLoadingOrgCatalog(true);
    setOrgCatalogError(null);
    setPickerExpanded(true);

    try {
      const { repos } = await fetchGitHubProfileAndRepos(orgName, controller.signal);
      if (!controller.signal.aborted) {
        setOrgCatalog(repos);
        setOrgCatalogMode('live');
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setOrgCatalogError(
        err instanceof GitHubApiError
          ? err.message
          : `No se pudieron listar los repositorios de ${orgName}.`
      );
    } finally {
      if (!controller.signal.aborted) {
        setLoadingOrgCatalog(false);
      }
    }
  }, [parsedScopeInput, isSameDemoOrg]);

  const handleToggleManualRepo = useCallback((fullName: string) => {
    setManualSelectedRepos((prev) => {
      const lower = fullName.toLowerCase();
      if (prev.some((r) => r.toLowerCase() === lower)) {
        return prev.filter((r) => r.toLowerCase() !== lower);
      }
      if (prev.length >= MAX_MANUAL_BOT_REPOS) return prev;
      return [...prev, fullName];
    });
  }, []);

  const handleSetManualRepos = useCallback((fullNames: string[]) => {
    setManualSelectedRepos(normalizeSelectedRepos(fullNames));
  }, []);

  const handleApplyManualRepos = useCallback(
    (reposOverride?: string[]) => {
      const nextSelected = normalizeSelectedRepos(reposOverride ?? manualSelectedRepos);
      if (reposOverride !== undefined) {
        setManualSelectedRepos(nextSelected);
      }
      setPickerExpanded(false);

      const win =
        parsedRangeMs && parsedRangeMs.fromMs < parsedRangeMs.toMs
          ? parsedRangeMs
          : report
            ? { fromMs: report.fromMs, toMs: report.toMs }
            : getPresetWindowMs('30d');

      if (isSameDemoOrg) {
        loadDemoForRange(
          win.fromMs,
          win.toMs,
          scopeInput || report?.scope || 'storytold',
          botInput || report?.botHandle,
          batchPattern,
          nextSelected
        );
      } else {
        void executeLiveMonitor(botInput, scopeInput, win.fromMs, win.toMs, false, nextSelected);
      }
    },
    [
      manualSelectedRepos,
      parsedRangeMs,
      report,
      isSameDemoOrg,
      scopeInput,
      botInput,
      batchPattern,
      loadDemoForRange,
      executeLiveMonitor,
    ]
  );

  const hasPendingManualSelection = useMemo(() => {
    if (!report) return false;
    const active = normalizeSelectedRepos(report.selectedRepos)
      .map((r) => r.toLowerCase())
      .sort()
      .join(',');
    const draft = normalizeSelectedRepos(manualSelectedRepos)
      .map((r) => r.toLowerCase())
      .sort()
      .join(',');
    return active !== draft;
  }, [report, manualSelectedRepos]);

  const handleSelectPreset = (preset: Exclude<BotRangePreset, 'custom'>) => {
    const win = getPresetWindowMs(preset);
    setRangePreset(preset);
    setFromValue(toDateTimeLocalValue(win.fromMs));
    setToValue(toDateTimeLocalValue(win.toMs));
    setValidationError(null);

    if (isSameDemoOrg && report) {
      loadDemoForRange(
        win.fromMs,
        win.toMs,
        scopeInput || report.scope,
        botInput || report.botHandle,
        batchPattern,
        manualSelectedRepos
      );
    } else if (report) {
      void executeLiveMonitor(
        botInput,
        scopeInput,
        win.fromMs,
        win.toMs,
        false,
        manualSelectedRepos,
        preset
      );
    }
  };

  const handleSetUntilNow = () => {
    const now = Date.now();
    setToValue(toDateTimeLocalValue(now));
    setRangePreset('custom');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!parsedRangeMs) {
      setValidationError('Selecciona fechas y horas válidas para el rango.');
      return;
    }
    if (parsedRangeMs.fromMs >= parsedRangeMs.toMs) {
      setValidationError('La fecha «Desde» debe ser anterior a la fecha «Hasta».');
      return;
    }
    setPickerExpanded(false);
    void executeLiveMonitor(
      botInput,
      scopeInput,
      parsedRangeMs.fromMs,
      parsedRangeMs.toMs,
      false,
      manualSelectedRepos
    );
  };

  const handleQuickAutoCraftLive = () => {
    const win =
      parsedRangeMs && parsedRangeMs.fromMs < parsedRangeMs.toMs
        ? parsedRangeMs
        : getPresetWindowMs('30d');
    const keepSelection = currentOrgLower === 'storytold' ? manualSelectedRepos : [];
    if (currentOrgLower !== 'storytold') {
      setManualSelectedRepos([]);
    }
    setBotInput('autocraft-bot[bot]');
    setScopeInput('storytold');
    setPickerExpanded(false);
    void executeLiveMonitor(
      'autocraft-bot[bot]',
      'storytold',
      win.fromMs,
      win.toMs,
      false,
      keepSelection
    );
  };

  const handleQuickDemo = () => {
    const win =
      parsedRangeMs && parsedRangeMs.fromMs < parsedRangeMs.toMs
        ? parsedRangeMs
        : getPresetWindowMs('30d');
    const keepSelection = currentOrgLower === 'storytold' ? manualSelectedRepos : [];
    if (currentOrgLower !== 'storytold') {
      setManualSelectedRepos([]);
    }
    loadDemoForRange(
      win.fromMs,
      win.toMs,
      'storytold',
      'autocraft-bot[bot]',
      batchPattern,
      keepSelection
    );
  };

  const handleRefreshLive = () => {
    if (!report || report.isDemo) return;
    const win = reportRange === 'custom' ? report : getPresetWindowMs(reportRange);
    setFromValue(toDateTimeLocalValue(win.fromMs));
    setToValue(toDateTimeLocalValue(win.toMs));
    setRangePreset(reportRange);
    setBotInput(report.botHandle);
    setScopeInput(report.scope);
    setManualSelectedRepos(report.selectedRepos ?? []);
    void executeLiveMonitor(
      report.botHandle, report.scope, win.fromMs, win.toMs, true, report.selectedRepos ?? [], reportRange
    );
  };

  // Full repo summaries: prefer exact GraphQL per-repo counts when present (zero truncation!)
  const fullRepoSummaries = useMemo(() => {
    if (!report) return [];
    if (report.exactRepoSummaries && report.exactRepoSummaries.length > 0) {
      return hydrateExactRepoSummaries(report.exactRepoSummaries);
    }
    return computeBotRepoSummaries(report.events);
  }, [report]);

  // Unified color map covering BOTH bot-visited repos and sanitation-only org repos (e.g. stuck without bot)
  const stableColorMap = useMemo(() => {
    const map = new Map<string, string>();
    fullRepoSummaries.forEach((r) => {
      map.set(r.repoFullName.toLowerCase(), r.color);
    });
    let nextIdx = fullRepoSummaries.length;
    for (const sRepo of sanitationReport?.repos ?? []) {
      const k = sRepo.repoFullName.toLowerCase();
      if (!map.has(k)) {
        map.set(k, BOT_REPO_PALETTE[nextIdx % BOT_REPO_PALETTE.length]);
        nextIdx += 1;
      }
    }
    return map;
  }, [fullRepoSummaries, sanitationReport]);

  const allUnifiedRepoKeys = useMemo(() => {
    const set = new Set<string>();
    fullRepoSummaries.forEach((r) => set.add(r.repoFullName.toLowerCase()));
    (sanitationReport?.repos ?? []).forEach((r) => set.add(r.repoFullName.toLowerCase()));
    return set;
  }, [fullRepoSummaries, sanitationReport]);

  const reportSig = useMemo(
    () =>
      report
        ? `${report.botHandle}|${report.scope}|${(report.selectedRepos ?? []).join(',')}|${report.fromMs}|${report.toMs}|${report.fetchedAt}`
        : '',
    [report]
  );

  // Live GraphQL fetcher for "Saneamiento del Backlog"
  const loadLiveSanitation = useCallback(
    async (
      targetReport: BotMonitorReport,
      pattern: string,
      forceRefresh = false
    ) => {
      if (targetReport.isDemo || !hasToken) return;
      sanitationAbortRef.current?.abort();
      const controller = new AbortController();
      sanitationAbortRef.current = controller;

      setLoadingSanitation(true);
      setSanitationError(null);
      setSubsetState(null);
      setSubsetError(null);

      try {
        const res = await fetchBotBacklogSanitation({
          botHandle: targetReport.botHandle,
          scope: targetReport.scope,
          fromMs: targetReport.fromMs,
          toMs: targetReport.toMs,
          batchPattern: pattern,
          selectedRepos: targetReport.selectedRepos,
          knownRepos: fullRepoSummaries.map((r) => ({
            repoFullName: r.repoFullName,
            repoShortName: r.repoShortName,
            repoUrl: r.repoUrl,
          })),
          forceRefresh,
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setSanitationReport(res);
          // Add newly discovered org repos (e.g. stuck without bot) into visibleRepos without resetting user filters
          setVisibleRepos((prev) => {
            const next = new Set(prev);
            res.repos.forEach((r) => next.add(r.repoFullName.toLowerCase()));
            return next;
          });
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        setSanitationError(
          err instanceof GitHubApiError
            ? err.message
            : 'No se pudo cargar el análisis de Saneamiento del Backlog.'
        );
      } finally {
        if (!controller.signal.aborted) {
          setLoadingSanitation(false);
        }
      }
    },
    [hasToken, fullRepoSummaries]
  );

  // Auto-load live Backlog Sanitation when user opens/is on the Sanitation tab with a token
  useEffect(() => {
    if (!report || report.isDemo || activeTab !== 'sanitation' || !hasToken) return;
    const reqKey = `${reportSig}|${batchPattern}`;
    if (lastSanitationKeyRef.current === reqKey) return;
    lastSanitationKeyRef.current = reqKey;
    const force = pendingForceSanitationRef.current;
    pendingForceSanitationRef.current = false;
    void loadLiveSanitation(report, batchPattern, force);
  }, [report, reportSig, activeTab, hasToken, batchPattern, loadLiveSanitation]);

  const handleApplyBatchPattern = useCallback(
    (nextPattern: string) => {
      setBatchPattern(nextPattern);
      if (report?.isDemo) {
        setSanitationReport(
          buildDemoBacklogSanitationReport({
            fromMs: report.fromMs,
            toMs: report.toMs,
            scope: report.scope,
            botHandle: report.botHandle,
            batchPattern: nextPattern,
            selectedRepos: report.selectedRepos,
          })
        );
      } else if (report && hasToken) {
        lastSanitationKeyRef.current = `${reportSig}|${nextPattern}`;
        void loadLiveSanitation(report, nextPattern, false);
      }
    },
    [report, reportSig, hasToken, loadLiveSanitation]
  );

  useEffect(() => {
    const initialKeys = new Set<string>();
    fullRepoSummaries.forEach((r) => initialKeys.add(r.repoFullName.toLowerCase()));
    (report?.selectedRepos ?? []).forEach((r) => initialKeys.add(r.toLowerCase()));
    if (report?.isDemo) {
      (sanitationReport?.repos ?? []).forEach((r) =>
        initialKeys.add(r.repoFullName.toLowerCase())
      );
    }
    setVisibleRepos(initialKeys);
    setHoveredRepoFullName(null);
    setSubsetState(null);
    setSubsetError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportSig]);

  // Recalculate exact live GraphQL evolutionary buckets when user hides/solos repos
  const visibleSanitationNames = useMemo(() => {
    if (!sanitationReport) return [];
    return sanitationReport.repos
      .filter((r) => visibleRepos.has(r.repoFullName.toLowerCase()))
      .map((r) => r.repoFullName);
  }, [sanitationReport, visibleRepos]);

  const hiddenSanitationNames = useMemo(() => {
    if (!sanitationReport) return [];
    return sanitationReport.repos
      .filter((r) => !visibleRepos.has(r.repoFullName.toLowerCase()))
      .map((r) => r.repoFullName);
  }, [sanitationReport, visibleRepos]);

  const subsetSig = useMemo(
    () =>
      `${reportSig}|${sanitationReport?.batchPattern ?? ''}|${visibleSanitationNames.join(',').toLowerCase()}|${hiddenSanitationNames.join(',').toLowerCase()}`,
    [reportSig, sanitationReport?.batchPattern, visibleSanitationNames, hiddenSanitationNames]
  );

  const activeSubsetBuckets =
    subsetState && subsetState.sig === subsetSig ? subsetState.data : null;

  useEffect(() => {
    subsetAbortRef.current?.abort();
    setSubsetState((prev) => (prev && prev.sig === subsetSig ? prev : null));
    setSubsetError(null);

    if (
      !sanitationReport ||
      sanitationReport.isDemo ||
      !hasToken ||
      hiddenSanitationNames.length === 0 ||
      visibleSanitationNames.length === 0
    ) {
      setLoadingSubset(false);
      return;
    }

    setLoadingSubset(true);
    const reqSig = subsetSig;
    const timer = setTimeout(() => {
      subsetAbortRef.current?.abort();
      const controller = new AbortController();
      subsetAbortRef.current = controller;

      fetchSanitationSubsetBuckets({
        scope: sanitationReport.scope,
        visibleFullNames: visibleSanitationNames,
        hiddenFullNames: hiddenSanitationNames,
        hasExplicitSelection: Boolean(sanitationReport.selectedRepos?.length),
        fromMs: sanitationReport.fromMs,
        toMs: sanitationReport.toMs,
        batchPattern: sanitationReport.batchPattern,
        forceRefresh: subsetRetryTick > 0,
        signal: controller.signal,
      })
        .then((res) => {
          if (!controller.signal.aborted) {
            setSubsetState({ sig: reqSig, data: res });
            setSubsetError(null);
          }
        })
        .catch((err) => {
          if ((err as Error)?.name === 'AbortError' || controller.signal.aborted) return;
          setSubsetError(
            err instanceof GitHubApiError
              ? err.message
              : 'No se pudieron recalcular las curvas del subconjunto filtrado.'
          );
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setLoadingSubset(false);
          }
        });
    }, 180);

    return () => {
      clearTimeout(timer);
    };
  }, [
    sanitationReport,
    hasToken,
    subsetSig,
    subsetRetryTick,
    visibleSanitationNames,
    hiddenSanitationNames,
  ]);

  const botRepoKeys = useMemo(
    () => new Set(fullRepoSummaries.map((r) => r.repoFullName.toLowerCase())),
    [fullRepoSummaries]
  );
  const sanitationRepoKeys = useMemo(
    () => new Set((sanitationReport?.repos ?? []).map((r) => r.repoFullName.toLowerCase())),
    [sanitationReport]
  );

  const toggleRepoVisibility = useCallback(
    (repoFullName: string) => {
      const key = repoFullName.toLowerCase();
      setVisibleRepos((prev) => {
        const next = new Set(prev);
        if (next.has(key)) {
          if (next.size <= 1) return prev;
          next.delete(key);
          // Prevent leaving the currently active tab completely empty when toggling a repo
          if (activeTab === 'sanitation' && sanitationRepoKeys.size > 0) {
            const anySanitationLeft = Array.from(next).some((k) => sanitationRepoKeys.has(k));
            if (!anySanitationLeft) return prev;
          } else if (activeTab !== 'sanitation' && botRepoKeys.size > 0) {
            const anyBotLeft = Array.from(next).some((k) => botRepoKeys.has(k));
            if (!anyBotLeft) return prev;
          }
        } else {
          next.add(key);
        }
        return next;
      });
    },
    [activeTab, botRepoKeys, sanitationRepoKeys]
  );

  const soloRepo = useCallback((repoFullName: string) => {
    setVisibleRepos(new Set([repoFullName.toLowerCase()]));
  }, []);

  const showAllRepos = useCallback(() => {
    setVisibleRepos(new Set(allUnifiedRepoKeys));
  }, [allUnifiedRepoKeys]);

  const visibleEvents = useMemo(() => {
    if (!report) return [];
    if (visibleRepos.size === 0) return report.events;
    return report.events.filter((ev) => visibleRepos.has(ev.repoFullName.toLowerCase()));
  }, [report, visibleRepos]);

  const activeRepoSummaries = useMemo(() => {
    if (report?.exactRepoSummaries && report.exactRepoSummaries.length > 0) {
      const filteredExact =
        visibleRepos.size === 0
          ? report.exactRepoSummaries
          : report.exactRepoSummaries.filter((r) =>
              visibleRepos.has(r.repoFullName.toLowerCase())
            );
      return hydrateExactRepoSummaries(filteredExact, stableColorMap);
    }
    return computeBotRepoSummaries(visibleEvents, stableColorMap);
  }, [report, visibleRepos, visibleEvents, stableColorMap]);

  const activeRepoSummaryMap = useMemo(
    () => new Map(activeRepoSummaries.map((r) => [r.repoFullName.toLowerCase(), r])),
    [activeRepoSummaries]
  );

  const hiddenRepoCount = Math.max(0, fullRepoSummaries.length - activeRepoSummaries.length);

  const visibleActiveOpenPrs = useMemo(() => {
    if (!report) return [];
    if (visibleRepos.size === 0 || fullRepoSummaries.length === 0) return report.activeOpenPrs;
    // When user actively filtered/isolated repos, strictly show open PRs from visible repos only
    if (hiddenRepoCount > 0) {
      return report.activeOpenPrs.filter((pr) => visibleRepos.has(pr.repoFullName.toLowerCase()));
    }
    return report.activeOpenPrs;
  }, [report, visibleRepos, fullRepoSummaries, hiddenRepoCount]);

  // Recalculate KPI metrics over filtered repos when user hides repos, or use exact report totals when all visible
  const displayTotals = useMemo(() => {
    if (!report) return null;
    if (hiddenRepoCount === 0) return report.totals;

    const { hops } = computeBotTransitions(visibleEvents);
    if (report.exactRepoSummaries && report.exactRepoSummaries.length > 0) {
      return {
        prsCreated: activeRepoSummaries.reduce((acc, r) => acc + r.prsCreated, 0),
        prsMerged: activeRepoSummaries.reduce((acc, r) => acc + r.prsMerged, 0),
        prsOpenInRange: visibleEvents.filter(
          (e) => e.kind === 'pr_created' && e.state === 'OPEN'
        ).length,
        issuesSolved: activeRepoSummaries.reduce((acc, r) => acc + r.issuesSolved, 0),
        issuesCreated: activeRepoSummaries.reduce((acc, r) => acc + r.issuesCreated, 0),
        triageActions: activeRepoSummaries.reduce((acc, r) => acc + r.triageActions, 0),
        reposVisited: activeRepoSummaries.length,
        repoSwitches: hops.length,
        additions: activeRepoSummaries.reduce((acc, r) => acc + r.additions, 0),
        deletions: activeRepoSummaries.reduce((acc, r) => acc + r.deletions, 0),
      };
    }

    const prsCreatedEvs = visibleEvents.filter((e) => e.kind === 'pr_created');
    return {
      prsCreated: prsCreatedEvs.length,
      prsMerged: visibleEvents.filter((e) => e.kind === 'pr_merged').length,
      prsOpenInRange: prsCreatedEvs.filter((e) => e.state === 'OPEN').length,
      issuesSolved: visibleEvents.filter((e) => e.kind === 'issue_solved').length,
      issuesCreated: visibleEvents.filter((e) => e.kind === 'issue_created').length,
      triageActions: visibleEvents.filter((e) => e.kind === 'triage_comment').length,
      reposVisited: activeRepoSummaries.length,
      repoSwitches: hops.length,
      additions: activeRepoSummaries.reduce((acc, r) => acc + r.additions, 0),
      deletions: activeRepoSummaries.reduce((acc, r) => acc + r.deletions, 0),
    };
  }, [report, hiddenRepoCount, visibleEvents, activeRepoSummaries]);

  const ribbonTotalActions = useMemo(
    () => activeRepoSummaries.reduce((acc, r) => acc + r.totalActions, 0),
    [activeRepoSummaries]
  );

  const latestEvent = visibleEvents.length > 0 ? visibleEvents[visibleEvents.length - 1] : null;
  const hoveredKey = hoveredRepoFullName ? hoveredRepoFullName.toLowerCase() : null;
  const isHoveredVisible = hoveredKey ? visibleRepos.has(hoveredKey) : false;

  const currentRangeDuration =
    parsedRangeMs && parsedRangeMs.toMs > parsedRangeMs.fromMs
      ? formatDurationSpanish(parsedRangeMs.toMs - parsedRangeMs.fromMs)
      : null;

  return (
    <div className="space-y-4">
      <QueryPanel title="Monitor Bot" editRequest={shortcutId} editLabel="Bot, repos y fechas" result={reportSig || null}>
        <section className="rounded-2xl border border-zinc-800/90 bg-[#111114] p-5 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <div className="flex items-center gap-2">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-indigo-500/35 bg-indigo-500/15 text-indigo-300">
                  <Bot className="h-4 w-4" />
                </div>
                <h1 className="text-lg font-semibold tracking-tight text-zinc-100 sm:text-xl">
                  Monitor de Bot &amp; Agente GitHub
                </h1>
                <InfoTooltip
                  text="Rastrea en tiempo real a qué repositorios salta un bot (como AutoCraft de storytold), qué Pull Requests abre/mergea, qué issues soluciona y en qué está trabajando en cualquier rango personalizado de fechas y horas."
                  align="left"
                />
              </div>
              <p className="mt-1 text-xs text-zinc-400 sm:text-sm">
                Sigue la ruta de <span className="font-mono text-zinc-200">autocraft-bot[bot]</span>{' '}
                (o cualquier bot/desarrollador) por toda la familia{' '}
                <span className="font-mono text-zinc-200">storytold</span> en el rango exacto que elijas.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleQuickAutoCraftLive}
                disabled={loading}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-300 transition-colors hover:bg-emerald-500/20 disabled:opacity-50"
              >
                <Radar className="h-3.5 w-3.5" />
                AutoCraft en vivo (storytold)
              </button>

              <button
                type="button"
                onClick={handleQuickDemo}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/80 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-indigo-500/40 hover:text-indigo-300"
              >
                <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
                Probar Demo AutoCraft
              </button>
            </div>
          </div>

          {/* Form: Target Bot + Org/Repo Scope + Custom Date/Time Window */}
          <form onSubmit={handleSubmit} className="mt-5 space-y-3.5">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
              <div className="md:col-span-5">
                <label
                  htmlFor="bot-handle-input"
                  className="mb-1 block text-[11px] font-medium text-zinc-400"
                >
                  Bot / App / Usuario de GitHub
                </label>
                <div className="relative">
                  <Bot className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                  <input
                    id="bot-handle-input"
                    type="text"
                    value={botInput}
                    onChange={(e) => setBotInput(e.target.value)}
                    placeholder="autocraft-bot[bot] o dependabot[bot]"
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 py-2.5 pl-9 pr-3 font-mono text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500/60 focus:outline-none sm:text-sm"
                  />
                </div>
              </div>

              <div className="md:col-span-4">
                <label
                  htmlFor="bot-scope-input"
                  className="mb-1 block text-[11px] font-medium text-zinc-400"
                >
                  Organización o repo <span className="text-zinc-500">(vacío = todo GitHub)</span>
                </label>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                  <input
                    id="bot-scope-input"
                    type="text"
                    value={scopeInput}
                    onChange={(e) => setScopeInput(e.target.value)}
                    placeholder="storytold o storytold/photocraft"
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 py-2.5 pl-9 pr-3 font-mono text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500/60 focus:outline-none sm:text-sm"
                  />
                </div>
              </div>

              <div className="flex items-end gap-2 md:col-span-3">
                <button
                  type="submit"
                  disabled={loading}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-500 px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
                >
                  {loading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Rastreando...
                    </>
                  ) : (
                    <>
                      <Activity className="h-4 w-4" />
                      Monitorizar
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Manual Pre-Analysis Organization Repository Picker */}
            {parsedScopeInput.kind === 'org' && parsedScopeInput.displayScope && (
              <BotRepoPicker
                orgName={parsedScopeInput.displayScope}
                repos={orgCatalog}
                loading={loadingOrgCatalog}
                error={orgCatalogError}
                expanded={pickerExpanded}
                isDemoMode={isSameDemoOrg}
                selectedRepos={manualSelectedRepos}
                hasPendingSelection={hasPendingManualSelection}
                onOpenPicker={() => {
                  void handleOpenRepoPicker();
                }}
                onToggleExpanded={() => setPickerExpanded((prev) => !prev)}
                onToggleRepo={handleToggleManualRepo}
                onSetSelectedRepos={handleSetManualRepos}
                onApplySelection={handleApplyManualRepos}
              />
            )}

            {/* Preset & Custom Date/Time Picker Strip */}
            <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/65 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium text-zinc-400">
                    <Calendar className="h-3.5 w-3.5 text-indigo-400" />
                    Rango:
                  </span>
                  {RANGE_PRESETS.map((p) => (
                    <button
                      key={p.key}
                      type="button"
                      aria-pressed={rangePreset === p.key}
                      onClick={() => handleSelectPreset(p.key)}
                      className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        rangePreset === p.key
                          ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200'
                          : 'border-zinc-800 bg-zinc-900/70 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                  <button type="button" onClick={() => setRangePreset('custom')} aria-pressed={rangePreset === 'custom'}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                      rangePreset === 'custom'
                        ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                        : 'border-zinc-800/70 bg-zinc-950 text-zinc-500'
                    }`}
                  >
                    Personalizado
                  </button>
                </div>

                {currentRangeDuration && (
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-zinc-400">
                    <Clock className="h-3 w-3 text-zinc-500" />
                    Ventana: <strong className="text-zinc-200">{currentRangeDuration}</strong>
                  </span>
                )}
              </div>

              {/* Exact Custom From / To Date-Time Inputs */}
              {rangePreset === 'custom' && (
              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                <div className="sm:col-span-5">
                  <label
                    htmlFor="bot-from-datetime"
                    className="mb-1 block text-[10px] font-medium uppercase tracking-wider text-zinc-500"
                  >
                    Desde (fecha y hora local)
                  </label>
                  <input
                    id="bot-from-datetime"
                    type="datetime-local"
                    value={fromValue}
                    onChange={(e) => {
                      setFromValue(e.target.value);
                      setRangePreset('custom');
                      setValidationError(null);
                    }}
                    style={{ colorScheme: 'dark' }}
                    className="w-full rounded-lg border border-zinc-800 bg-[#111114] px-3 py-1.5 font-mono text-xs text-zinc-200 focus:border-cyan-500/50 focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-5">
                  <label
                    htmlFor="bot-to-datetime"
                    className="mb-1 block text-[10px] font-medium uppercase tracking-wider text-zinc-500"
                  >
                    Hasta (fecha y hora local)
                  </label>
                  <input
                    id="bot-to-datetime"
                    type="datetime-local"
                    value={toValue}
                    onChange={(e) => {
                      setToValue(e.target.value);
                      setRangePreset('custom');
                      setValidationError(null);
                    }}
                    style={{ colorScheme: 'dark' }}
                    className="w-full rounded-lg border border-zinc-800 bg-[#111114] px-3 py-1.5 font-mono text-xs text-zinc-200 focus:border-cyan-500/50 focus:outline-none"
                  />
                </div>

                <div className="flex items-end gap-1.5 sm:col-span-2">
                  <button
                    type="button"
                    onClick={handleSetUntilNow}
                    title="Fijar «Hasta» al instante actual"
                    className="w-full rounded-lg border border-zinc-800 bg-zinc-900/90 px-2.5 py-1.5 text-[11px] font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white"
                  >
                    Hasta ahora
                  </button>
                </div>
              </div>

              )}
              {report?.isDemo && rangePreset === 'custom' && parsedRangeMs && parsedRangeMs.fromMs < parsedRangeMs.toMs && (
                <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-indigo-500/25 bg-indigo-500/[0.07] px-3 py-1.5 text-[11px] text-indigo-200">
                  <span>Estás en modo Demo: aplica el rango personalizado al demo o pulsa «Monitorizar» para consultar GitHub en vivo.</span>
                  <button
                    type="button"
                    onClick={() =>
                      loadDemoForRange(
                        parsedRangeMs.fromMs,
                        parsedRangeMs.toMs,
                        scopeInput || 'storytold',
                        botInput || 'autocraft-bot[bot]',
                        batchPattern,
                        manualSelectedRepos
                      )
                    }
                    className="shrink-0 rounded-md bg-indigo-500/25 px-2.5 py-1 font-medium text-indigo-100 hover:bg-indigo-500/35"
                  >
                    Aplicar al Demo
                  </button>
                </div>
              )}
            </div>

            {validationError && (
              <p className="flex items-center gap-1.5 text-xs text-rose-400">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                {validationError}
              </p>
            )}
          </form>
        </section>
      </QueryPanel>
      {loading && report && <p role="status" className="text-sm text-indigo-300">Actualizando el informe…</p>}

      {/* API / Rate-Limit Error Banner */}
      {error && (
        <RateLimitBanner
          message={error.message}
          isRateLimit={error.isRateLimit}
          resetAt={error.resetAt}
          onOpenTokenModal={onOpenTokenModal}
          onLoadDemo={handleQuickDemo}
        />
      )}

      {/* Initial Empty State */}
      {!report && !loading && !error && (
        <section className="rounded-2xl border border-dashed border-zinc-800 bg-[#111114]/70 px-6 py-12 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-indigo-500/30 bg-indigo-500/10 text-indigo-400">
            <Route className="h-6 w-6" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-zinc-100">
            Listo para rastrear a {botInput || 'autocraft-bot[bot]'}
          </h2>
          <p className="mx-auto mt-1.5 max-w-lg text-xs leading-relaxed text-zinc-400 sm:text-sm">
            Pulsa <strong className="text-zinc-200">Monitorizar</strong> para consultar en directo a
            qué repositorios de <span className="font-mono text-zinc-200">{scopeInput || 'GitHub'}</span>{' '}
            está saltando el bot, cuántos PRs ha creado/mergeado y qué issues ha resuelto — o abre el{' '}
            <strong className="text-indigo-300">Demo AutoCraft</strong> al instante.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={handleQuickAutoCraftLive}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-500 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-400"
            >
              <Radar className="h-4 w-4" />
              Monitorizar AutoCraft en vivo
            </button>
            <button
              type="button"
              onClick={handleQuickDemo}
              className="inline-flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-2 text-xs font-medium text-zinc-200 hover:border-indigo-500/40 hover:text-indigo-200"
            >
              <Sparkles className="h-4 w-4 text-indigo-400" />
              Ver Demo interactivo (storytold)
            </button>
          </div>
          {!hasToken && (
            <p className="mt-4 text-[11px] text-zinc-500">
              Consejo: con un{' '}
              <button
                type="button"
                onClick={onOpenTokenModal}
                className="text-indigo-400 underline underline-offset-2 hover:text-indigo-300"
              >
                GitHub Token
              </button>{' '}
              usamos GraphQL (1–2 pts) para capturar también triage, líneas +/- y los issues enlazados exactos.
            </p>
          )}
        </section>
      )}

      {/* Loading Skeleton */}
      {loading && !report && (
        <section className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-zinc-800/90 bg-[#111114] px-6 py-16 text-center">
          <Loader2 className="h-7 w-7 animate-spin text-indigo-400" />
          <div className="text-sm font-medium text-zinc-200">
            Rastreando actividad de <span className="font-mono text-indigo-300">{botInput}</span> en{' '}
            <span className="font-mono text-zinc-100">{scopeInput || 'todo GitHub'}</span>...
          </div>
          <p className="text-xs text-zinc-500">
            Recopilando PRs creados, merges, issues solucionados y comentarios de triage en tu ventana personalizada.
          </p>
        </section>
      )}

      {/* Main Loaded Report */}
      {report && displayTotals && (
        <>
          {/* Source Metadata & Refresh Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-zinc-800/80 bg-[#111114] px-4 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-zinc-100">
                <Bot className="h-3.5 w-3.5 text-indigo-400" />
                {report.botHandle}
              </span>
              <span className="text-zinc-600">·</span>
              <span className="font-mono text-zinc-300">
                {report.scope ? report.scope : 'Todo GitHub'}
              </span>
              {report.selectedRepos && report.selectedRepos.length > 0 && (
                <span
                  title={report.selectedRepos.join(', ')}
                  className="rounded-full border border-indigo-500/40 bg-indigo-500/15 px-2 py-0.5 font-mono text-[10px] font-medium text-indigo-200"
                >
                  Selección manual ({report.selectedRepos.length}{' '}
                  {report.selectedRepos.length === 1 ? 'repo' : 'repos'})
                </span>
              )}
              <span className="text-zinc-600">·</span>
              <span className="font-mono text-[11px] text-zinc-400">
                {formatEventDateTime(report.fromMs)} → {formatEventDateTime(report.toMs)}
              </span>

              {report.isDemo ? (
                <span className="rounded-full border border-indigo-500/35 bg-indigo-500/15 px-2 py-0.5 font-mono text-[10px] font-medium text-indigo-200">
                  Demo offline
                </span>
              ) : report.source === 'graphql' ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                  <Zap className="h-2.5 w-2.5" />
                  GraphQL · {report.graphqlCost} pts ({report.resolvedQueryAuthor})
                </span>
              ) : (
                <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] text-amber-300">
                  REST Search ({report.resolvedQueryAuthor})
                </span>
              )}

              {report.exactTimeline ? (
                <span
                  title="Los totales por día y por repositorio provienen de conteos exactos de GitHub GraphQL (sin truncamiento), y la ruta animada usa una muestra estratificada de todo el rango."
                  className="rounded-full border border-cyan-500/35 bg-cyan-500/10 px-2 py-0.5 text-[10px] text-cyan-200"
                >
                  Conteos exactos · ruta estratificada ({report.events.length} muestras)
                </span>
              ) : report.truncated ? (
                <span
                  title="Sin token, GitHub REST devuelve como máximo los 100 items más recientes por consulta."
                  className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-200"
                >
                  Muestra parcial (ventana muy activa)
                </span>
              ) : null}
            </div>

            <div className="flex items-center gap-2">
              {!hasToken && !report.isDemo && (
                <button
                  type="button"
                  onClick={onOpenTokenModal}
                  className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/35 bg-indigo-500/10 px-2.5 py-1 text-[11px] font-medium text-indigo-200 hover:bg-indigo-500/20"
                >
                  <KeyRound className="h-3 w-3" />
                  Añadir Token (GraphQL completo)
                </button>
              )}
              {!report.isDemo && (
                <button
                  type="button"
                  onClick={handleRefreshLive}
                  disabled={loading}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
                  Actualizar
                </button>
              )}
            </div>
          </div>

          {/* 4 Visual Lens Tabs (Saneamiento del Backlog featured first) */}
          <div
            className={'grid grid-cols-2 gap-1.5 text-xs md:flex md:flex-wrap'}
          >
            <button
              type="button"
              aria-pressed={activeTab === 'sanitation'}
              onClick={() => setActiveTab('sanitation')}
              className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border px-2 py-2 font-medium transition-colors sm:px-3 ${
                activeTab === 'sanitation'
                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                  : 'border-zinc-800 bg-zinc-950/60 text-zinc-300 hover:border-emerald-500/35 hover:text-emerald-200'
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Saneamiento del Backlog
            </button>
            <button
              type="button"
              aria-pressed={activeTab === 'route'}
              onClick={() => setActiveTab('route')}
              className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border px-2 py-2 font-medium transition-colors sm:px-3 ${
                activeTab === 'route'
                  ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200'
                  : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Route className="h-3.5 w-3.5" />
              Mapa animado de ruta
            </button>
            <button
              type="button"
              aria-pressed={activeTab === 'timeline'}
              onClick={() => setActiveTab('timeline')}
              className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border px-2 py-2 font-medium transition-colors sm:px-3 ${
                activeTab === 'timeline'
                  ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200'
                  : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              Actividad en el tiempo
            </button>
            <button
              type="button"
              aria-pressed={activeTab === 'worklog'}
              onClick={() => setActiveTab('worklog')}
              className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border px-2 py-2 font-medium transition-colors sm:px-3 ${
                activeTab === 'worklog'
                  ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200'
                  : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <ListChecks className="h-3.5 w-3.5" />
              Registro de trabajo ({visibleEvents.length})
            </button>
          </div>

          <BotChanges report={report} range={reportRange} filtered={hiddenRepoCount > 0} />
          <details className="rounded-xl bg-zinc-900/80 px-4 py-3">
            <summary className="text-sm font-medium text-indigo-200">
              Actividad directa del bot
              <span className="ml-2 text-xs font-normal text-zinc-300">
                {displayTotals.prsCreated} PRs creados · {displayTotals.prsMerged} fusionados · {visibleActiveOpenPrs.length} en curso
              </span>
            </summary>
            <div className="mt-3 space-y-3">
              {/* 6 KPI Summary Cards (direct bot activity, includes merge train) */}
              <section className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-[11px] text-zinc-500">
                  <span>
                    Actividad directa de <span className="font-mono text-zinc-300">{report.botHandle}</span>{' '}
                    (incluye merge train / batches)
                  </span>
                  {report.samplingStrategy === 'stratified' && (
                    <span className="font-mono text-[10px] text-cyan-300/80">
                      PRs/Issues exactos · saltos y código sobre muestra estratificada
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
                <div className="rounded-xl border border-zinc-800/90 bg-[#111114] p-3.5">
                  <div className="flex items-center justify-between text-[11px] text-zinc-400">
                    <span>PRs creados</span>
                    <GitPullRequest className="h-3.5 w-3.5 text-indigo-400" />
                  </div>
                  <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-zinc-100">
                    {formatCompactNumber(displayTotals.prsCreated)}
                  </div>
                  <div className="mt-0.5 font-mono text-[10px] text-zinc-500">
                    {displayTotals.prsOpenInRange} abiertos del rango
                    {report.samplingStrategy === 'stratified' && hiddenRepoCount > 0 ? ' (muestra)' : ''}
                  </div>
                </div>

                <div className="rounded-xl border border-zinc-800/90 bg-[#111114] p-3.5">
                  <div className="flex items-center justify-between text-[11px] text-zinc-400">
                    <span>PRs mergeados</span>
                    <GitMerge className="h-3.5 w-3.5 text-emerald-400" />
                  </div>
                  <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-emerald-300">
                    {formatCompactNumber(displayTotals.prsMerged)}
                  </div>
                  <div className="mt-0.5 font-mono text-[10px] text-zinc-500">
                    {displayTotals.prsCreated > 0
                      ? `${Math.round((displayTotals.prsMerged / displayTotals.prsCreated) * 100)}% merge / creados`
                      : 'Sin PRs creados'}
                  </div>
                </div>

                <div className="rounded-xl border border-zinc-800/90 bg-[#111114] p-3.5">
                  <div className="flex items-center justify-between text-[11px] text-zinc-400">
                    <span>Issues solucionados</span>
                    <CheckCircle2 className="h-3.5 w-3.5 text-cyan-400" />
                  </div>
                  <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-cyan-300">
                    {formatCompactNumber(displayTotals.issuesSolved)}
                  </div>
                  <div className="mt-0.5 font-mono text-[10px] text-zinc-500">
                    {report.samplingStrategy === 'stratified'
                      ? 'cerrados con participación bot'
                      : 'vía PRs y cierres del bot'}
                  </div>
                </div>

                <div className="rounded-xl border border-zinc-800/90 bg-[#111114] p-3.5">
                  <div className="flex items-center justify-between text-[11px] text-zinc-400">
                    <span>Triage / Issues</span>
                    <MessageSquare className="h-3.5 w-3.5 text-purple-400" />
                  </div>
                  <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-purple-300">
                    {formatCompactNumber(displayTotals.triageActions + displayTotals.issuesCreated)}
                  </div>
                  <div className="mt-0.5 font-mono text-[10px] text-zinc-500">
                    {displayTotals.triageActions} triage · {displayTotals.issuesCreated} creados
                  </div>
                </div>

                <div className="rounded-xl border border-zinc-800/90 bg-[#111114] p-3.5">
                  <div className="flex items-center justify-between text-[11px] text-zinc-400">
                    <span>Repos visitados</span>
                    <Route className="h-3.5 w-3.5 text-amber-400" />
                  </div>
                  <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-amber-300">
                    {displayTotals.reposVisited}
                  </div>
                  <div className="mt-0.5 font-mono text-[10px] text-zinc-500">
                    {displayTotals.repoSwitches}{' '}
                    {displayTotals.repoSwitches === 1 ? 'salto' : 'saltos'}
                    {report.samplingStrategy === 'stratified' ? ' (muestra)' : ' entre repos'}
                  </div>
                </div>

                <div className="rounded-xl border border-zinc-800/90 bg-[#111114] p-3.5">
                  <div className="flex items-center justify-between text-[11px] text-zinc-400">
                    <span>{displayTotals.additions > 0 || displayTotals.deletions > 0 ? 'Código PRs' : 'Acciones'}</span>
                    <Code2 className="h-3.5 w-3.5 text-zinc-400" />
                  </div>
                  {displayTotals.additions > 0 || displayTotals.deletions > 0 ? (
                    <>
                      <div className="mt-1.5 font-mono text-lg font-bold tabular-nums text-emerald-400">
                        +{formatCompactNumber(displayTotals.additions)}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] tabular-nums text-rose-400">
                        -{formatCompactNumber(displayTotals.deletions)} líneas
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-zinc-100">
                        {formatCompactNumber(ribbonTotalActions)}
                      </div>
                      <div className="mt-0.5 font-mono text-[10px] text-zinc-500">
                        acciones en ventana
                      </div>
                    </>
                  )}
                </div>
                </div>
              </section>

              {/* Live "Trabajando ahora mismo" Banner + Currently Open PRs */}
              <section className="rounded-2xl border border-zinc-800/90 bg-[#111114] p-5">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-2">
                    <span className="relative flex h-2.5 w-2.5">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
                      <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400" />
                    </span>
                    <h2 className="text-sm font-semibold text-zinc-100">
                      ¿En qué está trabajando ahora mismo?
                    </h2>
                    {visibleActiveOpenPrs.length > 6 && (
                      <span className="rounded-full border border-zinc-800 bg-zinc-900 px-2 py-0.5 font-mono text-[10px] text-zinc-400">
                        Mostrando 6 de {visibleActiveOpenPrs.length}
                      </span>
                    )}
                  </div>

                  {latestEvent && (
                    <div className="font-mono text-[11px] text-zinc-400">
                      Último repo tocado:{' '}
                      <strong className="text-zinc-100">{latestEvent.repoShortName}</strong> ·{' '}
                      {formatEventDateTime(latestEvent.timestamp)}
                    </div>
                  )}
                </div>

                {visibleActiveOpenPrs.length > 0 ? (
                  <div className="mt-3.5 grid grid-cols-1 gap-2.5 md:grid-cols-2">
                    {visibleActiveOpenPrs.slice(0, 6).map((pr) => {
                      const col =
                        stableColorMap.get(pr.repoFullName.toLowerCase()) ?? '#6366f1';
                      return (
                        <a
                          key={`open-pr-${pr.repoFullName}-${pr.number}`}
                          href={pr.url}
                          target="_blank"
                          rel="noreferrer"
                          onMouseEnter={() => onHoverRepoSafe(pr.repoFullName, setHoveredRepoFullName)}
                          onMouseLeave={() => setHoveredRepoFullName(null)}
                          style={{
                            borderColor:
                              hoveredKey === pr.repoFullName.toLowerCase() ? col : undefined,
                          }}
                          className="group flex flex-col justify-between gap-2 rounded-xl border border-zinc-800/85 bg-zinc-950/70 p-3.5 transition-colors hover:bg-zinc-900/70"
                        >
                          <div>
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                              <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-zinc-200">
                                <span
                                  className="h-2 w-2 rounded-full"
                                  style={{ backgroundColor: col }}
                                />
                                {pr.repoShortName}
                                <span className="text-zinc-500">#{pr.number}</span>
                              </span>
                              <div className="flex items-center gap-1.5">
                                {pr.isDraft ? (
                                  <span className="rounded border border-zinc-700 bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                                    WIP / Draft
                                  </span>
                                ) : (
                                  <span className="rounded border border-emerald-500/30 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                                    PR abierto
                                  </span>
                                )}
                                <span className="font-mono text-[10px] text-zinc-500">
                                  {formatRelativeDate(pr.updatedAt)}
                                </span>
                              </div>
                            </div>

                            <p className="mt-1.5 flex items-center gap-1 text-xs font-medium text-zinc-100 group-hover:text-indigo-300">
                              <span className="line-clamp-1">{pr.title}</span>
                              <ExternalLink className="h-3 w-3 shrink-0 opacity-60" />
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {pr.linkedIssues.slice(0, 2).map((iss) => (
                                <span
                                  key={`active-iss-${iss.number}`}
                                  className="rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-cyan-200"
                                >
                                  Apunta a #{iss.number}
                                </span>
                              ))}
                              {pr.labels.slice(0, 2).map((lbl) => (
                                <span
                                  key={`active-lbl-${lbl.name}`}
                                  className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 font-mono text-zinc-400"
                                >
                                  {lbl.name}
                                </span>
                              ))}
                            </div>

                            {typeof pr.additions === 'number' && typeof pr.deletions === 'number' && (
                              <span className="font-mono tabular-nums">
                                <span className="text-emerald-400">+{pr.additions}</span>{' '}
                                <span className="text-rose-400">-{pr.deletions}</span>
                              </span>
                            )}
                          </div>
                        </a>
                      );
                    })}
                  </div>
                ) : (
                  <p className="mt-2.5 text-xs text-zinc-400">
                    {latestEvent
                      ? `No hay Pull Requests abiertos actualmente en este alcance. Su última acción registrada fue en ${latestEvent.repoFullName} (#${latestEvent.number}: «${latestEvent.title}»).`
                      : 'No se encontró actividad para este bot en el rango seleccionado. Prueba ampliando la fecha «Desde» o comprobando el nombre del bot y la organización.'}
                  </p>
                )}
              </section>

            </div>
          </details>
          <section className="rp-panel">
            <div className="rp-toolbar">
              <h2 className="rp-label">
                {activeTab === 'sanitation' ? 'Cola del proyecto · equipo y bot' : 'Actividad del bot por repositorio'}
              </h2>
              {hiddenRepoCount > 0 && (
                <button type="button" className="rp-control" onClick={showAllRepos}>
                  Restaurar todos ({hiddenRepoCount} ocultos)
                </button>
              )}
            </div>
            {/* 100% Stacked Repo Share Ribbon */}
            {fullRepoSummaries.length > 0 && (
              <details className="mt-2 text-xs">
                <summary className="py-1 text-zinc-300">Filtrar repositorios · {activeRepoSummaries.length} de {fullRepoSummaries.length} con actividad</summary>
                <div className="mt-2 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                    <div className="flex flex-wrap items-center gap-2">
                      <span>
                        Reparto de actividad del bot por repositorio ({formatCompactNumber(ribbonTotalActions)}{' '}
                        {ribbonTotalActions === 1 ? 'acción' : 'acciones'}
                        {report.exactRepoSummaries ? ' exactas' : ''}
                        {hiddenRepoCount > 0
                          ? ` · ${hiddenRepoCount} ${hiddenRepoCount === 1 ? 'repo oculto' : 'repos ocultos'}`
                          : ''}
                        )
                      </span>
                      {hiddenRepoCount > 0 && (
                        <button
                          type="button"
                          onClick={showAllRepos}
                          className="inline-flex items-center gap-1 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-medium text-indigo-200 transition-colors hover:bg-indigo-500/25"
                        >
                          <RotateCcw className="h-2.5 w-2.5" />
                          Restaurar todos ({fullRepoSummaries.length})
                        </button>
                      )}
                    </div>
                    <span className="text-zinc-500">
                      Clic: filtrar repo · Doble clic: aislar · ↗ abrir radiografía
                    </span>
                  </div>

                  {/* 100% Bar */}
                  <div className="flex h-3.5 w-full overflow-hidden rounded-full bg-zinc-900 ring-1 ring-inset ring-zinc-800">
                    {activeRepoSummaries.map((repo) => {
                      const isHovered = hoveredKey === repo.repoFullName.toLowerCase();
                      const isDimmed = hoveredKey !== null && isHoveredVisible && !isHovered;
                      return (
                        <button
                          key={repo.repoFullName}
                          type="button"
                          onClick={() => toggleRepoVisibility(repo.repoFullName)}
                          onDoubleClick={() => soloRepo(repo.repoFullName)}
                          onMouseEnter={() => setHoveredRepoFullName(repo.repoFullName)}
                          onMouseLeave={() => setHoveredRepoFullName(null)}
                          title={`${repo.repoFullName}: ${repo.sharePct.toFixed(1)}% (${repo.totalActions} acciones · ${repo.prsCreated} PRs · ${repo.issuesSolved} issues resueltos)`}
                          style={{
                            width: `${Math.max(repo.sharePct, 2)}%`,
                            backgroundColor: repo.color,
                          }}
                          className={`h-full border-r border-[#09090b]/80 transition-opacity duration-150 last:border-r-0 ${
                            isHovered
                              ? 'opacity-100 brightness-125 ring-1 ring-inset ring-white/75'
                              : isDimmed
                                ? 'opacity-30'
                                : 'hover:opacity-90'
                          }`}
                        />
                      );
                    })}
                  </div>

                  {/* Zero-Flicker Repo Filter Pills */}
                  <div className="flex flex-wrap gap-2">
                    {fullRepoSummaries.map((repo) => {
                      const key = repo.repoFullName.toLowerCase();
                      const isVisible = visibleRepos.has(key);
                      const activeRepo = activeRepoSummaryMap.get(key);
                      const isHovered = hoveredKey === key;
                      const isDimmed = hoveredKey !== null && !isHovered;

                      return (
                        <div
                          key={repo.repoFullName}
                          onMouseEnter={() => setHoveredRepoFullName(repo.repoFullName)}
                          onMouseLeave={() => setHoveredRepoFullName(null)}
                          style={{
                            borderColor: isHovered ? repo.color : undefined,
                            boxShadow: isHovered ? `0 0 12px ${repo.color}3b` : undefined,
                          }}
                          className={`inline-flex max-w-full items-center rounded-lg border text-[11px] transition-colors duration-150 ${
                            !isVisible
                              ? isHovered
                                ? 'bg-zinc-900/90 text-zinc-300 opacity-85'
                                : 'border-zinc-800/70 bg-zinc-950/40 text-zinc-500 opacity-50 hover:opacity-80'
                              : isHovered
                                ? 'bg-zinc-900 text-white'
                                : isDimmed
                                  ? 'border-zinc-800/70 bg-zinc-950/45 opacity-55'
                                  : 'border-zinc-800/80 bg-zinc-950/60 hover:border-zinc-700'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => toggleRepoVisibility(repo.repoFullName)}
                            onDoubleClick={() => soloRepo(repo.repoFullName)}
                            aria-pressed={isVisible}
                            className="inline-flex min-w-0 flex-wrap items-center gap-1.5 break-all px-2 py-1.5 font-medium"
                          >
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{
                                backgroundColor: repo.color,
                                opacity: isVisible ? 1 : 0.35,
                              }}
                            />
                            <span
                              className={`font-mono ${
                                !isVisible
                                  ? 'line-through text-zinc-500'
                                  : isHovered
                                    ? 'text-white'
                                    : 'text-zinc-200'
                              }`}
                            >
                              {repo.repoShortName}
                            </span>
                            {isVisible && activeRepo ? (
                              <>
                                <span className="font-mono font-semibold tabular-nums text-zinc-100">
                                  {activeRepo.sharePct.toFixed(0)}%
                                </span>
                                <span className="font-mono text-[10px] text-zinc-500">
                                  ({formatCompactNumber(activeRepo.totalActions)})
                                </span>
                              </>
                            ) : (
                              <span className="font-mono text-[10px] text-zinc-500">oculto</span>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => soloRepo(repo.repoFullName)}
                            title={`Aislar ${repo.repoShortName}`}
                            aria-label={`Aislar ${repo.repoShortName}`}
                            className="flex items-center self-stretch border-l border-zinc-800 px-2 text-zinc-400 hover:text-indigo-300"
                          >
                            <Focus size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenRepoRadiography(repo.repoFullName, report.isDemo)}
                            title={`Abrir radiografía completa de ${repo.repoFullName}`}
                            aria-label={`Abrir radiografía de ${repo.repoShortName}`}
                            className="flex items-center self-stretch border-l border-zinc-800/80 px-1.5 text-zinc-500 transition-colors hover:text-indigo-300"
                          >
                            <ArrowUpRight className="h-3 w-3" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </details>
            )}

            <ModePanel active={activeTab === 'sanitation'}>
              <BotBacklogSanitation
                report={sanitationReport}
                loading={loadingSanitation}
                error={sanitationError}
                hasToken={hasToken}
                isDemo={report.isDemo}
                batchPattern={batchPattern}
                onApplyBatchPattern={handleApplyBatchPattern}
                onRetryLive={() => {
                  if (report && !report.isDemo) {
                    void loadLiveSanitation(report, batchPattern, true);
                  }
                }}
                onLoadDemo={handleQuickDemo}
                onOpenTokenModal={onOpenTokenModal}
                onSelectRangePreset={handleSelectPreset}
                visibleRepos={visibleRepos}
                hoveredRepoFullName={hoveredRepoFullName}
                colorMap={stableColorMap}
                subsetBuckets={activeSubsetBuckets}
                loadingSubset={loadingSubset}
                subsetError={subsetError}
                onRetrySubset={() => setSubsetRetryTick((t) => t + 1)}
                onHoverRepo={setHoveredRepoFullName}
                onToggleRepo={toggleRepoVisibility}
                onSoloRepo={soloRepo}
                onShowAllRepos={showAllRepos}
                onOpenRepoRadiography={(full) => onOpenRepoRadiography(full, report.isDemo)}
              />
            </ModePanel>

            {activeTab === 'route' && (
              <BotRouteMap
                botHandle={report.botHandle}
                events={visibleEvents}
                repoSummaries={activeRepoSummaries}
                samplingStrategy={report.samplingStrategy}
                hoveredRepoFullName={hoveredRepoFullName}
                onHoverRepo={setHoveredRepoFullName}
                onToggleRepo={toggleRepoVisibility}
                onSoloRepo={soloRepo}
              />
            )}

            {activeTab === 'timeline' && (
              <BotTimelineChart
                events={visibleEvents}
                repoSummaries={activeRepoSummaries}
                fromMs={report.fromMs}
                toMs={report.toMs}
                exactTimeline={report.exactTimeline}
                samplingStrategy={report.samplingStrategy}
                hasHiddenRepos={hiddenRepoCount > 0}
                hoveredRepoFullName={hoveredRepoFullName}
                onHoverRepo={setHoveredRepoFullName}
                onOpenRepoRadiography={(full) => onOpenRepoRadiography(full, report.isDemo)}
                onOpenTokenModal={onOpenTokenModal}
              />
            )}

            {activeTab === 'worklog' && (
              <BotWorkLog
                events={visibleEvents}
                repoSummaries={activeRepoSummaries}
                samplingStrategy={report.samplingStrategy}
                hoveredRepoFullName={hoveredRepoFullName}
                onHoverRepo={setHoveredRepoFullName}
              />
            )}
          </section>
        </>
      )}
    </div>
  );
}

function onHoverRepoSafe(
  repoFullName: string,
  setter: (name: string | null) => void
) {
  setter(repoFullName);
}
