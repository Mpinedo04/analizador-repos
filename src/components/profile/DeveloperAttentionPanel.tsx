import { ActorSelector, ActivityStatus } from '../ActorSelector';
import { useActivity } from '../../hooks/useActivity';
import { countClosures, DAY, demoRadar, type RadarGroup } from '../../utils/attribution';
import { tr, locale } from '../../i18n';
import {
  Focus,
  AlertTriangle,
  ArrowUpRight,
  Compass,
  KeyRound,
  Layers,
  Loader2,
  RotateCcw,
  TrendingUp,
  Users,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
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
  computePortfolioAttention,
} from '../../utils/portfolioAttention';
import { InfoTooltip } from '../Tooltip';
import { AttentionMotionMatrix } from './AttentionMotionMatrix';
import { SharedDevelopersPanel } from './SharedDevelopersPanel';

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
                  : tr('{0} cierres', formatCompactNumber(val))}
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
  const [globalTimeline, setTimeline] = useState<PortfolioAttentionTimeline | null>(null);
  const [timelineSubsetOnly, setTimelineSubsetOnly] = useState(false);
  const [loadingTimeline, setLoadingTimeline] = useState(false);
  const [timelineError, setTimelineError] = useState<string | null>(null);

  const [selection, setSelection] = useState<RadarGroup>('human');
  const original = useMemo(() => computePortfolioAttention(analyses), [analyses]);
  const isDemo = analyses.length > 0 && analyses.every((a) => a.isDemo);
  const repoSignature = original.entries.map(e => e.fullName).join('|');
  const end = useMemo(() => Math.floor(Date.now() / 60_000) * 60_000, [repoSignature, hasToken]);
  const demo = useMemo(() => isDemo ? demoRadar(original.entries, end) : null, [original, isDemo, end]);
  const activity = useActivity(original.entries.length >= 2 ? original.entries.map(e => e.fullName) : [],
    end - 42 * DAY, end, demo, hasToken);
  const group = isDemo || hasToken ? selection : 'all';
  const breakdown = useMemo(() => new Map(activity.data?.repos.map(r =>
    [r.name, { ...countClosures(r, end - 30 * DAY, end), partial: r.partial }]
  )), [activity.data, end]);
  // Only the attention axis changes. Health, demand and repository colors remain global.
  const fullSummary = useMemo(() => {
    if (group === 'all') return original;
    const entries = original.entries.map(entry => {
      const closed30d = breakdown.get(entry.fullName)?.[group] ?? 0;
      return { ...entry, closed30d };
    });
    return { ...original, entries, totalClosed30d: entries.reduce((n, e) => n + e.closed30d, 0) };
  }, [original, group, breakdown]);

  // Unified repo visibility across the entire Radar (top 100% ribbon, Matrix, Flow & Shared Devs)
  const [visibleRepos, setVisibleRepos] = useState<Set<string>>(
    () => new Set(fullSummary.entries.map((e) => e.fullName.toLowerCase()))
  );

  // Reset timeline, visibility & hover state when the analyzed repo set changes
  useEffect(() => {
    setTimeline(null);
    setTimelineSubsetOnly(false);
    setTimelineError(null);
    setHoveredRepoFullName(null);
    setVisibleRepos(new Set(fullSummary.entries.map((e) => e.fullName.toLowerCase())));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repoSignature]);

  const toggleRepoVisibility = useCallback((fullName: string) => {
    const key = fullName.toLowerCase();
    setVisibleRepos((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        if (next.size > 1) next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }, []);

  const soloRepo = useCallback((fullName: string) => {
    setVisibleRepos(new Set([fullName.toLowerCase()]));
  }, []);

  const showAllRepos = useCallback(() => {
    setVisibleRepos(new Set(fullSummary.entries.map((e) => e.fullName.toLowerCase())));
    if (timelineSubsetOnly) {
      setTimelineSubsetOnly(false);
      setTimeline(null);
      setTimelineError(null);
    }
  }, [fullSummary.entries, timelineSubsetOnly]);

  // Recalculate attention shares, totals & verdict strictly over visible repos while preserving stable repo colors
  const stableColorByFullName = useMemo(
    () => new Map(fullSummary.entries.map((e) => [e.fullName.toLowerCase(), e.color])),
    [fullSummary.entries]
  );

  const visibleAnalyses = useMemo(
    () =>
      fullSummary.entries.filter(e => visibleRepos.has(e.fullName.toLowerCase())).map(e =>
        group === 'all' ? e.analysis : { ...e.analysis, metrics: { ...e.analysis.metrics!, closed30d: e.closed30d } }
      ),
    [fullSummary, visibleRepos, group]
  );

  const activeSummary = useMemo(() => {
    const base = computePortfolioAttention(visibleAnalyses);
    return {
      ...base,
      entries: base.entries.map((e) => ({
        ...e,
        color: stableColorByFullName.get(e.fullName.toLowerCase()) ?? e.color,
      })),
      sharedDevelopers: base.sharedDevelopers.map((dev) => ({
        ...dev,
        repos: dev.repos.map((r) => ({
          ...r,
          color: stableColorByFullName.get(r.fullName.toLowerCase()) ?? r.color,
        })),
      })),
    };
  }, [locale, visibleAnalyses, stableColorByFullName]);

  const timeline = useMemo(() => {
    if (group === 'all' && !isDemo) return globalTimeline;
    const data = activity.data;
    if (!data) return null;
    const repos = original.entries.map(e => e.shortName);
    const points = Array.from({ length: 6 }, (_, index) => {
      const endMs = end - (5 - index) * 7 * DAY;
      const startMs = endMs - 7 * DAY + (index ? 1 : 0);
      const counts: Record<string, number> = {};
      let totalClosed = 0;
      for (const repo of data.repos) {
        const c = countClosures(repo, startMs, endMs);
        const name = original.entries.find(e => e.fullName === repo.name)!.shortName;
        counts[name] = group === 'all' ? c.bot + c.human + c.unknown : c[group];
        totalClosed += counts[name];
      }
      return { startMs, endMs, counts, totalClosed, label: '', fullRange: '', shares: {} };
    });
    return { repos, points, graphqlCost: data.cost, isDemo };
  }, [group, globalTimeline, activity.data, original, isDemo, end]);

  // Auto-load 6-week migration stream when user opens the Flow tab (instant in demo, 1–2 pts in GraphQL)
  useEffect(() => {
    if (group !== 'all' || isDemo || activeTab !== 'flow' || timeline || fullSummary.entries.length < 2) {
      setLoadingTimeline(false);
      return;
    }

    const targetEntries =
      timelineSubsetOnly && activeSummary.entries.length > 0
        ? activeSummary.entries
        : fullSummary.entries;

    if (!hasToken) return;

    const controller = new AbortController();
    setLoadingTimeline(true);
    setTimelineError(null);

    fetchPortfolioAttentionTimelineGraphQL(
      targetEntries.slice(0, 6).map((e) => ({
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
            : tr('No se pudo cargar el flujo semanal desde GitHub GraphQL.')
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
  }, [
    activeTab,
    group,
    timeline,
    timelineSubsetOnly,
    fullSummary.entries,
    activeSummary.entries,
    isDemo,
    hasToken,
  ]);

  const reloadTimelineForVisible = useCallback(() => {
    setTimelineSubsetOnly(true);
    setTimeline(null);
    setTimelineError(null);
  }, []);

  const shortToFullName = useMemo(
    () => new Map<string, string>(fullSummary.entries.map((e) => [e.shortName, e.fullName])),
    [fullSummary.entries]
  );

  // Filter timeline series to visible repos and re-normalize percentages cleanly to 100%
  const visibleFlowRepos = useMemo(() => {
    if (!timeline) return [];
    return timeline.repos.filter((repoName) => {
      const fullName = shortToFullName.get(repoName);
      return fullName ? visibleRepos.has(fullName.toLowerCase()) : true;
    });
  }, [timeline, visibleRepos, shortToFullName]);

  // Flatten timeline points for Recharts Stacked AreaChart (kept above early return for Rules of Hooks)
  const stackedData = useMemo(() => {
    if (!timeline || visibleFlowRepos.length === 0) return [];
    const fmt = new Intl.DateTimeFormat(locale, { day: '2-digit', month: 'short' });
    return timeline.points.map((pt, index) => {
      const visibleTotal = visibleFlowRepos.reduce(
        (sum, repoName) => sum + (pt.counts[repoName] ?? 0),
        0
      );
      const row: Record<string, string | number> = {
        label: index === timeline.points.length - 1
          ? tr('Esta sem.')
          : pt.endMs == null ? pt.label : fmt.format(pt.endMs),
        fullRange: pt.startMs == null || pt.endMs == null
          ? pt.fullRange
          : fmt.format(pt.startMs) + ' – ' + fmt.format(pt.endMs),
        totalClosed: visibleTotal,
      };
      for (const repoName of visibleFlowRepos) {
        const count = pt.counts[repoName] ?? 0;
        row[repoName] =
          flowScale === 'percent'
            ? visibleTotal > 0
              ? Math.round((count / visibleTotal) * 1000) / 10
              : 0
            : count;
      }
      return row;
    });
  }, [timeline, visibleFlowRepos, flowScale, locale]);

  if (fullSummary.entries.length < 2) return null;

  const colorMap = new Map<string, string>(
    fullSummary.entries.map((e) => [e.shortName, e.color])
  );
  const activeEntryMap = new Map(
    activeSummary.entries.map((e) => [e.fullName.toLowerCase(), e])
  );
  const hiddenCount = fullSummary.entries.length - activeSummary.entries.length;

  const hoveredKey = hoveredRepoFullName ? hoveredRepoFullName.toLowerCase() : null;
  const hoveredEntry = hoveredKey
    ? fullSummary.entries.find((e) => e.fullName.toLowerCase() === hoveredKey) ?? null
    : null;
  const isHoveredVisible = hoveredKey ? visibleRepos.has(hoveredKey) : false;
  const hoveredFlowRepo =
    hoveredEntry && isHoveredVisible && visibleFlowRepos.includes(hoveredEntry.shortName)
      ? hoveredEntry.shortName
      : null;

  const hoveredFlowTrend =
    hoveredFlowRepo && stackedData.length >= 2
      ? (() => {
          const firstRow = stackedData[0];
          const lastRow = stackedData[stackedData.length - 1];
          const startVal = Number(firstRow[hoveredFlowRepo] ?? 0);
          const endVal = Number(lastRow[hoveredFlowRepo] ?? 0);
          return {
            startVal,
            endVal,
            delta: endVal - startVal,
          };
        })()
      : null;

  const isSoloView = activeSummary.entries.length === 1;
  const soloEntry = isSoloView ? activeSummary.entries[0] : null;
  const verdictTitle = soloEntry
    ? tr('Vista aislada: {0} (Salud {1}/100)', soloEntry.shortName, soloEntry.score)
    : activeSummary.verdictTitle;
  const verdictDescription = soloEntry
    ? tr('Mostrando solo {0} ({1} cierres y {2} entradas en 30d). Pulsa "Restaurar todos" o haz clic en otros nombres para compararlos.', soloEntry.shortName, formatCompactNumber(soloEntry.closed30d), formatCompactNumber(soloEntry.created30d))
    : activeSummary.verdictDescription;
  const verdictTone = soloEntry ? 'indigo' : activeSummary.verdictTone;

  const verdictStyle =
    verdictTone === 'emerald'
      ? 'border-emerald-500/25 bg-emerald-500/[0.06] text-emerald-200'
      : verdictTone === 'amber'
        ? 'border-amber-500/25 bg-amber-500/[0.06] text-amber-200'
        : verdictTone === 'rose'
          ? 'border-rose-500/25 bg-rose-500/[0.06] text-rose-200'
          : 'border-indigo-500/25 bg-indigo-500/[0.06] text-indigo-200';

  return (
    <section className="rp-panel sm:p-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Compass className="h-5 w-5 text-indigo-300" />
            <h2 className="rp-report-title">
              {tr('Radar de Atención del Equipo')}
            </h2>
            <InfoTooltip
              text={tr('Actividad observada en GitHub. Un cierre cuenta una vez, aunque quien lo fusione y quien lo haya propuesto sean distintos.')}
              align="left"
            />
          </div>
          <p className="mt-0.5 text-xs text-zinc-400">
            {tr('Los cierres se asignan a quien cierra o fusiona y los commits a su autor. La demanda y la salud son globales.')}
          </p>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <ActorSelector<RadarGroup> value={group} onChange={next => {
          if (!isDemo && !hasToken && next !== 'all') { setSelection(next); onOpenTokenModal(); return; }
          setSelection(next);
        }} options={[['human', tr('Humanos')], ['bot', tr('Bots')], ['all', tr('Todos')]]} />
        {!hasToken && !isDemo && <button type="button" className="text-xs text-indigo-300" onClick={onOpenTokenModal}>
          {tr('Conecta GitHub para separar los cierres por responsable.')}
        </button>}
      </div>
      {(hasToken || isDemo) && !activity.data && <ActivityStatus error={activity.error} retry={activity.retry} />}
      {activity.data && (
        <details className="mt-3 rounded-xl border border-zinc-800 bg-zinc-950/50 px-3 py-2 text-xs">
          <summary className="cursor-pointer text-zinc-300">{tr('Automatización por repositorio · cierres en 30 días')}</summary>
          <p className="mt-2 text-zinc-400">{tr('Las cuentas sin identificar solo aparecen en Todos.')}</p>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            {activeSummary.entries.map(e => {
              const c = breakdown.get(e.fullName)!;
              const total = c.human + c.bot + c.unknown;
              const pct = (n: number) => total ? Math.round(n * 100 / total) + '%' : '—';
              return <div key={e.fullName} className="space-y-1.5">
                <div className="flex flex-wrap justify-between gap-1">
                  <strong className="text-zinc-200">{e.shortName}{c.partial ? ' *' : ''}</strong>
                  <span className="text-indigo-300">{tr('Humanos')} {pct(c.human)} ({c.human})</span>
                  <span className="text-teal-300">{tr('Bots')} {pct(c.bot)} ({c.bot})</span>
                  <span className="text-zinc-400">{tr('Sin identificar')} {c.unknown}</span>
                </div>
                <div className="flex h-1.5 overflow-hidden rounded-full bg-zinc-800">
                  <span className="bg-indigo-400" style={{ width: (100 * c.human / (total || 1)) + '%' }} />
                  <span className="bg-teal-400" style={{ width: (100 * c.bot / (total || 1)) + '%' }} />
                </div>
              </div>;
            })}
          </div>
        </details>
      )}
      {activity.data?.repos.some(r => r.partial && visibleRepos.has(r.name.toLowerCase())) &&
        <p className="mt-2 text-xs text-amber-300">{tr('Muestra parcial (*). Solo se cuentan los eventos recuperados.')}</p>}
      {(activity.data || group === 'all') && <>
      {/* Automatic Portfolio Focus Diagnosis */}
      {group !== 'all' && (activeSummary.totalClosed30d === 0 || activity.data?.repos.some(r => r.partial)) ?
        <p className="mt-3 text-xs text-zinc-400">{tr('Sin datos suficientes para comparar la atención.')}</p> :
      <div className={`mt-4 rounded-xl border px-4 py-3 ${verdictStyle}`}>
        <div className="text-xs font-semibold">{verdictTitle}</div>
        <p className="mt-0.5 text-xs opacity-85">{verdictDescription}</p>
      </div>}

      {/* 100% Stacked Attention Share Ribbon */}
      <div className="mt-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
          <div className="flex flex-wrap items-center gap-2">
            <span>
              {shareMetric === 'attention'
                ? hiddenCount > 0
                  ? tr('Reparto de cierres del último mes ({0} de {1} · {2} {3})', formatCompactNumber(activeSummary.totalClosed30d), formatCompactNumber(fullSummary.totalClosed30d), hiddenCount, hiddenCount === 1 ? tr('oculto') : tr('ocultos'))
                  : tr('Reparto de cierres del último mes ({0} totales)', formatCompactNumber(activeSummary.totalClosed30d))
                : hiddenCount > 0
                  ? tr('Reparto de entradas del último mes ({0} de {1} · {2} {3})', formatCompactNumber(activeSummary.totalCreated30d), formatCompactNumber(fullSummary.totalCreated30d), hiddenCount, hiddenCount === 1 ? tr('oculto') : tr('ocultos'))
                  : tr('Reparto de entradas del último mes ({0} totales)', formatCompactNumber(activeSummary.totalCreated30d))}
            </span>
            {hiddenCount > 0 && (
              <button
                type="button"
                onClick={showAllRepos}
                className="inline-flex items-center gap-1 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-medium text-indigo-200 transition-colors hover:bg-indigo-500/25"
              >
                <RotateCcw className="h-2.5 w-2.5" />
                {tr('Restaurar todos (')}{fullSummary.entries.length})
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {/* Share metric toggle scoped directly to this 100% ribbon */}
            <div className="inline-flex w-fit items-center rounded-lg border border-zinc-800 bg-zinc-950/80 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setShareMetric('attention')}
                className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
                  shareMetric === 'attention'
                    ? 'bg-zinc-800 text-zinc-100'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {tr('Cierres del grupo')}
              </button>
              <button
                type="button"
                onClick={() => setShareMetric('demand')}
                className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
                  shareMetric === 'demand'
                    ? 'bg-zinc-800 text-zinc-100'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {tr('Demanda (entradas)')}
              </button>
            </div>
            <span className="hidden text-zinc-500 xl:inline">
              {tr('Clic: quitar/mostrar · Doble clic: aislar · ↗ radiografía')}
            </span>
          </div>
        </div>

        <div className="flex h-4 w-full overflow-hidden rounded-full bg-zinc-900 ring-1 ring-inset ring-zinc-800">
          {activeSummary.entries.map((entry) => {
            const pct =
              shareMetric === 'attention'
                ? entry.attentionSharePct
                : entry.demandSharePct;
            if (pct <= 0) return null;
            const isHovered = hoveredKey === entry.fullName.toLowerCase();
            const isDimmed = hoveredKey !== null && isHoveredVisible && !isHovered;
            return (
              <button
                key={entry.fullName}
                type="button"
                onClick={() => toggleRepoVisibility(entry.fullName)}
                onDoubleClick={() => soloRepo(entry.fullName)}
                onMouseEnter={() => setHoveredRepoFullName(entry.fullName)}
                onMouseLeave={() => setHoveredRepoFullName(null)}
                title={tr('{0}: {1}% ({2}) · Salud {3}/100 · Clic para ocultar del radar', entry.shortName, pct.toFixed(1), shareMetric === 'attention'
                    ? tr('{0} cierres', entry.closed30d)
                    : tr('{0} entradas', entry.created30d), entry.score)}
                style={{ width: `${Math.max(pct, 1.5)}%`, backgroundColor: entry.color }}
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

        {/* Share Breakdown Pills with Unified Radar Toggle + Direct Radiography Link */}
        <div className="flex flex-wrap gap-2">
          {fullSummary.entries.map((entry) => {
            const key = entry.fullName.toLowerCase();
            const isVisible = visibleRepos.has(key);
            const activeEntry = activeEntryMap.get(key);
            const pct = activeEntry
              ? shareMetric === 'attention'
                ? activeEntry.attentionSharePct
                : activeEntry.demandSharePct
              : 0;
            const showUnderserved = isVisible && (activeEntry?.attentionGapPct ?? 0) <= -8;
            const isHovered = hoveredKey === key;
            const isDimmed = hoveredKey !== null && !isHovered;
            return (
              <div
                key={entry.fullName}
                onMouseEnter={() => setHoveredRepoFullName(entry.fullName)}
                onMouseLeave={() => setHoveredRepoFullName(null)}
                style={{
                  borderColor: isHovered ? entry.color : undefined,
                  boxShadow: isHovered ? `0 0 12px ${entry.color}3b` : undefined,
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
                  onClick={() => toggleRepoVisibility(entry.fullName)}
                  onDoubleClick={() => soloRepo(entry.fullName)}
                  aria-pressed={isVisible}
                  title={
                    isVisible
                      ? tr('Clic para quitar {0} de la barra y gráficas · Doble clic para aislar', entry.shortName)
                      : tr('Clic para volver a mostrar {0} en el radar', entry.shortName)
                  }
                  className="inline-flex min-w-0 flex-wrap items-center gap-1.5 px-2 py-1.5 font-medium"
                >
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{
                      backgroundColor: entry.color,
                      opacity: isVisible ? 1 : 0.35,
                    }}
                  />
                  <span
                    className={`break-all font-mono ${
                      !isVisible
                        ? 'line-through text-zinc-500'
                        : isHovered
                          ? 'text-white'
                          : 'text-zinc-200'
                    }`}
                  >
                    {entry.shortName}
                  </span>
                  {isVisible ? (
                    <>
                      <span className="font-mono font-semibold tabular-nums text-zinc-100">
                        {pct.toFixed(0)}%
                      </span>
                      <span className="font-mono text-[10px] text-zinc-500">
                        ({formatCompactNumber(shareMetric === 'attention' ? entry.closed30d : entry.created30d)})
                      </span>
                      {showUnderserved && activeEntry && (
                        <span
                          title={tr('Recibe {0}% de la demanda entrante pero solo {1}% de los cierres (brecha de {2}pp)', activeEntry.demandSharePct.toFixed(0), activeEntry.attentionSharePct.toFixed(0), activeEntry.attentionGapPct.toFixed(0))}
                          className="rounded bg-rose-500/15 px-1.5 py-0.5 font-mono text-[9px] font-medium text-rose-300"
                        >
                          {tr('déficit')} {Math.round(activeEntry.attentionGapPct)}pp
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="font-mono text-[10px] text-zinc-500">{tr('oculto')}</span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => soloRepo(entry.fullName)}
                  title={tr('Aislar {0}', entry.shortName)}
                  aria-label={tr('Aislar {0}', entry.shortName)}
                  className="flex items-center self-stretch border-l border-zinc-800 px-2 text-zinc-400 hover:text-indigo-300"
                >
                  <Focus size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => onSelectRepo(entry.fullName)}
                  title={tr('Abrir radiografía completa de {0}', entry.shortName)}
                  aria-label={tr('Abrir radiografía de {0}', entry.shortName)}
                  className="flex items-center self-stretch border-l border-zinc-800/80 px-1.5 text-zinc-500 transition-colors hover:text-indigo-300"
                >
                  <ArrowUpRight className="h-3 w-3" />
                </button>
              </div>
            );
          })}
        </div>
      </div>

      </>}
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
            {tr('Matriz Atención vs. Salud')}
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
            {tr('Flujo en el tiempo (6 sem.)')}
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
            {tr('Desarrolladores compartidos')}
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
              {tr('% Atención (100%)')}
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
              {tr('Volumen real')}
            </button>
          </div>
        )}
      </div>

      {(activity.data || group === 'all') && <>
      {/* TAB 1: Animated 2D Motion Matrix (Play + Trails + Individual Repo Toggles) */}
      {activeTab === 'matrix' && (
        <AttentionMotionMatrix key={group} group={group} activity={activity.data}
          entries={fullSummary.entries}
          hasToken={hasToken}
          isDemo={isDemo}
          onSelectRepo={onSelectRepo}
          onOpenTokenModal={onOpenTokenModal}
          hoveredRepoName={hoveredRepoFullName}
          onHoverRepo={setHoveredRepoFullName}
          visibleRepos={visibleRepos}
          onToggleRepo={toggleRepoVisibility}
          onSoloRepo={soloRepo}
          onShowAllRepos={showAllRepos}
        />
      )}

      {/* TAB 2: 6-Week Attention Migration Stream */}
      {activeTab === 'flow' && (
        <div className="mt-4">
          {!hasToken && !isDemo ? (
            <div className="rounded-xl border border-dashed border-zinc-800 bg-zinc-950/60 px-5 py-10 text-center">
              <Zap className="mx-auto h-7 w-7 text-indigo-400" />
              <h3 className="mt-2.5 text-sm font-semibold text-zinc-100">
                {tr('Conecta tu GitHub Token para ver la migración del foco semana a semana')}
              </h3>
              <p className="mx-auto mt-1 max-w-md text-xs text-zinc-400">
                {tr('Esta gráfica usa 1–2 puntos de tu cuota GraphQL (de 5.000/h) para trazar cómo cambió el % de cierres de cada repo durante las últimas 6 semanas.')}
              </p>
              <button
                type="button"
                onClick={onOpenTokenModal}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-400"
              >
                <KeyRound className="h-3.5 w-3.5" />
                {tr('Configurar GitHub Token')}
              </button>
            </div>
          ) : group === 'all' && loadingTimeline ? (
            <div className="flex h-64 flex-col items-center justify-center gap-2 text-xs text-indigo-300">
              <Loader2 className="h-5 w-5 animate-spin" />
              <span>{tr('Calculando flujo semanal de atención vía GitHub GraphQL...')}</span>
            </div>
          ) : group === 'all' && timelineError ? (
            <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{timelineError}</span>
            </div>
          ) : timeline ? (
            <div className="space-y-2.5">
              {/* Row 1: Static Header (never shifts height on hover) */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
                <div className="flex flex-wrap items-center gap-2">
                  <span>
                    {tr('Evolución semanal de hacia qué repos se fueron los cierres (')}{visibleFlowRepos.length} {tr('de')} {activeSummary.entries.length} {tr('repos visibles)')}
                  </span>
                  {visibleFlowRepos.length < Math.min(6, activeSummary.entries.length) && (
                    <button
                      type="button"
                      onClick={reloadTimelineForVisible}
                      className="rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-medium text-indigo-200 transition-colors hover:bg-indigo-500/25"
                    >
                      {tr('Cargar flujo para repos visibles')}
                    </button>
                  )}
                </div>
                {!timeline.isDemo && (
                  <span className="inline-flex items-center gap-1 font-mono text-emerald-400">
                    <Zap className="h-3 w-3" />
                    {tr('GraphQL · coste')} {timeline.graphqlCost} pts
                  </span>
                )}
              </div>

              {/* Row 2: Interactive Flow Series Legend (constant weight/size -> zero jitter on hover, synced with Radar visibility) */}
              <div className="flex flex-wrap items-center gap-1.5">
                {timeline.repos.map((repoName) => {
                  const col = colorMap.get(repoName) ?? '#818cf8';
                  const fullName = shortToFullName.get(repoName) ?? repoName;
                  const isVisible = visibleRepos.has(fullName.toLowerCase());
                  const lastRow = stackedData[stackedData.length - 1];
                  const latestVal = isVisible ? Number(lastRow?.[repoName] ?? 0) : 0;
                  const isHighlighted = hoveredKey === fullName.toLowerCase();
                  const isDimmed = hoveredFlowRepo !== null && hoveredFlowRepo !== repoName;
                  return (
                    <button
                      key={`flow-legend-${repoName}`}
                      type="button"
                      onClick={() => toggleRepoVisibility(fullName)}
                      onDoubleClick={() => soloRepo(fullName)}
                      onMouseEnter={() => setHoveredRepoFullName(fullName)}
                      onMouseLeave={() => setHoveredRepoFullName(null)}
                      aria-pressed={isVisible}
                      title={
                        isVisible
                          ? tr('Pasa el ratón para aislar la banda · Clic para quitar {0} del radar', repoName)
                          : tr('Clic para volver a mostrar {0} en el radar', repoName)
                      }
                      style={{
                        borderColor: isHighlighted ? col : undefined,
                        boxShadow: isHighlighted ? `0 0 12px ${col}40` : undefined,
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors duration-150 ${
                        !isVisible
                          ? isHighlighted
                            ? 'bg-zinc-900/90 text-zinc-300 line-through opacity-85'
                            : 'border-zinc-800/70 bg-zinc-950/40 text-zinc-500 line-through opacity-45 hover:opacity-80'
                          : isHighlighted
                            ? 'bg-zinc-900 text-white'
                            : isDimmed
                              ? 'border-zinc-800/70 bg-zinc-950/40 text-zinc-500 opacity-45'
                              : 'border-zinc-800 bg-zinc-950/70 text-zinc-300 hover:border-zinc-700 hover:text-zinc-100'
                      }`}
                    >
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{
                          backgroundColor: col,
                          opacity: isVisible ? 1 : 0.35,
                        }}
                      />
                      <span className="font-mono">{repoName}</span>
                      <span className="font-mono text-[10px] tabular-nums text-zinc-400">
                        {isVisible
                          ? flowScale === 'percent'
                            ? `${latestVal.toFixed(0)}%`
                            : formatCompactNumber(latestVal)
                          : tr('oculto')}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Row 3: Fixed-Height Spotlight Bar BELOW Legend Pills (0px layout shift on hover) */}
              <div className="flex h-7 items-center overflow-hidden text-[11px]">
                {hoveredFlowRepo && hoveredFlowTrend ? (
                  <span
                    className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border bg-zinc-900/95 px-2.5 py-0.5 font-mono text-[11px] text-zinc-100"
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
                        : tr('{0} → {1} cierres', formatCompactNumber(Math.round(hoveredFlowTrend.startVal)), formatCompactNumber(Math.round(hoveredFlowTrend.endVal)))}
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
                        ? tr('{0}{1}pp en 6 sem.', hoveredFlowTrend.delta >= 0 ? '+' : '', hoveredFlowTrend.delta.toFixed(0))
                        : `${hoveredFlowTrend.delta >= 0 ? '+' : ''}${formatCompactNumber(Math.round(hoveredFlowTrend.delta))}`}
                    </span>
                  </span>
                ) : hoveredEntry && !isHoveredVisible ? (
                  <span className="truncate text-zinc-500">
                    <span className="font-mono text-zinc-300">{hoveredEntry.shortName}</span> {tr('está oculto — haz clic en su nombre para volver a incluirlo')}
                  </span>
                ) : hoveredEntry && !hoveredFlowRepo ? (
                  <span className="truncate text-zinc-500">
                    <span className="font-mono text-zinc-300">{hoveredEntry.shortName}</span> {tr('no está en las')} {timeline.repos.length} {tr('series cargadas del flujo')}
                  </span>
                ) : (
                  <span className="truncate text-zinc-500">
                    {tr('Pasa el ratón por un nombre para aislar su banda · Clic para quitar/mostrar y recalcular al 100%')}
                  </span>
                )}
              </div>

              {visibleFlowRepos.length === 0 ? (
                <div className="flex h-64 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-zinc-800 bg-zinc-950/60 px-4 text-center text-xs text-zinc-400">
                  <span>{tr('Todos los repositorios cargados en este flujo están ocultos.')}</span>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={reloadTimelineForVisible}
                      className="rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-400"
                    >
                      {tr('Cargar flujo para los repos visibles')}
                    </button>
                    <button
                      type="button"
                      onClick={showAllRepos}
                      className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-zinc-600"
                    >
                      {tr('Restaurar todos')}
                    </button>
                  </div>
                </div>
              ) : (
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
                      {visibleFlowRepos.map((repoName) => {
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
              )}
            </div>
          ) : null}
        </div>
      )}

      </>}
      {/* TAB 3: Shared Developers Across the Repo Family (Time-ranged + Sortable) */}
      {activeTab === 'devs' && (
        <SharedDevelopersPanel group={group}
          entries={original.entries}
          visibleRepos={visibleRepos}
          hasToken={hasToken}
          isDemo={isDemo}
          hoveredRepoName={hoveredRepoFullName}
          onHoverRepo={setHoveredRepoFullName}
          onSelectRepo={onSelectRepo}
          onOpenTokenModal={onOpenTokenModal}
        />
      )}
    </section>
  );
}
