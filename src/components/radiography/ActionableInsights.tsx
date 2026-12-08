import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Lightbulb,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  HealthScoreResult,
  RepoActivityMetrics,
  RepoMetadata,
  WhatIfPresetRequest,
} from '../../types/github';
import { PILLAR_WEIGHTS, simulateHealthScore } from '../../utils/healthScore';

interface ActionableInsightsProps {
  metadata: RepoMetadata;
  metrics: RepoActivityMetrics;
  health: HealthScoreResult;
  onSimulatePreset: (preset: WhatIfPresetRequest) => void;
}

interface BottleneckCandidate {
  id: 'prs' | 'issues' | 'absorcion' | 'equilibrio' | 'frescura';
  name: string;
  score: number;
  lostPoints: number;
  actionLabel: string;
  preset: Omit<WhatIfPresetRequest, 'id'>;
}

export function ActionableInsights({
  metadata,
  metrics,
  health,
  onSimulatePreset,
}: ActionableInsightsProps) {
  const { pillars, derived } = health;
  const repoAgeDays = Math.max(
    1,
    Math.floor((Date.now() - new Date(metadata.createdAt).getTime()) / (24 * 60 * 60 * 1000))
  );

  // Rank pillars by weighted points lost (100 - score) * weight
  const candidates: BottleneckCandidate[] = [
    {
      id: 'absorcion',
      name: 'Absorción mensual (30d)',
      score: pillars.scoreAbsorcion,
      lostPoints: (100 - pillars.scoreAbsorcion) * PILLAR_WEIGHTS.absorcion,
      actionLabel: 'Subir absorción al 100%',
      preset: {
        openPrs: metrics.openPrs,
        openIssues: metrics.openIssues,
        absorptionRate30d: 100,
        stalePercentage: derived.stalePercentage,
        reason: 'Escenario: acelerar cierres hasta igualar las entradas (100% absorción)',
      },
    },
    {
      id: 'prs',
      name: 'Carga de PRs abiertos',
      score: pillars.scorePRs,
      lostPoints: (100 - pillars.scorePRs) * PILLAR_WEIGHTS.prs,
      actionLabel: 'Reducir PRs abiertos a la mitad',
      preset: {
        openPrs: Math.floor(metrics.openPrs * 0.5),
        openIssues: metrics.openIssues,
        absorptionRate30d: Math.min(150, Math.round(derived.absorptionRate30d)),
        stalePercentage: derived.stalePercentage,
        reason: `Escenario: drenar la cola de PRs abiertos de ${metrics.openPrs} a ${Math.floor(metrics.openPrs * 0.5)}`,
      },
    },
    {
      id: 'issues',
      name: 'Carga de Issues abiertos',
      score: pillars.scoreIssues,
      lostPoints: (100 - pillars.scoreIssues) * PILLAR_WEIGHTS.issues,
      actionLabel: 'Limpiar 50% de issues abiertos',
      preset: {
        openPrs: metrics.openPrs,
        openIssues: Math.floor(metrics.openIssues * 0.5),
        absorptionRate30d: Math.min(150, Math.round(derived.absorptionRate30d)),
        stalePercentage: derived.stalePercentage,
        reason: `Escenario: triaje y cierre del 50% de issues (${metrics.openIssues} → ${Math.floor(metrics.openIssues * 0.5)})`,
      },
    },
    {
      id: 'equilibrio',
      name: 'Equilibrio PR / Issue',
      score: pillars.scoreEquilibrio,
      lostPoints: (100 - pillars.scoreEquilibrio) * PILLAR_WEIGHTS.equilibrio,
      actionLabel: 'Equilibrar cola de PRs',
      preset: {
        openPrs: Math.min(metrics.openPrs, Math.max(1, Math.floor(metrics.openIssues * 0.5))),
        openIssues: metrics.openIssues,
        absorptionRate30d: Math.min(150, Math.round(derived.absorptionRate30d)),
        stalePercentage: derived.stalePercentage,
        reason: 'Escenario: llevar el ratio PR/Issue a zona sana (≤ 0.5x)',
      },
    },
    {
      id: 'frescura',
      name: 'Frescura de cola (+60d)',
      score: pillars.scoreFrescura,
      lostPoints: (100 - pillars.scoreFrescura) * PILLAR_WEIGHTS.frescura,
      actionLabel: 'Limpiar deuda +60d al 15%',
      preset: {
        openPrs: metrics.openPrs,
        openIssues: metrics.openIssues,
        absorptionRate30d: Math.min(150, Math.round(derived.absorptionRate30d)),
        stalePercentage: Math.min(15, Math.round(derived.stalePercentage)),
        reason: 'Escenario: depurar tickets sin respuesta de más de 60 días',
      },
    },
  ];

  const topBottleneck = [...candidates].sort((a, b) => b.lostPoints - a.lostPoints)[0];
  const topStrength = [...candidates].sort((a, b) => b.score - a.score)[0];

  const projected = simulateHealthScore({
    stars: metadata.stars,
    openPrs: topBottleneck.preset.openPrs,
    openIssues: topBottleneck.preset.openIssues,
    absorptionRate30d: topBottleneck.preset.absorptionRate30d,
    stalePercentage: topBottleneck.preset.stalePercentage,
  });

  const potentialGain = Math.max(0, projected.globalScore - health.globalScore);

  const dailyPace = (metrics.created30d / Math.min(30, repoAgeDays)).toFixed(1);
  const highBusFactor =
    metrics.busFactor.top2Pct > 70 && metrics.busFactor.totalSampled >= 5;

  return (
    <section className="grid grid-cols-1 gap-3.5 lg:grid-cols-3">
      {/* 1. Strength */}
      <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.04] p-4">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
          <CheckCircle2 className="h-3.5 w-3.5" />
          <span>Mayor fortaleza</span>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-zinc-300">
          <strong className="text-zinc-100">{topStrength.name}</strong> lidera con{' '}
          <span className="font-mono font-semibold text-emerald-300">
            {Math.round(topStrength.score)}/100
          </span>
          .{' '}
          {topStrength.id === 'frescura' && repoAgeDays < 60
            ? `El repo es muy reciente (${repoAgeDays}d), sin tickets estancados +60d.`
            : topStrength.id === 'absorcion'
              ? `El equipo cierra el ${Math.round(derived.absorptionRate30d)}% de lo que entra al mes.`
              : topStrength.id === 'equilibrio'
                ? `Ratio PR/Issue sano (${derived.prIssueRatio.toFixed(2)}x), sin atasco de revisión.`
                : 'Mantiene la presión controlada frente al tamaño de la comunidad.'}
        </p>
      </div>

      {/* 2. Top Bottleneck + 1-click What-If */}
      <div className="flex flex-col justify-between rounded-2xl border border-amber-500/20 bg-amber-500/[0.04] p-4">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
            <AlertTriangle className="h-3.5 w-3.5" />
            <span>Mayor freno de nota</span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-zinc-300">
            {topBottleneck.lostPoints < 2 ? (
              <>
                Sin cuellos de botella relevantes: todos los pilares rinden cerca de su máximo.
              </>
            ) : (
              <>
                <strong className="text-zinc-100">{topBottleneck.name}</strong> (
                <span className="font-mono font-semibold text-amber-300">
                  {Math.round(topBottleneck.score)}/100
                </span>
                ) resta{' '}
                <span className="font-mono font-semibold text-zinc-100">
                  -{topBottleneck.lostPoints.toFixed(1)} pts
                </span>{' '}
                al total.
                {potentialGain > 0 && (
                  <>
                    {' '}
                    Aplicando <em>{topBottleneck.actionLabel.toLowerCase()}</em> subiría{' '}
                    <span className="font-mono font-semibold text-emerald-300">
                      +{potentialGain} pts
                    </span>
                    .
                  </>
                )}
              </>
            )}
          </p>
        </div>

        {potentialGain > 0 && (
          <button
            type="button"
            onClick={() =>
              onSimulatePreset({
                id: Date.now(),
                ...topBottleneck.preset,
              })
            }
            className="mt-3 inline-flex w-fit items-center gap-1.5 rounded-lg border border-indigo-500/35 bg-indigo-500/15 px-2.5 py-1 text-[11px] font-medium text-indigo-200 transition-colors hover:bg-indigo-500/25"
          >
            <SlidersHorizontal className="h-3 w-3" />
            Probar mejora en What-If
            <ArrowRight className="h-3 w-3" />
          </button>
        )}
      </div>

      {/* 3. Quick Context */}
      <div className="rounded-2xl border border-zinc-800/90 bg-[#111114] p-4">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-300">
          <Lightbulb className="h-3.5 w-3.5" />
          <span>Contexto clave</span>
        </div>
        <ul className="mt-1.5 space-y-1 text-xs text-zinc-400">
          <li>
            Ritmo de entrada:{' '}
            <strong className="font-mono text-zinc-200">{dailyPace}</strong> tickets/día
            {repoAgeDays < 60 && (
              <span className="ml-1 text-zinc-500">(repo joven: {repoAgeDays}d)</span>
            )}
          </li>
          <li>
            Presión ponderada:{' '}
            <strong className="font-mono text-zinc-200">
              {derived.weightedPressure1k.toFixed(1)}
            </strong>{' '}
            pts/1k★
          </li>
          <li>
            Bus Factor:{' '}
            <strong
              className={`font-mono ${highBusFactor ? 'text-amber-300' : 'text-zinc-200'}`}
            >
              {Math.round(metrics.busFactor.top2Pct)}% en top 2
            </strong>
            {highBusFactor ? ' (dependencia alta)' : ' (reparto sano)'}
          </li>
        </ul>
      </div>
    </section>
  );
}
