import { ActorSelector } from '../ActorSelector';
import type { ImpactGroup } from '../../utils/attribution';
import { BotImpact } from './BotImpact';
import { tr, translateLabel, locale } from '../../i18n';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  Filter,
  GitMerge,
  KeyRound,
  Layers,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  TrainFront,
  TrendingDown,
  TrendingUp,
  Zap,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  BotBacklogSanitationReport,
  BotRangePreset,
  SanitationChartView,
  SanitationEntityFilter,
  SanitationSubsetBuckets,
} from '../../types/github';
import {
  COVERAGE_META,
  DIAGNOSIS_META,
  type RepoSanitationSortBy,
  type SanitationSeriesPoint,
  aggregateSubsetFromPerRepoBuckets,
  computeSanitationComparison,
  computeSanitationComparisonFromRepos,
  buildSanitationBucketGrid,
  computeSanitationSeries,
  evaluateSanitationRepos,
  findMilestoneBucketLabel,
} from '../../utils/botSanitation';
import { formatCompactNumber } from '../../utils/format';
import { InfoTooltip } from '../Tooltip';

interface BotBacklogSanitationProps {
  group: ImpactGroup;
  onGroup: (group: ImpactGroup) => void;
  report: BotBacklogSanitationReport | null;
  loading: boolean;
  error: string | null;
  hasToken: boolean;
  isDemo: boolean;
  batchPattern: string;
  onApplyBatchPattern: (nextPattern: string) => void;
  onRetryLive: () => void;
  onLoadDemo: () => void;
  onOpenTokenModal: () => void;
  onSelectRangePreset: (preset: Exclude<BotRangePreset, 'custom'>) => void;
  visibleRepos: Set<string>;
  hoveredRepoFullName: string | null;
  colorMap: Map<string, string>;
  subsetBuckets: SanitationSubsetBuckets | null;
  loadingSubset: boolean;
  subsetError?: string | null;
  onRetrySubset?: () => void;
  onHoverRepo: (repoFullName: string | null) => void;
  onToggleRepo: (repoFullName: string) => void;
  onSoloRepo: (repoFullName: string) => void;
  onShowAllRepos: () => void;
  onOpenRepoRadiography: (repoFullName: string) => void;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function toDateInputValue(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function fromDateInputValue(val: string, clampFromMs?: number, clampToMs?: number): number | null {
  if (!val) return null;
  const parts = val.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const noon = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0).getTime();
  if (clampFromMs !== undefined && clampToMs !== undefined) {
    const startOfDay = new Date(parts[0], parts[1] - 1, parts[2], 0, 0, 0).getTime();
    const endOfDay = new Date(parts[0], parts[1] - 1, parts[2], 23, 59, 59).getTime();
    if (noon > clampToMs && startOfDay <= clampToMs) return clampToMs;
    if (noon < clampFromMs && endOfDay >= clampFromMs) return clampFromMs;
  }
  return noon;
}

function formatShortDateEs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return tr('No detectado');
  return new Date(ms).toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
    year: '2-digit',
  });
}

function formatSignedRate(val: number, suffix = tr('/sem')): string {
  const rounded = Math.round(val);
  return `${rounded > 0 ? '+' : ''}${formatCompactNumber(rounded)}${suffix}`;
}

function MiniAbsorptionSparkline({
  values,
  color,
}: {
  values: number[];
  color: string;
}) {
  if (values.length < 2) return null;
  const w = 72;
  const h = 24;
  const maxY = Math.max(120, ...values);
  const y100 = h - (100 / maxY) * (h - 4) - 2;
  const pts = values
    .map((v, i) => {
      const x = 2 + (i / (values.length - 1)) * (w - 4);
      const y = h - (Math.max(0, v) / maxY) * (h - 4) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      className="shrink-0 overflow-visible"
      aria-hidden="true"
    >
      <line
        x1="0"
        y1={y100.toFixed(1)}
        x2={w}
        y2={y100.toFixed(1)}
        stroke="#22d3ee"
        strokeOpacity="0.35"
        strokeWidth="1"
        strokeDasharray="2 2"
      />
      <polyline
        fill="none"
        stroke={color}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts}
      />
    </svg>
  );
}

