import { CalendarClock, Loader2, TrendingDown, TrendingUp } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { fetchRepoHistoryEvents } from '../../services/githubApi';
import type {
  HealthHistoryPoint,
  RepoActivityMetrics,
  RepoHistoryBundle,
  RepoMetadata,
  TimeRangeKey,
} from '../../types/github';
import { buildHealthTimeline, generateDemoHistoryBundle } from '../../utils/historyBuilder';
import { InfoTooltip } from '../Tooltip';

interface HealthHistoryChartProps {
  metadata: RepoMetadata;
  metrics: RepoActivityMetrics;
  isDemo: boolean;
  cachedAt: number | null;
}

type ChartSeriesMode = 'scores' | 'volumes';

interface SeriesDefinition {
  key: keyof HealthHistoryPoint;
  label: string;
  color: string;
  strokeWidth: number;
  dashed?: boolean;
  unit: string;
}

const TIME_RANGES: { key: TimeRangeKey; label: string }[] = [
  { key: '24h', label: '24h' },
  { key: '3d', label: '3 días' },
  { key: '7d', label: '1 semana' },
  { key: '30d', label: '1 mes' },
  { key: 'all', label: 'Desde creación' },
];

const SCORE_SERIES: SeriesDefinition[] = [
  {
    key: 'globalScore',
    label: 'Salud Total',
    color: '#818cf8',
    strokeWidth: 3,
    unit: '/100',
  },
  {
    key: 'scoreAbsorcion',
    label: 'Absorción (35%)',
    color: '#10b981',
    strokeWidth: 1.8,
    unit: '/100',
  },
  {
    key: 'scorePRs',
    label: 'Carga PRs (25%)',
    color: '#c084fc',
    strokeWidth: 1.8,
    unit: '/100',
  },
  {
    key: 'scoreIssues',
    label: 'Carga Issues (15%)',
    color: '#38bdf8',
    strokeWidth: 1.8,
    unit: '/100',
  },
  {
    key: 'scoreEquilibrio',
    label: 'Equilibrio (15%)',
    color: '#f59e0b',
    strokeWidth: 1.8,
    dashed: true,
    unit: '/100',
  },
  {
    key: 'scoreFrescura',
    label: 'Frescura (10%)',
    color: '#f43f5e',
    strokeWidth: 1.8,
    dashed: true,
    unit: '/100',
  },
];

