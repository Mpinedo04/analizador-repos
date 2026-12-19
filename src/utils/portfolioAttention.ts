import { tr, locale } from '../i18n';
import type {
  AttentionTimelinePoint,
  DeveloperRangeKey,
  MotionFramePoint,
  MotionRangeKey,
  PortfolioAttentionTimeline,
  PortfolioDevelopersBundle,
  PortfolioMotionBundle,
  RepoAnalysis,
  RepoContributorWindowData,
  RepoMotionTrajectory,
} from '../types/github';

export type AttentionQuadrant =
  | 'foco_sano'
  | 'foco_saturado'
  | 'piloto_automatico'
  | 'abandonado';

export interface RepoAttentionEntry {
  fullName: string;
  shortName: string;
  color: string;
  score: number;
  closed30d: number;
  created30d: number;
  mergedPrs30d: number;
  openTotal: number;
  stalePct: number;
  stars: number;
  daysSincePush: number;
  attentionSharePct: number;
  demandSharePct: number;
  /** Positive means team gives MORE share than incoming demand; negative means under-served */
  attentionGapPct: number;
  quadrant: AttentionQuadrant;
  quadrantLabel: string;
  analysis: RepoAnalysis;
}

export interface SharedDeveloperEntry {
  login: string;
  avatarUrl?: string;
  totalCommits: number;
  repos: Array<{
    fullName: string;
    shortName: string;
    commits: number;
    percentage: number;
    color: string;
  }>;
}

export interface PortfolioAttentionSummary {
  entries: RepoAttentionEntry[];
  totalClosed30d: number;
  totalCreated30d: number;
  medianActivity: number;
  /** Single unified X threshold used by BOTH the quadrant background dividers AND bubble classification */
  attentionThreshold: number;
  topRepo: RepoAttentionEntry | null;
  abandonedCount: number;
  verdictTitle: string;
  verdictDescription: string;
  verdictTone: 'emerald' | 'amber' | 'rose' | 'indigo';
  sharedDevelopers: SharedDeveloperEntry[];
}

export const PORTFOLIO_COLORS = [
  '#818cf8', // indigo
  '#10b981', // emerald
  '#f59e0b', // amber
  '#38bdf8', // sky
  '#f43f5e', // rose
  '#c084fc', // purple
  '#2dd4bf', // teal
  '#fb923c', // orange
];

export const QUADRANT_LABELS: Record<AttentionQuadrant, string> = {
  get foco_sano() { return tr('Foco sano'); },
  get foco_saturado() { return tr('Foco saturado'); },
  get piloto_automatico() { return tr('Piloto automático'); },
  get abandonado() { return tr('Desatendido'); },
};

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

