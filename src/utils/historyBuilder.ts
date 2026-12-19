import { tr, locale } from '../i18n';
import type {
  AggregatedHistoryBundle,
  HealthHistoryPoint,
  RepoActivityMetrics,
  RepoHistoryBundle,
  RepoIssueEvent,
  RepoMetadata,
  TimeRangeKey,
} from '../types/github';
import { calculateHealthScore } from './healthScore';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const THIRTY_DAYS_MS = 30 * DAY_MS;
const SIXTY_DAYS_MS = 60 * DAY_MS;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Formats X-axis tick labels dynamically based on the ACTUAL span duration,
 * preventing repeated labels (like "nov 26" 11 times on a 1-month-old repo).
 */
export function formatAdaptivePointLabel(ts: number, spanMs: number): string {
  const d = new Date(ts);
  const spanDays = spanMs / DAY_MS;

  if (spanDays <= 2) {
    return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  }
  if (spanDays <= 6) {
    const day = d.toLocaleDateString(locale, { day: '2-digit', month: 'short' });
    const hour = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
    return `${day} ${hour}`;
  }
  if (spanDays <= 365) {
    return d.toLocaleDateString(locale, { day: '2-digit', month: 'short' });
  }
  return d.toLocaleDateString(locale, { month: 'short', year: '2-digit' });
}

function disambiguatePointLabels(points: HealthHistoryPoint[], spanMs: number): HealthHistoryPoint[] {
  const counts = new Map<string, number>();
  for (const p of points) {
    counts.set(p.label, (counts.get(p.label) ?? 0) + 1);
  }
  const hasCollisions = Array.from(counts.values()).some((c) => c > 1);
  if (!hasCollisions) return points;

  return points.map((p) => {
    if ((counts.get(p.label) ?? 0) <= 1) return p;
    const d = new Date(p.timestamp);
    if (spanMs <= 2 * DAY_MS) {
      const day = d.toLocaleDateString(locale, { day: '2-digit', month: 'short' });
      return { ...p, label: `${day} ${p.label}` };
    }
    return {
      ...p,
      label: d.toLocaleDateString(locale, { day: '2-digit', month: 'short', year: '2-digit' }),
    };
  });
}

