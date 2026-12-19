import { tr, locale } from '../../i18n';
import {
  CalendarClock,
  GitPullRequest,
  History,
  Info,
  KeyRound,
  Loader2,
  TrendingDown,
  TrendingUp,
  Zap,
} from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ReferenceArea,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  fetchAggregatedHistoryGraphQL,
  fetchRepoHistoryEvents,
} from '../../services/githubApi';
import type {
  AggregatedHistoryBundle,
  HealthHistoryPoint,
  RepoActivityMetrics,
  RepoHistoryBundle,
  RepoMetadata,
  TimeRangeKey,
} from '../../types/github';
import { formatCompactNumber } from '../../utils/format';
import {
  buildHealthTimeline,
  buildTimelineFromAggregatedBuckets,
  generateDemoHistoryBundle,
} from '../../utils/historyBuilder';
import { InfoTooltip } from '../Tooltip';
import { PrBacklogChart } from './PrBacklogChart';

interface HealthHistoryChartProps {
  metadata: RepoMetadata;
  metrics: RepoActivityMetrics;
  isDemo: boolean;
  hasToken: boolean;
  cachedAt: number | null;
  onOpenTokenModal: () => void;
}

type ChartSeriesMode = 'scores' | 'volumes' | 'flow' | 'prs';

interface SeriesDefinition {
  key: keyof HealthHistoryPoint;
  label: string;
  color: string;
  strokeWidth: number;
  dashed?: boolean;
  unit: string;
}

const SCORE_SERIES: SeriesDefinition[] = [
  {
    key: 'globalScore',
    get label() { return tr('Salud Total'); },
    color: '#818cf8',
    strokeWidth: 3,
    unit: '/100',
  },
  {
    key: 'scoreAbsorcion',
    get label() { return tr('Absorción (35%)'); },
    color: '#10b981',
    strokeWidth: 1.9,
    unit: '/100',
  },
  {
    key: 'scorePRs',
    get label() { return tr('Carga PRs (25%)'); },
    color: '#c084fc',
    strokeWidth: 1.9,
    unit: '/100',
  },
  {
    key: 'scoreIssues',
    get label() { return tr('Carga Issues (15%)'); },
    color: '#38bdf8',
    strokeWidth: 1.9,
    unit: '/100',
  },
  {
    key: 'scoreEquilibrio',
    get label() { return tr('Equilibrio (15%)'); },
    color: '#f59e0b',
    strokeWidth: 1.8,
    dashed: true,
    unit: '/100',
  },
  {
    key: 'scoreFrescura',
    get label() { return tr('Frescura (10%)'); },
    color: '#f43f5e',
    strokeWidth: 1.8,
    dashed: true,
    unit: '/100',
  },
];

const VOLUME_SERIES: SeriesDefinition[] = [
  {
    key: 'openPrs',
    get label() { return tr('PRs abiertos'); },
    color: '#c084fc',
    strokeWidth: 2.4,
    unit: ' PRs',
  },
  {
    key: 'openIssues',
    get label() { return tr('Issues abiertos'); },
    color: '#38bdf8',
    strokeWidth: 2.4,
    unit: ' issues',
  },
  {
    key: 'createdInBucket',
    get label() { return tr('Entradas (tramo)'); },
    color: '#818cf8',
    strokeWidth: 1.8,
    unit: '',
  },
  {
    key: 'closedInBucket',
    get label() { return tr('Salidas (tramo)'); },
    color: '#10b981',
    strokeWidth: 1.8,
    unit: '',
  },
  {
    key: 'staleOpen60d',
    get label() { return tr('Estancados +60d'); },
    color: '#f43f5e',
    strokeWidth: 1.8,
    dashed: true,
    unit: '',
  },
];

interface CustomTooltipPayloadItem {
  dataKey?: string;
  name?: string;
  value?: number;
  color?: string;
  payload?: HealthHistoryPoint;
}

