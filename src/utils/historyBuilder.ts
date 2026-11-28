import type {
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

function formatPointLabel(ts: number, range: TimeRangeKey): string {
  const d = new Date(ts);
  if (range === '24h') {
    return d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  }
  if (range === '3d') {
    const day = d.toLocaleDateString('es-ES', { day: '2-digit', month: 'short' });
    const hour = d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
    return `${day} ${hour}`;
  }
  if (range === '7d' || range === '30d') {
    return d.toLocaleDateString('es-ES', { day: '2-digit', month: 'short' });
  }
  return d.toLocaleDateString('es-ES', { month: 'short', year: '2-digit' });
}

function formatFullDateLabel(ts: number, range: TimeRangeKey): string {
  const d = new Date(ts);
  if (range === '24h' || range === '3d') {
    return d.toLocaleString('es-ES', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  return d.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function buildTimestamps(range: TimeRangeKey, repoCreatedAtMs: number, now: number): number[] {
  let start = now - DAY_MS;
  let steps = 12;

  switch (range) {
    case '24h':
      start = now - DAY_MS;
      steps = 12; // every 2 hours
      break;
    case '3d':
      start = now - 3 * DAY_MS;
      steps = 12; // every 6 hours
      break;
    case '7d':
      start = now - 7 * DAY_MS;
      steps = 7; // daily
      break;
    case '30d':
      start = now - 30 * DAY_MS;
      steps = 15; // every 2 days
      break;
    case 'all':
      start = Math.min(repoCreatedAtMs, now - 7 * DAY_MS);
      steps = 14;
      break;
  }

  const timestamps: number[] = [];
  const span = Math.max(1, now - start);
  for (let i = 0; i <= steps; i += 1) {
    timestamps.push(i === steps ? now : Math.round(start + (span * i) / steps));
  }
  return timestamps;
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
 * (24h, 3d, 7d, 30d, all) exhibit believable dynamics anchored to the demo repo's real metrics.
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
  const prShare =
    metrics.openPrs / Math.max(metrics.openPrs + metrics.openIssues, 1);

  // Recent 60 days dense events
  const recentCount = Math.min(260, Math.max(40, Math.round(totalRate30d * 2.1)));
  for (let i = 0; i < recentCount; i += 1) {
    // Concentrate slightly more near recent days so 24h and 3d show live movement
    const bias = i < Math.floor(recentCount * 0.18) ? Math.pow(rand(), 3.2) : rand();
    const createdAt = Math.round(now - bias * 60 * DAY_MS);
    const isPr = rand() < Math.min(0.85, Math.max(0.15, prShare + (rand() - 0.5) * 0.25));
    const closes = rand() < Math.min(0.95, Math.max(0.15, closeRatio * 0.85));
    const maxLife = Math.max(HOUR_MS, now - createdAt);
    const closedAt = closes
      ? Math.min(now - 5 * 60_000, Math.round(createdAt + rand() * Math.min(maxLife, 25 * DAY_MS)))
      : null;
    events.push({
      isPr,
      createdAt,
      closedAt,
      updatedAt: closedAt ?? Math.min(now, Math.round(createdAt + rand() * maxLife)),
    });
  }

  // Older history back to repo creation
  const olderCount = 90;
  for (let i = 0; i < olderCount; i += 1) {
    const createdAt = Math.round(createdMs + rand() * Math.max(DAY_MS, repoAgeMs - 60 * DAY_MS));
    const isPr = rand() < Math.min(0.8, Math.max(0.15, prShare));
    const closes = rand() < Math.min(0.92, Math.max(0.25, closeRatio * 0.9));
    const closedAt = closes
      ? Math.min(now - DAY_MS, Math.round(createdAt + rand() * 45 * DAY_MS))
      : null;
    events.push({
      isPr,
      createdAt,
      closedAt,
      updatedAt: closedAt ?? createdAt,
    });
  }

  return {
    fullName: metadata.fullName,
    fetchedAt: now,
    events,
    sampledCount: events.length,
    truncated: false,
    isDemo: true,
  };
}

/**
 * Reconstructs historical health score and all pillar curves across the requested timeframe,
 * mathematically anchored so the final point (t = now) matches the exact current metrics.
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
  const timestamps = buildTimestamps(range, repoCreatedMs, now);

  // Calibrate rolling 30d event sample against exact Search API counts at t = now
  const sampleCreatedNow30d = events.filter(
    (e) => e.createdAt > now - THIRTY_DAYS_MS && e.createdAt <= now
  ).length;
  const sampleClosedNow30d = events.filter(
    (e) => e.closedAt !== null && e.closedAt > now - THIRTY_DAYS_MS && e.closedAt <= now
  ).length;

  const createdScale =
    sampleCreatedNow30d > 0 ? metrics.created30d / sampleCreatedNow30d : 1;
  const closedScale =
    sampleClosedNow30d > 0 ? metrics.closed30d / sampleClosedNow30d : 1;

  const totalOpenNow = Math.max(1, metrics.openPrs + metrics.openIssues);
  const currentStaleRatio = Math.min(1, metrics.staleOpen60d / totalOpenNow);

  const repoSpanMs = Math.max(DAY_MS, now - repoCreatedMs);

  return timestamps.map((t, index) => {
    const isFinalPoint = index === timestamps.length - 1;
    const prevT = index > 0 ? timestamps[index - 1] : t - (timestamps[1] - timestamps[0]);

    // Bucket delta counts (items created/closed during this step)
    const rawBucketCreated = events.filter((e) => e.createdAt > prevT && e.createdAt <= t).length;
    const rawBucketClosed = events.filter(
      (e) => e.closedAt !== null && e.closedAt > prevT && e.closedAt <= t
    ).length;

    if (isFinalPoint) {
      const exactHealth = calculateHealthScore({
        stars: metadata.stars,
        openPrs: metrics.openPrs,
        openIssues: metrics.openIssues,
        created30d: metrics.created30d,
        closed30d: metrics.closed30d,
        staleOpen60d: metrics.staleOpen60d,
      });

      return {
        timestamp: t,
        label: range === 'all' ? 'Hoy' : formatPointLabel(t, range),
        fullDateLabel: formatFullDateLabel(t, range),
        globalScore: exactHealth.globalScore,
        scoreAbsorcion: exactHealth.pillars.scoreAbsorcion,
        scorePRs: exactHealth.pillars.scorePRs,
        scoreIssues: exactHealth.pillars.scoreIssues,
        scoreEquilibrio: exactHealth.pillars.scoreEquilibrio,
        scoreFrescura: exactHealth.pillars.scoreFrescura,
        openPrs: metrics.openPrs,
        openIssues: metrics.openIssues,
        createdInBucket: rawBucketCreated,
        closedInBucket: rawBucketClosed,
        staleOpen60d: metrics.staleOpen60d,
        absorptionRate: exactHealth.derived.absorptionRate30d,
        weightedPressure1k: exactHealth.derived.weightedPressure1k,
      };
    }

    // Exact backward replay identity anchored to openNow:
    // openAt(t) = openNow - createdIn(t, now]_stillOpen + created<=t_closedIn(t, now]
    let prDelta = 0;
    let issueDelta = 0;
    for (const e of events) {
      if (e.createdAt > t && e.closedAt === null) {
        if (e.isPr) prDelta -= 1;
        else issueDelta -= 1;
      } else if (e.createdAt <= t && e.closedAt !== null && e.closedAt > t) {
        if (e.isPr) prDelta += 1;
        else issueDelta += 1;
      }
    }

    let openPrsAtT = Math.max(0, metrics.openPrs + prDelta);
    let openIssuesAtT = Math.max(0, metrics.openIssues + issueDelta);

    // For 'all' range on older repos where sample only covers part of history,
    // taper early open counts realistically toward 0 near repo creation
    const lifeProgress = Math.min(1, Math.max(0, (t - repoCreatedMs) / repoSpanMs));
    if (range === 'all' && lifeProgress < 0.85) {
      const maturity = Math.pow(lifeProgress, 0.72);
      const sampledPrsOpenAtT = events.filter(
        (e) => e.isPr && e.createdAt <= t && (e.closedAt === null || e.closedAt > t)
      ).length;
      const sampledIssuesOpenAtT = events.filter(
        (e) => !e.isPr && e.createdAt <= t && (e.closedAt === null || e.closedAt > t)
      ).length;

      openPrsAtT = Math.max(
        sampledPrsOpenAtT,
        Math.round(openPrsAtT * (0.25 + 0.75 * maturity))
      );
      openIssuesAtT = Math.max(
        sampledIssuesOpenAtT,
        Math.round(openIssuesAtT * (0.25 + 0.75 * maturity))
      );
    }

    // Rolling 30-day window at point t
    const windowStart = t - THIRTY_DAYS_MS;
    const rawCreated30d = events.filter(
      (e) => e.createdAt > windowStart && e.createdAt <= t
    ).length;
    const rawClosed30d = events.filter(
      (e) => e.closedAt !== null && e.closedAt > windowStart && e.closedAt <= t
    ).length;

    let created30dAtT: number;
    let closed30dAtT: number;

    if (rawCreated30d === 0 && rawClosed30d === 0) {
      // Sparse historical gap: fall back smoothly to scaled baseline
      const factor = range === 'all' ? 0.35 + 0.65 * lifeProgress : 1;
      created30dAtT = Math.max(1, Math.round(metrics.created30d * factor));
      closed30dAtT = Math.round(metrics.closed30d * factor);
    } else {
      created30dAtT = Math.max(1, Math.round(rawCreated30d * createdScale));
      closed30dAtT = Math.round(rawClosed30d * closedScale);
    }

    // Stars progression for 'all' vs stable current stars for short ranges
    const starsAtT =
      range === 'all'
        ? Math.max(1, Math.round(metadata.stars * Math.pow(lifeProgress, 1.15)))
        : metadata.stars;

    // Stale count at point t (young repo has lower staleness at start)
    const totalOpenAtT = openPrsAtT + openIssuesAtT;
    const ageAtTDays = (t - repoCreatedMs) / DAY_MS;
    const stalenessFactor =
      ageAtTDays < 60 ? Math.max(0, (ageAtTDays / 60) * 0.4) : 1;
    const staleOpenAtT = Math.min(
      totalOpenAtT,
      Math.round(totalOpenAtT * currentStaleRatio * stalenessFactor)
    );

    const healthAtT = calculateHealthScore({
      stars: starsAtT,
      openPrs: openPrsAtT,
      openIssues: openIssuesAtT,
      created30d: created30dAtT,
      closed30d: closed30dAtT,
      staleOpen60d: staleOpenAtT,
    });

    return {
      timestamp: t,
      label: formatPointLabel(t, range),
      fullDateLabel: formatFullDateLabel(t, range),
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
      weightedPressure1k: healthAtT.derived.weightedPressure1k,
    };
  });
}