function formatFullDateLabel(ts: number, spanMs: number): string {
  const d = new Date(ts);
  if (spanMs / DAY_MS <= 6) {
    return d.toLocaleString(locale, {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  return d.toLocaleDateString(locale, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function buildTimestamps(
  range: TimeRangeKey,
  repoCreatedAtMs: number,
  now: number
): { timestamps: number[]; spanMs: number } {
  const minStart = Math.min(repoCreatedAtMs, now - HOUR_MS);
  let start = now - DAY_MS;
  let steps = 12;

  switch (range) {
    case '24h':
      start = Math.max(minStart, now - DAY_MS);
      steps = 12;
      break;
    case '3d':
      start = Math.max(minStart, now - 3 * DAY_MS);
      steps = 12;
      break;
    case '7d':
      start = Math.max(minStart, now - 7 * DAY_MS);
      steps = 7;
      break;
    case '30d':
      start = Math.max(minStart, now - 30 * DAY_MS);
      steps = 15;
      break;
    case 'all':
      start = minStart;
      steps = 14;
      break;
  }

  const spanMs = Math.max(HOUR_MS, now - start);
  const timestamps: number[] = [];
  for (let i = 0; i <= steps; i += 1) {
    timestamps.push(i === steps ? now : Math.round(start + (spanMs * i) / steps));
  }
  return { timestamps, spanMs };
}

/**
 * Deterministic PRNG (Mulberry32) so demo timelines look realistic and stay stable per repo.
 */
function createSeededRandom(seedText: string): () => number {
  let h = 1779033703 ^ seedText.length;
  for (let i = 0; i < seedText.length; i += 1) {
    h = Math.imul(h ^ seedText.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let state = (h >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates realistic synthetic issue/PR events for Demo Mode so all time ranges
 * (24h, 3d, 7d, 30d, all) exhibit believable dynamics anchored to the demo repo's metrics.
 */
export function generateDemoHistoryBundle(
  metadata: RepoMetadata,
  metrics: RepoActivityMetrics,
  now = Date.now()
): RepoHistoryBundle {
  const rand = createSeededRandom(metadata.fullName);
  const createdMs = new Date(metadata.createdAt).getTime();
  const repoAgeMs = Math.max(30 * DAY_MS, now - createdMs);
  const events: RepoIssueEvent[] = [];

  const totalRate30d = Math.max(12, metrics.created30d);
  const closeRatio = metrics.closed30d / Math.max(metrics.created30d, 1);
  const prShare = metrics.openPrs / Math.max(metrics.openPrs + metrics.openIssues, 1);

  let nextNumber = 1;

  // Recent 60 days dense events
  const recentCount = Math.min(260, Math.max(48, Math.round(totalRate30d * 2.1)));
  for (let i = 0; i < recentCount; i += 1) {
    const bias = i < Math.floor(recentCount * 0.18) ? Math.pow(rand(), 3.2) : rand();
    const createdAt = Math.round(now - bias * 60 * DAY_MS);
    const isPr = rand() < clamp(prShare + (rand() - 0.5) * 0.28, 0.12, 0.88);
    const closes = rand() < clamp(closeRatio * 0.85, 0.15, 0.95);
    const maxLife = Math.max(HOUR_MS, now - createdAt);
    const closedAt = closes
      ? Math.min(
          now - 5 * 60_000,
          Math.round(createdAt + rand() * Math.min(maxLife, 22 * DAY_MS))
        )
      : null;
    events.push({
      number: nextNumber++,
      isPr,
      createdAt,
      closedAt,
      updatedAt: closedAt ?? Math.min(now, Math.round(createdAt + rand() * maxLife)),
    });
  }

  // Older history back to repo creation (including some stale items that closed recently)
  const olderCount = 110;
  for (let i = 0; i < olderCount; i += 1) {
    const createdAt = Math.round(
      createdMs + rand() * Math.max(DAY_MS, repoAgeMs - 60 * DAY_MS)
    );
    const isPr = rand() < clamp(prShare, 0.12, 0.82);
    const closes = rand() < clamp(closeRatio * 0.9, 0.25, 0.92);
    const closedAt = closes
      ? Math.min(now - DAY_MS, Math.round(createdAt + rand() * 85 * DAY_MS))
      : null;
    events.push({
      number: nextNumber++,
      isPr,
      createdAt,
      closedAt,
      updatedAt: closedAt ?? createdAt,
    });
  }

  for (const e of events) {
    if (!e.isPr) continue;
    e.pr = {
      title: tr('Mejora de la interfaz'),
      merged: e.closedAt != null && rand() > 0.3,
      authorBot: rand() < 0.15,
      actor: e.closedAt ? { login: 'elena-core', bot: false } : null,
    };
  }
  // Use one timeline for the demo charts, including a burst of old PRs yesterday.
  if (metadata.fullName === 'storytold/photocraft') {
    const peak = Math.floor(now / DAY_MS) * DAY_MS - 13 * HOUR_MS;
    const batchRefs = Array.from({ length: 14 }, (_, i) => nextNumber + i + 1);
    for (let i = 0; i < 21; i++) {
      const batch = i === 0;
      const closedAt = peak + (i < 16 ? i * 3200 : (i - 15) * HOUR_MS);
      events.push({
        number: nextNumber++, isPr: true,
        createdAt: peak - (batch ? 2 * HOUR_MS : (i + 8) * DAY_MS),
        closedAt, updatedAt: closedAt,
        pr: {
          title: batch ? tr('Integration batch · filtros') : i === 1 ? tr('Ajustes de CI') : tr('Revisión del editor de capas'),
          merged: i < 16, authorBot: batch || i === 4,
          actor: batch ? { login: 'autocraft-bot', bot: true } : { login: 'elena-core', bot: false },
          commits: batch ? 128 : 2, infra: i === 1,
          batchRefs: batch ? batchRefs : undefined,
        },
      });
    }
  }

  return {
    fullName: metadata.fullName,
    fetchedAt: now,
    events,
    sampledCount: events.length,
    createdSampled: events.length,
    closedSampled: events.filter((e) => e.closedAt !== null).length,
    pagesPerStream: 4,
    reliableSinceMs: 0,
    truncated: false,
    isDemo: true,
  };
}

/**
 * Reconstructs historical health score and all pillar curves across the requested timeframe:
 * - Zero survivorship bias: rolling absorption restricts BOTH created and closed counts to
 *   the verified overlap window `[Math.max(windowStart, reliableSinceMs), t]`.
 * - Real Frescura replay: counts stale (+60d) transitions backwards from `metrics.staleOpen60d`
 *   without self-cancelling algebra.
 * - Real Equilibrio replay: never applies identical scaling factors to PRs and Issues.
 * - Exact anchor: the final point (`t = now`) matches the live Verdict Header identically.
 */
export function buildHealthTimeline(params: {
  metadata: RepoMetadata;
  metrics: RepoActivityMetrics;
  history: RepoHistoryBundle | null;
  range: TimeRangeKey;
  now?: number;
}): HealthHistoryPoint[] {
  const { metadata, metrics, history, range } = params;
  const now = params.now ?? Date.now();
  const repoCreatedMs = Number.isFinite(new Date(metadata.createdAt).getTime())
    ? new Date(metadata.createdAt).getTime()
    : now - 365 * DAY_MS;

  const events = history?.events ?? [];
  const reliableSinceMs = history?.reliableSinceMs ?? 0;
  const { timestamps, spanMs } = buildTimestamps(range, repoCreatedMs, now);

  // Calibrate sample against exact Search API counts ONLY on the verified overlap window at `now`
  const nowWindowStart = Math.max(repoCreatedMs, reliableSinceMs, now - THIRTY_DAYS_MS);
  const sampleCreatedNow = events.filter(
    (e) => e.createdAt > nowWindowStart && e.createdAt <= now
  ).length;
  const sampleClosedNow = events.filter(
    (e) => e.closedAt !== null && e.closedAt > nowWindowStart && e.closedAt <= now
  ).length;

  // Only scale ratio mildly when full 30d window is covered; otherwise keep unbiased sample ratio
  const full30dCoveredAtNow = reliableSinceMs <= now - THIRTY_DAYS_MS;
  const createdScale =
    full30dCoveredAtNow && sampleCreatedNow >= 5
      ? clamp(metrics.created30d / sampleCreatedNow, 0.7, 1.45)
      : 1;
  const closedScale =
    full30dCoveredAtNow && sampleClosedNow >= 5
      ? clamp(metrics.closed30d / sampleClosedNow, 0.7, 1.45)
      : 1;

  const exactNowHealth = calculateHealthScore({
    stars: metadata.stars,
    openPrs: metrics.openPrs,
    openIssues: metrics.openIssues,
    created30d: metrics.created30d,
    closed30d: metrics.closed30d,
    staleOpen60d: metrics.staleOpen60d,
  });

  const repoSpanMs = Math.max(HOUR_MS, now - repoCreatedMs);

  // First pass: compute raw points from newest to oldest so sparse quiet stretches
  // or out-of-coverage segments can cleanly carry forward verified values (never dropping to 0!)
  const points: HealthHistoryPoint[] = new Array(timestamps.length);

  // Anchor final point (t = now) first
  const finalIdx = timestamps.length - 1;
  const prevBeforeNow =
    finalIdx > 0 ? timestamps[finalIdx - 1] : now - spanMs / Math.max(1, timestamps.length);

  const finalBucketCreated = events.filter(
    (e) => e.createdAt > prevBeforeNow && e.createdAt <= now
  ).length;
  const finalBucketClosed = events.filter(
    (e) => e.closedAt !== null && e.closedAt > prevBeforeNow && e.closedAt <= now
  ).length;

  points[finalIdx] = {
    timestamp: now,
    pointKey: `p-${finalIdx}-${now}`,
    label: spanMs > 2 * DAY_MS ? tr('Hoy') : tr('Ahora'),
    fullDateLabel: formatFullDateLabel(now, spanMs),
    globalScore: exactNowHealth.globalScore,
    scoreAbsorcion: exactNowHealth.pillars.scoreAbsorcion,
    scorePRs: exactNowHealth.pillars.scorePRs,
    scoreIssues: exactNowHealth.pillars.scoreIssues,
    scoreEquilibrio: exactNowHealth.pillars.scoreEquilibrio,
    scoreFrescura: exactNowHealth.pillars.scoreFrescura,
    openPrs: metrics.openPrs,
    openIssues: metrics.openIssues,
    createdInBucket: finalBucketCreated,
    closedInBucket: finalBucketClosed,
    staleOpen60d: metrics.staleOpen60d,
    absorptionRate: exactNowHealth.derived.absorptionRate30d,
    prIssueRatio: exactNowHealth.derived.prIssueRatio,
    weightedPressure1k: exactNowHealth.derived.weightedPressure1k,
    isOutsideCoverage: false,
  };

  let lastValidAbsorptionRate = exactNowHealth.derived.absorptionRate30d;
  let lastValidOpenPrs = metrics.openPrs;
  let lastValidOpenIssues = metrics.openIssues;
  let lastValidStaleOpen = metrics.staleOpen60d;

  for (let index = finalIdx - 1; index >= 0; index -= 1) {
    const t = timestamps[index];
    const prevT =
      index > 0 ? timestamps[index - 1] : Math.max(repoCreatedMs, t - (timestamps[1] - timestamps[0]));
    const isOutsideCoverage = Boolean(reliableSinceMs > 0 && t < reliableSinceMs);

    const rawBucketCreated = isOutsideCoverage
      ? 0
      : events.filter((e) => e.createdAt > prevT && e.createdAt <= t).length;
    const rawBucketClosed = isOutsideCoverage
      ? 0
      : events.filter((e) => e.closedAt !== null && e.closedAt > prevT && e.closedAt <= t).length;

    let openPrsAtT: number;
    let openIssuesAtT: number;
    let staleOpenAtT: number;
    let absorptionRateAtT: number;

    if (isOutsideCoverage) {
      // Outside verified event coverage: carry forward the earliest verified snapshot cleanly
      // instead of fabricating a survivorship-biased drop to 0%.
      openPrsAtT = lastValidOpenPrs;
      openIssuesAtT = lastValidOpenIssues;
      staleOpenAtT = lastValidStaleOpen;
      absorptionRateAtT = lastValidAbsorptionRate;
    } else {
      // Exact backward replay identity anchored to openNow:
      // openAt(t) = openNow - createdIn(t, now]_stillOpen + created<=t_closedIn(t, now]
      let prDelta = 0;
      let issueDelta = 0;
      let staleDelta = 0;

      for (const e of events) {
        if (e.createdAt > t && e.closedAt === null) {
          if (e.isPr) prDelta -= 1;
          else issueDelta -= 1;
        } else if (e.createdAt <= t && e.closedAt !== null && e.closedAt > t) {
          if (e.isPr) prDelta += 1;
          else issueDelta += 1;
        }

        // Exact stale (+60d) replay delta relative to `now`
        const wasStaleAtNow =
          e.closedAt === null && now - e.updatedAt >= SIXTY_DAYS_MS;
        const wasOpenAtT = e.createdAt <= t && (e.closedAt === null || e.closedAt > t);
        const wasStaleAtT =
          wasOpenAtT &&
          t - e.createdAt >= SIXTY_DAYS_MS &&
          (e.updatedAt <= t - SIXTY_DAYS_MS || e.updatedAt > t);

        if (wasStaleAtT && !wasStaleAtNow) staleDelta += 1;
        else if (!wasStaleAtT && wasStaleAtNow) staleDelta -= 1;
      }

      openPrsAtT = Math.max(0, metrics.openPrs + prDelta);
      openIssuesAtT = Math.max(0, metrics.openIssues + issueDelta);

      const ageAtTDays = (t - repoCreatedMs) / DAY_MS;
      const totalOpenAtT = openPrsAtT + openIssuesAtT;
      staleOpenAtT =
        ageAtTDays < 60
          ? 0
          : clamp(metrics.staleOpen60d + staleDelta, 0, totalOpenAtT);

      // Unbiased rolling absorption window: restrict BOTH numerator & denominator
      // strictly to the verified overlap `[Math.max(repoCreatedMs, reliableSinceMs, t - 30d), t]`
      const effectiveWindowStart = Math.max(
        repoCreatedMs,
        reliableSinceMs,
        t - THIRTY_DAYS_MS
      );
      const effectiveWindowMs = Math.max(0, t - effectiveWindowStart);

      const rawCreated = events.filter(
        (e) => e.createdAt > effectiveWindowStart && e.createdAt <= t
      ).length;
      const rawClosed = events.filter(
        (e) =>
          e.closedAt !== null &&
          e.closedAt > effectiveWindowStart &&
          e.closedAt <= t
      ).length;

      // Shrink small-sliver / low-volume windows smoothly toward the verified baseline
      // so narrow boundary slices near `reliableSinceMs` never produce artificial cliffs.
      const observedVolume = rawCreated + rawClosed;
      if (observedVolume === 0 || effectiveWindowMs < HOUR_MS) {
        absorptionRateAtT = lastValidAbsorptionRate;
      } else {
        const scaledCreated = Math.max(1, rawCreated * createdScale);
        const scaledClosed = rawClosed * closedScale;
        const rawRate = (scaledClosed / scaledCreated) * 100;

        const targetWindowMs = Math.min(7 * DAY_MS, Math.max(DAY_MS, spanMs * 0.35));
        const durationConfidence = clamp(effectiveWindowMs / targetWindowMs, 0, 1);
        const volumeConfidence = clamp(observedVolume / 10, 0, 1);
        const confidence = durationConfidence * volumeConfidence;

        absorptionRateAtT =
          rawRate * confidence + lastValidAbsorptionRate * (1 - confidence);
      }

      lastValidOpenPrs = openPrsAtT;
      lastValidOpenIssues = openIssuesAtT;
      lastValidStaleOpen = staleOpenAtT;
      lastValidAbsorptionRate = absorptionRateAtT;
    }

    const lifeProgress = clamp((t - repoCreatedMs) / repoSpanMs, 0, 1);
    const starsAtT =
      range === 'all' && spanMs > 45 * DAY_MS
        ? Math.max(1, Math.round(metadata.stars * Math.pow(Math.max(0.05, lifeProgress), 1.1)))
        : metadata.stars;

    const healthAtT = calculateHealthScore({
      stars: starsAtT,
      openPrs: openPrsAtT,
      openIssues: openIssuesAtT,
      created30d: 100,
      closed30d: Math.round(absorptionRateAtT),
      staleOpen60d: staleOpenAtT,
      absorptionRateOverride: absorptionRateAtT,
    });

    points[index] = {
      timestamp: t,
      pointKey: `p-${index}-${t}`,
      label: formatAdaptivePointLabel(t, spanMs),
      fullDateLabel: formatFullDateLabel(t, spanMs),
      globalScore: healthAtT.globalScore,
      scoreAbsorcion: healthAtT.pillars.scoreAbsorcion,
      scorePRs: healthAtT.pillars.scorePRs,
      scoreIssues: healthAtT.pillars.scoreIssues,
      scoreEquilibrio: healthAtT.pillars.scoreEquilibrio,
      scoreFrescura: healthAtT.pillars.scoreFrescura,
      openPrs: openPrsAtT,
      openIssues: openIssuesAtT,
      createdInBucket: rawBucketCreated,
      closedInBucket: rawBucketClosed,
      staleOpen60d: staleOpenAtT,
      absorptionRate: healthAtT.derived.absorptionRate30d,
      prIssueRatio: healthAtT.derived.prIssueRatio,
      weightedPressure1k: healthAtT.derived.weightedPressure1k,
      isOutsideCoverage,
    };
  }

  return disambiguatePointLabels(points, spanMs);
}

/**
 * Reconstructs 100% full-coverage timeline directly from GitHub GraphQL aggregated
 * date-range buckets (`created`, `closed`, `prsCreated`, `prsClosed`), even for mega-repos
 * with 10,000+ monthly tickets. Uses exact backwards PR/Issue conservation anchored to `now`.
 */
export function buildTimelineFromAggregatedBuckets(params: {
  metadata: RepoMetadata;
  metrics: RepoActivityMetrics;
  bundle: AggregatedHistoryBundle;
  now?: number;
}): HealthHistoryPoint[] {
  const { metadata, metrics, bundle } = params;
  const buckets = bundle.buckets;
  if (buckets.length === 0) return [];

  const now = params.now ?? buckets[buckets.length - 1].endMs;
  const repoCreatedMs = Number.isFinite(new Date(metadata.createdAt).getTime())
    ? new Date(metadata.createdAt).getTime()
    : now - 365 * DAY_MS;
  const repoSpanMs = Math.max(HOUR_MS, now - repoCreatedMs);
  const spanMs = Math.max(HOUR_MS, buckets[buckets.length - 1].endMs - buckets[0].startMs);

  // Conservation law walking backwards from exact `now` open counts:
  // open(start_i) = open(end_i) - created_i + closed_i
  const openPrsAtEnd: number[] = new Array(buckets.length);
  const openIssuesAtEnd: number[] = new Array(buckets.length);

  let runningPrs = metrics.openPrs;
  let runningIssues = metrics.openIssues;

  for (let i = buckets.length - 1; i >= 0; i -= 1) {
    openPrsAtEnd[i] = runningPrs;
    openIssuesAtEnd[i] = runningIssues;

    const b = buckets[i];
    const issuesCreated = Math.max(0, b.created - b.prsCreated);
    const issuesClosed = Math.max(0, b.closed - b.prsClosed);

    runningPrs = Math.max(0, runningPrs - b.prsCreated + b.prsClosed);
    runningIssues = Math.max(0, runningIssues - issuesCreated + issuesClosed);
  }

  const exactNowHealth = calculateHealthScore({
    stars: metadata.stars,
    openPrs: metrics.openPrs,
    openIssues: metrics.openIssues,
    created30d: metrics.created30d,
    closed30d: metrics.closed30d,
    staleOpen60d: metrics.staleOpen60d,
  });

  const baselineAbsorption = exactNowHealth.derived.absorptionRate30d;
  const currentStaleRatio =
    metrics.staleOpen60d / Math.max(1, metrics.openPrs + metrics.openIssues);
  const repoAgeNowDays = Math.max(1, (now - repoCreatedMs) / DAY_MS);

  const shouldScaleStars =
    (bundle.scaleStarsByAge ?? bundle.range === 'all') && spanMs > 45 * DAY_MS;

  const builtPoints: HealthHistoryPoint[] = buckets.map((b, i) => {
    const isFinal = i === buckets.length - 1;
    const t = b.endMs;

    if (isFinal) {
      return {
        timestamp: t,
        pointKey: `g-${i}-${t}`,
        label: spanMs > 2 * DAY_MS ? tr('Hoy') : tr('Ahora'),
        fullDateLabel: formatFullDateLabel(t, spanMs),
        globalScore: exactNowHealth.globalScore,
        scoreAbsorcion: exactNowHealth.pillars.scoreAbsorcion,
        scorePRs: exactNowHealth.pillars.scorePRs,
        scoreIssues: exactNowHealth.pillars.scoreIssues,
        scoreEquilibrio: exactNowHealth.pillars.scoreEquilibrio,
        scoreFrescura: exactNowHealth.pillars.scoreFrescura,
        openPrs: metrics.openPrs,
        openIssues: metrics.openIssues,
        createdInBucket: b.created,
        closedInBucket: b.closed,
        staleOpen60d: metrics.staleOpen60d,
        absorptionRate: exactNowHealth.derived.absorptionRate30d,
        prIssueRatio: exactNowHealth.derived.prIssueRatio,
        weightedPressure1k: exactNowHealth.derived.weightedPressure1k,
        isOutsideCoverage: false,
      };
    }

    // Rolling absorption over trailing buckets smoothly blended toward 30d baseline by real window
    // coverage so the final "Hoy" anchor never produces an artificial step discontinuity.
    const lookbackStart = Math.max(0, i - 2);
    let winCreated = 0;
    let winClosed = 0;
    for (let j = lookbackStart; j <= i; j += 1) {
      winCreated += buckets[j].created;
      winClosed += buckets[j].closed;
    }

    const winDurationMs = Math.max(HOUR_MS, b.endMs - buckets[lookbackStart].startMs);
    const rawRate =
      winCreated > 0
        ? (winClosed / winCreated) * 100
        : winClosed > 0
          ? 100
          : baselineAbsorption;

    const volConfidence = clamp((winCreated + winClosed) / 10, 0, 1);
    const durationWeight =
      bundle.range === 'all' && spanMs > 45 * DAY_MS
        ? 1
        : clamp(winDurationMs / THIRTY_DAYS_MS, 0.2, 0.78);
    // Gentle progress pull near the final bucket so the curve transitions smoothly into exact 30d "Hoy"
    const distanceFromEnd = buckets.length - 1 - i;
    const endSmoothing =
      bundle.range !== 'all' && distanceFromEnd === 1 ? 0.65 : 1;
    const weight = durationWeight * volConfidence * endSmoothing;

    const absorptionAtT = rawRate * weight + baselineAbsorption * (1 - weight);

    const openPrsAtT = openPrsAtEnd[i];
    const openIssuesAtT = openIssuesAtEnd[i];
    const totalOpenAtT = openPrsAtT + openIssuesAtT;

    const ageAtTDays = (t - repoCreatedMs) / DAY_MS;
    let staleOpenAtT = 0;
    if (ageAtTDays >= 60 && metrics.staleOpen60d > 0) {
      if (spanMs <= 45 * DAY_MS) {
        // Short window (<=45d): keep absolute stale count anchored to observed `staleOpen60d`
        // rather than multiplying by `totalOpenAtT` (avoids self-cancelling Frescura line)
        staleOpenAtT = clamp(metrics.staleOpen60d, 0, totalOpenAtT);
      } else {
        const maturityOver60 =
          repoAgeNowDays > 60
            ? clamp((ageAtTDays - 60) / Math.max(1, repoAgeNowDays - 60), 0.1, 1)
            : 1;
        staleOpenAtT = clamp(
          Math.round(totalOpenAtT * currentStaleRatio * maturityOver60),
          0,
          totalOpenAtT
        );
      }
    }

    const lifeProgress = clamp((t - repoCreatedMs) / repoSpanMs, 0, 1);
    const starsAtT = shouldScaleStars
      ? Math.max(1, Math.round(metadata.stars * Math.pow(Math.max(0.05, lifeProgress), 1.1)))
      : metadata.stars;

    const healthAtT = calculateHealthScore({
      stars: starsAtT,
      openPrs: openPrsAtT,
      openIssues: openIssuesAtT,
      created30d: 100,
      closed30d: Math.round(absorptionAtT),
      staleOpen60d: staleOpenAtT,
      absorptionRateOverride: absorptionAtT,
    });

    return {
      timestamp: t,
      pointKey: `g-${i}-${t}`,
      label: formatAdaptivePointLabel(t, spanMs),
      fullDateLabel: formatFullDateLabel(t, spanMs),
      globalScore: healthAtT.globalScore,
      scoreAbsorcion: healthAtT.pillars.scoreAbsorcion,
      scorePRs: healthAtT.pillars.scorePRs,
      scoreIssues: healthAtT.pillars.scoreIssues,
      scoreEquilibrio: healthAtT.pillars.scoreEquilibrio,
      scoreFrescura: healthAtT.pillars.scoreFrescura,
      openPrs: openPrsAtT,
      openIssues: openIssuesAtT,
      createdInBucket: b.created,
      closedInBucket: b.closed,
      staleOpen60d: staleOpenAtT,
      absorptionRate: healthAtT.derived.absorptionRate30d,
      prIssueRatio: healthAtT.derived.prIssueRatio,
      weightedPressure1k: healthAtT.derived.weightedPressure1k,
      isOutsideCoverage: false,
    };
  });

  return disambiguatePointLabels(builtPoints, spanMs);
}