function CustomHistoryTooltip({
  active,
  payload,
  seriesMap,
  showRatioMeta,
}: {
  active?: boolean;
  payload?: CustomTooltipPayloadItem[];
  seriesMap: Map<string, SeriesDefinition>;
  showRatioMeta: boolean;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;

  // Deduplicate if Area + Line share the same dataKey
  const seen = new Set<string>();
  const uniqueEntries = payload.filter((entry) => {
    const key = String(entry.dataKey);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return (
    <div className="min-w-[210px] rounded-xl border border-zinc-700/90 bg-[#18181c]/95 px-3 py-2.5 text-xs shadow-2xl backdrop-blur-md">
      <div className="mb-2 flex items-center justify-between gap-2 border-b border-zinc-800 pb-1.5">
        <span className="font-mono text-[11px] font-medium text-zinc-300">
          {point?.fullDateLabel ?? ''}
        </span>
        {point?.isOutsideCoverage && (
          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
            {tr('Sin muestra')}
          </span>
        )}
      </div>

      <div className="space-y-1">
        {uniqueEntries.map((entry) => {
          const def = seriesMap.get(String(entry.dataKey));
          const val = typeof entry.value === 'number' ? Math.round(entry.value * 10) / 10 : 0;
          return (
            <div
              key={String(entry.dataKey)}
              className="flex items-center justify-between gap-4"
            >
              <span className="inline-flex items-center gap-1.5 text-zinc-300">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: entry.color }}
                />
                <span>{def?.label ?? entry.name}</span>
              </span>
              <span className="font-mono font-semibold tabular-nums text-zinc-100">
                {val}
                {def?.unit ?? ''}
              </span>
            </div>
          );
        })}
      </div>

      {showRatioMeta && point && (
        <div className="mt-2 flex items-center justify-between border-t border-zinc-800/80 pt-1.5 font-mono text-[10px] text-zinc-400">
          <span>{tr('Ratio PR/Issue real')}</span>
          <span className="text-zinc-200">{point.prIssueRatio.toFixed(2)}x</span>
        </div>
      )}
    </div>
  );
}

export function HealthHistoryChart({
  metadata,
  metrics,
  isDemo,
  hasToken,
  cachedAt,
  onOpenTokenModal,
}: HealthHistoryChartProps) {
  const gradientId = useId();
  const [range, setRange] = useState<TimeRangeKey>('30d');
  const [seriesMode, setSeriesMode] = useState<ChartSeriesMode>('scores');
  const [activeScoreKeys, setActiveScoreKeys] = useState<Set<string>>(
    () => new Set(SCORE_SERIES.map((s) => s.key))
  );
  const [activeVolumeKeys, setActiveVolumeKeys] = useState<Set<string>>(
    () => new Set(['openPrs', 'openIssues', 'createdInBucket', 'closedInBucket'])
  );

  const [history, setHistory] = useState<RepoHistoryBundle | null>(null);
  const [gqlHistory, setGqlHistory] = useState<AggregatedHistoryBundle | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [expandingHistory, setExpandingHistory] = useState(false);
  const [historyNote, setHistoryNote] = useState<string | null>(null);

  const repoAgeDays = useMemo(() => {
    const createdMs = new Date(metadata.createdAt).getTime();
    if (!Number.isFinite(createdMs)) return 365;
    return Math.max(1, Math.floor((Date.now() - createdMs) / (24 * 60 * 60 * 1000)));
  }, [metadata.createdAt]);

  const timeRanges: { key: TimeRangeKey; label: string }[] = useMemo(
    () => [
      { key: '24h', label: '24h' },
      { key: '3d', label: tr('3 días') },
      { key: '7d', label: tr('1 semana') },
      { key: '30d', label: repoAgeDays < 30 ? tr('1 mes ({0}d)', repoAgeDays) : tr('1 mes') },
      {
        key: 'all',
        label:
          repoAgeDays < 60 ? tr('Desde creación ({0}d)', repoAgeDays) : tr('Desde creación'),
      },
    ],
    [locale, repoAgeDays]
  );

  const buildNote = (bundle: RepoHistoryBundle) => {
    if (bundle.isDemo) return tr('Histórico simulado (modo demo)');
    if (!bundle.truncated || bundle.reliableSinceMs === 0) {
      return tr('Historial completo basado en {0} eventos reales de GitHub', bundle.sampledCount);
    }
    const sinceLabel = new Date(bundle.reliableSinceMs).toLocaleDateString(locale, {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
    return tr('Cobertura real exacta desde el {0} ({1} eventos deduplicados)', sinceLabel, bundle.sampledCount);
  };

  const buildGqlNote = (bundle: AggregatedHistoryBundle) => {
    const totalIn = bundle.buckets.reduce((acc, b) => acc + b.created, 0);
    const totalOut = bundle.buckets.reduce((acc, b) => acc + b.closed, 0);
    return tr('GraphQL exacto · 100% cobertura ({0} entradas / {1} salidas · coste {2} pts)', formatCompactNumber(totalIn), formatCompactNumber(totalOut), bundle.graphqlCost);
  };

  useEffect(() => {
    if (isDemo) {
      const demoBundle = generateDemoHistoryBundle(metadata, metrics);
      setGqlHistory(null);
      setHistory(demoBundle);
      setLoadingHistory(false);
      setHistoryNote(buildNote(demoBundle));
      return;
    }

    const controller = new AbortController();
    // Immediately clear stale repo data so switching Repo A -> Repo B never mixes histories
    const targetLower = metadata.fullName.toLowerCase();
    setGqlHistory((prev) =>
      prev && prev.fullName.toLowerCase() === targetLower && prev.range === range ? prev : null
    );
    setHistory((prev) =>
      prev && prev.fullName.toLowerCase() === targetLower ? prev : null
    );
    setLoadingHistory(true);
    setHistoryNote(null);

    const load = async () => {
      // With a GitHub Token, use GraphQL aggregated search (~2 pts / 5,000 GraphQL pts/h)
      // for instant 100% period coverage even on mega-repos with 10,000+ tickets/month!
      if (hasToken) {
        try {
          const gqlBundle = await fetchAggregatedHistoryGraphQL(
            metadata.owner,
            metadata.name,
            range,
            metadata.createdAt,
            { signal: controller.signal }
          );
          if (controller.signal.aborted) return;
          setGqlHistory(gqlBundle);
          setHistory(null);
          setHistoryNote(buildGqlNote(gqlBundle));
          return;
        } catch (err) {
          if ((err as Error)?.name === 'AbortError') return;
          // Gracefully fall back to REST if GraphQL rejects the token
          setGqlHistory(null);
        }
      } else {
        setGqlHistory(null);
      }

      try {
        const bundle = await fetchRepoHistoryEvents(metadata.owner, metadata.name, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setHistory(bundle);
        setHistoryNote(buildNote(bundle));
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        setHistory(null);
        setHistoryNote(tr('Sin histórico de eventos (límite de API); mostrando referencia actual'));
      }
    };

    void load().finally(() => {
      if (!controller.signal.aborted) {
        setLoadingHistory(false);
      }
    });

    return () => {
      controller.abort();
    };
  }, [metadata, metrics, isDemo, hasToken, range, cachedAt]);

  const handleExpandHistory = async () => {
    if (isDemo || expandingHistory || !history) return;
    const nextPages = Math.min(6, (history.pagesPerStream ?? 2) + 2);
    setExpandingHistory(true);
    try {
      const deeper = await fetchRepoHistoryEvents(metadata.owner, metadata.name, {
        forceRefresh: true,
        pagesPerStream: nextPages,
      });
      setHistory(deeper);
      setHistoryNote(buildNote(deeper));
    } catch {
      // Keep current bundle gracefully
    } finally {
      setExpandingHistory(false);
    }
  };

  const repoFullLower = metadata.fullName.toLowerCase();
  const matchedGqlHistory =
    gqlHistory &&
    gqlHistory.fullName.toLowerCase() === repoFullLower &&
    gqlHistory.range === range
      ? gqlHistory
      : null;
  const matchedRestHistory =
    history && history.fullName.toLowerCase() === repoFullLower ? history : null;

  const timeline = useMemo(() => {
    if (matchedGqlHistory) {
      return buildTimelineFromAggregatedBuckets({
        metadata,
        metrics,
        bundle: matchedGqlHistory,
      });
    }
    return buildHealthTimeline({
      metadata,
      metrics,
      history: matchedRestHistory,
      range,
    });
  }, [locale, metadata, metrics, matchedGqlHistory, matchedRestHistory, range]);

  const currentSeriesList = seriesMode === 'scores' ? SCORE_SERIES : VOLUME_SERIES;
  const activeSet = seriesMode === 'scores' ? activeScoreKeys : activeVolumeKeys;

  const seriesMap = useMemo(() => {
    const map = new Map<string, SeriesDefinition>();
    SCORE_SERIES.forEach((s) => map.set(s.key, s));
    VOLUME_SERIES.forEach((s) => map.set(s.key, s));
    return map;
  }, []);

  const latestPoint = timeline[timeline.length - 1];

  // Identify out-of-coverage prefix for shaded ReferenceArea
  const outOfCoverageSpan = useMemo(() => {
    const firstOutsideIdx = timeline.findIndex((p) => p.isOutsideCoverage);
    if (firstOutsideIdx === -1) return null;
    let lastOutsideIdx = firstOutsideIdx;
    for (let i = firstOutsideIdx; i < timeline.length; i += 1) {
      if (timeline[i].isOutsideCoverage) lastOutsideIdx = i;
    }
    const endIdx = Math.min(timeline.length - 1, lastOutsideIdx + 1);
    return {
      x1: timeline[firstOutsideIdx].label,
      x2: timeline[endIdx].label,
    };
  }, [timeline]);

  // Automatic plain-Spanish contextual notes explaining flat lines or coverage bounds
  const chartInsights = useMemo(() => {
    const notes: string[] = [];
    if (seriesMode === 'scores' && timeline.length > 0) {
      if (repoAgeDays < 60 && activeScoreKeys.has('scoreFrescura')) {
        notes.push(
          tr('Frescura en 100 constante: el repo tiene {0} días, aún ningún ticket puede superar +60 días sin actividad.', repoAgeDays)
        );
      }
      const allEquilibrio100 = timeline.every((p) => p.scoreEquilibrio >= 99.5);
      if (allEquilibrio100 && activeScoreKeys.has('scoreEquilibrio')) {
        notes.push(
          tr('Equilibrio en 100 constante: el ratio PR/Issue se mantuvo sano (≤ 0.5x) en todo el periodo.')
        );
      }
    }
    if (outOfCoverageSpan) {
      notes.push(
        seriesMode === 'flow'
          ? tr('La zona sombreada a la izquierda queda antes de la muestra cargada: sus barras aparecen en 0 al no haber eventos cargados para ese tramo.')
          : seriesMode === 'volumes'
            ? tr('La zona sombreada a la izquierda queda antes de la muestra cargada: las colas abiertas mantienen su último valor verificado y las entradas/salidas por tramo aparecen en 0.')
            : tr('La zona sombreada a la izquierda queda antes de la muestra cargada y mantiene el último valor verificado sin caer a 0.')
      );
    }
    return notes;
  }, [locale, seriesMode, timeline, repoAgeDays, activeScoreKeys, outOfCoverageSpan]);

  const toggleSeries = (key: string) => {
    const updater = (prev: Set<string>) => {
      const next = new Set(prev);
      if (next.has(key)) {
        if (next.size > 1) next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    };
    if (seriesMode === 'scores') {
      setActiveScoreKeys(updater);
    } else {
      setActiveVolumeKeys(updater);
    }
  };

  const selectAllSeries = () => {
    if (seriesMode === 'scores') {
      setActiveScoreKeys(new Set(SCORE_SERIES.map((s) => s.key)));
    } else {
      setActiveVolumeKeys(new Set(VOLUME_SERIES.map((s) => s.key)));
    }
  };

  const selectOnlyTotal = () => {
    if (seriesMode === 'scores') {
      setActiveScoreKeys(new Set(['globalScore']));
    } else {
      setActiveVolumeKeys(new Set(['openPrs', 'openIssues']));
    }
  };

  // Compute delta over verified coverage points only (never comparing against estimated points)
  const firstVerifiedPoint =
    timeline.find((p) => !p.isOutsideCoverage) ?? timeline[0];
  const scoreDelta =
    latestPoint && firstVerifiedPoint
      ? latestPoint.globalScore - firstVerifiedPoint.globalScore
      : 0;

  const canExpandHistory =
    !isDemo &&
    Boolean(history?.truncated) &&
    (history?.pagesPerStream ?? 2) < 6;

  return (
    <section className="rp-panel sm:p-5">
      {/* Header Row */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <CalendarClock className="h-4 w-4 text-indigo-400" />
            <h2 className="rp-report-title">
              {seriesMode === 'prs' ? tr('Cola de PRs') : tr('Evolución de la salud en el tiempo')}
            </h2>
            <InfoTooltip
              text={
                seriesMode === 'prs'
                  ? tr('Balance diario de PRs creados menos cerrados. La línea estima la cola al final de cada día a partir del último cierre registrado por GitHub. Las reaperturas pueden afectar a la estimación.')
                  : isDemo
                  ? tr('Evolución histórica simulada y anclada a las métricas actuales del repositorio demo.')
                  : matchedGqlHistory
                    ? tr('Tramos exactos vía GitHub GraphQL (100% de cobertura por fecha) reconstruyendo la cola abierta hacia atrás desde el estado real de hoy.')
                    : tr('Combina dos consultas balanceadas de GitHub REST (creaciones y cierres recientes) para reconstruir la evolución real sin sesgo de muestreo.')
              }
              align="left"
            />
            {seriesMode !== 'prs' && scoreDelta !== 0 && !loadingHistory && (
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[11px] font-medium ${
                  scoreDelta > 0
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                }`}
              >
                {scoreDelta > 0 ? (
                  <TrendingUp className="h-3 w-3" />
                ) : (
                  <TrendingDown className="h-3 w-3" />
                )}
                {scoreDelta > 0 ? `+${scoreDelta}` : scoreDelta} {tr('pts en el periodo')}
              </span>
            )}
          </div>
          {seriesMode === 'prs' && <p className="mt-1 break-all font-mono text-xs text-violet-300">{metadata.fullName}</p>}
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-zinc-500">
            {seriesMode === 'prs' ? (
              <span>{isDemo ? tr('Datos simulados') : hasToken ? 'GitHub GraphQL' : 'GitHub REST'} {tr('· Días en UTC')}</span>
            ) : loadingHistory ? (
              <span className="inline-flex items-center gap-1.5 text-indigo-300">
                <Loader2 className="h-3 w-3 animate-spin" />
                {hasToken
                  ? tr('Consultando tramos exactos vía GitHub GraphQL...')
                  : tr('Cargando historial balanceado de eventos desde GitHub...')}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                {gqlHistory && (
                  <Zap className="h-3 w-3 shrink-0 text-emerald-400" />
                )}
                <span>{historyNote ?? tr('Evolución temporal de métricas')}</span>
              </span>
            )}

            {canExpandHistory && !gqlHistory && !loadingHistory && (
              <button
                type="button"
                onClick={handleExpandHistory}
                disabled={expandingHistory}
                className="inline-flex items-center gap-1 rounded-md border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[11px] font-medium text-indigo-300 transition-colors hover:bg-indigo-500/20 disabled:opacity-50"
              >
                {expandingHistory ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <History className="h-3 w-3" />
                )}
                {tr('Ampliar historial')}
              </button>
            )}

            {seriesMode !== 'prs' && !hasToken && !isDemo && history?.truncated && !loadingHistory && (
              <button
                type="button"
                onClick={onOpenTokenModal}
                className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300 transition-colors hover:bg-emerald-500/20"
              >
                <KeyRound className="h-3 w-3" />
                {tr('Usar Token (100% GraphQL)')}
              </button>
            )}
          </div>
        </div>

        {/* Series Mode Toggle */}
        <div className="grid w-fit grid-cols-2 items-center rounded-lg border border-zinc-800 bg-zinc-950/80 p-0.5 text-xs sm:flex sm:flex-wrap [&>button]:min-h-8">
          <button
            type="button"
            onClick={() => setSeriesMode('scores')}
            className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
              seriesMode === 'scores'
                ? 'bg-zinc-800 text-zinc-100'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {tr('Salud (0–100)')}
          </button>
          <button
            type="button"
            onClick={() => setSeriesMode('volumes')}
            className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
              seriesMode === 'volumes'
                ? 'bg-zinc-800 text-zinc-100'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {tr('Métricas brutas')}
          </button>
          <button
            type="button"
            onClick={() => setSeriesMode('flow')}
            className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
              seriesMode === 'flow'
                ? 'bg-zinc-800 text-zinc-100'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {tr('Flujo por tramo')}
          </button>
          <button
            type="button"
            aria-pressed={seriesMode === 'prs'}
            onClick={() => setSeriesMode('prs')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors ${seriesMode === 'prs' ? 'bg-violet-500/25 text-violet-100' : 'text-violet-300 hover:bg-violet-400/10'}`}
          >
            <GitPullRequest size={14} className="hidden min-[360px]:block" />{tr('Eventos de PRs')}
          </button>
        </div>
      </div>

      {seriesMode === 'prs' ? (
        <PrBacklogChart
          key={`${metadata.fullName}:${isDemo}:${hasToken}:${cachedAt}`}
          metadata={metadata}
          open={metrics.partial ? null : metrics.openPrs}
          history={matchedRestHistory}
          graphql={!isDemo && hasToken}
          loadingHistory={loadingHistory || expandingHistory}
          onOpenTokenModal={onOpenTokenModal}
        />
      ) : (
      <>
      {/* Timeframe Selector */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800/80 pb-3.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {timeRanges.map((r) => (
            <button
              key={r.key}
              type="button"
              onClick={() => setRange(r.key)}
              className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                range === r.key
                  ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200'
                  : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>

        {seriesMode !== 'flow' && (
          <div className="flex items-center gap-2 text-[11px]">
            <button
              type="button"
              onClick={selectAllSeries}
              className="text-zinc-400 transition-colors hover:text-indigo-300"
            >
              {tr('Mostrar todas')}
            </button>
            <span className="text-zinc-700">·</span>
            <button
              type="button"
              onClick={selectOnlyTotal}
              className="text-zinc-400 transition-colors hover:text-indigo-300"
            >
              {seriesMode === 'scores' ? tr('Solo Salud Total') : tr('Solo PRs e Issues')}
            </button>
          </div>
        )}
      </div>

      {/* Interactive Toggle Chips for Lines (with live current value!) */}
      {seriesMode !== 'flow' && (
        <div className="mt-3.5 flex flex-wrap gap-1.5">
          {currentSeriesList.map((series) => {
            const isActive = activeSet.has(series.key);
            const rawVal = latestPoint ? latestPoint[series.key] : null;
            const displayVal =
              typeof rawVal === 'number' ? Math.round(rawVal) : null;

            return (
              <button
                key={series.key}
                type="button"
                onClick={() => toggleSeries(series.key)}
                aria-pressed={isActive}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-all ${
                  isActive
                    ? 'border-zinc-700 bg-zinc-900 text-zinc-100'
                    : 'border-zinc-800/70 bg-zinc-950/40 text-zinc-500 opacity-60 hover:opacity-90'
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full transition-opacity"
                  style={{
                    backgroundColor: series.color,
                    opacity: isActive ? 1 : 0.35,
                  }}
                />
                <span>{series.label}</span>
                {displayVal !== null && (
                  <span className="font-mono text-[10px] text-zinc-400">
                    {displayVal}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Chart Canvas */}
      <div className="mt-4 h-72 w-full">
        <ResponsiveContainer width="100%" height="100%">
          {seriesMode === 'scores' ? (
            <ComposedChart data={timeline} margin={{ top: 10, right: 12, left: -16, bottom: 4 }}>
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#818cf8" stopOpacity={0.22} />
                  <stop offset="95%" stopColor="#818cf8" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} />
              {outOfCoverageSpan && (
                <ReferenceArea
                  x1={outOfCoverageSpan.x1}
                  x2={outOfCoverageSpan.x2}
                  fill="#f59e0b"
                  fillOpacity={0.06}
                  stroke="#f59e0b"
                  strokeOpacity={0.22}
                  strokeDasharray="3 3"
                />
              )}
              <XAxis
                dataKey="label"
                tick={{ fill: '#a1a1aa', fontSize: 11 }}
                axisLine={{ stroke: '#27272a' }}
                tickLine={false}
                minTickGap={18}
              />
              <YAxis
                domain={[0, 100]}
                tick={{ fill: '#71717a', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                allowDecimals={false}
              />
              <RechartsTooltip
                content={
                  <CustomHistoryTooltip seriesMap={seriesMap} showRatioMeta />
                }
                cursor={{ stroke: '#3f3f46', strokeDasharray: '3 3' }}
              />

              {activeScoreKeys.has('globalScore') && (
                <Area
                  type="monotone"
                  dataKey="globalScore"
                  name={tr('Salud Total')}
                  stroke="#818cf8"
                  strokeWidth={3}
                  fill={`url(#${gradientId})`}
                  dot={timeline.length <= 16 ? { r: 2.8, fill: '#818cf8', strokeWidth: 0 } : false}
                  activeDot={{ r: 5, strokeWidth: 2, stroke: '#09090b' }}
                  isAnimationActive={false}
                />
              )}

              {SCORE_SERIES.filter((s) => s.key !== 'globalScore').map((series) =>
                activeScoreKeys.has(series.key) ? (
                  <Line
                    key={series.key}
                    type="monotone"
                    dataKey={series.key}
                    name={series.label}
                    stroke={series.color}
                    strokeWidth={series.strokeWidth}
                    strokeDasharray={series.dashed ? '5 4' : undefined}
                    dot={timeline.length <= 16 ? { r: 2.2, fill: series.color, strokeWidth: 0 } : false}
                    activeDot={{ r: 4.5, strokeWidth: 2, stroke: '#09090b' }}
                    isAnimationActive={false}
                  />
                ) : null
              )}
            </ComposedChart>
          ) : seriesMode === 'volumes' ? (
            <LineChart data={timeline} margin={{ top: 10, right: 12, left: -16, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} />
              {outOfCoverageSpan && (
                <ReferenceArea
                  x1={outOfCoverageSpan.x1}
                  x2={outOfCoverageSpan.x2}
                  fill="#f59e0b"
                  fillOpacity={0.06}
                  stroke="#f59e0b"
                  strokeOpacity={0.22}
                  strokeDasharray="3 3"
                />
              )}
              <XAxis
                dataKey="label"
                tick={{ fill: '#a1a1aa', fontSize: 11 }}
                axisLine={{ stroke: '#27272a' }}
                tickLine={false}
                minTickGap={18}
              />
              <YAxis
                domain={[0, 'auto']}
                tick={{ fill: '#71717a', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                allowDecimals={false}
              />
              <RechartsTooltip
                content={
                  <CustomHistoryTooltip seriesMap={seriesMap} showRatioMeta={false} />
                }
                cursor={{ stroke: '#3f3f46', strokeDasharray: '3 3' }}
              />
              {VOLUME_SERIES.map((series) =>
                activeVolumeKeys.has(series.key) ? (
                  <Line
                    key={series.key}
                    type="monotone"
                    dataKey={series.key}
                    name={series.label}
                    stroke={series.color}
                    strokeWidth={series.strokeWidth}
                    strokeDasharray={series.dashed ? '5 4' : undefined}
                    dot={timeline.length <= 16 ? { r: 2.3, fill: series.color, strokeWidth: 0 } : false}
                    activeDot={{ r: 4.5, strokeWidth: 2, stroke: '#09090b' }}
                    isAnimationActive={false}
                  />
                ) : null
              )}
            </LineChart>
          ) : (
            <BarChart data={timeline} margin={{ top: 10, right: 12, left: -16, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} />
              {outOfCoverageSpan && (
                <ReferenceArea
                  x1={outOfCoverageSpan.x1}
                  x2={outOfCoverageSpan.x2}
                  fill="#f59e0b"
                  fillOpacity={0.06}
                  stroke="#f59e0b"
                  strokeOpacity={0.22}
                  strokeDasharray="3 3"
                />
              )}
              <XAxis
                dataKey="label"
                tick={{ fill: '#a1a1aa', fontSize: 11 }}
                axisLine={{ stroke: '#27272a' }}
                tickLine={false}
                minTickGap={18}
              />
              <YAxis
                tick={{ fill: '#71717a', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                allowDecimals={false}
              />
              <RechartsTooltip
                content={
                  <CustomHistoryTooltip seriesMap={seriesMap} showRatioMeta={false} />
                }
                cursor={{ fill: 'rgba(255,255,255,0.04)' }}
              />
              <Bar
                dataKey="createdInBucket"
                name={tr('Entradas (tramo)')}
                fill="#818cf8"
                radius={[4, 4, 0, 0]}
                maxBarSize={24}
              />
              <Bar
                dataKey="closedInBucket"
                name={tr('Salidas (tramo)')}
                fill="#10b981"
                radius={[4, 4, 0, 0]}
                maxBarSize={24}
              />
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>

      {/* Contextual Explanations ("¿Por qué se ve así esta gráfica?") */}
      {chartInsights.length > 0 && !loadingHistory && (
        <div className="mt-3.5 flex flex-col gap-1.5 rounded-xl border border-zinc-800/80 bg-zinc-950/60 px-3.5 py-2.5">
          {chartInsights.map((note) => (
            <div key={note} className="flex items-start gap-2 text-[11px] text-zinc-400">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-400" />
              <span>{note}</span>
            </div>
          ))}
        </div>
      )}
      </>
      )}
    </section>
  );
}
