import {
  AlertTriangle,
  Compass,
  GitBranch,
  KeyRound,
  Layers,
  Loader2,
  TrendingUp,
  Users,
  Zap,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import { fetchPortfolioAttentionTimelineGraphQL } from '../../services/githubApi';
import type { PortfolioAttentionTimeline, RepoAnalysis } from '../../types/github';
import { formatCompactNumber } from '../../utils/format';
import {
  type AttentionQuadrant,
  type RepoAttentionEntry,
  buildDemoAttentionTimeline,
  computePortfolioAttention,
} from '../../utils/portfolioAttention';
import { InfoTooltip } from '../Tooltip';

interface DeveloperAttentionPanelProps {
  analyses: RepoAnalysis[];
  hasToken: boolean;
  onSelectRepo: (fullName: string) => void;
  onOpenTokenModal: () => void;
}

type AttentionTab = 'matrix' | 'flow' | 'devs';
type ShareMetric = 'attention' | 'demand';
type FlowScale = 'percent' | 'volume';

const QUADRANT_META: Record<
  AttentionQuadrant,
  { color: string; pill: string; desc: string }
> = {
  foco_sano: {
    color: '#10b981',
    pill: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300',
    desc: 'Alta atención y buena salud (≥70)',
  },
  foco_saturado: {
    color: '#f59e0b',
    pill: 'border-amber-500/30 bg-amber-500/15 text-amber-300',
    desc: 'Absorbe equipo pero sigue congestionado (<70)',
  },
  piloto_automatico: {
    color: '#38bdf8',
    pill: 'border-sky-500/30 bg-sky-500/15 text-sky-300',
    desc: 'Poca atención pero sano y estable',
  },
  abandonado: {
    color: '#f43f5e',
    pill: 'border-rose-500/30 bg-rose-500/15 text-rose-300',
    desc: 'Baja atención y salud débil / estancado',
  },
};

function QuadrantTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload?: RepoAttentionEntry }>;
}) {
  const entry = payload?.[0]?.payload;
  if (!active || !entry) return null;

  return (
    <div className="min-w-[215px] rounded-xl border border-zinc-700/90 bg-[#18181c]/95 px-3 py-2.5 text-xs shadow-2xl backdrop-blur-md">
      <div className="flex items-center justify-between gap-3 border-b border-zinc-800 pb-1.5">
        <span className="font-mono font-semibold text-zinc-100">{entry.shortName}</span>
        <span
          className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${QUADRANT_META[entry.quadrant].pill}`}
        >
          {entry.quadrantLabel}
        </span>
      </div>
      <div className="mt-2 space-y-1 text-[11px]">
        <div className="flex justify-between gap-4">
          <span className="text-zinc-400">Índice de Salud</span>
          <span className="font-mono font-semibold text-zinc-100">{entry.score}/100</span>
        </div>
        <div className="flex justify-between gap-4">
          <span className="text-zinc-400">Cuota de atención</span>
          <span className="font-mono font-semibold text-indigo-300">
            {entry.attentionSharePct.toFixed(1)}% ({formatCompactNumber(entry.closed30d)} cierres)
          </span>
        </div>
        <div className="flex justify-between gap-4">
          <span className="text-zinc-400">Demanda entrante (30d)</span>
          <span className="font-mono text-zinc-200">
            {entry.demandSharePct.toFixed(1)}% ({formatCompactNumber(entry.created30d)} nuevos)
          </span>
        </div>
        <div className="flex justify-between gap-4">
          <span className="text-zinc-400">Cola abierta / último push</span>
          <span className="font-mono text-zinc-300">
            {formatCompactNumber(entry.openTotal)} · hace {entry.daysSincePush}d
          </span>
        </div>
      </div>
    </div>
  );
}

function FlowTimelineTooltip({
  active,
  payload,
  scale,
  colorMap,
}: {
  active?: boolean;
  payload?: Array<{
    name?: string;
    value?: number;
    color?: string;
    payload?: { fullRange?: string; totalClosed?: number };
  }>;
  scale: FlowScale;
  colorMap: Map<string, string>;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const meta = payload[0]?.payload;
  const sorted = [...payload].sort((a, b) => Number(b.value ?? 0) - Number(a.value ?? 0));

  return (
    <div className="min-w-[205px] rounded-xl border border-zinc-700/90 bg-[#18181c]/95 px-3 py-2.5 text-xs shadow-2xl backdrop-blur-md">
      <div className="mb-2 flex items-center justify-between gap-3 border-b border-zinc-800 pb-1.5 font-mono text-[11px] text-zinc-400">
        <span>{meta?.fullRange ?? ''}</span>
        <span className="text-zinc-300">{formatCompactNumber(meta?.totalClosed ?? 0)} total</span>
      </div>
      <div className="space-y-1">
        {sorted.map((item) => {
          const name = String(item.name ?? '');
          const val = Number(item.value ?? 0);
          return (
            <div key={name} className="flex items-center justify-between gap-4 text-[11px]">
              <span className="inline-flex items-center gap-1.5 text-zinc-300">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: colorMap.get(name) ?? item.color }}
                />
                <span className="font-mono">{name}</span>
              </span>
              <span className="font-mono font-semibold tabular-nums text-zinc-100">
                {scale === 'percent'
                  ? `${val.toFixed(1)}%`
                  : `${formatCompactNumber(val)} cierres`}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function DeveloperAttentionPanel({
  analyses,
  hasToken,
  onSelectRepo,
  onOpenTokenModal,
}: DeveloperAttentionPanelProps) {
  const [activeTab, setActiveTab] = useState<AttentionTab>('matrix');
  const [shareMetric, setShareMetric] = useState<ShareMetric>('attention');
  const [flowScale, setFlowScale] = useState<FlowScale>('percent');
  const [timeline, setTimeline] = useState<PortfolioAttentionTimeline | null>(null);
  const [loadingTimeline, setLoadingTimeline] = useState(false);
  const [timelineError, setTimelineError] = useState<string | null>(null);

  const summary = useMemo(() => computePortfolioAttention(analyses), [analyses]);
  const isDemo = analyses.length > 0 && analyses.every((a) => a.isDemo);

  const repoSignature = useMemo(
    () => summary.entries.map((e) => e.fullName).join('|'),
    [summary.entries]
  );

  // Reset timeline when the analyzed repo set changes
  useEffect(() => {
    setTimeline(null);
    setTimelineError(null);
  }, [repoSignature]);

  // Auto-load 6-week migration stream when user opens the Flow tab (instant in demo, 1–2 pts in GraphQL)
  useEffect(() => {
    if (activeTab !== 'flow' || timeline || summary.entries.length < 2) return;

    if (isDemo) {
      setTimeline(buildDemoAttentionTimeline(summary.entries));
      return;
    }

    if (!hasToken) return;

    const controller = new AbortController();
    setLoadingTimeline(true);
    setTimelineError(null);

    fetchPortfolioAttentionTimelineGraphQL(
      summary.entries.slice(0, 6).map((e) => ({
        fullName: e.fullName,
        shortName: e.shortName,
      })),
      { weeks: 6, signal: controller.signal }
    )
      .then((res) => {
        if (!controller.signal.aborted) {
          setTimeline(res);
        }
      })
      .catch((err) => {
        if ((err as Error)?.name === 'AbortError') return;
        setTimelineError(
          err instanceof Error
            ? err.message
            : 'No se pudo cargar el flujo semanal desde GitHub GraphQL.'
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingTimeline(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [activeTab, timeline, summary.entries, isDemo, hasToken]);

  if (summary.entries.length < 2) return null;

  const colorMap = new Map<string, string>(
    summary.entries.map((e) => [e.shortName, e.color])
  );

  const verdictStyle =
    summary.verdictTone === 'emerald'
      ? 'border-emerald-500/25 bg-emerald-500/[0.06] text-emerald-200'
      : summary.verdictTone === 'amber'
        ? 'border-amber-500/25 bg-amber-500/[0.06] text-amber-200'
        : summary.verdictTone === 'rose'
          ? 'border-rose-500/25 bg-rose-500/[0.06] text-rose-200'
          : 'border-indigo-500/25 bg-indigo-500/[0.06] text-indigo-200';

  // Scatter axis bounds — uses the EXACT same attentionThreshold as bubble classification
  const maxClosed = Math.max(10, ...summary.entries.map((e) => e.closed30d));
  const xDomainMax = Math.ceil(maxClosed * 1.15);
  const splitX = summary.attentionThreshold;

  // Flatten timeline points for Recharts Stacked AreaChart
  const stackedData = useMemo(() => {
    if (!timeline) return [];
    return timeline.points.map((pt) => {
      const row: Record<string, string | number> = {
        label: pt.label,
        fullRange: pt.fullRange,
        totalClosed: pt.totalClosed,
      };
      for (const repoName of timeline.repos) {
        row[repoName] =
          flowScale === 'percent' ? pt.shares[repoName] ?? 0 : pt.counts[repoName] ?? 0;
      }
      return row;
    });
  }, [timeline, flowScale]);

  return (
    <section className="rounded-2xl border border-zinc-800/90 bg-[#111114] p-5 sm:p-6">
      {/* Header + Executive Verdict */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Compass className="h-4 w-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-zinc-100 sm:text-base">
              Radar de Atención del Equipo
            </h2>
            <InfoTooltip
              text="Compara hacia qué repositorios se está yendo realmente el esfuerzo mensual (cierres/merges) frente a la demanda entrante y la salud de cada app."
              align="left"
            />
          </div>
          <p className="mt-0.5 text-xs text-zinc-400">
            Visualiza dónde concentran el esfuerzo los desarrolladores y qué apps se están quedando desatendidas.
          </p>
        </div>

        {/* Share metric toggle */}
        <div className="inline-flex w-fit items-center rounded-lg border border-zinc-800 bg-zinc-950/80 p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setShareMetric('attention')}
            className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
              shareMetric === 'attention'
                ? 'bg-zinc-800 text-zinc-100'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Atención real (cierres)
          </button>
          <button
            type="button"
            onClick={() => setShareMetric('demand')}
            className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
              shareMetric === 'demand'
                ? 'bg-zinc-800 text-zinc-100'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Demanda (entradas)
          </button>
        </div>
      </div>

      {/* Automatic Portfolio Focus Diagnosis */}
      <div className={`mt-4 rounded-xl border px-4 py-3 ${verdictStyle}`}>
        <div className="text-xs font-semibold">{summary.verdictTitle}</div>
        <p className="mt-0.5 text-xs opacity-85">{summary.verdictDescription}</p>
      </div>

      {/* 100% Stacked Attention Share Ribbon */}
      <div className="mt-4 space-y-2.5">
        <div className="flex items-center justify-between text-[11px] text-zinc-400">
          <span>
            {shareMetric === 'attention'
              ? `Reparto de cierres del último mes (${formatCompactNumber(summary.totalClosed30d)} totales)`
              : `Reparto de entradas del último mes (${formatCompactNumber(summary.totalCreated30d)} totales)`}
          </span>
          <span className="text-zinc-500">Haz clic en un segmento para abrir su radiografía</span>
        </div>

        <div className="flex h-4 w-full overflow-hidden rounded-full bg-zinc-900 ring-1 ring-inset ring-zinc-800">
          {summary.entries.map((entry) => {
            const pct =
              shareMetric === 'attention'
                ? entry.attentionSharePct
                : entry.demandSharePct;
            if (pct <= 0) return null;
            return (
              <button
                key={entry.fullName}
                type="button"
                onClick={() => onSelectRepo(entry.fullName)}
                title={`${entry.shortName}: ${pct.toFixed(1)}% (${
                  shareMetric === 'attention'
                    ? `${entry.closed30d} cierres`
                    : `${entry.created30d} entradas`
                }) · Salud ${entry.score}/100`}
                style={{ width: `${Math.max(pct, 1.5)}%`, backgroundColor: entry.color }}
                className="h-full border-r border-[#09090b]/80 transition-opacity last:border-r-0 hover:opacity-85"
              />
            );
          })}
        </div>

        {/* Share Breakdown Pills with Demand-vs-Attention Gap */}
        <div className="flex flex-wrap gap-2">
          {summary.entries.map((entry) => {
            const pct =
              shareMetric === 'attention'
                ? entry.attentionSharePct
                : entry.demandSharePct;
            const showUnderserved = entry.attentionGapPct <= -8;
            return (
              <button
                key={entry.fullName}
                type="button"
                onClick={() => onSelectRepo(entry.fullName)}
                className="inline-flex items-center gap-2 rounded-lg border border-zinc-800/80 bg-zinc-950/60 px-2.5 py-1.5 text-[11px] transition-colors hover:border-zinc-700"
              >
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: entry.color }}
                />
                <span className="font-mono font-medium text-zinc-200">{entry.shortName}</span>
                <span className="font-mono font-semibold tabular-nums text-zinc-100">
                  {pct.toFixed(0)}%
                </span>
                <span className="font-mono text-[10px] text-zinc-500">
                  ({formatCompactNumber(shareMetric === 'attention' ? entry.closed30d : entry.created30d)})
                </span>
                {showUnderserved && (
                  <span
                    title={`Recibe ${entry.demandSharePct.toFixed(0)}% de demanda pero solo ${entry.attentionSharePct.toFixed(0)}% de cierres`}
                    className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[9px] font-medium text-rose-300"
                  >
                    desatendido
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Visual Lens Switcher Tabs */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800/80 pb-3">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => setActiveTab('matrix')}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-medium transition-colors ${
              activeTab === 'matrix'
                ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200'
                : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            Matriz Atención vs. Salud
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('flow')}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-medium transition-colors ${
              activeTab === 'flow'
                ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200'
                : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <TrendingUp className="h-3.5 w-3.5" />
            Flujo en el tiempo (6 sem.)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('devs')}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-medium transition-colors ${
              activeTab === 'devs'
                ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200'
                : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            Desarrolladores compartidos
          </button>
        </div>

        {activeTab === 'flow' && timeline && (
          <div className="inline-flex items-center rounded-lg border border-zinc-800 bg-zinc-950/80 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setFlowScale('percent')}
              className={`rounded-md px-2 py-1 font-medium transition-colors ${
                flowScale === 'percent'
                  ? 'bg-zinc-800 text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              % Atención (100%)
            </button>
            <button
              type="button"
              onClick={() => setFlowScale('volume')}
              className={`rounded-md px-2 py-1 font-medium transition-colors ${
                flowScale === 'volume'
                  ? 'bg-zinc-800 text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Volumen real
            </button>
          </div>
        )}
      </div>

      {/* TAB 1: 4-Quadrant Attention vs. Health Matrix */}
      {activeTab === 'matrix' && (
        <div className="mt-4 space-y-4">
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ScatterChart margin={{ top: 14, right: 20, left: -12, bottom: 10 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />

                {/* 4 shaded semantic quadrants */}
                <ReferenceArea
                  x1={0}
                  x2={splitX}
                  y1={0}
                  y2={70}
                  fill="#f43f5e"
                  fillOpacity={0.05}
                />
                <ReferenceArea
                  x1={0}
                  x2={splitX}
                  y1={70}
                  y2={100}
                  fill="#38bdf8"
                  fillOpacity={0.04}
                />
                <ReferenceArea
                  x1={splitX}
                  x2={xDomainMax}
                  y1={0}
                  y2={70}
                  fill="#f59e0b"
                  fillOpacity={0.05}
                />
                <ReferenceArea
                  x1={splitX}
                  x2={xDomainMax}
                  y1={70}
                  y2={100}
                  fill="#10b981"
                  fillOpacity={0.05}
                />

                <ReferenceLine y={70} stroke="#3f3f46" strokeDasharray="4 4" />
                <ReferenceLine x={splitX} stroke="#3f3f46" strokeDasharray="4 4" />

                <XAxis
                  type="number"
                  dataKey="closed30d"
                  name="Atención (cierres 30d)"
                  domain={[0, xDomainMax]}
                  tick={{ fill: '#a1a1aa', fontSize: 11 }}
                  axisLine={{ stroke: '#27272a' }}
                  tickLine={false}
                  tickFormatter={(v: number) => formatCompactNumber(v)}
                />
                <YAxis
                  type="number"
                  dataKey="score"
                  name="Salud"
                  domain={[0, 100]}
                  tick={{ fill: '#a1a1aa', fontSize: 11 }}
                  axisLine={{ stroke: '#27272a' }}
                  tickLine={false}
                />
                <ZAxis
                  type="number"
                  dataKey="openTotal"
                  range={[110, 420]}
                  name="Cola abierta"
                />
                <RechartsTooltip
                  content={<QuadrantTooltip />}
                  cursor={{ strokeDasharray: '3 3', stroke: '#52525b' }}
                />
                <Scatter
                  data={summary.entries}
                  className="cursor-pointer"
                  onClick={(node) => {
                    const entry = node as unknown as RepoAttentionEntry;
                    if (entry?.fullName) onSelectRepo(entry.fullName);
                  }}
                >
                  {summary.entries.map((entry) => (
                    <Cell
                      key={entry.fullName}
                      fill={QUADRANT_META[entry.quadrant].color}
                      fillOpacity={0.85}
                      stroke="#09090b"
                      strokeWidth={2}
                    />
                  ))}
                </Scatter>
              </ScatterChart>
            </ResponsiveContainer>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
            <span>
              Eje X: <strong className="text-zinc-300">Cierres en 30 días</strong> (corte en{' '}
              <span className="font-mono text-zinc-300">{formatCompactNumber(splitX)}</span>) ·
              Eje Y: <strong className="text-zinc-300">Salud (0–100)</strong> (corte en{' '}
              <span className="font-mono text-zinc-300">70</span>) · Tamaño: cola abierta
            </span>
          </div>

          {/* 4-Quadrant Legend */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {(['foco_sano', 'foco_saturado', 'piloto_automatico', 'abandonado'] as const).map(
              (q) => {
                const count = summary.entries.filter((e) => e.quadrant === q).length;
                return (
                  <div
                    key={q}
                    className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${QUADRANT_META[q].pill}`}
                      >
                        {q === 'foco_sano'
                          ? 'Foco sano'
                          : q === 'foco_saturado'
                            ? 'Foco saturado'
                            : q === 'piloto_automatico'
                              ? 'Piloto automático'
                              : 'Desatendido'}
                      </span>
                      <span className="font-mono text-xs font-bold text-zinc-200">
                        {count}
                      </span>
                    </div>
                    <p className="mt-1 text-[10px] text-zinc-500">{QUADRANT_META[q].desc}</p>
                  </div>
                );
              }
            )}
          </div>
        </div>
      )}

      {/* TAB 2: 6-Week Attention Migration Stream */}
      {activeTab === 'flow' && (
        <div className="mt-4">
          {!hasToken && !isDemo ? (
            <div className="rounded-xl border border-dashed border-zinc-800 bg-zinc-950/60 px-5 py-10 text-center">
              <Zap className="mx-auto h-7 w-7 text-indigo-400" />
              <h3 className="mt-2.5 text-sm font-semibold text-zinc-100">
                Conecta tu GitHub Token para ver la migración del foco semana a semana
              </h3>
              <p className="mx-auto mt-1 max-w-md text-xs text-zinc-400">
                Esta gráfica usa 1–2 puntos de tu cuota GraphQL (de 5.000/h) para trazar cómo cambió el % de cierres de cada repo durante las últimas 6 semanas.
              </p>
              <button
                type="button"
                onClick={onOpenTokenModal}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-400"
              >
                <KeyRound className="h-3.5 w-3.5" />
                Configurar GitHub Token
              </button>
            </div>
          ) : loadingTimeline ? (
            <div className="flex h-64 flex-col items-center justify-center gap-2 text-xs text-indigo-300">
              <Loader2 className="h-5 w-5 animate-spin" />
              <span>Calculando flujo semanal de atención vía GitHub GraphQL...</span>
            </div>
          ) : timelineError ? (
            <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{timelineError}</span>
            </div>
          ) : timeline ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
                <span>
                  Evolución semanal de hacia qué repos se fueron los cierres (top {timeline.repos.length} apps seleccionadas)
                </span>
                {!timeline.isDemo && (
                  <span className="inline-flex items-center gap-1 font-mono text-emerald-400">
                    <Zap className="h-3 w-3" />
                    GraphQL · coste {timeline.graphqlCost} pts
                  </span>
                )}
              </div>

              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={stackedData}
                    margin={{ top: 10, right: 12, left: -14, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: '#a1a1aa', fontSize: 11 }}
                      axisLine={{ stroke: '#27272a' }}
                      tickLine={false}
                    />
                    <YAxis
                      domain={flowScale === 'percent' ? [0, 100] : [0, 'auto']}
                      ticks={flowScale === 'percent' ? [0, 25, 50, 75, 100] : undefined}
                      allowDataOverflow={flowScale === 'percent'}
                      tick={{ fill: '#71717a', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v: number) =>
                        flowScale === 'percent'
                          ? `${Math.round(v)}%`
                          : formatCompactNumber(v)
                      }
                    />
                    <RechartsTooltip
                      content={
                        <FlowTimelineTooltip scale={flowScale} colorMap={colorMap} />
                      }
                    />
                    {timeline.repos.map((repoName) => {
                      const col = colorMap.get(repoName) ?? '#818cf8';
                      return (
                        <Area
                          key={repoName}
                          type="monotone"
                          dataKey={repoName}
                          stackId="attention"
                          stroke={col}
                          fill={col}
                          fillOpacity={0.55}
                          strokeWidth={1.8}
                          isAnimationActive={false}
                        />
                      );
                    })}
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* TAB 3: Shared Developers Across the Repo Family */}
      {activeTab === 'devs' && (
        <div className="mt-4 space-y-3">
          <p className="text-xs text-zinc-400">
            Cruce automático de los últimos 50 commits de cada repositorio (sin peticiones extra): muestra qué desarrolladores se reparten entre varias apps y dónde concentran su código reciente.
          </p>

          {summary.sharedDevelopers.length === 0 ? (
            <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-6 text-center text-xs text-zinc-500">
              No hay suficientes commits recientes para cruzar contribuidores.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {summary.sharedDevelopers.map((dev) => (
                <div
                  key={dev.login}
                  className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {dev.avatarUrl ? (
                        <img
                          src={dev.avatarUrl}
                          alt={dev.login}
                          className="h-6 w-6 rounded-full border border-zinc-800 object-cover"
                        />
                      ) : (
                        <div className="flex h-6 w-6 items-center justify-center rounded-full bg-zinc-800 text-[10px] font-semibold text-zinc-300">
                          {dev.login.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <span className="font-mono text-xs font-semibold text-zinc-100">
                        {dev.login}
                      </span>
                    </div>
                    <span className="inline-flex items-center gap-1 font-mono text-[11px] text-zinc-400">
                      <GitBranch className="h-3 w-3 text-zinc-500" />
                      {dev.repos.length} {dev.repos.length === 1 ? 'repo' : 'repos'} ·{' '}
                      {dev.totalCommits} commits
                    </span>
                  </div>

                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {dev.repos.map((r) => (
                      <button
                        key={r.fullName}
                        type="button"
                        onClick={() => onSelectRepo(r.fullName)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900/80 px-2 py-0.5 text-[11px] transition-colors hover:border-zinc-700"
                      >
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: r.color }}
                        />
                        <span className="font-mono text-zinc-200">{r.shortName}</span>
                        <span className="font-mono text-[10px] text-zinc-400">
                          {r.percentage.toFixed(0)}%
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