export function computePortfolioAttention(
  analyses: RepoAnalysis[],
  now = Date.now()
): PortfolioAttentionSummary {
  const valid = analyses.filter(
    (a) => a.loadingPhase === 'complete' && a.metadata && a.metrics && a.health
  );

  if (valid.length === 0) {
    return {
      entries: [],
      totalClosed30d: 0,
      totalCreated30d: 0,
      medianActivity: 0,
      attentionThreshold: 1,
      topRepo: null,
      abandonedCount: 0,
      verdictTitle: tr('Sin repositorios analizados'),
      verdictDescription: tr('Analiza al menos 2 repositorios para visualizar el reparto de atención.'),
      verdictTone: 'indigo',
      sharedDevelopers: [],
    };
  }

  // Sort by closed30d descending so the primary focus repo gets the lead indigo color
  const sortedByAttention = [...valid].sort(
    (a, b) => (b.metrics?.closed30d ?? 0) - (a.metrics?.closed30d ?? 0)
  );

  const totalClosed30d = sortedByAttention.reduce(
    (acc, a) => acc + (a.metrics?.closed30d ?? 0),
    0
  );
  const totalCreated30d = sortedByAttention.reduce(
    (acc, a) => acc + (a.metrics?.created30d ?? 0),
    0
  );

  const closedValues = sortedByAttention
    .map((a) => a.metrics?.closed30d ?? 0)
    .sort((a, b) => a - b);
  const mid = Math.floor(closedValues.length / 2);
  const medianActivity =
    closedValues.length % 2 === 0
      ? (closedValues[mid - 1] + closedValues[mid]) / 2
      : closedValues[mid];

  const maxClosed = closedValues[closedValues.length - 1] ?? 0;
  const meanClosed = totalClosed30d / sortedByAttention.length;

  // Single unified X boundary shared between quadrant background zones and bubble colors:
  // max(mean, 35% of leader) keeps the left/right zones balanced even on 20+ repo orgs.
  const attentionThreshold =
    maxClosed <= 0
      ? 1
      : Math.max(
          1,
          Math.min(
            Math.round(maxClosed * 0.85),
            Math.round(Math.max(meanClosed, maxClosed * 0.35))
          )
        );

  const entries: RepoAttentionEntry[] = sortedByAttention.map((item, idx) => {
    const meta = item.metadata!;
    const met = item.metrics!;
    const health = item.health!;

    const attentionSharePct =
      totalClosed30d > 0 ? round1((met.closed30d / totalClosed30d) * 100) : 0;
    const demandSharePct =
      totalCreated30d > 0 ? round1((met.created30d / totalCreated30d) * 100) : 0;
    const attentionGapPct = round1(attentionSharePct - demandSharePct);

    const pushedMs = new Date(meta.pushedAt).getTime();
    const daysSincePush = Number.isFinite(pushedMs)
      ? Math.max(0, Math.floor((now - pushedMs) / (24 * 60 * 60 * 1000)))
      : 0;

    // Strictly geometric classification matching (X >= attentionThreshold, Y >= 70)
    const isHighAttention = met.closed30d >= attentionThreshold;
    const isHealthy = health.globalScore >= 70;

    let quadrant: AttentionQuadrant;
    if (isHighAttention && isHealthy) {
      quadrant = 'foco_sano';
    } else if (isHighAttention && !isHealthy) {
      quadrant = 'foco_saturado';
    } else if (!isHighAttention && isHealthy) {
      quadrant = 'piloto_automatico';
    } else {
      quadrant = 'abandonado';
    }

    return {
      fullName: meta.fullName,
      shortName: meta.name,
      color: PORTFOLIO_COLORS[idx % PORTFOLIO_COLORS.length],
      score: health.globalScore,
      closed30d: met.closed30d,
      created30d: met.created30d,
      mergedPrs30d: met.mergedPrs30d ?? 0,
      openTotal: met.openPrs + met.openIssues,
      stalePct: health.derived.stalePercentage,
      stars: meta.stars,
      daysSincePush,
      attentionSharePct,
      demandSharePct,
      attentionGapPct,
      quadrant,
      quadrantLabel: QUADRANT_LABELS[quadrant],
      analysis: item,
    };
  });

  const topRepo = entries[0] ?? null;
  const abandonedEntries = entries.filter((e) => e.quadrant === 'abandonado');
  const abandonedCount = abandonedEntries.length;
  const saturatedEntries = entries.filter((e) => e.quadrant === 'foco_saturado');
  const saturatedCount = saturatedEntries.length;
  const healthyCount = entries.filter(
    (e) => e.quadrant === 'foco_sano' || e.quadrant === 'piloto_automatico'
  ).length;
  const avgScore =
    entries.reduce((acc, e) => acc + e.score, 0) / Math.max(1, entries.length);

  let verdictTitle = tr('Atención equilibrada en el ecosistema');
  let verdictDescription =
    tr('El equipo reparte los cierres entre varios repositorios manteniendo buena salud general.');
  let verdictTone: 'emerald' | 'amber' | 'rose' | 'indigo' = 'emerald';

  if (totalClosed30d === 0) {
    verdictTitle = tr('Sin cierres registrados en los últimos 30 días');
    verdictDescription =
      totalCreated30d > 0
        ? tr('Entraron {0} tickets en el último mes sin cierres registrados en los repositorios visibles.', totalCreated30d)
        : tr('Ninguno de los repositorios visibles registró actividad de cierres en los últimos 30 días.');
    verdictTone = totalCreated30d > 0 || abandonedCount > 0 ? 'rose' : 'amber';
  } else if (topRepo && topRepo.attentionSharePct >= 65 && entries.length >= 2) {
    verdictTitle = tr('Foco concentrado en {0} ({1}%)', topRepo.shortName, topRepo.attentionSharePct.toFixed(0));
    verdictDescription =
      abandonedCount > 0
        ? tr('Un solo repositorio absorbe casi toda la capacidad mensual mientras {0} {1} desatendidos o estancados.', abandonedCount, abandonedCount === 1 ? tr('repo queda') : tr('repos quedan'))
        : saturatedCount > 0
          ? tr('La gran mayoría de los cierres van a {0}, pero {1} {2} congestionados (<70).', topRepo.shortName, saturatedCount, saturatedCount === 1 ? tr('repo sigue') : tr('repos siguen'))
          : tr('La gran mayoría de los cierres del último mes van a {0}; el resto se mantiene en piloto automático.', topRepo.shortName);
    verdictTone = abandonedCount > 0 || saturatedCount > 0 ? 'amber' : 'indigo';
  } else if (abandonedCount >= Math.ceil(entries.length / 2)) {
    verdictTitle = tr('{0} de {1} repos con baja atención y salud débil', abandonedCount, entries.length);
    verdictDescription =
      tr('Buena parte de la familia acumula deuda o poca actividad reciente frente a la demanda.');
    verdictTone = 'rose';
  } else if (abandonedCount > 0) {
    verdictTitle = tr('Foco principal en {0}, con {1} {2}', topRepo?.shortName ?? '—', abandonedCount, abandonedCount === 1 ? tr('repo rezagado') : tr('repos rezagados'));
    verdictDescription = tr('Revisa {0}: reciben poca atención mensual y su nota está por debajo de 70.', abandonedEntries.map((e) => e.shortName).slice(0, 2).join(', '));
    verdictTone = 'amber';
  } else if (saturatedCount > 0 && healthyCount === 0) {
    verdictTitle = tr('Equipo repartido, pero bajo saturación');
    verdictDescription = tr('Los cierres se reparten entre {0} repositorios, pero todos siguen por debajo de 70 en salud.', entries.length);
    verdictTone = avgScore < 40 ? 'rose' : 'amber';
  } else if (saturatedCount > 0) {
    verdictTitle = tr('Atención repartida con {0} {1}', saturatedCount, saturatedCount === 1 ? tr('foco congestionado') : tr('focos congestionados'));
    verdictDescription = tr('{0} absorbe esfuerzo mensual pero mantiene una salud inferior a 70.', saturatedEntries.map((e) => e.shortName).slice(0, 2).join(', '));
    verdictTone = 'amber';
  }

  // Cross-repo developer overlap from already-fetched Bus Factor commits (0 extra API calls!)
  const devMap = new Map<string, SharedDeveloperEntry>();
  for (const entry of entries) {
    const contributors = entry.analysis.metrics?.busFactor.topContributors ?? [];
    for (const c of contributors) {
      const key = c.login.toLowerCase();
      const existing = devMap.get(key);
      const repoSlice = {
        fullName: entry.fullName,
        shortName: entry.shortName,
        commits: c.commits,
        percentage: c.percentage,
        color: entry.color,
      };
      if (!existing) {
        devMap.set(key, {
          login: c.login,
          avatarUrl: c.avatarUrl,
          totalCommits: c.commits,
          repos: [repoSlice],
        });
      } else {
        existing.totalCommits += c.commits;
        existing.avatarUrl = existing.avatarUrl ?? c.avatarUrl;
        existing.repos.push(repoSlice);
      }
    }
  }

  const sharedDevelopers = Array.from(devMap.values())
    .sort((a, b) => {
      if (b.repos.length !== a.repos.length) return b.repos.length - a.repos.length;
      return b.totalCommits - a.totalCommits;
    })
    .slice(0, 8);

  return {
    entries,
    totalClosed30d,
    totalCreated30d,
    medianActivity,
    attentionThreshold,
    topRepo,
    abandonedCount,
    verdictTitle,
    verdictDescription,
    verdictTone,
    sharedDevelopers,
  };
}