function SanitationChartTooltip({
  active,
  payload,
  chartView,
  entity,
}: {
  active?: boolean;
  payload?: Array<{ payload?: SanitationSeriesPoint }>;
  chartView: SanitationChartView;
  entity: SanitationEntityFilter;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0]?.payload;
  if (!pt) return null;

  const entityLabel =
    entity === 'prs' ? tr('PRs reales') : entity === 'issues' ? 'Issues' : tr('PRs reales + Issues');

  return (
    <div className="min-w-[235px] rounded-xl border border-zinc-700/90 bg-[#18181c]/95 px-3.5 py-2.5 text-xs shadow-2xl backdrop-blur-md">
      <div className="mb-2 flex items-center justify-between gap-3 border-b border-zinc-800 pb-1.5 font-mono text-[11px] text-zinc-400">
        <span>{pt.fullRange}</span>
        <span className="text-zinc-200">{entityLabel}</span>
      </div>

      {chartView === 'flow' ? (
        <div className="space-y-1.5 text-[11px]">
          <div className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-1.5 text-zinc-300">
              <span className="h-2 w-2 rounded-full bg-amber-400" />
              {tr('Entrantes')}
            </span>
            <span className="font-mono font-semibold tabular-nums text-zinc-100">
              {formatCompactNumber(pt.incoming)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-1.5 text-zinc-300">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              {entity === 'issues' ? tr('Issues cerrados') : tr('Salidas totales de cola')}
            </span>
            <span className="font-mono font-semibold tabular-nums text-emerald-300">
              {formatCompactNumber(pt.resolved)}
            </span>
          </div>
          {entity !== 'issues' && (
            <div className="space-y-0.5 pl-3.5 text-[10px] text-zinc-400">
              <div className="flex items-center justify-between gap-4">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  {entity === 'prs' ? tr('Mergeados reales') : tr('Mergeados + issues cerrados')}
                </span>
                <span className="font-mono tabular-nums text-emerald-300/90">
                  {formatCompactNumber(pt.resolvedMerged)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
                  {tr('Cerrados sin merge')}
                </span>
                <span className="font-mono tabular-nums text-slate-300">
                  {formatCompactNumber(pt.closedUnmergedPrs)}
                </span>
              </div>
            </div>
          )}
          <div className="flex items-center justify-between gap-4 border-t border-zinc-800/70 pt-1">
            <span className="inline-flex items-center gap-1.5 text-zinc-300">
              <span className="h-2 w-2 rounded-full bg-indigo-400" />
              {tr('Absorción de cola')}
            </span>
            <span
              className={`font-mono font-semibold tabular-nums ${
                !pt.hasIncoming && pt.resolved === 0
                  ? 'text-zinc-400'
                  : pt.absorptionPct >= 100
                    ? 'text-emerald-300'
                    : pt.absorptionPct >= 70
                      ? 'text-indigo-300'
                      : 'text-amber-300'
              }`}
            >
              {!pt.hasIncoming && pt.resolved === 0 ? tr('Sin entradas') : `${pt.absorptionPct.toFixed(1)}%`}
            </span>
          </div>
          {entity !== 'issues' && pt.mergeRatePct !== null && (
            <div className="flex items-center justify-between gap-4 text-[10px] text-zinc-400">
              <span>{tr('Tasa de merge real (PRs)')}</span>
              <span className="font-mono tabular-nums text-zinc-300">
                {pt.mergeRatePct.toFixed(1)}%
              </span>
            </div>
          )}
          <div className="flex items-center justify-between gap-4">
            <span className="text-zinc-400">{tr('Saldo neto de cola')}</span>
            <span
              className={`font-mono font-semibold tabular-nums ${
                pt.netDelta < 0
                  ? 'text-emerald-400'
                  : pt.netDelta === 0
                    ? 'text-zinc-300'
                    : 'text-rose-400'
              }`}
            >
              {pt.netDelta > 0 ? `+${formatCompactNumber(pt.netDelta)}` : formatCompactNumber(pt.netDelta)}
            </span>
          </div>
          {pt.batchPrs > 0 && (
            <div className="flex items-center justify-between gap-4 border-t border-zinc-800/80 pt-1 text-[10px] text-sky-300/90">
              <span>{tr('Merge train (batches excluidos)')}</span>
              <span className="font-mono tabular-nums">{formatCompactNumber(pt.batchPrs)}</span>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-1.5 text-[11px]">
          {(entity === 'prs' || entity === 'both') && (
            <div className="flex items-center justify-between gap-4">
              <span className="inline-flex items-center gap-1.5 text-zinc-300">
                <span className="h-2 w-2 rounded-full bg-indigo-400" />
                {tr('PRs reales abiertos')}
              </span>
              <span className="font-mono font-semibold tabular-nums text-indigo-200">
                {formatCompactNumber(pt.openPrsEnd)}
              </span>
            </div>
          )}
          {(entity === 'issues' || entity === 'both') && (
            <div className="flex items-center justify-between gap-4">
              <span className="inline-flex items-center gap-1.5 text-zinc-300">
                <span className="h-2 w-2 rounded-full bg-cyan-400" />
                {tr('Issues abiertos')}
              </span>
              <span className="font-mono font-semibold tabular-nums text-cyan-200">
                {formatCompactNumber(pt.openIssuesEnd)}
              </span>
            </div>
          )}
          {entity === 'both' && (
            <div className="flex items-center justify-between gap-4 border-t border-zinc-800/80 pt-1 font-semibold">
              <span className="text-zinc-200">{tr('Backlog total estimado')}</span>
              <span className="font-mono tabular-nums text-white">
                {formatCompactNumber(pt.openTotalEnd)}
              </span>
            </div>
          )}
          {pt.batchPrs > 0 && (
            <div className="flex items-center justify-between gap-4 border-t border-zinc-800/80 pt-1 text-[10px] text-sky-300/90">
              <span>{tr('Merge train en el tramo')}</span>
              <span className="font-mono tabular-nums">{formatCompactNumber(pt.batchPrs)} batches</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function BotBacklogSanitation({
  group, onGroup,
  report,
  loading,
  error,
  hasToken,
  isDemo,
  batchPattern,
  onApplyBatchPattern,
  onRetryLive,
  onLoadDemo,
  onOpenTokenModal,
  onSelectRangePreset,
  visibleRepos,
  hoveredRepoFullName,
  colorMap,
  subsetBuckets,
  loadingSubset,
  subsetError = null,
  onRetrySubset,
  onHoverRepo,
  onToggleRepo,
  onSoloRepo,
  onShowAllRepos,
  onOpenRepoRadiography,
}: BotBacklogSanitationProps) {
  const [entity, setEntity] = useState<SanitationEntityFilter>('prs');
  const [chartView, setChartView] = useState<SanitationChartView>('flow');
  const [sortBy, setSortBy] = useState<RepoSanitationSortBy>('backlog');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const [patternDraft, setPatternDraft] = useState(batchPattern);
  const [milestonePanelOpen, setMilestonePanelOpen] = useState(false);
  const [manualBotStartMs, setManualBotStartMs] = useState<number | null>(null);
  const [manualMergeTrainMs, setManualMergeTrainMs] = useState<number | null>(null);

  useEffect(() => {
    setPatternDraft(batchPattern);
  }, [batchPattern]);

  // Reset manual milestone overrides when underlying report scope/window changes
  const reportIdentity = report
    ? `${report.botHandle}|${report.scope}|${(report.selectedRepos ?? []).join(',')}|${report.fromMs}|${report.toMs}|${report.batchPattern}`
    : '';
  useEffect(() => {
    setManualBotStartMs(null);
    setManualMergeTrainMs(null);
  }, [reportIdentity]);

  // Determine which repos from the sanitation family matrix are currently visible
  const visibleSanitationRepos = useMemo(() => {
    if (!report) return [];
    if (visibleRepos.size === 0) return report.repos;
    return report.repos.filter((r) => visibleRepos.has(r.repoFullName.toLowerCase()));
  }, [report, visibleRepos]);

  const hiddenSanitationCount = report
    ? Math.max(0, report.repos.length - visibleSanitationRepos.length)
    : 0;
  const isSubsetActive = Boolean(report && report.repos.length > 0 && hiddenSanitationCount > 0);
  const isEmptySubset = Boolean(isSubsetActive && visibleSanitationRepos.length === 0);

  const activeReposForCoverage = isSubsetActive ? visibleSanitationRepos : report?.repos ?? [];
  const hasBotActivityInView = useMemo(() => {
    if (!report) return false;
    if (activeReposForCoverage.length === 0) return report.botStartMs !== null;
    return activeReposForCoverage.some((r) => r.botRealPrs + r.botBatches + r.botTriage > 0);
  }, [report, activeReposForCoverage]);

  // Resolve effective buckets & current open queues:
  // 1) All repos visible -> report's exact org/scope buckets
  // 2) Subset in Demo (perBucket available) -> 0ms exact local sum over visible repos
  // 3) Subset in Live GraphQL -> exact `subsetBuckets` (only used when matching current subsetSig)
  const effectiveTimeData = useMemo(() => {
    if (!report) return null;

    if (!isSubsetActive) {
      return {
        buckets: report.buckets,
        openPrsRealNow: report.openPrsRealNow,
        openIssuesNow: report.openIssuesNow,
        openBatchPrsNow: report.openBatchPrsNow,
        isExactSubset: true,
      };
    }

    if (visibleSanitationRepos.length === 0) {
      return {
        buckets: [],
        openPrsRealNow: 0,
        openIssuesNow: 0,
        openBatchPrsNow: 0,
        isExactSubset: false,
      };
    }

    const localSubset = aggregateSubsetFromPerRepoBuckets(visibleSanitationRepos);
    if (localSubset) {
      return {
        ...localSubset,
        isExactSubset: true,
      };
    }

    if (subsetBuckets) {
      return {
        buckets: subsetBuckets.buckets,
        openPrsRealNow: subsetBuckets.openPrsRealNow,
        openIssuesNow: subsetBuckets.openIssuesNow,
        openBatchPrsNow: subsetBuckets.openBatchPrsNow,
        isExactSubset: true,
      };
    }

    return {
      buckets: [],
      openPrsRealNow: visibleSanitationRepos.reduce((acc, r) => acc + r.openPrsReal, 0),
      openIssuesNow: visibleSanitationRepos.reduce((acc, r) => acc + r.openIssues, 0),
      openBatchPrsNow: visibleSanitationRepos.reduce((acc, r) => acc + r.openBatchPrs, 0),
      isExactSubset: false,
    };
  }, [report, isSubsetActive, visibleSanitationRepos, subsetBuckets]);

  const rawBotStartMs =
    isSubsetActive && subsetBuckets && subsetBuckets.botStartMs !== undefined
      ? subsetBuckets.botStartMs
      : report?.botStartMs ?? null;
  const rawMergeTrainMs =
    isSubsetActive && subsetBuckets && subsetBuckets.mergeTrainStartMs !== undefined
      ? subsetBuckets.mergeTrainStartMs
      : report?.mergeTrainStartMs ?? null;

  const effectiveBotStartMs =
    manualBotStartMs !== null ? manualBotStartMs : hasBotActivityInView ? rawBotStartMs : null;
  const effectiveMergeTrainMs =
    manualMergeTrainMs !== null ? manualMergeTrainMs : hasBotActivityInView ? rawMergeTrainMs : null;

  const series = useMemo(() => {
    if (!report || !effectiveTimeData || effectiveTimeData.buckets.length === 0) return [];
    const { specs } = buildSanitationBucketGrid(report.fromMs, report.toMs);
    return computeSanitationSeries({
      buckets: effectiveTimeData.buckets.map((bucket, index) => ({
        ...bucket, label: specs[index]?.label ?? bucket.label,
        fullRange: specs[index]?.fullRange ?? bucket.fullRange,
      })),
      openPrsRealNow: effectiveTimeData.openPrsRealNow,
      openIssuesNow: effectiveTimeData.openIssuesNow,
      entity,
    });
  }, [effectiveTimeData, entity, locale, report]);

  const comparison = useMemo(() => {
    if (!report || !effectiveTimeData) return null;
    if (isEmptySubset) return null;
    if (isSubsetActive && !effectiveTimeData.isExactSubset && visibleSanitationRepos.length > 0) {
      // Instant 0ms KPI recalculation from per-repo exact phases while subset buckets load
      return computeSanitationComparisonFromRepos({
        repos: visibleSanitationRepos,
        fromMs: report.fromMs,
        toMs: report.toMs,
        phaseSplitMs: report.phaseSplitMs,
        botStartMs: effectiveBotStartMs,
        entity,
      });
    }
    return computeSanitationComparison({
      buckets: effectiveTimeData.buckets,
      entity,
      botStartMs: effectiveBotStartMs,
      hasBotActivity: hasBotActivityInView,
    });
  }, [
    locale,
    report,
    effectiveTimeData,
    isEmptySubset,
    isSubsetActive,
    visibleSanitationRepos,
    effectiveBotStartMs,
    hasBotActivityInView,
    entity,
  ]);

  const evaluatedRepos = useMemo(() => {
    if (!report) return [];
    return evaluateSanitationRepos({
      repos: report.repos,
      fromMs: report.fromMs,
      toMs: report.toMs,
      phaseSplitMs: report.phaseSplitMs,
      effectiveBotStartMs: manualBotStartMs !== null ? manualBotStartMs : undefined,
      entity,
      sortBy,
      sortDir,
      colorMap,
    });
  }, [report, manualBotStartMs, entity, sortBy, sortDir, colorMap]);

  const maxRepoBacklog = useMemo(
    () => Math.max(1, ...evaluatedRepos.map((r) => r.openTotal)),
    [evaluatedRepos]
  );

  const botStartLabel = useMemo(
    () => findMilestoneBucketLabel(series, effectiveBotStartMs),
    [series, effectiveBotStartMs]
  );
  const mergeTrainLabel = useMemo(
    () => findMilestoneBucketLabel(series, effectiveMergeTrainMs),
    [series, effectiveMergeTrainMs]
  );

  // ==================== DEGRADED STATE: NO TOKEN IN LIVE MODE ====================
  if (!hasToken && !isDemo && !report) {
    return (
      <div className="mt-4 rounded-xl border border-dashed border-zinc-800 bg-zinc-950/70 px-6 py-10 text-center">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-indigo-500/35 bg-indigo-500/15 text-indigo-300">
          <ShieldCheck className="h-5 w-5" />
        </div>
        <h3 className="mt-3 text-sm font-semibold text-zinc-100">
          {tr('Conecta tu GitHub Token para auditar el Saneamiento del Backlog en vivo')}
        </h3>
        <p className="mx-auto mt-1.5 max-w-xl text-xs leading-relaxed text-zinc-400">
          {tr('Esta vista ejecuta conteos exactos por tramos en')}{' '}
          <strong className="text-zinc-200">GitHub GraphQL</strong> {tr('(~10–13 pts de tu cuota de 5.000/h) para separar el ruido de')} <code className="text-zinc-200">Integration batch</code>{tr(', reconstruir la curva real de cola abierta y comparar cada repositorio de la familia sin quemar el límite REST sin token (10 req/min).')}
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={onOpenTokenModal}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-400"
          >
            <KeyRound className="h-3.5 w-3.5" />
            {tr('Configurar GitHub Token')}
          </button>
          <button
            type="button"
            onClick={onLoadDemo}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:border-indigo-500/40 hover:text-indigo-200"
          >
            <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
            {tr('Explorar Demo AutoCraft (8 repos storytold)')}
          </button>
        </div>
      </div>
    );
  }

  // ==================== LOADING / ERROR ====================
  if (loading && !report) {
    return (
      <div className="mt-4 flex flex-col items-center justify-center gap-2.5 rounded-xl border border-zinc-800/80 bg-zinc-950/60 px-6 py-14 text-center">
        <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
        <p className="text-xs font-medium text-zinc-200">
          {tr('Auditando saneamiento del backlog vía GitHub GraphQL...')}
        </p>
        <p className="text-[11px] text-zinc-500">
          {tr('Excluyendo lotes temporales (')}{batchPattern || tr('sin filtro')}{tr('), reconstruyendo colas y evaluando cobertura por repositorio.')}
        </p>
      </div>
    );
  }

  if (error && !report) {
    return (
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/35 bg-rose-500/10 p-4 text-xs text-rose-200">
        <div className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onRetryLive}
            className="inline-flex items-center gap-1 rounded-lg border border-rose-400/30 bg-rose-500/20 px-3 py-1.5 text-[11px] font-medium text-rose-100 hover:bg-rose-500/30"
          >
            <RefreshCw className="h-3 w-3" />
            {tr('Reintentar')}
          </button>
          <button
            type="button"
            onClick={onLoadDemo}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-[11px] font-medium text-zinc-200 hover:text-white"
          >
            <Sparkles className="h-3 w-3 text-indigo-400" />
            {tr('Ver Demo')}
          </button>
        </div>
      </div>
    );
  }

  if (!report || !effectiveTimeData) return null;

  if (isEmptySubset) {
    return (
      <div className="mt-4 flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-zinc-800 bg-zinc-950/70 px-6 py-10 text-center">
        <Layers className="h-6 w-6 text-indigo-400" />
        <p className="text-xs font-medium text-zinc-200">
          {tr('El repositorio filtrado no está incluido en los')} {report.repos.length} {tr('repositorios de la matriz de saneamiento actual.')}
        </p>
        <p className="max-w-md text-[11px] text-zinc-500">
          {tr('Restaura todos los repositorios o elige este repo desde «Elegir repos de')} {report.scope}{tr('» para incluirlo explícitamente en el análisis de saneamiento.')}
        </p>
        <button
          type="button"
          onClick={onShowAllRepos}
          className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          {tr('Restaurar todos los repositorios')}
        </button>
      </div>
    );
  }

  if (!comparison) return null;

  const isShortWindow = report.toMs - report.fromMs < 14 * DAY_MS;
  const chartNeedsSubsetSync = isSubsetActive && !effectiveTimeData.isExactSubset;
  const entityShortLabel =
    entity === 'prs' ? tr('PRs reales') : entity === 'issues' ? 'Issues' : 'PRs + Issues';

  const verdictStyle =
    comparison.verdictTone === 'draining'
      ? 'border-emerald-500/30 bg-emerald-500/[0.07] text-emerald-200'
      : comparison.verdictTone === 'slowing'
        ? 'border-amber-500/30 bg-amber-500/[0.07] text-amber-200'
        : 'border-rose-500/30 bg-rose-500/[0.07] text-rose-200';

  const verdictBadgeClass =
    comparison.verdictTone === 'draining'
      ? 'border-emerald-500/40 bg-emerald-500/20 text-emerald-200'
      : comparison.verdictTone === 'slowing'
        ? 'border-amber-500/40 bg-amber-500/20 text-amber-200'
        : 'border-rose-500/40 bg-rose-500/20 text-rose-200';

  const netToneClass =
    comparison.netBacklogPerWeek.recent < 0 ||
    (comparison.netBacklogPerWeek.recent === 0 && comparison.selectedAbsorption.recentPct >= 100)
      ? 'text-emerald-300'
      : comparison.netBacklogPerWeek.recent < comparison.netBacklogPerWeek.before
        ? 'text-amber-300'
        : 'text-rose-300';

  const hoveredKey = hoveredRepoFullName ? hoveredRepoFullName.toLowerCase() : null;

  const handleSortClick = (nextSort: RepoSanitationSortBy) => {
    if (sortBy === nextSort) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(nextSort);
      setSortDir('desc');
    }
  };

  return (
    <div className="mt-4 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ActorSelector<ImpactGroup> value={group} onChange={onGroup} options={[
          ['target', report.botHandle], ['community', tr('Comunidad')], ['global', tr('Global')],
        ]} />
        {/* Batch exclusion form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onApplyBatchPattern(patternDraft.trim());
          }}
          className="flex flex-wrap items-center gap-2 text-[11px]"
        >
          <label
            htmlFor="sanitation-batch-pattern"
            className="inline-flex items-center gap-1 font-medium text-zinc-400"
          >
            <Filter className="h-3.5 w-3.5 text-sky-400" />
            {tr('Excluir batches:')}
          </label>
          <input
            id="sanitation-batch-pattern"
            type="text"
            value={patternDraft}
            onChange={(e) => setPatternDraft(e.target.value)}
            placeholder="Integration batch"
            className="w-40 rounded-lg border border-zinc-800 bg-[#111114] px-2.5 py-1 font-mono text-[11px] text-zinc-200 placeholder-zinc-600 focus:border-sky-500/50 focus:outline-none"
          />
          {patternDraft.trim() !== batchPattern.trim() && (
            <button
              type="submit"
              className="rounded-lg bg-sky-500/20 px-2.5 py-1 font-medium text-sky-200 transition-colors hover:bg-sky-500/30"
            >
              {tr('Aplicar')}
            </button>
          )}
          <InfoTooltip
            text={tr('Se excluyen los PRs cuyo título coincide con uno de los patrones. Separa hasta tres con comas.')}
            align="left"
          />
        </form>
      </div>
      {group !== 'global' ? (
        <BotImpact report={report} group={group} visibleRepos={visibleRepos}
          onSolo={onSoloRepo} onOpen={onOpenRepoRadiography} />
      ) : <>
      {/* Section 1: Verdict Banner + 4 Comparative KPI Cards (Before vs. With Bot) */}
      <div className={`rounded-xl border px-4 py-3.5 ${verdictStyle}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${verdictBadgeClass}`}
            >
              {comparison.verdictTone === 'draining' ? (
                <TrendingDown className="h-3 w-3" />
              ) : (
                <TrendingUp className="h-3 w-3" />
              )}
              {comparison.verdictBadge}
            </span>
            <span className="text-xs font-semibold sm:text-base">{comparison.verdictTitle}</span>
          </div>
          <span className="font-mono text-[10px] opacity-80">
            {tr('Comparativa:')} {comparison.beforeLabel} → {comparison.recentLabel}
          </span>
        </div>
        <p className="mt-1.5 text-sm opacity-90">{comparison.verdictDescription}</p>
      </div>

      {/* Control Strip: Global Entity Selector + Batch Exclusion + Milestones + GraphQL Cost */}
      <div className="space-y-2.5 rounded-xl border border-zinc-800/85 bg-zinc-950/70 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-3">
            {/* Global Entity Selector (controls Verdict, KPI 4, Charts, and Matrix simultaneously) */}
            <div className="inline-flex items-center rounded-lg border border-zinc-800 bg-[#111114] p-0.5 text-[11px]">
              {(
                [
                  { key: 'prs', label: tr('PRs reales') },
                  { key: 'issues', label: 'Issues' },
                  { key: 'both', label: tr('Ambos') },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setEntity(opt.key)}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                    entity === opt.key
                      ? 'bg-emerald-500/20 text-emerald-200'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>


          </div>

          {/* Separate Merge Train load pill + Milestones toggle */}
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span
              title={tr('PRs temporales del merge train detectados en el rango y separados de las métricas de PRs reales')}
              className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 font-mono text-[10px] text-sky-200"
            >
              <TrainFront className="h-3 w-3 text-sky-400" />
              Merge train: <strong>{formatCompactNumber(comparison.totalBatchPrs)}</strong> batches
              {effectiveTimeData.openBatchPrsNow > 0 && (
                <span className="text-sky-300/75">
                  · {effectiveTimeData.openBatchPrsNow} {tr('en vuelo')}
                </span>
              )}
            </span>

            <button
              type="button"
              onClick={() => setMilestonePanelOpen((v) => !v)}
              aria-expanded={milestonePanelOpen}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                milestonePanelOpen || manualBotStartMs !== null || manualMergeTrainMs !== null
                  ? 'border-purple-500/40 bg-purple-500/15 text-purple-200'
                  : 'border-zinc-800 bg-zinc-900/80 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
              }`}
            >
              <Calendar className="h-3 w-3" />
              {tr('Hitos (')}{formatShortDateEs(effectiveBotStartMs)})
            </button>

            {!report.isDemo && (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                <Zap className="h-2.5 w-2.5" />
                GraphQL · {report.graphqlCost + (subsetBuckets?.graphqlCost ?? 0)} pts
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-zinc-500">
          <span>
            {tr('La cola incluye el trabajo del')} <strong className="text-zinc-300">{tr('equipo y del bot')}</strong> {tr('y excluye los lotes configurados. En «Actividad directa del bot» puedes consultar las acciones de')} <span className="font-mono text-zinc-400">{report.botHandle}</span> {tr('con los lotes incluidos.')}
          </span>
        </div>

        {/* Optional Collapsible Manual Milestone Controls */}
        {milestonePanelOpen && (
          <div className="space-y-2 border-t border-zinc-800/80 pt-2.5 text-[11px]">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label
                  htmlFor="milestone-bot-start"
                  className="mb-1 block text-[10px] uppercase tracking-wider text-purple-300/90"
                >
                  {tr('Inicio del bot (')}{manualBotStartMs !== null ? 'manual' : 'auto'})
                </label>
                <input
                  id="milestone-bot-start"
                  type="date"
                  value={toDateInputValue(effectiveBotStartMs)}
                  onChange={(e) =>
                    setManualBotStartMs(fromDateInputValue(e.target.value, report.fromMs, report.toMs))
                  }
                  style={{ colorScheme: 'dark' }}
                  className="rounded-lg border border-zinc-800 bg-[#111114] px-2.5 py-1 font-mono text-[11px] text-zinc-200 focus:border-purple-500/50 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="milestone-train-start"
                  className="mb-1 block text-[10px] uppercase tracking-wider text-sky-300/90"
                >
                  {tr('Arranque merge train (')}{manualMergeTrainMs !== null ? 'manual' : 'auto'})
                </label>
                <input
                  id="milestone-train-start"
                  type="date"
                  value={toDateInputValue(effectiveMergeTrainMs)}
                  onChange={(e) =>
                    setManualMergeTrainMs(fromDateInputValue(e.target.value, report.fromMs, report.toMs))
                  }
                  style={{ colorScheme: 'dark' }}
                  className="rounded-lg border border-zinc-800 bg-[#111114] px-2.5 py-1 font-mono text-[11px] text-zinc-200 focus:border-sky-500/50 focus:outline-none"
                />
              </div>

              {(manualBotStartMs !== null || manualMergeTrainMs !== null) && (
                <button
                  type="button"
                  onClick={() => {
                    setManualBotStartMs(null);
                    setManualMergeTrainMs(null);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] text-zinc-300 hover:text-white"
                >
                  <RotateCcw className="h-3 w-3" />
                  {tr('Restaurar auto')}
                </button>
              )}
            </div>
            {!report.isDemo && (
              <p className="text-[10px] text-zinc-500">
                {tr('En modo en vivo, ajustar el hito manualmente recalcula al instante el veredicto, los 4 KPIs y las marcas de la gráfica (la tabla por repositorio conserva el corte original de la consulta GraphQL).')}
              </p>
            )}
          </div>
        )}

        {/* Short-window nudge (helps users jump to 30d / 90d / 6m when viewing 24h or 7d) */}
        {isShortWindow && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/70 pt-2 text-[11px] text-zinc-400">
            <span>
              {tr('Ventana corta para tendencias de backlog: amplía para ver la evolución completa antes vs. con el bot.')}
            </span>
            <div className="flex items-center gap-1.5">
              {(
                [
                  { key: '30d', label: tr('30 días') },
                  { key: '90d', label: tr('90 días') },
                  { key: '6m', label: tr('6 meses') },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => onSelectRangePreset(opt.key)}
                  className="rounded-md border border-indigo-500/35 bg-indigo-500/10 px-2 py-0.5 font-medium text-indigo-200 hover:bg-indigo-500/20"
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Active Repo Subset Banner */}
        {isSubsetActive && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/70 pt-2 text-[11px] text-indigo-200">
            <span className="inline-flex items-center gap-1.5">
              {loadingSubset ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" />
              ) : (
                <Layers className="h-3.5 w-3.5 text-indigo-400" />
              )}
              {tr('Mostrando saneamiento filtrado para')}{' '}
              <strong>
                {visibleSanitationRepos.length} {tr('de')} {report.repos.length} repos
              </strong>
              {loadingSubset ? tr(' · recalculando curvas exactas...') : ''}
            </span>
            <button
              type="button"
              onClick={onShowAllRepos}
              className="inline-flex items-center gap-1 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-medium text-indigo-100 hover:bg-indigo-500/25"
            >
              <RotateCcw className="h-2.5 w-2.5" />
              {tr('Restaurar todos')}
            </button>
          </div>
        )}
      </div>

      {/* 4 Comparative KPI Cards */}
      <div className="grid grid-cols-1 gap-2 min-[450px]:grid-cols-2 lg:grid-cols-4">
        {/* KPI 1: PR Absorption */}
        <div className="rounded-xl border border-zinc-800/90 bg-zinc-950/75 p-3.5">
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span>{tr('Absorción PRs reales')}</span>
            <GitMerge className="h-3.5 w-3.5 text-indigo-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-xs text-zinc-500">
              {comparison.prAbsorption.beforePct.toFixed(0)}%
            </span>
            <span className="text-zinc-600">→</span>
            <span
              className={`text-xl font-bold ${
                comparison.prAbsorption.recentPct >= 100
                  ? 'text-emerald-300'
                  : comparison.prAbsorption.recentPct >= 70
                    ? 'text-indigo-200'
                    : 'text-amber-300'
              }`}
            >
              {comparison.prAbsorption.recentPct.toFixed(0)}%
            </span>
            <span
              className={`ml-auto rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                comparison.prAbsorption.deltaPp > 0
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : comparison.prAbsorption.deltaPp < 0
                    ? 'bg-rose-500/15 text-rose-300'
                    : 'bg-zinc-800 text-zinc-400'
              }`}
            >
              {comparison.prAbsorption.deltaPp >= 0 ? '+' : ''}
              {comparison.prAbsorption.deltaPp.toFixed(1)} pp
            </span>
          </div>
          <div className="mt-1 text-[10px] text-zinc-500">
            {tr('salidas / creados · merge real:')} {comparison.prAbsorption.beforeMergePct.toFixed(0)}% →{' '}
            {comparison.prAbsorption.recentMergePct.toFixed(0)}%
          </div>
        </div>

        {/* KPI 2: Issue Absorption */}
        <div className="rounded-xl border border-zinc-800/90 bg-zinc-950/75 p-3.5">
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span>{tr('Absorción de Issues')}</span>
            <CheckCircle2 className="h-3.5 w-3.5 text-cyan-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-xs text-zinc-500">
              {comparison.issueAbsorption.beforePct.toFixed(0)}%
            </span>
            <span className="text-zinc-600">→</span>
            <span
              className={`text-xl font-bold ${
                comparison.issueAbsorption.recentPct >= 100
                  ? 'text-emerald-300'
                  : comparison.issueAbsorption.recentPct >= 70
                    ? 'text-cyan-200'
                    : 'text-amber-300'
              }`}
            >
              {comparison.issueAbsorption.recentPct.toFixed(0)}%
            </span>
            <span
              className={`ml-auto rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                comparison.issueAbsorption.deltaPp > 0
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : comparison.issueAbsorption.deltaPp < 0
                    ? 'bg-rose-500/15 text-rose-300'
                    : 'bg-zinc-800 text-zinc-400'
              }`}
            >
              {comparison.issueAbsorption.deltaPp >= 0 ? '+' : ''}
              {comparison.issueAbsorption.deltaPp.toFixed(1)} pp
            </span>
          </div>
          <div className="mt-1 text-[10px] text-zinc-500">{tr('cerrados / creados en el alcance')}</div>
        </div>

        {/* KPI 3: Weekly Real Merges Pace */}
        <div className="rounded-xl border border-zinc-800/90 bg-zinc-950/75 p-3.5">
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span>{tr('Ritmo semanal merges')}</span>
            <Zap className="h-3.5 w-3.5 text-emerald-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-xs text-zinc-500">
              {formatCompactNumber(comparison.mergesPerWeek.before)}
            </span>
            <span className="text-zinc-600">→</span>
            <span className="text-xl font-bold text-zinc-100">
              {formatCompactNumber(comparison.mergesPerWeek.recent)}
              <span className="text-[11px] font-normal text-zinc-400">{tr('/sem')}</span>
            </span>
            <span
              className={`ml-auto rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                comparison.mergesPerWeek.deltaPct === null || comparison.mergesPerWeek.deltaPct > 0
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : comparison.mergesPerWeek.deltaPct < 0
                    ? 'bg-rose-500/15 text-rose-300'
                    : 'bg-zinc-800 text-zinc-400'
              }`}
            >
              {comparison.mergesPerWeek.deltaPct === null
                ? tr('Nuevo')
                : `${comparison.mergesPerWeek.deltaPct >= 0 ? '+' : ''}${comparison.mergesPerWeek.deltaPct}%`}
            </span>
          </div>
          <div className="mt-1 text-[10px] text-zinc-500">
            {tr('solo PRs reales integrados / sem')}
          </div>
        </div>

        {/* KPI 4: Weekly Net Backlog Balance */}
        <div className="rounded-xl border border-zinc-800/90 bg-zinc-950/75 p-3.5">
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span>{tr('Saldo neto (')}{entityShortLabel})</span>
            <ShieldCheck className={`h-3.5 w-3.5 ${netToneClass}`} />
          </div>
          <div className="mt-2 flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-xs text-zinc-500">
              {formatSignedRate(comparison.netBacklogPerWeek.before, '')}
            </span>
            <span className="text-zinc-600">→</span>
            <span className={`text-xl font-bold ${netToneClass}`}>
              {formatSignedRate(comparison.netBacklogPerWeek.recent)}
            </span>
          </div>
          <div className="mt-1 flex items-center justify-between text-[10px] text-zinc-500">
            <span>{tr('entrantes − salidas totales')}</span>
            <span className={`font-medium ${netToneClass}`}>{comparison.verdictBadge}</span>
          </div>
        </div>
      </div>

      {/* Section 2: Main Evolutionary Chart (Recharts) */}
      <div className="space-y-3 rounded-xl border border-zinc-800/85 bg-[#0b0b0f] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Left: Granularity & Open Queue Summary */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md border border-zinc-800 bg-zinc-950 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-300">
              {entityShortLabel}
            </span>
            <span className="font-mono text-[11px] text-zinc-500">
              {translateLabel(report.granularityLabel)} {tr('· cola actual:')}{' '}
              <strong className="text-zinc-300">
                {formatCompactNumber(effectiveTimeData.openPrsRealNow)} PRs
              </strong>{' '}
              +{' '}
              <strong className="text-zinc-300">
                {formatCompactNumber(effectiveTimeData.openIssuesNow)} iss
              </strong>
            </span>
          </div>

          {/* Right: View Switcher (Vista A: Flujo + Absorción | Vista B: Backlog Acumulado) */}
          <div className="inline-flex items-center rounded-lg border border-zinc-800 bg-zinc-950 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setChartView('flow')}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                chartView === 'flow'
                  ? 'bg-indigo-500/20 text-indigo-200'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {tr('Flujo y % absorción')}
            </button>
            <button
              type="button"
              onClick={() => setChartView('backlog')}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                chartView === 'backlog'
                  ? 'bg-indigo-500/20 text-indigo-200'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {tr('Backlog acumulado')}
            </button>
          </div>
        </div>

        {/* Legend Strip */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-zinc-400">
          {chartView === 'flow' ? (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-amber-400/85" />
                {tr('Entrantes')}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-emerald-400/85" />
                {entity === 'prs'
                  ? tr('Mergeados reales')
                  : entity === 'issues'
                    ? tr('Issues cerrados')
                    : tr('Mergeados + issues')}
              </span>
              {entity !== 'issues' && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-slate-500" />
                  {tr('Cerrados sin merge')}
                </span>
              )}
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0.5 w-4 bg-indigo-400" />{tr('% Absorción de cola (eje der.)')}
              </span>
              <span className="inline-flex items-center gap-1.5 text-cyan-300/90">
                <span className="h-0.5 w-4 border-t border-dashed border-cyan-400" />
                {tr('100% Punto de saneamiento')}
              </span>
            </>
          ) : (
            <>
              {(entity === 'prs' || entity === 'both') && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-indigo-400" />
                  {tr('PRs reales abiertos (estim.)')}
                </span>
              )}
              {(entity === 'issues' || entity === 'both') && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-cyan-400" />
                  {tr('Issues abiertos (estim.)')}
                </span>
              )}
            </>
          )}
          {botStartLabel && (
            <span className="inline-flex items-center gap-1.5 text-purple-300">
              <span className="h-3 w-0.5 border-l border-dashed border-purple-400" />
              {tr('Inicio bot (')}{formatShortDateEs(effectiveBotStartMs)})
            </span>
          )}
          {mergeTrainLabel && mergeTrainLabel !== botStartLabel && (
            <span className="inline-flex items-center gap-1.5 text-sky-300">
              <span className="h-3 w-0.5 border-l border-dashed border-sky-400" />
              Merge train ({formatShortDateEs(effectiveMergeTrainMs)})
            </span>
          )}
        </div>

        {/* Chart Canvas (never mixes global buckets with filtered open counts) */}
        <div className="h-[310px] w-full">
          {chartNeedsSubsetSync ? (
            <div className="flex h-full flex-col items-center justify-center gap-2.5 rounded-lg border border-zinc-800/70 bg-zinc-950/60 px-4 text-center">
              {subsetError ? (
                <>
                  <AlertTriangle className="h-5 w-5 text-amber-400" />
                  <p className="max-w-md text-xs text-amber-200">{subsetError}</p>
                  {onRetrySubset && (
                    <button
                      type="button"
                      onClick={onRetrySubset}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/15 px-3 py-1 text-[11px] font-medium text-amber-100 hover:bg-amber-500/25"
                    >
                      <RefreshCw className="h-3 w-3" />
                      {tr('Reintentar subconjunto')}
                    </button>
                  )}
                </>
              ) : (
                <>
                  <Loader2 className="h-5 w-5 animate-spin text-indigo-400" />
                  <p className="text-xs text-zinc-300">
                    {tr('Recalculando series temporales exactas para')} {visibleSanitationRepos.length}{' '}
                    {visibleSanitationRepos.length === 1 ? tr('repositorio') : tr('repositorios')}...
                  </p>
                </>
              )}
            </div>
          ) : (
          <ResponsiveContainer key={`sanitation-chart-${chartView}`} width="100%" height="100%">
            {chartView === 'flow' ? (
              <ComposedChart data={series} margin={{ top: 14, right: 14, left: -8, bottom: 2 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#a1a1aa', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={{ stroke: '#27272a' }}
                  tickLine={false}
                  interval="preserveStartEnd"
                  minTickGap={18}
                />
                <YAxis
                  yAxisId="count"
                  allowDecimals={false}
                  tickFormatter={(v) => formatCompactNumber(Number(v))}
                  tick={{ fill: '#a1a1aa', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  yAxisId="pct"
                  orientation="right"
                  domain={[0, (dataMax: number) => Math.max(120, Math.ceil(dataMax / 20) * 20)]}
                  tickFormatter={(v) => `${Math.round(Number(v))}%`}
                  tick={{ fill: '#818cf8', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={false}
                  tickLine={false}
                  width={42}
                />
                <RechartsTooltip
                  cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                  content={<SanitationChartTooltip chartView="flow" entity={entity} />}
                />
                <ReferenceLine
                  yAxisId="pct"
                  y={100}
                  stroke="#22d3ee"
                  strokeDasharray="5 5"
                  strokeWidth={1.5}
                />
                {botStartLabel && (
                  <ReferenceLine
                    yAxisId="count"
                    x={botStartLabel}
                    stroke="#a855f7"
                    strokeDasharray="4 4"
                    strokeWidth={1.5}
                    label={{
                      value: 'Bot',
                      position: 'insideTopRight',
                      fill: '#d8b4fe',
                      fontSize: 10,
                      fontFamily: 'JetBrains Mono, monospace',
                    }}
                  />
                )}
                {mergeTrainLabel && mergeTrainLabel !== botStartLabel && (
                  <ReferenceLine
                    yAxisId="count"
                    x={mergeTrainLabel}
                    stroke="#38bdf8"
                    strokeDasharray="4 4"
                    strokeWidth={1.5}
                    label={{
                      value: 'Train',
                      position: 'insideTopRight',
                      fill: '#7dd3fc',
                      fontSize: 10,
                      fontFamily: 'JetBrains Mono, monospace',
                    }}
                  />
                )}
                <Bar
                  yAxisId="count"
                  dataKey="incoming"
                  name={tr('Entrantes')}
                  fill="#f59e0b"
                  fillOpacity={0.82}
                  radius={[3, 3, 0, 0]}
                  maxBarSize={24}
                />
                <Bar
                  yAxisId="count"
                  dataKey="resolvedMerged"
                  stackId="out"
                  name={entity === 'issues' ? tr('Issues cerrados') : tr('Mergeados reales')}
                  fill="#10b981"
                  fillOpacity={0.88}
                  radius={entity === 'issues' ? [3, 3, 0, 0] : [0, 0, 0, 0]}
                  maxBarSize={24}
                />
                {entity !== 'issues' && (
                  <Bar
                    yAxisId="count"
                    dataKey="closedUnmergedPrs"
                    stackId="out"
                    name={tr('Cerrados sin merge')}
                    fill="#64748b"
                    fillOpacity={0.85}
                    radius={[3, 3, 0, 0]}
                    maxBarSize={24}
                  />
                )}
                <Line
                  yAxisId="pct"
                  type="monotone"
                  dataKey="absorptionChartPct"
                  name={tr('% Absorción')}
                  stroke="#818cf8"
                  strokeWidth={2.5}
                  dot={{ r: 3.5, fill: '#111114', stroke: '#818cf8', strokeWidth: 2 }}
                  activeDot={{ r: 5, fill: '#818cf8', stroke: '#ffffff', strokeWidth: 1.5 }}
                />
              </ComposedChart>
            ) : (
              <AreaChart data={series} margin={{ top: 14, right: 14, left: -8, bottom: 2 }}>
                <defs>
                  <linearGradient id="rpSanOpenPrs" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#6366f1" stopOpacity={0.45} />
                    <stop offset="95%" stopColor="#6366f1" stopOpacity={0.04} />
                  </linearGradient>
                  <linearGradient id="rpSanOpenIss" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#06b6d4" stopOpacity={0.42} />
                    <stop offset="95%" stopColor="#06b6d4" stopOpacity={0.04} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#a1a1aa', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={{ stroke: '#27272a' }}
                  tickLine={false}
                  interval="preserveStartEnd"
                  minTickGap={18}
                />
                <YAxis
                  allowDecimals={false}
                  tickFormatter={(v) => formatCompactNumber(Number(v))}
                  tick={{ fill: '#a1a1aa', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={false}
                  tickLine={false}
                />
                <RechartsTooltip
                  content={<SanitationChartTooltip chartView="backlog" entity={entity} />}
                />
                {botStartLabel && (
                  <ReferenceLine
                    x={botStartLabel}
                    stroke="#a855f7"
                    strokeDasharray="4 4"
                    strokeWidth={1.5}
                    label={{
                      value: 'Bot',
                      position: 'insideTopRight',
                      fill: '#d8b4fe',
                      fontSize: 10,
                      fontFamily: 'JetBrains Mono, monospace',
                    }}
                  />
                )}
                {mergeTrainLabel && mergeTrainLabel !== botStartLabel && (
                  <ReferenceLine
                    x={mergeTrainLabel}
                    stroke="#38bdf8"
                    strokeDasharray="4 4"
                    strokeWidth={1.5}
                    label={{
                      value: 'Train',
                      position: 'insideTopRight',
                      fill: '#7dd3fc',
                      fontSize: 10,
                      fontFamily: 'JetBrains Mono, monospace',
                    }}
                  />
                )}
                {(entity === 'prs' || entity === 'both') && (
                  <Area
                    type="monotone"
                    dataKey="openPrsEnd"
                    stackId={entity === 'both' ? 'backlog' : undefined}
                    name={tr('PRs reales abiertos')}
                    stroke="#818cf8"
                    strokeWidth={2.2}
                    fill="url(#rpSanOpenPrs)"
                    isAnimationActive={false}
                  />
                )}
                {(entity === 'issues' || entity === 'both') && (
                  <Area
                    type="monotone"
                    dataKey="openIssuesEnd"
                    stackId={entity === 'both' ? 'backlog' : undefined}
                    name={tr('Issues abiertos')}
                    stroke="#22d3ee"
                    strokeWidth={2.2}
                    fill="url(#rpSanOpenIss)"
                    isAnimationActive={false}
                  />
                )}
              </AreaChart>
            )}
          </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* Section 3: Family Repository Sanitation Matrix */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">
              {tr('Matriz de saneamiento por repositorio (')}{evaluatedRepos.length})
            </h3>
            <p className="text-[11px] text-zinc-400">
              {tr('Compara dónde se está drenando la cola (')}{entityShortLabel}{tr(') y qué repositorios siguen sin cobertura · Clic en un repo: ocultar · Doble clic: aislar.')}
              {!report.selectedRepos?.length && evaluatedRepos.length >= 12 && (
                <span className="text-zinc-500"> {tr('(Mostrando top 12 de')} {report.scope})</span>
              )}
            </p>
          </div>

          {/* Sort Controls */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-zinc-500">{tr('Ordenar:')}</span>
            {(
              [
                { key: 'backlog', label: tr('Backlog total') },
                { key: 'absorptionDelta', label: tr('Mejora absorción') },
                { key: 'coverage', label: tr('Cobertura bot') },
              ] as const
            ).map((opt) => {
              const active = sortBy === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => handleSortClick(opt.key)}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-medium transition-colors ${
                    active
                      ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200'
                      : 'border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                  }`}
                >
                  <span>{opt.label}</span>
                  {active &&
                    (sortDir === 'desc' ? (
                      <ArrowDown className="h-3 w-3" />
                    ) : (
                      <ArrowUp className="h-3 w-3" />
                    ))}
                </button>
              );
            })}
          </div>
        </div>

        {/* Responsive Matrix Table (zero-flicker hover synced with BotMonitorView) */}
        <div className="overflow-x-auto rounded-xl border border-zinc-800/85 bg-zinc-950/65">
          <table className="w-full min-w-[820px] text-left text-xs">
            <thead>
              <tr className="border-b border-zinc-800/90 text-[11px] text-zinc-400">
                <th className="px-3.5 py-2.5 font-medium">{tr('Repositorio')}</th>
                <th className="px-3 py-2.5 font-medium">{tr('Backlog actual (PRs + Issues)')}</th>
                <th className="px-3 py-2.5 font-medium">{tr('Evolución (')}{entityShortLabel})</th>
                <th className="px-3 py-2.5 font-medium">{tr('Cobertura del bot')}</th>
                <th className="px-3 py-2.5 font-medium">{tr('Diagnóstico')}</th>
                <th className="px-3 py-2.5 text-right font-medium">{tr('Salud')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/60">
              {evaluatedRepos.map((repo) => {
                const key = repo.repoFullName.toLowerCase();
                const isVisible = visibleRepos.size === 0 || visibleRepos.has(key);
                const isHovered = hoveredKey === key;
                const diagMeta = DIAGNOSIS_META[repo.diagnosis];
                const covMeta = COVERAGE_META[repo.coverageTier];

                const barWidthPct = Math.max(4, (repo.openTotal / maxRepoBacklog) * 100);
                const prPartPct =
                  repo.openTotal > 0 ? (repo.openPrsReal / repo.openTotal) * 100 : 0;

                return (
                  <tr
                    key={repo.repoFullName}
                    onMouseEnter={() => onHoverRepo(repo.repoFullName)}
                    onMouseLeave={() => onHoverRepo(null)}
                    className={`transition-colors ${
                      !isVisible
                        ? 'opacity-45 hover:bg-zinc-900/40'
                        : isHovered
                          ? 'bg-zinc-900/90'
                          : 'hover:bg-zinc-900/50'
                    }`}
                  >
                    {/* Repo Name + Visibility Toggle */}
                    <td className="px-3.5 py-3">
                      <button
                        type="button"
                        onClick={() => onToggleRepo(repo.repoFullName)}
                        onDoubleClick={() => onSoloRepo(repo.repoFullName)}
                        title={
                          isVisible
                            ? tr('Clic para ocultar {0} · Doble clic para aislar', repo.repoShortName)
                            : tr('Clic para volver a incluir {0}', repo.repoShortName)
                        }
                        className="inline-flex items-center gap-2 text-left"
                      >
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{
                            backgroundColor: repo.color,
                            opacity: isVisible ? 1 : 0.35,
                          }}
                        />
                        <span
                          className={`font-mono font-medium ${
                            !isVisible
                              ? 'line-through text-zinc-500'
                              : isHovered
                                ? 'text-white'
                                : 'text-zinc-100'
                          }`}
                        >
                          {repo.repoShortName}
                        </span>
                      </button>
                    </td>

                    {/* Proportional Stacked Open Backlog Bar */}
                    <td className="px-3 py-3">
                      <div className="w-44 space-y-1">
                        <div className="flex items-center justify-between font-mono text-[10px] tabular-nums">
                          <span className="font-semibold text-zinc-100">
                            {formatCompactNumber(repo.openTotal)}
                          </span>
                          <span className="text-zinc-400">
                            <span className="text-indigo-300">
                              {formatCompactNumber(repo.openPrsReal)} PR
                            </span>{' '}
                            ·{' '}
                            <span className="text-cyan-300">
                              {formatCompactNumber(repo.openIssues)} iss
                            </span>
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-900">
                          <div
                            className="flex h-full overflow-hidden rounded-full"
                            style={{ width: `${barWidthPct}%` }}
                          >
                            <span
                              className="h-full bg-indigo-500"
                              style={{ width: `${prPartPct}%` }}
                            />
                            <span
                              className="h-full bg-cyan-500"
                              style={{ width: `${100 - prPartPct}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    </td>

                    {/* Absorption Evolution Sparkline + Net Weekly Balance */}
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-2.5">
                        <MiniAbsorptionSparkline values={repo.sparkline} color={repo.color} />
                        <div className="font-mono text-[11px] tabular-nums">
                          <div className="flex items-center gap-1.5">
                            <span className="text-zinc-500">
                              {repo.earlyAbsorptionPct.toFixed(0)}%
                            </span>
                            <span className="text-zinc-600">→</span>
                            <span
                              className={`font-semibold ${
                                repo.recentAbsorptionPct >= 100
                                  ? 'text-emerald-300'
                                  : repo.recentAbsorptionPct >= 70
                                    ? 'text-zinc-100'
                                    : 'text-amber-300'
                              }`}
                            >
                              {repo.recentAbsorptionPct.toFixed(0)}%
                            </span>
                            <span
                              className={`text-[10px] ${
                                repo.absorptionDeltaPp > 0
                                  ? 'text-emerald-400'
                                  : repo.absorptionDeltaPp < 0
                                    ? 'text-rose-400'
                                    : 'text-zinc-500'
                              }`}
                            >
                              ({repo.absorptionDeltaPp >= 0 ? '+' : ''}
                              {repo.absorptionDeltaPp.toFixed(0)}pp)
                            </span>
                          </div>
                          <div
                            className={`text-[10px] ${
                              repo.recentNetWeekly < 0
                                ? 'text-emerald-400'
                                : repo.recentNetWeekly < repo.earlyNetWeekly
                                  ? 'text-amber-300/90'
                                  : 'text-rose-400/90'
                            }`}
                          >
                            {tr('Saldo:')} {formatSignedRate(repo.recentNetWeekly)}
                          </div>
                        </div>
                      </div>
                    </td>

                    {/* Bot Coverage Tier + Batches / Triage */}
                    <td className="px-3 py-3">
                      <div className="space-y-1">
                        <span
                          className={`inline-flex items-center whitespace-nowrap rounded-md border px-2 py-0.5 text-[10px] font-medium ${covMeta.badgeClass}`}
                        >
                          {covMeta.label}
                        </span>
                        <div className="whitespace-nowrap font-mono text-[10px] text-zinc-500">
                          {repo.coverageTier === 'none'
                            ? tr('0 acciones en el rango')
                            : `${formatCompactNumber(repo.botBatches)} batches · ${formatCompactNumber(repo.botRealPrs)} PR · ${formatCompactNumber(repo.botTriage)} triage`}
                        </div>
                      </div>
                    </td>

                    {/* Diagnosis Badge */}
                    <td className="px-3 py-3">
                      <span
                        title={diagMeta.description}
                        className={`inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${diagMeta.badgeClass}`}
                      >
                        {diagMeta.label}
                      </span>
                    </td>

                    {/* Direct Radiography Link */}
                    <td className="px-3 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => onOpenRepoRadiography(repo.repoFullName)}
                        title={tr('Abrir radiografía completa de {0}', repo.repoFullName)}
                        className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-300 transition-colors hover:border-indigo-500/40 hover:text-indigo-200"
                      >
                        {tr('Radiografía')}
                        <ArrowUpRight className="h-3 w-3" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      </>}
    </div>
  );
}
