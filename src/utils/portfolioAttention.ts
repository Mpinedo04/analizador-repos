import type {
  AttentionTimelinePoint,
  PortfolioAttentionTimeline,
  RepoAnalysis,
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

const QUADRANT_LABELS: Record<AttentionQuadrant, string> = {
  foco_sano: 'Foco sano',
  foco_saturado: 'Foco saturado',
  piloto_automatico: 'Estable / Piloto automático',
  abandonado: 'Desatendido / En riesgo',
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
      verdictTitle: 'Sin repositorios analizados',
      verdictDescription: 'Analiza al menos 2 repositorios para visualizar el reparto de atención.',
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

  let verdictTitle = 'Atención equilibrada en el ecosistema';
  let verdictDescription =
    'El equipo reparte los cierres entre varios repositorios sin dejar ninguno claramente olvidado.';
  let verdictTone: 'emerald' | 'amber' | 'rose' | 'indigo' = 'emerald';

  if (topRepo && topRepo.attentionSharePct >= 65 && entries.length >= 2) {
    verdictTitle = `Foco concentrado en ${topRepo.shortName} (${topRepo.attentionSharePct.toFixed(0)}%)`;
    verdictDescription =
      abandonedCount > 0
        ? `Un solo repositorio absorbe casi toda la capacidad mensual mientras ${abandonedCount} ${abandonedCount === 1 ? 'repo queda' : 'repos quedan'} desatendidos o estancados.`
        : `La gran mayoría de los cierres del último mes van a ${topRepo.shortName}; el resto se mantiene en piloto automático.`;
    verdictTone = abandonedCount > 0 ? 'amber' : 'indigo';
  } else if (abandonedCount >= Math.ceil(entries.length / 2)) {
    verdictTitle = `${abandonedCount} de ${entries.length} repos con baja atención y salud débil`;
    verdictDescription =
      'Buena parte de la familia acumula deuda o poca actividad reciente frente a la demanda.';
    verdictTone = 'rose';
  } else if (abandonedCount > 0) {
    verdictTitle = `Foco principal en ${topRepo?.shortName ?? '—'}, con ${abandonedCount} ${abandonedCount === 1 ? 'repo rezagado' : 'repos rezagados'}`;
    verdictDescription = `Revisa ${abandonedEntries.map((e) => e.shortName).slice(0, 2).join(', ')}: reciben poca atención mensual y su nota está por debajo de 70.`;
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
      new Date(ms).toLocaleDateString('es-ES', { day: '2-digit', month: 'short' });

    points.push({
      label: w === 0 ? 'Esta sem.' : fmt(endMs),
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
