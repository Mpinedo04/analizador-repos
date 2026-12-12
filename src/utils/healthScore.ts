import type {
  DiagnosisResult,
  HealthDerivedMetrics,
  HealthPillars,
  HealthScoreResult,
} from '../types/github';

export interface HealthScoreInput {
  stars: number;
  openPrs: number;
  openIssues: number;
  created30d: number;
  closed30d: number;
  staleOpen60d: number;
  /** Optional direct override for absorption rate (used by What-If simulator) */
  absorptionRateOverride?: number;
  /** Optional direct override for stale % (used by What-If simulator to avoid integer step quantization) */
  stalePercentageOverride?: number;
}

export const PILLAR_WEIGHTS = {
  prs: 0.25,
  issues: 0.15,
  absorcion: 0.35,
  equilibrio: 0.15,
  frescura: 0.1,
} as const;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function getDiagnosis(params: {
  globalScore: number;
  openPrs: number;
  prIssueRatio: number;
  stalePercentage: number;
  absorptionRate30d: number;
  isCleanInactive?: boolean;
}): DiagnosisResult {
  const {
    globalScore,
    openPrs,
    prIssueRatio,
    stalePercentage,
    absorptionRate30d,
    isCleanInactive = false,
  } = params;

  if (prIssueRatio > 1.2 && openPrs > 50) {
    return {
      label: 'Cuello de botella en revisión / CI',
      description:
        'Entra mucho más código del que los mantenedores pueden revisar o validar.',
      severity: 'danger',
      isStructuralOverride: globalScore >= 40,
    };
  }

  if (stalePercentage > 60 && absorptionRate30d < 40) {
    return {
      label: 'Estancado / Deuda acumulada',
      description:
        'Gran parte de la cola lleva meses sin respuesta y el cierre mensual es bajo.',
      severity: 'danger',
      isStructuralOverride: globalScore >= 40,
    };
  }

  if (isCleanInactive) {
    return {
      label: 'Estable / Sin actividad reciente',
      description:
        'Sin tickets abiertos ni entradas registradas en los últimos 30 días.',
      severity: 'healthy',
    };
  }

  if (globalScore >= 70) {
    return {
      label: 'Saludable y ágil',
      description:
        'El equipo absorbe bien lo que entra y mantiene las colas bajo control.',
      severity: 'healthy',
    };
  }

  if (globalScore >= 40) {
    return {
      label: 'Activo pero congestionado',
      description:
        'Hay movimiento real, pero la cola de PRs o issues crece más rápido que la revisión.',
      severity: 'warning',
    };
  }

  return {
    label: 'Saturado',
    description:
      'Alta presión de tickets abiertos respecto a la capacidad actual de cierre.',
    severity: 'danger',
  };
}

export function calculateHealthScore(input: HealthScoreInput): HealthScoreResult {
  const stars = Math.max(0, input.stars);
  const openPrs = Math.max(0, input.openPrs);
  const openIssues = Math.max(0, input.openIssues);
  const created30d = Math.max(0, input.created30d);
  const closed30d = Math.max(0, input.closed30d);
  const staleOpen60d = Math.max(0, input.staleOpen60d);

  const baseStars = Math.max(stars, 100);
  const prDensity1k = (openPrs / baseStars) * 1000;
  const issueDensity1k = (openIssues / baseStars) * 1000;
  const weightedPressure1k = ((openPrs * 2 + openIssues) / baseStars) * 1000;
  const prIssueRatio = openPrs / Math.max(openIssues, 1);

  const totalOpen = openPrs + openIssues;
  const isCleanInactive =
    input.absorptionRateOverride === undefined &&
    created30d === 0 &&
    closed30d === 0 &&
    totalOpen === 0;

  const absorptionRate30d =
    input.absorptionRateOverride !== undefined
      ? Math.max(0, input.absorptionRateOverride)
      : isCleanInactive
        ? 100
        : (closed30d / Math.max(created30d, 1)) * 100;

  const stalePercentage =
    totalOpen === 0
      ? 0
      : input.stalePercentageOverride !== undefined
        ? clamp(input.stalePercentageOverride, 0, 100)
        : clamp((staleOpen60d / Math.max(totalOpen, 1)) * 100, 0, 100);

  const scorePRs = 100 / (1 + prDensity1k / 40);
  const scoreIssues = 100 / (1 + issueDensity1k / 80);
  const scoreAbsorcion = Math.min(100, Math.max(0, absorptionRate30d));
  const scoreEquilibrio = 100 / (1 + Math.max(0, prIssueRatio - 0.5));
  const scoreFrescura = Math.max(0, 100 - stalePercentage);

  const rawGlobal =
    scorePRs * PILLAR_WEIGHTS.prs +
    scoreIssues * PILLAR_WEIGHTS.issues +
    scoreAbsorcion * PILLAR_WEIGHTS.absorcion +
    scoreEquilibrio * PILLAR_WEIGHTS.equilibrio +
    scoreFrescura * PILLAR_WEIGHTS.frescura;

  const globalScore = clamp(Math.round(rawGlobal), 0, 100);

  const derived: HealthDerivedMetrics = {
    baseStars,
    prDensity1k: round1(prDensity1k),
    issueDensity1k: round1(issueDensity1k),
    weightedPressure1k: round1(weightedPressure1k),
    prIssueRatio: Math.round(prIssueRatio * 100) / 100,
    absorptionRate30d: round1(absorptionRate30d),
    stalePercentage: round1(stalePercentage),
  };

  const pillars: HealthPillars = {
    scorePRs: round1(scorePRs),
    scoreIssues: round1(scoreIssues),
    scoreAbsorcion: round1(scoreAbsorcion),
    scoreEquilibrio: round1(scoreEquilibrio),
    scoreFrescura: round1(scoreFrescura),
  };

  const diagnosis = getDiagnosis({
    globalScore,
    openPrs,
    prIssueRatio,
    stalePercentage,
    absorptionRate30d,
    isCleanInactive,
  });

  return {
    globalScore,
    pillars,
    derived,
    diagnosis,
  };
}

export interface WhatIfParams {
  stars: number;
  openPrs: number;
  openIssues: number;
  absorptionRate30d: number;
  stalePercentage: number;
}

export function simulateHealthScore(params: WhatIfParams): HealthScoreResult {
  const totalOpen = Math.max(0, params.openPrs) + Math.max(0, params.openIssues);
  const clampedStale = clamp(params.stalePercentage, 0, 100);
  const estimatedStale = Math.round((totalOpen * clampedStale) / 100);

  return calculateHealthScore({
    stars: params.stars,
    openPrs: params.openPrs,
    openIssues: params.openIssues,
    created30d: 100,
    closed30d: Math.round(params.absorptionRate30d),
    staleOpen60d: estimatedStale,
    absorptionRateOverride: params.absorptionRate30d,
    stalePercentageOverride: clampedStale,
  });
}

export function getScoreTone(score: number): 'emerald' | 'amber' | 'rose' {
  if (score >= 70) return 'emerald';
  if (score >= 40) return 'amber';
  return 'rose';
}