/**
 * Generates a realistic 6-week migration stream for Demo Mode showing how developer attention
 * shifted across the selected demo repos over the past 6 weeks.
 */
export function buildDemoAttentionTimeline(
  entries: RepoAttentionEntry[],
  now = Date.now()
): PortfolioAttentionTimeline {
  const top = entries.slice(0, 6);
  const repos = top.map((e) => e.shortName);
  const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

  const points: AttentionTimelinePoint[] = [];
  for (let w = 5; w >= 0; w -= 1) {
    const endMs = now - w * WEEK_MS;
    const startMs = endMs - WEEK_MS;
    const progress = (5 - w) / 5; // 0 (6 weeks ago) -> 1 (this week)

    const counts: Record<string, number> = {};
    let totalClosed = 0;

    top.forEach((entry, idx) => {
      const weeklyBase = Math.max(1, entry.closed30d / 4.3);
      // Top repo gradually pulls more focus over the 6 weeks while lower-activity repos taper down
      const shift =
        idx === 0
          ? 0.55 + 0.75 * progress
          : idx === 1
            ? 1.25 - 0.35 * progress
            : Math.max(0.25, 1.35 - 0.75 * progress);
      const val = Math.max(0, Math.round(weeklyBase * shift));
      counts[entry.shortName] = val;
      totalClosed += val;
    });

    const shares: Record<string, number> = {};
    top.forEach((entry) => {
      shares[entry.shortName] =
        totalClosed > 0 ? round1((counts[entry.shortName] / totalClosed) * 100) : 0;
    });

    const fmt = (ms: number) =>
      new Date(ms).toLocaleDateString(locale, { day: '2-digit', month: 'short' });

    points.push({
      startMs,
      endMs,
      label: w === 0 ? tr('Esta sem.') : fmt(endMs),
      fullRange: `${fmt(startMs)} – ${fmt(endMs)}`,
      totalClosed,
      counts,
      shares,
    });
  }

  return {
    repos,
    points,
    graphqlCost: 0,
    isDemo: true,
  };
}

