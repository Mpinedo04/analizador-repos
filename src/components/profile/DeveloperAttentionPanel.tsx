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
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { fetchPortfolioAttentionTimelineGraphQL } from '../../services/githubApi';
import type { PortfolioAttentionTimeline, RepoAnalysis } from '../../types/github';
import { formatCompactNumber } from '../../utils/format';
import {
  buildDemoAttentionTimeline,
  computePortfolioAttention,
} from '../../utils/portfolioAttention';
import { InfoTooltip } from '../Tooltip';
import { AttentionMotionMatrix } from './AttentionMotionMatrix';

interface DeveloperAttentionPanelProps {
  analyses: RepoAnalysis[];
  hasToken: boolean;
  onSelectRepo: (fullName: string) => void;
  onOpenTokenModal: () => void;
}

type AttentionTab = 'matrix' | 'flow' | 'devs';
type ShareMetric = 'attention' | 'demand';
type FlowScale = 'percent' | 'volume';

function FlowTimelineTooltip({
  active,
  payload,
  scale,
  colorMap,
  highlightedRepo,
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
  highlightedRepo?: string | null;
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
          const isHighlighted = highlightedRepo === name;
          const isMuted = Boolean(highlightedRepo) && !isHighlighted;
          return (
            <div
              key={name}
              className={`flex items-center justify-between gap-4 rounded px-1.5 py-0.5 -mx-1.5 text-[11px] transition-opacity ${
                isHighlighted ? 'bg-zinc-800/90' : isMuted ? 'opacity-45' : ''
              }`}
            >
              <span className="inline-flex items-center gap-1.5 text-zinc-300">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: colorMap.get(name) ?? item.color }}
                />
                <span className={`font-mono ${isHighlighted ? 'font-semibold text-white' : ''}`}>
                  {name}
                </span>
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
  const [hoveredRepoFullName, setHoveredRepoFullName] = useState<string | null>(null);
  const [timeline, setTimeline] = useState<PortfolioAttentionTimeline | null>(null);
  const [loadingTimeline, setLoadingTimeline] = useState(false);
  const [timelineError, setTimelineError] = useState<string | null>(null);

  const summary = useMemo(() => computePortfolioAttention(analyses), [analyses]);
  const isDemo = analyses.length > 0 && analyses.every((a) => a.isDemo);

  const repoSignature = useMemo(
    () => summary.entries.map((e) => e.fullName).join('|'),
    [summary.entries]
  );

  // Reset timeline & hover state when the analyzed repo set changes
  useEffect(() => {
    setTimeline(null);
    setTimelineError(null);
    setHoveredRepoFullName(null);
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

  // Flatten timeline points for Recharts Stacked AreaChart (kept above early return for Rules of Hooks)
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

  if (summary.entries.length < 2) return null;

  const colorMap = new Map<string, string>(
    summary.entries.map((e) => [e.shortName, e.color])
  );
  const shortToFullName = new Map<string, string>(
    summary.entries.map((e) => [e.shortName, e.fullName])
  );

  const hoveredKey = hoveredRepoFullName ? hoveredRepoFullName.toLowerCase() : null;
  const hoveredEntry = hoveredKey
    ? summary.entries.find((e) => e.fullName.toLowerCase() === hoveredKey) ?? null
    : null;
  const hoveredFlowRepo =
    hoveredEntry && timeline?.repos.includes(hoveredEntry.shortName)
      ? hoveredEntry.shortName
      : null;

  const hoveredFlowTrend =
    hoveredFlowRepo && timeline && timeline.points.length >= 2
      ? (() => {
          const firstPt = timeline.points[0];
          const lastPt = timeline.points[timeline.points.length - 1];
          const startVal =
            flowScale === 'percent'
              ? firstPt.shares[hoveredFlowRepo] ?? 0
              : firstPt.counts[hoveredFlowRepo] ?? 0;
          const endVal =
            flowScale === 'percent'
              ? lastPt.shares[hoveredFlowRepo] ?? 0
              : lastPt.counts[hoveredFlowRepo] ?? 0;
          return {
            startVal,
            endVal,
            delta: endVal - startVal,
          };
        })()
      : null;

  const verdictStyle =
    summary.verdictTone === 'emerald'
      ? 'border-emerald-500/25 bg-emerald-500/[0.06] text-emerald-200'
      : summary.verdictTone === 'amber'
        ? 'border-amber-500/25 bg-amber-500/[0.06] text-amber-200'
        : summary.verdictTone === 'rose'
          ? 'border-rose-500/25 bg-rose-500/[0.06] text-rose-200'
          : 'border-indigo-500/25 bg-indigo-500/[0.06] text-indigo-200';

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
          <span className="text-zinc-500">
            Pasa el ratón sobre un repo para resaltarlo · Clic para abrir su radiografía
          </span>
        </div>

        <div className="flex h-4 w-full overflow-hidden rounded-full bg-zinc-900 ring-1 ring-inset ring-zinc-800">
          {summary.entries.map((entry) => {
            const pct =
              shareMetric === 'attention'
                ? entry.attentionSharePct
                : entry.demandSharePct;
            if (pct <= 0) return null;
            const isHovered = hoveredKey === entry.fullName.toLowerCase();
            const isDimmed = hoveredKey !== null && !isHovered;
            return (
              <button
                key={entry.fullName}
                type="button"
                onClick={() => onSelectRepo(entry.fullName)}
                onMouseEnter={() => setHoveredRepoFullName(entry.fullName)}
                onMouseLeave={() => setHoveredRepoFullName(null)}
                title={`${entry.shortName}: ${pct.toFixed(1)}% (${
                  shareMetric === 'attention'
                    ? `${entry.closed30d} cierres`
                    : `${entry.created30d} entradas`
                }) · Salud ${entry.score}/100`}
                style={{ width: `${Math.max(pct, 1.5)}%`, backgroundColor: entry.color }}
                className={`h-full border-r border-[#09090b]/80 transition-all duration-150 last:border-r-0 ${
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

        {/* Share Breakdown Pills with Demand-vs-Attention Gap */}
        <div className="flex flex-wrap gap-2">
          {summary.entries.map((entry) => {
            const pct =
              shareMetric === 'attention'
                ? entry.attentionSharePct
                : entry.demandSharePct;
            const showUnderserved = entry.attentionGapPct <= -8;
            const isHovered = hoveredKey === entry.fullName.toLowerCase();
            const isDimmed = hoveredKey !== null && !isHovered;
            return (
              <button
                key={entry.fullName}
                type="button"
                onClick={() => onSelectRepo(entry.fullName)}
                onMouseEnter={() => setHoveredRepoFullName(entry.fullName)}
                onMouseLeave={() => setHoveredRepoFullName(null)}
                style={{
                  borderColor: isHovered ? entry.color : undefined,
                  boxShadow: isHovered ? `0 0 14px ${entry.color}3d` : undefined,
                }}
                className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] transition-all duration-150 ${
                  isHovered
                    ? 'scale-[1.02] bg-zinc-900 text-white'
                    : isDimmed
                      ? 'border-zinc-800/70 bg-zinc-950/45 opacity-55'
                      : 'border-zinc-800/80 bg-zinc-950/60 hover:border-zinc-700'
                }`}
              >
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full transition-transform duration-150"
                  style={{
                    backgroundColor: entry.color,
                    transform: isHovered ? 'scale(1.25)' : undefined,
                  }}
                />
                <span
                  className={`font-mono font-medium ${
                    isHovered ? 'text-white' : 'text-zinc-200'
                  }`}
                >
                  {entry.shortName}
                </span>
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

      {/* TAB 1: Animated 2D Motion Matrix (Play + Trails + Individual Repo Toggles) */}
      {activeTab === 'matrix' && (
        <AttentionMotionMatrix
          entries={summary.entries}
          hasToken={hasToken}
          isDemo={isDemo}
          onSelectRepo={onSelectRepo}
          onOpenTokenModal={onOpenTokenModal}
          hoveredRepoName={hoveredRepoFullName}
          onHoverRepo={setHoveredRepoFullName}
        />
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
                  Evolución semanal de hacia qué repos se fueron los cierres (top {timeline.repos.length} apps · pasa el ratón por un repo para aislar su banda)
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {hoveredFlowRepo && hoveredFlowTrend && (
                    <span
                      className="inline-flex items-center gap-1.5 rounded-full border bg-zinc-900/95 px-2.5 py-0.5 font-mono text-[11px] text-zinc-100 shadow-sm"
                      style={{
                        borderColor: colorMap.get(hoveredFlowRepo) ?? '#818cf8',
                      }}
                    >
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: colorMap.get(hoveredFlowRepo) ?? '#818cf8' }}
                      />
                      <span className="font-semibold">{hoveredFlowRepo}</span>
                      <span className="text-zinc-400">
                        {flowScale === 'percent'
                          ? `${hoveredFlowTrend.startVal.toFixed(0)}% → ${hoveredFlowTrend.endVal.toFixed(0)}%`
                          : `${formatCompactNumber(Math.round(hoveredFlowTrend.startVal))} → ${formatCompactNumber(Math.round(hoveredFlowTrend.endVal))}`}
                      </span>
                      <span
                        className={
                          hoveredFlowTrend.delta > 1
                            ? 'text-emerald-400'
                            : hoveredFlowTrend.delta < -1
                              ? 'text-rose-400'
                              : 'text-zinc-400'
                        }
                      >
                        {flowScale === 'percent'
                          ? `${hoveredFlowTrend.delta >= 0 ? '+' : ''}${hoveredFlowTrend.delta.toFixed(0)}pp`
                          : `${hoveredFlowTrend.delta >= 0 ? '+' : ''}${formatCompactNumber(Math.round(hoveredFlowTrend.delta))}`}
                      </span>
                    </span>
                  )}
                  {hoveredEntry && !hoveredFlowRepo && (
                    <span className="rounded-full border border-zinc-800 bg-zinc-950 px-2.5 py-0.5 text-[10px] text-zinc-400">
                      {hoveredEntry.shortName} no está en el top {timeline.repos.length} del flujo
                    </span>
                  )}
                  {!timeline.isDemo && (
                    <span className="inline-flex items-center gap-1 font-mono text-emerald-400">
                      <Zap className="h-3 w-3" />
                      GraphQL · coste {timeline.graphqlCost} pts
                    </span>
                  )}
                </div>
              </div>

              {/* Interactive Flow Series Legend (synced with top repo pills) */}
              <div className="flex flex-wrap items-center gap-1.5">
                {timeline.repos.map((repoName) => {
                  const col = colorMap.get(repoName) ?? '#818cf8';
                  const fullName = shortToFullName.get(repoName) ?? repoName;
                  const lastPt = timeline.points[timeline.points.length - 1];
                  const latestVal =
                    flowScale === 'percent'
                      ? lastPt?.shares[repoName] ?? 0
                      : lastPt?.counts[repoName] ?? 0;
                  const isHighlighted = hoveredFlowRepo === repoName;
                  const isDimmed = hoveredFlowRepo !== null && !isHighlighted;
                  return (
                    <button
                      key={`flow-legend-${repoName}`}
                      type="button"
                      onClick={() => onSelectRepo(fullName)}
                      onMouseEnter={() => setHoveredRepoFullName(fullName)}
                      onMouseLeave={() => setHoveredRepoFullName(null)}
                      style={{
                        borderColor: isHighlighted ? col : undefined,
                        boxShadow: isHighlighted ? `0 0 12px ${col}40` : undefined,
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition-all duration-150 ${
                        isHighlighted
                          ? 'scale-[1.03] bg-zinc-900 font-semibold text-white'
                          : isDimmed
                            ? 'border-zinc-800/70 bg-zinc-950/40 text-zinc-500 opacity-45'
                            : 'border-zinc-800 bg-zinc-950/70 text-zinc-300 hover:border-zinc-700 hover:text-zinc-100'
                      }`}
                    >
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: col }}
                      />
                      <span className="font-mono">{repoName}</span>
                      <span className="font-mono text-[10px] text-zinc-400">
                        {flowScale === 'percent'
                          ? `${latestVal.toFixed(0)}%`
                          : formatCompactNumber(latestVal)}
                      </span>
                    </button>
                  );
                })}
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
                        <FlowTimelineTooltip
                          scale={flowScale}
                          colorMap={colorMap}
                          highlightedRepo={hoveredFlowRepo}
                        />
                      }
                    />
                    {timeline.repos.map((repoName) => {
                      const col = colorMap.get(repoName) ?? '#818cf8';
                      const isHighlighted = hoveredFlowRepo === repoName;
                      const isDimmed = hoveredFlowRepo !== null && !isHighlighted;
                      return (
                        <Area
                          key={repoName}
                          type="monotone"
                          dataKey={repoName}
                          stackId="attention"
                          stroke={col}
                          strokeOpacity={isDimmed ? 0.2 : 1}
                          fill={col}
                          fillOpacity={isHighlighted ? 0.9 : isDimmed ? 0.12 : 0.55}
                          strokeWidth={isHighlighted ? 3.2 : isDimmed ? 1 : 1.8}
                          dot={
                            isHighlighted
                              ? { r: 4, fill: col, stroke: '#ffffff', strokeWidth: 1.75 }
                              : false
                          }
                          activeDot={
                            isHighlighted
                              ? { r: 5.5, fill: col, stroke: '#ffffff', strokeWidth: 2 }
                              : { r: 3.5 }
                          }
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
                    {dev.repos.map((r) => {
                      const isHovered = hoveredKey === r.fullName.toLowerCase();
                      const isDimmed = hoveredKey !== null && !isHovered;
                      return (
                        <button
                          key={r.fullName}
                          type="button"
                          onClick={() => onSelectRepo(r.fullName)}
                          onMouseEnter={() => setHoveredRepoFullName(r.fullName)}
                          onMouseLeave={() => setHoveredRepoFullName(null)}
                          style={{
                            borderColor: isHovered ? r.color : undefined,
                            boxShadow: isHovered ? `0 0 10px ${r.color}40` : undefined,
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] transition-all duration-150 ${
                            isHovered
                              ? 'scale-[1.03] bg-zinc-800 text-white'
                              : isDimmed
                                ? 'border-zinc-800/70 bg-zinc-900/40 opacity-45'
                                : 'border-zinc-800 bg-zinc-900/80 hover:border-zinc-700'
                          }`}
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
                      );
                    })}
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
