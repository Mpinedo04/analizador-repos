import { tr } from '../../i18n';
import { Calculator } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { HealthScoreResult, RepoMetadata } from '../../types/github';
import { PILLAR_WEIGHTS, getScoreTone } from '../../utils/healthScore';
import { InfoTooltip } from '../Tooltip';

interface PillarsBreakdownProps {
  health: HealthScoreResult | null;
  metadata?: RepoMetadata | null;
  loading: boolean;
}

function getStatusLabel(score: number): string {
  if (score >= 85) return tr('Óptimo');
  if (score >= 70) return tr('Sano');
  if (score >= 40) return tr('Congestionado');
  return tr('Crítico');
}

export function PillarsBreakdown({ health, metadata, loading }: PillarsBreakdownProps) {
  const [showFormulas, setShowFormulas] = useState(false);
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    if (loading || !health) {
      setRevealed(false);
      return;
    }
    const raf = requestAnimationFrame(() => setRevealed(true));
    return () => cancelAnimationFrame(raf);
  }, [loading, health, metadata?.fullName]);

  if (loading || !health) {
    return (
      <section className="rp-panel sm:p-5">
        <div className="rp-shimmer h-4 w-52 rounded" />
        <div className="mt-5 space-y-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="space-y-1.5">
              <div className="flex justify-between">
                <div className="rp-shimmer h-3.5 w-36 rounded" />
                <div className="rp-shimmer h-3.5 w-10 rounded" />
              </div>
              <div className="rp-shimmer h-2 w-full rounded-full" />
            </div>
          ))}
        </div>
      </section>
    );
  }

  const { pillars, derived } = health;
  const repoAgeDays = metadata
    ? Math.max(
        1,
        Math.floor((Date.now() - new Date(metadata.createdAt).getTime()) / (24 * 60 * 60 * 1000))
      )
    : 365;

  const items = [
    {
      name: tr('Absorción mensual (30d)'),
      weight: PILLAR_WEIGHTS.absorcion,
      weightLabel: '35%',
      score: pillars.scoreAbsorcion,
      status: getStatusLabel(Math.round(pillars.scoreAbsorcion)),
      detail: tr('{0}% cerrados / creados', derived.absorptionRate30d.toFixed(0)),
      formula: `min(100, ${derived.absorptionRate30d.toFixed(1)}%) ≈ ${pillars.scoreAbsorcion.toFixed(1)}`,
      tooltip:
        tr('Mide si el equipo cierra al mismo ritmo que recibe tickets nuevos. >= 70 verde (saludable), 40-69 ámbar, < 40 rojo.'),
    },
    {
      name: tr('Carga de PRs abiertos'),
      weight: PILLAR_WEIGHTS.prs,
      weightLabel: '25%',
      score: pillars.scorePRs,
      status: getStatusLabel(Math.round(pillars.scorePRs)),
      detail: `${derived.prDensity1k.toFixed(1)} PRs / 1k★`,
      formula: `100 / (1 + ${derived.prDensity1k.toFixed(1)} / 40) ≈ ${pillars.scorePRs.toFixed(1)}`,
      tooltip:
        tr('Penaliza colas grandes de PRs relativos al tamaño del repo, ya que el código sin mergear genera conflictos rápidamente.'),
    },
    {
      name: tr('Carga de Issues abiertos'),
      weight: PILLAR_WEIGHTS.issues,
      weightLabel: '15%',
      score: pillars.scoreIssues,
      status: getStatusLabel(Math.round(pillars.scoreIssues)),
      detail: `${derived.issueDensity1k.toFixed(1)} issues / 1k★`,
      formula: `100 / (1 + ${derived.issueDensity1k.toFixed(1)} / 80) ≈ ${pillars.scoreIssues.toFixed(1)}`,
      tooltip:
        tr('Evalúa el volumen real de issues abiertos (excluyendo PRs) por cada 1.000 estrellas.'),
    },
    {
      name: tr('Equilibrio PR / Issue'),
      weight: PILLAR_WEIGHTS.equilibrio,
      weightLabel: '15%',
      score: pillars.scoreEquilibrio,
      status:
        derived.prIssueRatio <= 0.5
          ? tr('Óptimo (≤0.5x)')
          : getStatusLabel(Math.round(pillars.scoreEquilibrio)),
      detail: `Ratio ${derived.prIssueRatio.toFixed(2)}x`,
      formula: `100 / (1 + max(0, ${derived.prIssueRatio.toFixed(2)} - 0.5)) ≈ ${pillars.scoreEquilibrio.toFixed(1)}`,
      tooltip:
        tr('Un ratio <= 0.5 obtiene 100 puntos. Valores altos revelan que entran más PRs de los que el equipo logra revisar.'),
    },
    {
      name: tr('Frescura de la cola'),
      weight: PILLAR_WEIGHTS.frescura,
      weightLabel: '10%',
      score: pillars.scoreFrescura,
      status:
        repoAgeDays < 60
          ? `Repo < 60d (${repoAgeDays}d)`
          : getStatusLabel(Math.round(pillars.scoreFrescura)),
      detail: tr('{0}% estancados (+60d)', derived.stalePercentage.toFixed(0)),
      formula: `max(0, 100 - ${derived.stalePercentage.toFixed(1)}%) ≈ ${pillars.scoreFrescura.toFixed(1)}`,
      tooltip:
        tr('Porcentaje de la cola abierta con actividad reciente en los últimos 60 días. Cuanto menos estancamiento, mayor puntuación.'),
    },
  ];

  return (
    <section className="rp-panel sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="rp-report-title">
            {tr('Desglose de los 5 pilares')}
          </h2>
          <p className="text-xs text-zinc-500">
            {tr('Aportación exacta de cada pilar al Índice Global (')}{health.globalScore}/100)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-400">
          <button
            type="button"
            onClick={() => setShowFormulas((prev) => !prev)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
              showFormulas
                ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200'
                : 'border-zinc-800 bg-zinc-900/70 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Calculator className="h-3 w-3" />
            {showFormulas ? tr('Ocultar fórmulas') : tr('Ver fórmulas')}
          </button>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            &ge;70
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-amber-400" />
            40–69
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-rose-400" />
            &lt;40
          </span>
        </div>
      </div>

      <div className="mt-5 space-y-4">
        {items.map((item) => {
          const displayScore = Math.round(item.score);
          const tone = getScoreTone(displayScore);
          const barColor =
            tone === 'emerald'
              ? 'bg-emerald-500'
              : tone === 'amber'
                ? 'bg-amber-500'
                : 'bg-rose-500';
          const textColor =
            tone === 'emerald'
              ? 'text-emerald-400'
              : tone === 'amber'
                ? 'text-amber-400'
                : 'text-rose-400';
          const badgeColor =
            tone === 'emerald'
              ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
              : tone === 'amber'
                ? 'border-amber-500/25 bg-amber-500/10 text-amber-300'
                : 'border-rose-500/25 bg-rose-500/10 text-rose-300';

          const maxPts = Math.round(item.weight * 100);
          const earnedPts = (item.score * item.weight).toFixed(1);

          return (
            <div key={item.name} className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium text-zinc-200 sm:text-sm">{item.name}</span>
                  <span className="rounded bg-zinc-800/90 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                    {item.weightLabel}
                  </span>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${badgeColor}`}
                  >
                    {item.status}
                  </span>
                  <InfoTooltip text={item.tooltip} align="left" />
                </div>
                <div className="flex items-center gap-2.5 font-mono tabular-nums">
                  <span className="hidden text-[11px] text-zinc-500 md:inline">
                    {item.detail}
                  </span>
                  <span
                    title={tr('Aporta {0} de {1} puntos posibles al Índice Global', earnedPts, maxPts)}
                    className="rounded bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-400"
                  >
                    +{earnedPts}/{maxPts} pts
                  </span>
                  <span className={`w-8 text-right font-semibold ${textColor}`}>
                    {Math.round(item.score)}
                  </span>
                </div>
              </div>
              <div
                className="relative h-2.5 w-full overflow-hidden rounded-full bg-zinc-900 ring-1 ring-inset ring-zinc-800/90"
                title={tr('Puntuación: {0}/100 · Corte rojo/ámbar en 40 · Corte ámbar/verde en 70', Math.round(item.score))}
              >
                {/* Subtle 3-zone background track */}
                <div className="pointer-events-none absolute inset-0 flex">
                  <div className="h-full w-[40%] bg-rose-500/[0.10]" />
                  <div className="h-full w-[30%] bg-amber-500/[0.10]" />
                  <div className="h-full w-[30%] bg-emerald-500/[0.10]" />
                </div>

                {/* Actual pillar fill */}
                <div
                  className={`relative z-10 h-full rounded-full transition-[width,background-color] duration-500 ease-out ${barColor}`}
                  style={{
                    width: revealed ? `${Math.min(100, Math.max(2, item.score))}%` : '0%',
                  }}
                />

                {/* Crisp threshold divider notches at 40 (red/amber) and 70 (amber/green) */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-[40%] z-20 -ml-[1px] w-[2px] bg-[#09090b] shadow-[0_0_0_1px_rgba(255,255,255,0.16)]"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-[70%] z-20 -ml-[1px] w-[2px] bg-[#09090b] shadow-[0_0_0_1px_rgba(255,255,255,0.16)]"
                />
              </div>
              {showFormulas && (
                <div className="font-mono text-[11px] text-zinc-500">
                  {item.formula}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Aligned threshold ruler for all 5 bars */}
      <div
        aria-hidden="true"
        className="relative mt-4 h-5 select-none border-t border-zinc-800/70 pt-1.5 font-mono text-[10px] tabular-nums"
      >
        <span className="absolute left-0 text-zinc-500">0</span>
        <span className="absolute left-[20%] hidden -translate-x-1/2 font-sans text-[9px] uppercase tracking-wider text-rose-400/60 sm:inline">
          {tr('Crítico')}
        </span>
        <span className="absolute left-[40%] -translate-x-1/2 font-semibold text-amber-400/90">
          40
        </span>
        <span className="absolute left-[55%] hidden -translate-x-1/2 font-sans text-[9px] uppercase tracking-wider text-amber-400/60 sm:inline">
          {tr('Congestionado')}
        </span>
        <span className="absolute left-[70%] -translate-x-1/2 font-semibold text-emerald-400/90">
          70
        </span>
        <span className="absolute left-[85%] hidden -translate-x-1/2 font-sans text-[9px] uppercase tracking-wider text-emerald-400/60 sm:inline">
          {tr('Saludable')}
        </span>
        <span className="absolute right-0 text-zinc-500">100</span>
      </div>
    </section>
  );
}