const VOLUME_SERIES: SeriesDefinition[] = [
  {
    key: 'openPrs',
    label: 'PRs abiertos',
    color: '#c084fc',
    strokeWidth: 2.4,
    unit: ' PRs',
  },
  {
    key: 'openIssues',
    label: 'Issues abiertos',
    color: '#38bdf8',
    strokeWidth: 2.4,
    unit: ' issues',
  },
  {
    key: 'createdInBucket',
    label: 'Entradas (tramo)',
    color: '#f59e0b',
    strokeWidth: 1.8,
    unit: '',
  },
  {
    key: 'closedInBucket',
    label: 'Salidas (tramo)',
    color: '#10b981',
    strokeWidth: 1.8,
    unit: '',
  },
  {
    key: 'staleOpen60d',
    label: 'Estancados +60d',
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
}: {
  active?: boolean;
  payload?: CustomTooltipPayloadItem[];
  seriesMap: Map<string, SeriesDefinition>;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;

  return (
    <div className="min-w-[190px] rounded-xl border border-zinc-700/90 bg-[#18181c]/95 px-3 py-2.5 text-xs shadow-2xl backdrop-blur-md">
      <div className="mb-2 border-b border-zinc-800 pb-1.5 font-mono text-[11px] font-medium text-zinc-400">
        {point?.fullDateLabel ?? ''}
      </div>
      <div className="space-y-1">
        {payload.map((entry) => {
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
    </div>
  );
}

export function HealthHistoryChart({
  metadata,
  metrics,
  isDemo,
  cachedAt,
}: HealthHistoryChartProps) {
  const [range, setRange] = useState<TimeRangeKey>('30d');
  const [seriesMode, setSeriesMode] = useState<ChartSeriesMode>('scores');
  const [activeScoreKeys, setActiveScoreKeys] = useState<Set<string>>(
    () => new Set(SCORE_SERIES.map((s) => s.key))
  );
  const [activeVolumeKeys, setActiveVolumeKeys] = useState<Set<string>>(
    () => new Set(['openPrs', 'openIssues', 'createdInBucket', 'closedInBucket'])
  );

  const [history, setHistory] = useState<RepoHistoryBundle | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyNote, setHistoryNote] = useState<string | null>(null);

  useEffect(() => {
    if (isDemo) {
      setHistory(generateDemoHistoryBundle(metadata, metrics));
      setLoadingHistory(false);
      setHistoryNote('Histórico simulado (modo demo)');
      return;
    }

    const controller = new AbortController();
    setLoadingHistory(true);
    setHistoryNote(null);

    fetchRepoHistoryEvents(metadata.owner, metadata.name, {
      signal: controller.signal,
    })
      .then((bundle) => {
        if (controller.signal.aborted) return;
        setHistory(bundle);
        setHistoryNote(
          bundle.truncated
            ? `Reconstruido con últimos ${bundle.sampledCount} eventos reales + ancla actual`
            : `Basado en ${bundle.sampledCount} eventos reales de GitHub`
        );
      })
      .catch((err) => {
        if ((err as Error)?.name === 'AbortError') return;
        setHistory(null);
        setHistoryNote('Sin histórico de eventos (límite de API); mostrando referencia actual');
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingHistory(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [metadata, metrics, isDemo, cachedAt]);

  const timeline = useMemo(
    () =>
      buildHealthTimeline({
        metadata,
        metrics,
        history,
        range,
      }),
    [metadata, metrics, history, range]
  );

  const currentSeriesList = seriesMode === 'scores' ? SCORE_SERIES : VOLUME_SERIES;
  const activeSet = seriesMode === 'scores' ? activeScoreKeys : activeVolumeKeys;

  const seriesMap = useMemo(() => {
    const map = new Map<string, SeriesDefinition>();
    currentSeriesList.forEach((s) => map.set(s.key, s));
    return map;
  }, [currentSeriesList]);

  const toggleSeries = (key: string) => {
    const updater = (prev: Set<string>) => {
      const next = new Set(prev);
      if (next.has(key)) {
        if (next.size > 1) next.delete(key); // keep at least 1 line visible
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

  const scoreDelta =
    timeline.length >= 2
      ? timeline[timeline.length - 1].globalScore - timeline[0].globalScore
      : 0;

  return (
    <section className="rounded-2xl border border-zinc-800/80 bg-[#111114] p-5">
      {/* Header Row */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <CalendarClock className="h-4 w-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              Evolución de la salud en el tiempo
            </h2>
            <InfoTooltip
              text="Reconstruye la evolución de la nota total, los 5 pilares y las colas a partir del historial de creación y cierre de issues/PRs anclado a las cifras reales actuales. Pulsa las etiquetas para ocultar o mostrar cada línea."
              align="left"
            />
            {scoreDelta !== 0 && !loadingHistory && (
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
                {scoreDelta > 0 ? `+${scoreDelta}` : scoreDelta} pts en el periodo
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-zinc-500">
            {loadingHistory ? (
              <span className="inline-flex items-center gap-1.5 text-indigo-300">
                <Loader2 className="h-3 w-3 animate-spin" />
                Cargando historial de eventos desde GitHub...
              </span>
            ) : (
              historyNote ?? 'Evolución temporal de métricas'
            )}
          </p>
        </div>

        {/* Series Mode Toggle */}
        <div className="inline-flex w-fit items-center rounded-lg border border-zinc-800 bg-zinc-950/80 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setSeriesMode('scores')}
            className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
              seriesMode === 'scores'
                ? 'bg-zinc-800 text-zinc-100'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Salud y pilares (0–100)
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
            Métricas brutas
          </button>
        </div>
      </div>

      {/* Timeframe Selector */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800/80 pb-3.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {TIME_RANGES.map((r) => (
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

        <div className="flex items-center gap-2 text-[11px]">
          <button
            type="button"
            onClick={selectAllSeries}
            className="text-zinc-400 transition-colors hover:text-indigo-300"
          >
            Mostrar todas
          </button>
          <span className="text-zinc-700">·</span>
          <button
            type="button"
            onClick={selectOnlyTotal}
            className="text-zinc-400 transition-colors hover:text-indigo-300"
          >
            {seriesMode === 'scores' ? 'Solo Salud Total' : 'Solo PRs e Issues'}
          </button>
        </div>
      </div>

      {/* Interactive Toggle Chips for Lines */}
      <div className="mt-3.5 flex flex-wrap gap-1.5">
        {currentSeriesList.map((series) => {
          const isActive = activeSet.has(series.key);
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
            </button>
          );
        })}
      </div>

      {/* Multi-line Chart */}
      <div className="mt-4 h-72 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={timeline} margin={{ top: 10, right: 12, left: -16, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} />
            <XAxis
              dataKey="label"
              tick={{ fill: '#a1a1aa', fontSize: 11 }}
              axisLine={{ stroke: '#27272a' }}
              tickLine={false}
              minTickGap={20}
            />
            <YAxis
              domain={seriesMode === 'scores' ? [0, 100] : [0, 'auto']}
              tick={{ fill: '#71717a', fontSize: 11 }}
              axisLine={false}
              tickLine={false}
              allowDecimals={false}
            />
            <RechartsTooltip
              content={<CustomHistoryTooltip seriesMap={seriesMap} />}
              cursor={{ stroke: '#3f3f46', strokeDasharray: '3 3' }}
            />

            {currentSeriesList.map((series) =>
              activeSet.has(series.key) ? (
                <Line
                  key={series.key}
                  type="monotone"
                  dataKey={series.key}
                  name={series.label}
                  stroke={series.color}
                  strokeWidth={series.strokeWidth}
                  strokeDasharray={series.dashed ? '5 4' : undefined}
                  dot={timeline.length <= 16 ? { r: 2.5, fill: series.color, strokeWidth: 0 } : false}
                  activeDot={{ r: 5, strokeWidth: 2, stroke: '#09090b' }}
                  isAnimationActive={false}
                />
              ) : null
            )}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}