export function classifyAttentionQuadrant(
  closed: number,
  score: number,
  threshold: number
): AttentionQuadrant {
  const isHigh = closed >= threshold;
  const isHealthy = score >= 70;
  if (isHigh && isHealthy) return 'foco_sano';
  if (isHigh && !isHealthy) return 'foco_saturado';
  if (!isHigh && isHealthy) return 'piloto_automatico';
  return 'abandonado';
}

export function computeDynamicMotionThreshold(values: number[]): number {
  if (values.length === 0) return 1;
  const maxVal = Math.max(...values, 0);
  if (maxVal <= 0) return 1;
  const meanVal = values.reduce((acc, v) => acc + v, 0) / values.length;
  return Math.max(
    1,
    Math.min(
      Math.round(maxVal * 0.85),
      Math.round(Math.max(meanVal, maxVal * 0.35))
    )
  );
}

/**
 * Converts a trajectory frame's bucket closure count into an equivalent 30-day pace
 * so 7d, 30d, 90d, and all-time animations share the same intuitive scale as the static 30d view.
 */
export function getMotionFrameX(frame: MotionFramePoint): number {
  if (frame.bucketDays && frame.bucketDays > 0) {
    return (frame.closedInBucket * 30) / frame.bucketDays;
  }
  return frame.closedInBucket;
}

/**
 * Generates realistic 6-frame 2D trajectories for Demo Mode so users can immediately
 * watch bubbles glide across quadrants (e.g., photocraft rising into green, craft-anything
 * getting congested, legacy-exporter drifting into the abandoned red zone).
 */
