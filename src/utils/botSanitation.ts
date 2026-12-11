import type {
  BotBacklogSanitationReport,
  RepoBotCoverageTier,
  RepoSanitationDiagnosis,
  SanitationEntityFilter,
  SanitationRepoEntry,
  SanitationRepoPhaseMetrics,
  SanitationTimeBucket,
  SanitationVerdictTone,
} from '../types/github';
import {
  BOT_REPO_PALETTE,
  type BotBucketSpec,
  buildBotBucketGrid,
  normalizeSelectedRepos,
} from './botMonitor';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;

export const DEFAULT_BATCH_PATTERN = 'Integration batch';

/**
 * Splits a user-configured batch exclusion input (single phrase or comma-separated phrases)
 * into clean, quote-safe tokens.
 */
export function parseBatchPatterns(rawPattern: string): string[] {
  return rawPattern
    .split(',')
    .map((part) => part.replace(/["\\]/g, '').trim())
    .filter(Boolean);
}

/**
 * Builds the exact GitHub Search title-exclusion qualifier using `NOT in:title "..."`
 * (GitHub Search ignores `-in:title`, so explicit `NOT in:title` is required).
 */
export function buildBatchExclusionQualifier(rawPattern: string): string {
  const patterns = parseBatchPatterns(rawPattern);
  if (patterns.length === 0) return '';
  return patterns.map((p) => `NOT in:title "${p}"`).join(' ');
}

/**
 * Builds the matching GitHub Search title-inclusion qualifier to measure merge-train batch volume separately.
 */
export function buildBatchInclusionQualifier(rawPattern: string): string {
  const patterns = parseBatchPatterns(rawPattern);
  if (patterns.length === 0) return '';
  if (patterns.length === 1) return `in:title "${patterns[0]}"`;
  return `(${patterns.map((p) => `in:title "${p}"`).join(' OR ')})`;
}

/**
 * Local case-insensitive check for whether a PR title belongs to a disposable merge-train batch.
 */
export function matchesBatchPattern(title: string, rawPattern: string): boolean {
  const patterns = parseBatchPatterns(rawPattern);
  if (patterns.length === 0 || !title) return false;
  const lower = title.toLowerCase();
  return patterns.some((p) => lower.includes(p.toLowerCase()));
}

function formatShortDay(ms: number): string {
  return new Date(ms).toLocaleDateString('es-ES', {
    day: 'numeric',
    month: 'short',
  });
}

/**
 * Adaptive time-bucket grid tailored for Backlog Sanitation trends (`30d`, `90d`, `6m`, or custom).
 * Keeps bucket counts between 6 and 14 so GraphQL batching remains lightweight and charts stay crisp.
 */
export function buildSanitationBucketGrid(
  fromMs: number,
  toMs: number
): { specs: BotBucketSpec[]; granularityLabel: string } {
  const safeFrom = Math.min(fromMs, toMs - 60_000);
  const safeTo = Math.max(toMs, safeFrom + 60_000);
  const spanMs = safeTo - safeFrom;

  // Short spans (<= 16 days): reuse exact calendar-day / hourly grid
  if (spanMs <= 16 * DAY_MS) {
    return buildBotBucketGrid(safeFrom, safeTo);
  }

  let bucketCount: number;
  let granularityLabel: string;

  if (spanMs <= 45 * DAY_MS) {
    // 30d -> ~10 buckets of 3 days (or 8-12 clean buckets)
    bucketCount = Math.max(8, Math.min(12, Math.round(spanMs / (3 * DAY_MS))));
    granularityLabel = 'tramos de 3 días';
  } else if (spanMs <= 112 * DAY_MS) {
    // 90d -> ~12-13 weekly buckets
    bucketCount = Math.max(8, Math.min(14, Math.round(spanMs / WEEK_MS)));
    granularityLabel = 'por semana';
  } else {
    // 6m (180d) or longer -> 12-13 bi-weekly / multi-week buckets
    bucketCount = Math.max(10, Math.min(13, Math.round(spanMs / (14 * DAY_MS))));
    granularityLabel = spanMs <= 210 * DAY_MS ? 'por quincena' : 'tramos multi-semana';
  }

  const stepMs = spanMs / bucketCount;
  const specs: BotBucketSpec[] = [];

  for (let i = 0; i < bucketCount; i += 1) {
    const startMs = Math.round(safeFrom + i * stepMs);
    const endMs =
      i === bucketCount - 1
        ? safeTo
        : Math.max(startMs, Math.round(safeFrom + (i + 1) * stepMs) - 1000);

    const label = formatShortDay(startMs);
    const fullRange = `${formatShortDay(startMs)} – ${formatShortDay(endMs)}`;
    specs.push({ startMs, endMs, label, fullRange });
  }

  return { specs, granularityLabel };
}

/**
 * Finds the X-axis bucket label containing a milestone timestamp (for Recharts `ReferenceLine`).
 * Returns null if the milestone falls outside the displayed range.
 */
export function findMilestoneBucketLabel(
  buckets: Array<{ startMs: number; endMs: number; label: string }>,
  milestoneMs: number | null
): string | null {
  if (milestoneMs === null || !Number.isFinite(milestoneMs) || buckets.length === 0) {
    return null;
  }
  const firstStart = buckets[0].startMs;
  const lastEnd = buckets[buckets.length - 1].endMs;
  if (milestoneMs < firstStart || milestoneMs > lastEnd) {
    return null;
  }
  for (let i = 0; i < buckets.length; i += 1) {
    if (milestoneMs <= buckets[i].endMs || i === buckets.length - 1) {
      return buckets[i].label;
    }
  }
  return null;
}

export function computeAbsorptionPct(resolved: number, incoming: number): number {
  if (incoming <= 0) {
    return resolved > 0 ? 100 : 0;
  }
  return Math.round((resolved / incoming) * 1000) / 10;
}

function selectEntityFlow(
  bucket: Pick<
    SanitationTimeBucket,
    'prsCreated' | 'prsMerged' | 'prsClosed' | 'issuesCreated' | 'issuesClosed'
  >,
  entity: SanitationEntityFilter
): { incoming: number; resolved: number; closedForQueue: number } {
  const safePrsClosed = Math.max(bucket.prsClosed, bucket.prsMerged);
  if (entity === 'prs') {
    return {
      incoming: bucket.prsCreated,
      resolved: bucket.prsMerged,
      closedForQueue: safePrsClosed,
    };
  }
  if (entity === 'issues') {
    return {
      incoming: bucket.issuesCreated,
      resolved: bucket.issuesClosed,
      closedForQueue: bucket.issuesClosed,
    };
  }
  return {
    incoming: bucket.prsCreated + bucket.issuesCreated,
    resolved: bucket.prsMerged + bucket.issuesClosed,
    closedForQueue: safePrsClosed + bucket.issuesClosed,
  };
}

export interface SanitationSeriesPoint {
  startMs: number;
  endMs: number;
  label: string;
  fullRange: string;
  incoming: number;
  resolved: number;
  closedUnmergedPrs: number;
  batchPrs: number;
  absorptionPct: number;
  /** Capped at 200% for crisp chart readability while tooltip displays exact `absorptionPct` */
  absorptionChartPct: number;
  netDelta: number;
  openPrsEnd: number;
  openIssuesEnd: number;
  openTotalEnd: number;
  openSelectedEnd: number;
}

/**
 * Computes both Vista A (Incoming vs Resolved + Absorption %) and Vista B (Backward-conserved
 * open backlog curve anchored to current exact open counts, matching `historyBuilder.ts`).
 */
export function computeSanitationSeries(params: {
  buckets: SanitationTimeBucket[];
  openPrsRealNow: number;
  openIssuesNow: number;
  entity: SanitationEntityFilter;
}): SanitationSeriesPoint[] {
  const { buckets, openPrsRealNow, openIssuesNow, entity } = params;
  if (buckets.length === 0) return [];

  // Exact backward queue conservation law anchored to current open counts:
  // open(start_i) = Math.max(0, open(end_i) - created_i + closed_i)
  const openPrsAtEnd: number[] = new Array(buckets.length);
  const openIssuesAtEnd: number[] = new Array(buckets.length);

  let runningPrs = Math.max(0, Math.round(openPrsRealNow));
  let runningIssues = Math.max(0, Math.round(openIssuesNow));

  for (let i = buckets.length - 1; i >= 0; i -= 1) {
    openPrsAtEnd[i] = runningPrs;
    openIssuesAtEnd[i] = runningIssues;

    const b = buckets[i];
    const effectivePrsClosed = Math.max(b.prsClosed, b.prsMerged);
    runningPrs = Math.max(0, runningPrs - b.prsCreated + effectivePrsClosed);
    runningIssues = Math.max(0, runningIssues - b.issuesCreated + b.issuesClosed);
  }

  return buckets.map((b, i) => {
    const flow = selectEntityFlow(b, entity);
    const absorptionPct = computeAbsorptionPct(flow.resolved, flow.incoming);
    const openPrsEnd = openPrsAtEnd[i];
    const openIssuesEnd = openIssuesAtEnd[i];
    const openTotalEnd = openPrsEnd + openIssuesEnd;
    const openSelectedEnd =
      entity === 'prs' ? openPrsEnd : entity === 'issues' ? openIssuesEnd : openTotalEnd;

    return {
      startMs: b.startMs,
      endMs: b.endMs,
      label: b.label,
      fullRange: b.fullRange,
      incoming: flow.incoming,
      resolved: flow.resolved,
      closedUnmergedPrs: Math.max(0, b.prsClosed - b.prsMerged),
      batchPrs: b.batchPrs,
      absorptionPct,
      absorptionChartPct: Math.min(200, absorptionPct),
      netDelta: flow.incoming - flow.resolved,
      openPrsEnd,
      openIssuesEnd,
      openTotalEnd,
      openSelectedEnd,
    };
  });
}

export interface SanitationComparisonSummary {
  splitMode: 'bot_milestone' | 'half_split';
  beforeLabel: string;
  recentLabel: string;
  splitIndex: number;
  prAbsorption: {
    beforePct: number;
    recentPct: number;
    deltaPp: number;
  };
  issueAbsorption: {
    beforePct: number;
    recentPct: number;
    deltaPp: number;
  };
  mergesPerWeek: {
    before: number;
    recent: number;
    deltaPct: number;
  };
  netBacklogPerWeek: {
    before: number;
    recent: number;
    delta: number;
  };
  selectedAbsorption: {
    beforePct: number;
    recentPct: number;
    deltaPp: number;
  };
  totalBatchPrs: number;
  recentBatchPrsPerWeek: number;
  verdictTone: SanitationVerdictTone;
  verdictBadge: string;
  verdictTitle: string;
  verdictDescription: string;
}

function sumBucketPhases(list: SanitationTimeBucket[]): {
  prsCreated: number;
  prsMerged: number;
  prsClosed: number;
  issuesCreated: number;
  issuesClosed: number;
  batchPrs: number;
  weeks: number;
} {
  let prsCreated = 0;
  let prsMerged = 0;
  let prsClosed = 0;
  let issuesCreated = 0;
  let issuesClosed = 0;
  let batchPrs = 0;

  for (const b of list) {
    prsCreated += b.prsCreated;
    prsMerged += b.prsMerged;
    prsClosed += Math.max(b.prsClosed, b.prsMerged);
    issuesCreated += b.issuesCreated;
    issuesClosed += b.issuesClosed;
    batchPrs += b.batchPrs;
  }

  const spanMs =
    list.length > 0 ? Math.max(DAY_MS, list[list.length - 1].endMs - list[0].startMs) : WEEK_MS;
  const weeks = Math.max(1 / 7, spanMs / WEEK_MS);

  return { prsCreated, prsMerged, prsClosed, issuesCreated, issuesClosed, batchPrs, weeks };
}

/**
 * Classifies the global sanitation verdict from Before vs Recent weekly net backlog balance
 * and absorption shift.
 */
export function classifySanitationVerdict(params: {
  beforeNetPerWeek: number;
  recentNetPerWeek: number;
  beforeAbsorptionPct: number;
  recentAbsorptionPct: number;
  entity: SanitationEntityFilter;
}): {
  tone: SanitationVerdictTone;
  badge: string;
  title: string;
  description: string;
} {
  const { beforeNetPerWeek, recentNetPerWeek, beforeAbsorptionPct, recentAbsorptionPct, entity } =
    params;
  const entityWord =
    entity === 'prs' ? 'PRs reales' : entity === 'issues' ? 'issues' : 'PRs reales e issues';
  const absDelta = Math.round((recentAbsorptionPct - beforeAbsorptionPct) * 10) / 10;

  if (recentNetPerWeek < 0) {
    return {
      tone: 'draining',
      badge: 'Drenando cola',
      title: `Saneamiento activo: la cola de ${entityWord} se está reduciendo`,
      description: `En el tramo reciente se resuelven más ${entityWord} de los que entran (${Math.round(recentNetPerWeek)}/sem netos, absorción ${recentAbsorptionPct.toFixed(0)}%). El backlog acumulado está bajando.`,
    };
  }

  if (recentNetPerWeek < beforeNetPerWeek || absDelta >= 3) {
    return {
      tone: 'slowing',
      badge: 'Frenando acumulación',
      title: `Mejora real de absorción (${beforeAbsorptionPct.toFixed(0)}% → ${recentAbsorptionPct.toFixed(0)}%), pero aún entra más de lo que sale`,
      description: `El bot ha recortado el crecimiento neto de ${entityWord} de +${Math.round(beforeNetPerWeek)}/sem a +${Math.round(recentNetPerWeek)}/sem. Todavía no alcanza el 100% para drenar la montaña acumulada.`,
    };
  }

  return {
    tone: 'expanding',
    badge: 'Cola en expansión',
    title: `El backlog de ${entityWord} sigue creciendo (+${Math.round(recentNetPerWeek)}/sem)`,
    description: `La absorción reciente (${recentAbsorptionPct.toFixed(0)}%) no supera la tendencia anterior (${beforeAbsorptionPct.toFixed(0)}%). Revisa en la matriz qué repositorios concentran el atasco o siguen sin cobertura del bot.`,
  };
}

/**
 * Compares the Early / Pre-Bot slice vs Recent / With-Bot slice across time buckets.
 */
export function computeSanitationComparison(params: {
  buckets: SanitationTimeBucket[];
  entity: SanitationEntityFilter;
  botStartMs: number | null;
}): SanitationComparisonSummary {
  const { buckets, entity, botStartMs } = params;

  if (buckets.length < 2) {
    const all = sumBucketPhases(buckets);
    const prAbs = computeAbsorptionPct(all.prsMerged, all.prsCreated);
    const issAbs = computeAbsorptionPct(all.issuesClosed, all.issuesCreated);
    const sel = selectEntityFlow(all, entity);
    const selAbs = computeAbsorptionPct(sel.resolved, sel.incoming);
    const netPerWeek = Math.round(((sel.incoming - sel.resolved) / all.weeks) * 10) / 10;
    const verdict = classifySanitationVerdict({
      beforeNetPerWeek: netPerWeek,
      recentNetPerWeek: netPerWeek,
      beforeAbsorptionPct: selAbs,
      recentAbsorptionPct: selAbs,
      entity,
    });
    return {
      splitMode: 'half_split',
      beforeLabel: 'Tramo inicial',
      recentLabel: 'Tramo reciente',
      splitIndex: 0,
      prAbsorption: { beforePct: prAbs, recentPct: prAbs, deltaPp: 0 },
      issueAbsorption: { beforePct: issAbs, recentPct: issAbs, deltaPp: 0 },
      mergesPerWeek: {
        before: Math.round(all.prsMerged / all.weeks),
        recent: Math.round(all.prsMerged / all.weeks),
        deltaPct: 0,
      },
      netBacklogPerWeek: { before: netPerWeek, recent: netPerWeek, delta: 0 },
      selectedAbsorption: { beforePct: selAbs, recentPct: selAbs, deltaPp: 0 },
      totalBatchPrs: all.batchPrs,
      recentBatchPrsPerWeek: Math.round(all.batchPrs / all.weeks),
      verdictTone: verdict.tone,
      verdictBadge: verdict.badge,
      verdictTitle: verdict.title,
      verdictDescription: verdict.description,
    };
  }

  let splitIndex = Math.floor(buckets.length / 2);
  let splitMode: 'bot_milestone' | 'half_split' = 'half_split';

  if (botStartMs !== null && Number.isFinite(botStartMs)) {
    const milestoneIdx = buckets.findIndex((b) => b.endMs >= botStartMs);
    if (milestoneIdx >= 1 && milestoneIdx <= buckets.length - 1) {
      splitIndex = milestoneIdx;
      splitMode = 'bot_milestone';
    }
  }

  const before = sumBucketPhases(buckets.slice(0, splitIndex));
  const recent = sumBucketPhases(buckets.slice(splitIndex));

  const prBefore = computeAbsorptionPct(before.prsMerged, before.prsCreated);
  const prRecent = computeAbsorptionPct(recent.prsMerged, recent.prsCreated);

  const issBefore = computeAbsorptionPct(before.issuesClosed, before.issuesCreated);
  const issRecent = computeAbsorptionPct(recent.issuesClosed, recent.issuesCreated);

  const mergesBeforeWk = Math.round(before.prsMerged / before.weeks);
  const mergesRecentWk = Math.round(recent.prsMerged / recent.weeks);
  const mergesDeltaPct =
    mergesBeforeWk > 0
      ? Math.round(((mergesRecentWk - mergesBeforeWk) / mergesBeforeWk) * 100)
      : mergesRecentWk > 0
        ? 100
        : 0;

  const selBefore = selectEntityFlow(before, entity);
  const selRecent = selectEntityFlow(recent, entity);
  const selBeforeAbs = computeAbsorptionPct(selBefore.resolved, selBefore.incoming);
  const selRecentAbs = computeAbsorptionPct(selRecent.resolved, selRecent.incoming);

  const netBeforeWk = Math.round((selBefore.incoming - selBefore.resolved) / before.weeks);
  const netRecentWk = Math.round((selRecent.incoming - selRecent.resolved) / recent.weeks);

  const verdict = classifySanitationVerdict({
    beforeNetPerWeek: netBeforeWk,
    recentNetPerWeek: netRecentWk,
    beforeAbsorptionPct: selBeforeAbs,
    recentAbsorptionPct: selRecentAbs,
    entity,
  });

  return {
    splitMode,
    beforeLabel: splitMode === 'bot_milestone' ? 'Antes del bot' : 'Tramo inicial',
    recentLabel: splitMode === 'bot_milestone' ? 'Con el bot' : 'Tramo reciente',
    splitIndex,
    prAbsorption: {
      beforePct: prBefore,
      recentPct: prRecent,
      deltaPp: Math.round((prRecent - prBefore) * 10) / 10,
    },
    issueAbsorption: {
      beforePct: issBefore,
      recentPct: issRecent,
      deltaPp: Math.round((issRecent - issBefore) * 10) / 10,
    },
    mergesPerWeek: {
      before: mergesBeforeWk,
      recent: mergesRecentWk,
      deltaPct: mergesDeltaPct,
    },
    netBacklogPerWeek: {
      before: netBeforeWk,
      recent: netRecentWk,
      delta: netRecentWk - netBeforeWk,
    },
    selectedAbsorption: {
      beforePct: selBeforeAbs,
      recentPct: selRecentAbs,
      deltaPp: Math.round((selRecentAbs - selBeforeAbs) * 10) / 10,
    },
    totalBatchPrs: before.batchPrs + recent.batchPrs,
    recentBatchPrsPerWeek: Math.round(recent.batchPrs / recent.weeks),
    verdictTone: verdict.tone,
    verdictBadge: verdict.badge,
    verdictTitle: verdict.title,
    verdictDescription: verdict.description,
  };
}

/**
 * Computes Before vs Recent KPI comparison directly from a filtered list of `SanitationRepoEntry`
 * (instant 0ms fallback while live GraphQL subset buckets are loading).
 */
export function computeSanitationComparisonFromRepos(params: {
  repos: SanitationRepoEntry[];
  fromMs: number;
  toMs: number;
  phaseSplitMs: number;
  botStartMs: number | null;
  entity: SanitationEntityFilter;
}): SanitationComparisonSummary {
  const { repos, fromMs, toMs, phaseSplitMs, botStartMs, entity } = params;
  const safeSplit = Math.min(toMs - DAY_MS, Math.max(fromMs + DAY_MS, phaseSplitMs));
  const earlyBucket: SanitationTimeBucket = {
    startMs: fromMs,
    endMs: safeSplit,
    label: 'Inicial',
    fullRange: 'Inicial',
    prsCreated: 0,
    prsMerged: 0,
    prsClosed: 0,
    issuesCreated: 0,
    issuesClosed: 0,
    batchPrs: 0,
  };
  const recentBucket: SanitationTimeBucket = {
    startMs: safeSplit + 1000,
    endMs: toMs,
    label: 'Reciente',
    fullRange: 'Reciente',
    prsCreated: 0,
    prsMerged: 0,
    prsClosed: 0,
    issuesCreated: 0,
    issuesClosed: 0,
    batchPrs: 0,
  };

  for (const r of repos) {
    earlyBucket.prsCreated += r.early.prsCreated;
    earlyBucket.prsMerged += r.early.prsMerged;
    earlyBucket.prsClosed += Math.max(r.early.prsClosed, r.early.prsMerged);
    earlyBucket.issuesCreated += r.early.issuesCreated;
    earlyBucket.issuesClosed += r.early.issuesClosed;

    recentBucket.prsCreated += r.recent.prsCreated;
    recentBucket.prsMerged += r.recent.prsMerged;
    recentBucket.prsClosed += Math.max(r.recent.prsClosed, r.recent.prsMerged);
    recentBucket.issuesCreated += r.recent.issuesCreated;
    recentBucket.issuesClosed += r.recent.issuesClosed;
    recentBucket.batchPrs += r.botBatches;
  }

  return computeSanitationComparison({
    buckets: [earlyBucket, recentBucket],
    entity,
    botStartMs: botStartMs !== null && botStartMs >= fromMs && botStartMs <= toMs ? safeSplit + 1000 : null,
  });
}

/**
 * Sums per-bucket series and open queues strictly over a visible subset of repos
 * (works in 0ms whenever `perBucket` is present, e.g. Demo mode).
 */
export function aggregateSubsetFromPerRepoBuckets(repos: SanitationRepoEntry[]): {
  buckets: SanitationTimeBucket[];
  openPrsRealNow: number;
  openIssuesNow: number;
  openBatchPrsNow: number;
} | null {
  if (repos.length === 0 || !repos.every((r) => r.perBucket && r.perBucket.length > 0)) {
    return null;
  }
  const template = repos[0].perBucket!;
  const buckets: SanitationTimeBucket[] = template.map((b) => ({
    startMs: b.startMs,
    endMs: b.endMs,
    label: b.label,
    fullRange: b.fullRange,
    prsCreated: 0,
    prsMerged: 0,
    prsClosed: 0,
    issuesCreated: 0,
    issuesClosed: 0,
    batchPrs: 0,
  }));

  let openPrsRealNow = 0;
  let openIssuesNow = 0;
  let openBatchPrsNow = 0;

  for (const repo of repos) {
    openPrsRealNow += repo.openPrsReal;
    openIssuesNow += repo.openIssues;
    openBatchPrsNow += repo.openBatchPrs;
    const pb = repo.perBucket!;
    for (let i = 0; i < buckets.length && i < pb.length; i += 1) {
      buckets[i].prsCreated += pb[i].prsCreated;
      buckets[i].prsMerged += pb[i].prsMerged;
      buckets[i].prsClosed += pb[i].prsClosed;
      buckets[i].issuesCreated += pb[i].issuesCreated;
      buckets[i].issuesClosed += pb[i].issuesClosed;
      buckets[i].batchPrs += pb[i].batchPrs;
    }
  }

  return { buckets, openPrsRealNow, openIssuesNow, openBatchPrsNow };
}

export type RepoSanitationSortBy = 'backlog' | 'absorptionDelta' | 'coverage';

export interface SanitationEvaluatedRepo {
  repoFullName: string;
  repoShortName: string;
  repoUrl: string;
  color: string;
  openPrsReal: number;
  openIssues: number;
  openTotal: number;
  openBatchPrs: number;
  earlyAbsorptionPct: number;
  recentAbsorptionPct: number;
  absorptionDeltaPp: number;
  earlyNetWeekly: number;
  recentNetWeekly: number;
  recentMergesPerWeek: number;
  botRealPrs: number;
  botBatches: number;
  botTriage: number;
  coverageTier: RepoBotCoverageTier;
  coverageScore: number;
  diagnosis: RepoSanitationDiagnosis;
  sparkline: number[];
}

export const DIAGNOSIS_META: Record<
  RepoSanitationDiagnosis,
  { label: string; badgeClass: string; description: string }
> = {
  draining: {
    label: 'Drenando',
    badgeClass: 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300',
    description: 'Resuelve más tickets de los que entran; la cola abierta está disminuyendo.',
  },
  slowing: {
    label: 'Frenando acumulación',
    badgeClass: 'border-amber-500/35 bg-amber-500/15 text-amber-300',
    description: 'Mejoró su tasa de absorción y redujo el crecimiento semanal, pero aún entra más de lo que sale.',
  },
  review_bottleneck: {
    label: 'Cuello de botella de revisión',
    badgeClass: 'border-purple-500/35 bg-purple-500/15 text-purple-300',
    description: 'Alto ritmo de merges/batches del bot, pero la cola de PRs abiertos sigue muy congestionada.',
  },
  stuck_no_bot: {
    label: 'Atasco sin bot',
    badgeClass: 'border-rose-500/35 bg-rose-500/15 text-rose-300',
    description: 'Acumula backlog sin cobertura activa del bot en esta ventana.',
  },
  stable: {
    label: 'Estable',
    badgeClass: 'border-sky-500/35 bg-sky-500/15 text-sky-300',
    description: 'Cola pequeña y flujo equilibrado.',
  },
};

export const COVERAGE_META: Record<
  RepoBotCoverageTier,
  { label: string; badgeClass: string }
> = {
  merge_train: {
    label: 'Activo · Merge train',
    badgeClass: 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200',
  },
  partial: {
    label: 'Parcial',
    badgeClass: 'border-cyan-500/35 bg-cyan-500/10 text-cyan-200',
  },
  none: {
    label: 'Sin cobertura',
    badgeClass: 'border-zinc-700 bg-zinc-900 text-zinc-400',
  },
};

export function classifyRepoSanitationDiagnosis(params: {
  openPrsReal: number;
  openTotal: number;
  earlyAbsorptionPct: number;
  recentAbsorptionPct: number;
  earlyNetWeekly: number;
  recentNetWeekly: number;
  recentMergesPerWeek: number;
  coverageTier: RepoBotCoverageTier;
  botBatches: number;
}): RepoSanitationDiagnosis {
  const {
    openPrsReal,
    openTotal,
    earlyAbsorptionPct,
    recentAbsorptionPct,
    earlyNetWeekly,
    recentNetWeekly,
    recentMergesPerWeek,
    coverageTier,
    botBatches,
  } = params;
  const absorptionDeltaPp = recentAbsorptionPct - earlyAbsorptionPct;

  // Draining: genuinely reducing open backlog (or absorbing >= 100% with active flow)
  if (recentNetWeekly < 0 || (recentAbsorptionPct >= 100 && recentMergesPerWeek > 0)) {
    return 'draining';
  }

  // Small & balanced queue
  if (openTotal < 20 && recentNetWeekly <= 2) {
    return 'stable';
  }

  // Stuck without bot coverage
  if (coverageTier === 'none' && openTotal >= 20 && recentNetWeekly >= 0) {
    return 'stuck_no_bot';
  }

  // Review bottleneck: bot/merge-train active with heavy merge volume, yet real open PRs stay high and net queue still grows rapidly
  if (
    coverageTier !== 'none' &&
    openPrsReal >= 45 &&
    (botBatches >= 5 || recentMergesPerWeek >= 20) &&
    recentNetWeekly > 0 &&
    absorptionDeltaPp < 8
  ) {
    return 'review_bottleneck';
  }

  // Slowing accumulation: absorption improved or net inflow dropped vs early period
  if (absorptionDeltaPp >= 4 || recentNetWeekly < earlyNetWeekly) {
    return 'slowing';
  }

  return coverageTier === 'none' ? 'stuck_no_bot' : 'review_bottleneck';
}

export function evaluateSanitationRepos(params: {
  repos: SanitationRepoEntry[];
  fromMs: number;
  toMs: number;
  phaseSplitMs: number;
  entity: SanitationEntityFilter;
  sortBy: RepoSanitationSortBy;
  sortDir: 'asc' | 'desc';
  colorMap?: Map<string, string>;
}): SanitationEvaluatedRepo[] {
  const { repos, fromMs, toMs, phaseSplitMs, entity, sortBy, sortDir, colorMap } = params;
  const safeSplit = Math.min(toMs - DAY_MS, Math.max(fromMs + DAY_MS, phaseSplitMs));
  const earlyWeeks = Math.max(1 / 7, (safeSplit - fromMs) / WEEK_MS);
  const recentWeeks = Math.max(1 / 7, (toMs - safeSplit) / WEEK_MS);

  const evaluated: SanitationEvaluatedRepo[] = repos.map((repo, idx) => {
    const earlyFlow = selectEntityFlow(repo.early, entity);
    const recentFlow = selectEntityFlow(repo.recent, entity);

    const earlyAbsorptionPct = computeAbsorptionPct(earlyFlow.resolved, earlyFlow.incoming);
    const recentAbsorptionPct = computeAbsorptionPct(recentFlow.resolved, recentFlow.incoming);
    const absorptionDeltaPp = Math.round((recentAbsorptionPct - earlyAbsorptionPct) * 10) / 10;

    const earlyNetWeekly = Math.round((earlyFlow.incoming - earlyFlow.resolved) / earlyWeeks);
    const recentNetWeekly = Math.round((recentFlow.incoming - recentFlow.resolved) / recentWeeks);
    const recentMergesPerWeek = Math.round(repo.recent.prsMerged / recentWeeks);

    const openTotal = repo.openPrsReal + repo.openIssues;
    const coverageTier: RepoBotCoverageTier =
      repo.botBatches > 0
        ? 'merge_train'
        : repo.botRealPrs + repo.botTriage > 0
          ? 'partial'
          : 'none';
    const coverageScore =
      (coverageTier === 'merge_train' ? 100_000 : coverageTier === 'partial' ? 10_000 : 0) +
      repo.botBatches * 10 +
      repo.botRealPrs * 3 +
      repo.botTriage;

    const diagnosis = classifyRepoSanitationDiagnosis({
      openPrsReal: repo.openPrsReal,
      openTotal,
      earlyAbsorptionPct,
      recentAbsorptionPct,
      earlyNetWeekly,
      recentNetWeekly,
      recentMergesPerWeek,
      coverageTier,
      botBatches: repo.botBatches,
    });

    const sparkline =
      repo.perBucket && repo.perBucket.length >= 2
        ? repo.perBucket.map((b) => {
            const f = selectEntityFlow(b, entity);
            return Math.min(150, computeAbsorptionPct(f.resolved, f.incoming));
          })
        : [Math.min(150, earlyAbsorptionPct), Math.min(150, recentAbsorptionPct)];

    return {
      repoFullName: repo.repoFullName,
      repoShortName: repo.repoShortName,
      repoUrl: repo.repoUrl,
      color:
        colorMap?.get(repo.repoFullName.toLowerCase()) ??
        BOT_REPO_PALETTE[idx % BOT_REPO_PALETTE.length],
      openPrsReal: repo.openPrsReal,
      openIssues: repo.openIssues,
      openTotal,
      openBatchPrs: repo.openBatchPrs,
      earlyAbsorptionPct,
      recentAbsorptionPct,
      absorptionDeltaPp,
      earlyNetWeekly,
      recentNetWeekly,
      recentMergesPerWeek,
      botRealPrs: repo.botRealPrs,
      botBatches: repo.botBatches,
      botTriage: repo.botTriage,
      coverageTier,
      coverageScore,
      diagnosis,
      sparkline,
    };
  });

  const mult = sortDir === 'desc' ? 1 : -1;
  evaluated.sort((a, b) => {
    let diff = 0;
    if (sortBy === 'backlog') {
      diff = b.openTotal - a.openTotal;
    } else if (sortBy === 'absorptionDelta') {
      diff = b.absorptionDeltaPp - a.absorptionDeltaPp;
    } else {
      diff = b.coverageScore - a.coverageScore;
    }
    if (diff !== 0) return diff * mult;
    return b.openTotal - a.openTotal;
  });

  return evaluated;
}

/**
 * Generates a realistic, deterministic offline Demo dataset for the `storytold` Craft family
 * covering all key backlog sanitation archetypes (`Drenando`, `Frenando acumulación`,
 * `Cuello de botella de revisión`, and `Atasco sin bot`), with full per-bucket series per repo
 * so hiding/soloing any repo recalculates curves & KPIs cleanly in 0ms.
 */
export function buildDemoBacklogSanitationReport(params: {
  fromMs: number;
  toMs: number;
  scope?: string;
  botHandle?: string;
  batchPattern?: string;
  selectedRepos?: string[];
}): BotBacklogSanitationReport {
  const safeFrom = Math.min(params.fromMs, params.toMs - DAY_MS);
  const safeTo = Math.max(params.toMs, safeFrom + DAY_MS);
  const spanMs = safeTo - safeFrom;
  const orgName =
    params.scope && !params.scope.includes('/') ? params.scope.trim() : 'storytold';
  const normalizedSelected = normalizeSelectedRepos(params.selectedRepos);
  const singleRepoFilter = params.scope?.includes('/')
    ? params.scope.split('/')[1]?.toLowerCase() ?? null
    : null;
  const batchPattern = params.batchPattern ?? DEFAULT_BATCH_PATTERN;
  const batchFilterActive = parseBatchPatterns(batchPattern).length > 0;

  const { specs, granularityLabel } = buildSanitationBucketGrid(safeFrom, safeTo);
  const bucketCount = specs.length;

  // Milestones inside window: bot activates ~32% in, merge train activates ~58% in
  const botStartIdx = Math.max(1, Math.min(bucketCount - 2, Math.floor(bucketCount * 0.34)));
  const mergeTrainIdx = Math.max(
    botStartIdx + 1,
    Math.min(bucketCount - 1, Math.floor(bucketCount * 0.58))
  );
  const botStartMs = specs[botStartIdx]?.startMs ?? safeFrom + Math.round(spanMs * 0.34);
  const mergeTrainStartMs = batchFilterActive
    ? specs[mergeTrainIdx]?.startMs ?? safeFrom + Math.round(spanMs * 0.58)
    : null;

  interface DemoRepoBlueprint {
    name: string;
    openPrsReal: number;
    openIssues: number;
    openBatchPrs: number;
    weeklyPrIn: number;
    weeklyIssueIn: number;
    /** PR merge absorption ratio before bot vs after bot vs after merge train */
    prAbsPre: number;
    prAbsBot: number;
    prAbsTrain: number;
    /** Issue close absorption ratio before bot vs after bot */
    issAbsPre: number;
    issAbsPost: number;
    /** Weekly batch PR volume once merge train turns on (0 if no merge train) */
    weeklyBatches: number;
    /** Bot real PRs & triage share */
    botRealPrsShare: number;
    botTriageWeekly: number;
    hasBot: boolean;
  }

  const blueprints: DemoRepoBlueprint[] = [
    {
      // Slowing accumulation dramatically with merge train, still huge demand
      name: 'photocraft',
      openPrsReal: 412,
      openIssues: 538,
      openBatchPrs: 4,
      weeklyPrIn: 310,
      weeklyIssueIn: 240,
      prAbsPre: 0.52,
      prAbsBot: 0.69,
      prAbsTrain: 0.84,
      issAbsPre: 0.55,
      issAbsPost: 0.86,
      weeklyBatches: 145,
      botRealPrsShare: 0.32,
      botTriageWeekly: 92,
      hasBot: true,
    },
    {
      // Slowing accumulation strongly with merge train
      name: 'craft-libs',
      openPrsReal: 268,
      openIssues: 315,
      openBatchPrs: 3,
      weeklyPrIn: 245,
      weeklyIssueIn: 165,
      prAbsPre: 0.54,
      prAbsBot: 0.72,
      prAbsTrain: 0.89,
      issAbsPre: 0.58,
      issAbsPost: 0.91,
      weeklyBatches: 118,
      botRealPrsShare: 0.36,
      botTriageWeekly: 68,
      hasBot: true,
    },
    {
      // Actively draining! >108% absorption after bot + merge train
      name: 'wordcraft',
      openPrsReal: 118,
      openIssues: 194,
      openBatchPrs: 2,
      weeklyPrIn: 175,
      weeklyIssueIn: 145,
      prAbsPre: 0.61,
      prAbsBot: 0.94,
      prAbsTrain: 1.14,
      issAbsPre: 0.63,
      issAbsPost: 1.12,
      weeklyBatches: 74,
      botRealPrsShare: 0.42,
      botTriageWeekly: 64,
      hasBot: true,
    },
    {
      // Actively draining! >112% absorption
      name: 'designcraft',
      openPrsReal: 96,
      openIssues: 152,
      openBatchPrs: 1,
      weeklyPrIn: 140,
      weeklyIssueIn: 120,
      prAbsPre: 0.59,
      prAbsBot: 0.92,
      prAbsTrain: 1.16,
      issAbsPre: 0.62,
      issAbsPost: 1.15,
      weeklyBatches: 62,
      botRealPrsShare: 0.45,
      botTriageWeekly: 52,
      hasBot: true,
    },
    {
      // Review bottleneck: lots of merges & batches, yet PR queue stays massive & flat absorption
      name: 'filmcraft',
      openPrsReal: 344,
      openIssues: 210,
      openBatchPrs: 3,
      weeklyPrIn: 195,
      weeklyIssueIn: 110,
      prAbsPre: 0.58,
      prAbsBot: 0.61,
      prAbsTrain: 0.63,
      issAbsPre: 0.60,
      issAbsPost: 0.66,
      weeklyBatches: 88,
      botRealPrsShare: 0.24,
      botTriageWeekly: 35,
      hasBot: true,
    },
    {
      // Review bottleneck with partial/merge-train coverage
      name: 'vectorcraft',
      openPrsReal: 198,
      openIssues: 164,
      openBatchPrs: 2,
      weeklyPrIn: 132,
      weeklyIssueIn: 95,
      prAbsPre: 0.56,
      prAbsBot: 0.59,
      prAbsTrain: 0.61,
      issAbsPre: 0.57,
      issAbsPost: 0.62,
      weeklyBatches: 46,
      botRealPrsShare: 0.2,
      botTriageWeekly: 24,
      hasBot: true,
    },
    {
      // Stuck with NO bot coverage at all
      name: 'pdfcraft',
      openPrsReal: 246,
      openIssues: 382,
      openBatchPrs: 0,
      weeklyPrIn: 118,
      weeklyIssueIn: 136,
      prAbsPre: 0.42,
      prAbsBot: 0.39,
      prAbsTrain: 0.38,
      issAbsPre: 0.44,
      issAbsPost: 0.41,
      weeklyBatches: 0,
      botRealPrsShare: 0,
      botTriageWeekly: 0,
      hasBot: false,
    },
    {
      // Stuck with NO bot coverage at all
      name: 'gridcraft',
      openPrsReal: 164,
      openIssues: 278,
      openBatchPrs: 0,
      weeklyPrIn: 94,
      weeklyIssueIn: 112,
      prAbsPre: 0.45,
      prAbsBot: 0.43,
      prAbsTrain: 0.40,
      issAbsPre: 0.46,
      issAbsPost: 0.42,
      weeklyBatches: 0,
      botRealPrsShare: 0,
      botTriageWeekly: 0,
      hasBot: false,
    },
  ];

  // Additional catalog repos only included when explicitly chosen via manual picker or single-repo scope
  const extraCatalogBlueprints: DemoRepoBlueprint[] = [
    {
      name: 'autocraft',
      openPrsReal: 42,
      openIssues: 86,
      openBatchPrs: 4,
      weeklyPrIn: 145,
      weeklyIssueIn: 68,
      prAbsPre: 0.72,
      prAbsBot: 0.94,
      prAbsTrain: 1.09,
      issAbsPre: 0.70,
      issAbsPost: 1.02,
      weeklyBatches: 58,
      botRealPrsShare: 0.44,
      botTriageWeekly: 24,
      hasBot: true,
    },
    {
      name: 'canvas-engine',
      openPrsReal: 98,
      openIssues: 142,
      openBatchPrs: 0,
      weeklyPrIn: 62,
      weeklyIssueIn: 74,
      prAbsPre: 0.54,
      prAbsBot: 0.56,
      prAbsTrain: 0.55,
      issAbsPre: 0.50,
      issAbsPost: 0.52,
      weeklyBatches: 0,
      botRealPrsShare: 0,
      botTriageWeekly: 0,
      hasBot: false,
    },
  ];

  const allCatalogBlueprints = [...blueprints, ...extraCatalogBlueprints];

  const selectedShortSet =
    normalizedSelected.length > 0
      ? new Set(normalizedSelected.map((r) => (r.split('/')[1] ?? r).toLowerCase()))
      : null;

  const activeBlueprints = selectedShortSet
    ? allCatalogBlueprints.filter((b) => selectedShortSet.has(b.name.toLowerCase()))
    : singleRepoFilter
      ? allCatalogBlueprints.filter((b) => b.name.toLowerCase() === singleRepoFilter)
      : blueprints;
  const finalBlueprints = activeBlueprints.length > 0 ? activeBlueprints : blueprints;

  const phaseSplitMs = botStartMs;
  const repos: SanitationRepoEntry[] = finalBlueprints.map((bp, rIdx) => {
    const repoFullName = `${orgName}/${bp.name}`;
    const perBucket: SanitationTimeBucket[] = [];
    const early: SanitationRepoPhaseMetrics = {
      prsCreated: 0,
      prsMerged: 0,
      prsClosed: 0,
      issuesCreated: 0,
      issuesClosed: 0,
    };
    const recent: SanitationRepoPhaseMetrics = {
      prsCreated: 0,
      prsMerged: 0,
      prsClosed: 0,
      issuesCreated: 0,
      issuesClosed: 0,
    };

    let totalBotBatches = 0;
    let totalBotRealPrs = 0;
    let totalBotTriage = 0;

    specs.forEach((spec, bIdx) => {
      const bucketWeeks = Math.max(0.15, (spec.endMs - spec.startMs) / WEEK_MS);
      // Deterministic gentle wave so bars look organic without randomness
      const wave = 1 + Math.sin((bIdx + 1) * 1.15 + rIdx * 0.9) * 0.1;
      const growth = 1 + (bIdx / Math.max(1, bucketCount - 1)) * 0.08;

      const prsCreated = Math.max(2, Math.round(bp.weeklyPrIn * bucketWeeks * wave * growth));
      const issuesCreated = Math.max(2, Math.round(bp.weeklyIssueIn * bucketWeeks * wave));

      const afterBot = bIdx >= botStartIdx;
      const afterTrain = bIdx >= mergeTrainIdx;

      const prAbsTarget = !afterBot
        ? bp.prAbsPre
        : afterTrain
          ? bp.prAbsTrain
          : bp.prAbsBot;
      const issAbsTarget = !afterBot ? bp.issAbsPre : bp.issAbsPost;

      const prsMerged = Math.max(1, Math.round(prsCreated * prAbsTarget));
      const closedUnmerged = Math.max(1, Math.round(prsCreated * 0.07));
      const prsClosed = prsMerged + closedUnmerged;
      const issuesClosed = Math.max(1, Math.round(issuesCreated * issAbsTarget));

      const batchPrs =
        bp.hasBot && afterTrain && batchFilterActive
          ? Math.max(1, Math.round(bp.weeklyBatches * bucketWeeks * wave))
          : 0;

      const bucket: SanitationTimeBucket = {
        startMs: spec.startMs,
        endMs: spec.endMs,
        label: spec.label,
        fullRange: spec.fullRange,
        prsCreated,
        prsMerged,
        prsClosed,
        issuesCreated,
        issuesClosed,
        batchPrs,
      };
      perBucket.push(bucket);

      const targetPhase = bIdx < botStartIdx ? early : recent;
      targetPhase.prsCreated += prsCreated;
      targetPhase.prsMerged += prsMerged;
      targetPhase.prsClosed += prsClosed;
      targetPhase.issuesCreated += issuesCreated;
      targetPhase.issuesClosed += issuesClosed;

      if (bp.hasBot && afterBot) {
        totalBotBatches += batchPrs;
        totalBotRealPrs += Math.round(prsMerged * bp.botRealPrsShare);
        totalBotTriage += Math.round(bp.botTriageWeekly * bucketWeeks);
      }
    });

    return {
      repoFullName,
      repoShortName: bp.name,
      repoUrl: `https://github.com/${repoFullName}`,
      openPrsReal: bp.openPrsReal,
      openIssues: bp.openIssues,
      openBatchPrs: batchFilterActive ? bp.openBatchPrs : 0,
      early,
      recent,
      botRealPrs: totalBotRealPrs,
      botBatches: totalBotBatches,
      botTriage: totalBotTriage,
      perBucket,
    };
  });

  const aggregated = aggregateSubsetFromPerRepoBuckets(repos);
  const buckets = aggregated?.buckets ?? [];
  const totalBatchPrsInRange = buckets.reduce((acc, b) => acc + b.batchPrs, 0);

  return {
    botHandle: params.botHandle || 'autocraft-bot[bot]',
    resolvedQueryAuthor: `app/${(params.botHandle || 'autocraft-bot').replace(/\[bot\]$/i, '')}`,
    scope: params.scope || orgName,
    selectedRepos: normalizedSelected.length > 0 ? normalizedSelected : undefined,
    batchPattern,
    fromMs: safeFrom,
    toMs: safeTo,
    fetchedAt: Date.now(),
    source: 'demo',
    graphqlCost: 0,
    isDemo: true,
    granularityLabel,
    botStartMs,
    mergeTrainStartMs,
    phaseSplitMs,
    openPrsRealNow: aggregated?.openPrsRealNow ?? 0,
    openIssuesNow: aggregated?.openIssuesNow ?? 0,
    openBatchPrsNow: aggregated?.openBatchPrsNow ?? 0,
    totalBatchPrsInRange,
    buckets,
    repos,
  };
}