export function buildDemoMotionBundle(
  entries: RepoAttentionEntry[],
  range: MotionRangeKey,
  now = Date.now()
): PortfolioMotionBundle {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const spanDays =
    range === '7d' ? 7 : range === '30d' ? 30 : range === '90d' ? 90 : 180;
  const FRAME_COUNT = 6;
  const bucketDays = spanDays / FRAME_COUNT;
  const bucketFraction = bucketDays / 30;

  const fmtLabel = (ms: number, isLast: boolean) => {
    if (isLast) return tr('Hoy');
    const d = new Date(ms);
    return spanDays > 120
      ? d.toLocaleDateString(locale, { month: 'short', year: '2-digit' })
      : d.toLocaleDateString(locale, { day: '2-digit', month: 'short' });
  };

  const fmtFull = (ms: number) =>
    new Date(ms).toLocaleDateString(locale, {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });

  const timestamps = Array.from({ length: FRAME_COUNT }, (_, i) =>
    i === FRAME_COUNT - 1
      ? now
      : Math.round(now - spanDays * DAY_MS + (spanDays * DAY_MS * (i + 1)) / FRAME_COUNT)
  );

  const trajectories: RepoMotionTrajectory[] = entries.map((entry, idx) => {
    const endClosed =
      entry.closed30d <= 0 ? 0 : Math.max(1, Math.round(entry.closed30d * bucketFraction));
    const endCreated =
      entry.created30d <= 0 ? 0 : Math.max(1, Math.round(entry.created30d * bucketFraction));
    const endScore = entry.score;

    // Give each demo repo a distinct realistic arc ending at its exact current coordinates,
    // with open backlog size changing coherently with its health direction.
    let startScoreOffset = 0;
    let startClosedMult = 1;
    let startOpenMult = 1;
    if (entry.shortName === 'photocraft' || idx === 0) {
      // Rose from amber/reddish into strong green high-attention focus (queue shrank!)
      startScoreOffset = -34;
      startClosedMult = 0.42;
      startOpenMult = 1.7;
    } else if (entry.shortName === 'craft-anything' || idx === 1) {
      // Started healthy, got flooded with PRs and dipped into saturated amber (queue swelled!)
      startScoreOffset = 22;
      startClosedMult = 0.72;
      startOpenMult = 0.42;
    } else if (entry.shortName === 'legacy-exporter') {
      // Started moderately active & healthy, gradually abandoned into red quadrant (queue swelled!)
      startScoreOffset = 34;
      startClosedMult = 4.2;
      startOpenMult = 0.45;
    } else if (entry.shortName === 'canvas-engine') {
      // Climbed steadily from congested into healthy green (queue shrank!)
      startScoreOffset = -18;
      startClosedMult = 0.85;
      startOpenMult = 1.4;
    } else {
      startScoreOffset = -6;
      startClosedMult = 1.15;
      startOpenMult = 0.92;
    }

    const frames: MotionFramePoint[] = timestamps.map((ts, fIdx) => {
      const p = fIdx / (FRAME_COUNT - 1); // 0 -> 1
      const wave = Math.sin(p * Math.PI) * (idx % 2 === 0 ? 4 : -4);
      const isLast = fIdx === FRAME_COUNT - 1;

      const score = isLast
        ? endScore
        : Math.max(
            8,
            Math.min(100, Math.round(endScore + startScoreOffset * (1 - p) + wave))
          );

      const closedInBucket = isLast
        ? endClosed
        : Math.max(
            0,
            Math.round(endClosed * (startClosedMult + (1 - startClosedMult) * p))
          );

      const createdInBucket = isLast
        ? endCreated
        : Math.max(0, Math.round(endCreated * (0.85 + 0.15 * p)));

      const openTotal = isLast
        ? entry.openTotal
        : entry.openTotal <= 0
          ? 0
          : Math.max(2, Math.round(entry.openTotal * (startOpenMult + (1 - startOpenMult) * p)));

      return {
        timestamp: ts,
        label: fmtLabel(ts, isLast),
        fullDateLabel: fmtFull(ts),
        closedInBucket,
        createdInBucket,
        bucketDays,
        score,
        openTotal,
      };
    });

    return {
      fullName: entry.fullName,
      shortName: entry.shortName,
      color: entry.color,
      frames,
      scoreDelta: frames[frames.length - 1].score - frames[0].score,
    };
  });

  return {
    range,
    fetchedAt: now,
    frameLabels: timestamps.map((ts, i) => fmtLabel(ts, i === FRAME_COUNT - 1)),
    frameFullDates: timestamps.map((ts) => fmtFull(ts)),
    trajectories,
    graphqlCost: 0,
    isDemo: true,
  };
}

export interface InterpolatedMotionBubble {
  fullName: string;
  shortName: string;
  color: string;
  x: number; // interpolated normalized 30d-equivalent closures (or raw closedInBucket when bucketDays unset)
  rawClosedInBucket: number; // interpolated raw closures inside the bucket
  y: number; // interpolated score (0-100)
  openTotal: number;
  createdInBucket: number;
  isPreCreation: boolean;
  quadrant: AttentionQuadrant;
  startQuadrant: AttentionQuadrant;
  endQuadrant: AttentionQuadrant;
  changedQuadrant: boolean;
  scoreDelta: number;
  /** Exact trail coordinates from first active frame up to current interpolated point (x, y) */
  trail: Array<{ x: number; y: number; label: string }>;
}

/**
 * Smoothly interpolates all trajectory bubbles at any float progress `frameProgress`
 * in `[0, frameCount - 1]` and returns both current `(x, y)` and full motion trails.
 */
export function interpolateMotionFrame(
  trajectories: RepoMotionTrajectory[],
  frameProgress: number,
  thresholdX: number
): InterpolatedMotionBubble[] {
  return trajectories
    .filter((t) => t.frames.length > 0)
    .map((traj) => {
      const maxIdx = traj.frames.length - 1;
      const clamped = Math.min(maxIdx, Math.max(0, frameProgress));
      const idx0 = Math.floor(clamped);
      const idx1 = Math.min(maxIdx, idx0 + 1);
      const frac = clamped - idx0;

      const f0 = traj.frames[idx0];
      const f1 = traj.frames[idx1];

      const x0 = getMotionFrameX(f0);
      const x1 = getMotionFrameX(f1);
      const x = x0 + (x1 - x0) * frac;
      const rawClosedInBucket = Math.round(
        f0.closedInBucket + (f1.closedInBucket - f0.closedInBucket) * frac
      );
      const y = f0.score + (f1.score - f0.score) * frac;
      const openTotal = Math.round(f0.openTotal + (f1.openTotal - f0.openTotal) * frac);
      const createdInBucket = Math.round(
        f0.createdInBucket + (f1.createdInBucket - f0.createdInBucket) * frac
      );
      const isPreCreation = Boolean(f0.isPreCreation && (frac < 0.5 || f1.isPreCreation));

      const firstActiveIdxRaw = traj.frames.findIndex((f) => !f.isPreCreation);
      const firstActiveIdx = firstActiveIdxRaw >= 0 ? firstActiveIdxRaw : 0;

      const trail: Array<{ x: number; y: number; label: string }> = [];
      for (let i = firstActiveIdx; i <= idx0; i += 1) {
        if (!traj.frames[i].isPreCreation) {
          trail.push({
            x: getMotionFrameX(traj.frames[i]),
            y: traj.frames[i].score,
            label: traj.frames[i].label,
          });
        }
      }
      if (frac > 0.001 && !isPreCreation) {
        trail.push({ x, y, label: f1.label });
      }

      const firstFrame = traj.frames[firstActiveIdx];
      const lastFrame = traj.frames[maxIdx];
      const startQuadrant = classifyAttentionQuadrant(
        getMotionFrameX(firstFrame),
        firstFrame.score,
        thresholdX
      );
      const endQuadrant = classifyAttentionQuadrant(
        getMotionFrameX(lastFrame),
        lastFrame.score,
        thresholdX
      );
      const quadrant = classifyAttentionQuadrant(x, y, thresholdX);
      const effectiveDelta = lastFrame.score - firstFrame.score;

      return {
        fullName: traj.fullName,
        shortName: traj.shortName,
        color: traj.color,
        x,
        rawClosedInBucket,
        y,
        openTotal,
        createdInBucket,
        isPreCreation,
        quadrant,
        startQuadrant,
        endQuadrant,
        changedQuadrant: startQuadrant !== endQuadrant,
        scoreDelta: effectiveDelta,
        trail,
      };
    });
}

export type DeveloperSortBy = 'repos' | 'commits' | 'repoPct';
export type SortDirection = 'desc' | 'asc';

export interface SortedDeveloperEntry extends SharedDeveloperEntry {
  /** Highest % share this developer holds in any single visible project */
  maxRepoPct: number;
  /** Name of the project where this developer holds their highest % share */
  topRepoShortName: string;
  /** Exact % share in the targeted project (when filtering/sorting by a specific repo), else maxRepoPct */
  targetRepoPct: number;
  /** Whether this developer contributed (>0 commits) to the targeted project */
  inTargetRepo: boolean;
}

/**
 * Generates realistic, range-differentiated developer activity for Demo mode so users
 * can explore 24h vs 7d vs 30d vs 90d vs all-time ("Desde creación") instantly.
 */
export function buildDemoDevelopersBundle(
  entries: RepoAttentionEntry[],
  range: DeveloperRangeKey
): PortfolioDevelopersBundle {
  const multiplierByRange: Record<DeveloperRangeKey, number> = {
    '24h': 0.08,
    '7d': 0.35,
    '30d': 1,
    '90d': 2.7,
    all: 11.5,
  };

  const windowDaysByRange: Record<DeveloperRangeKey, number> = {
    '24h': 1,
    '7d': 7,
    '30d': 30,
    '90d': 90,
    all: Infinity,
  };
  const windowDays = windowDaysByRange[range];
  const mult = multiplierByRange[range];

  const repos: RepoContributorWindowData[] = entries.map((entry) => {
    const baseBusFactor = entry.analysis.metrics?.busFactor;
    const baseContribs = baseBusFactor?.topContributors ?? [];
    const short = entry.shortName.toLowerCase();

    // Respect last push recency: if a repo has had no push within the selected window
    // (e.g., legacy-exporter pushed 76d ago), it legitimately has 0 commits in 24h/7d/30d.
    if (range !== 'all' && entry.daysSincePush > windowDays) {
      return {
        fullName: entry.fullName,
        shortName: entry.shortName,
        totalCommitsInRange: 0,
        sampledCommits: 0,
        truncated: false,
        contributors: [],
      };
    }

    // Realistic narrative: photocraft dominates short windows, legacy-exporter was active historically
    const repoFactor =
      range === '24h'
        ? short.includes('design')
          ? 0.45
          : short.includes('photo')
            ? 1.5
            : 0.9
        : range === '7d'
          ? short.includes('photo')
            ? 1.35
            : 0.95
          : range === 'all'
            ? short.includes('legacy')
              ? 2.2
              : short.includes('anything')
                ? 1.5
                : 1.15
            : 1;

    const scaled = baseContribs
      .map((c, idx) => {
        // Slightly shift contributor weights between short-term and all-time so percentages visibly vary by range
        const rangeBias =
          range === '24h' || range === '7d'
            ? idx === 0
              ? 1.25
              : idx === 1
                ? 0.95
                : 0.55
            : range === 'all'
              ? idx === 0
                ? 0.85
                : idx === 1
                  ? 1.15
                  : 1.3
              : 1;
        const commits = Math.round(c.commits * mult * repoFactor * rangeBias);
        return {
          login: c.login,
          avatarUrl: c.avatarUrl,
          commits,
        };
      })
      .filter((c) => c.commits > 0);

    // Simulated automation is shared across repositories in the offline portfolio.
    if (scaled.length) scaled.push({
      login: 'autocraft-bot[bot]', avatarUrl: undefined,
      commits: Math.max(1, Math.round(scaled[0].commits * (short.includes('photo') ? 0.16 : 0.12))),
    });
    const total = scaled.reduce((sum, c) => sum + c.commits, 0);
    // Align 30d percentages with Radiography Bus Factor `totalSampled` (avoids inflating top-4 share to 100%)
    const denom =
      range === '30d' && baseBusFactor && baseBusFactor.totalSampled > total
        ? baseBusFactor.totalSampled
        : total;
    const contributors = scaled
      .sort((a, b) => b.commits - a.commits)
      .map((c) => ({
        ...c,
        kind: c.login.endsWith('[bot]') ? 'bot' as const : 'human' as const,
        percentage: denom > 0 ? round1((c.commits / denom) * 100) : 0,
      }));

    return {
      fullName: entry.fullName,
      shortName: entry.shortName,
      totalCommitsInRange: denom,
      sampledCommits: denom,
      truncated: false,
      contributors,
    };
  });

  return {
    range,
    fetchedAt: Date.now(),
    source: 'demo',
    graphqlCost: 0,
    repos,
  };
}

/**
 * Cross-aggregates per-repo contributor counts over ONLY the currently visible Radar repos,
 * and sorts developers by:
 * - `'repos'`: number of repositories touched
 * - `'commits'`: total commits across visible repositories in the chosen time window
 * - `'repoPct'`: % share in a specific target repository (or highest % in any visible repository)
 */
export function aggregateAndSortDevelopers(params: {
  bundle: PortfolioDevelopersBundle;
  visibleRepoKeys: Set<string>;
  colorByFullName: Map<string, string>;
  sortBy: DeveloperSortBy;
  sortDir: SortDirection;
  targetRepoFullName: string | null;
  onlyShared: boolean;
}): SortedDeveloperEntry[] {
  const {
    bundle,
    visibleRepoKeys,
    colorByFullName,
    sortBy,
    sortDir,
    targetRepoFullName,
    onlyShared,
  } = params;

  const targetKey = targetRepoFullName ? targetRepoFullName.toLowerCase() : null;
  const devMap = new Map<string, SharedDeveloperEntry>();

  for (const repo of bundle.repos) {
    const repoKey = repo.fullName.toLowerCase();
    if (!visibleRepoKeys.has(repoKey)) continue;
    const color = colorByFullName.get(repoKey) ?? '#818cf8';

    for (const c of repo.contributors) {
      if (c.commits <= 0) continue;
      const devKey = c.login.toLowerCase();
      const slice = {
        fullName: repo.fullName,
        shortName: repo.shortName,
        commits: c.commits,
        percentage: c.percentage,
        color,
      };
      const existing = devMap.get(devKey);
      if (!existing) {
        devMap.set(devKey, {
          login: c.login,
          avatarUrl: c.avatarUrl,
          totalCommits: c.commits,
          repos: [slice],
        });
      } else {
        existing.totalCommits += c.commits;
        existing.avatarUrl = existing.avatarUrl ?? c.avatarUrl;
        existing.repos.push(slice);
      }
    }
  }

  let list: SortedDeveloperEntry[] = Array.from(devMap.values()).map((dev) => {
    // Sort slices inside each developer card: put targeted repo first if set, else highest % first
    const orderedRepos = [...dev.repos].sort((a, b) => {
      if (targetKey) {
        const aIsTarget = a.fullName.toLowerCase() === targetKey;
        const bIsTarget = b.fullName.toLowerCase() === targetKey;
        if (aIsTarget !== bIsTarget) return aIsTarget ? -1 : 1;
      }
      if (b.percentage !== a.percentage) return b.percentage - a.percentage;
      return b.commits - a.commits;
    });

    const maxSlice = orderedRepos.reduce(
      (best, r) => (r.percentage > best.percentage ? r : best),
      orderedRepos[0]
    );
    const targetSlice = targetKey
      ? orderedRepos.find((r) => r.fullName.toLowerCase() === targetKey) ?? null
      : null;

    return {
      ...dev,
      repos: orderedRepos,
      maxRepoPct: maxSlice?.percentage ?? 0,
      topRepoShortName: maxSlice?.shortName ?? '',
      targetRepoPct: targetKey ? targetSlice?.percentage ?? 0 : maxSlice?.percentage ?? 0,
      inTargetRepo: targetKey ? Boolean(targetSlice) : true,
    };
  });

  if (onlyShared) {
    list = list.filter((d) => d.repos.length >= 2);
  }

  const dir = sortDir === 'desc' ? -1 : 1;

  list.sort((a, b) => {
    if (sortBy === 'repos') {
      if (a.repos.length !== b.repos.length) return (a.repos.length - b.repos.length) * dir;
      if (a.totalCommits !== b.totalCommits) return (a.totalCommits - b.totalCommits) * dir;
      return b.maxRepoPct - a.maxRepoPct;
    }

    if (sortBy === 'commits') {
      if (a.totalCommits !== b.totalCommits) return (a.totalCommits - b.totalCommits) * dir;
      if (a.repos.length !== b.repos.length) return (a.repos.length - b.repos.length) * dir;
      return b.maxRepoPct - a.maxRepoPct;
    }

    // sortBy === 'repoPct'
    if (targetKey && a.inTargetRepo !== b.inTargetRepo) {
      // Always keep developers who actually contributed to the targeted repo ahead of 0% developers
      return a.inTargetRepo ? -1 : 1;
    }
    if (a.targetRepoPct !== b.targetRepoPct) {
      return (a.targetRepoPct - b.targetRepoPct) * dir;
    }
    if (a.totalCommits !== b.totalCommits) {
      return (a.totalCommits - b.totalCommits) * dir;
    }
    return b.repos.length - a.repos.length;
  });

  return list;
}
