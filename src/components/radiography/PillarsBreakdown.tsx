import type { HealthScoreResult } from '../../types/github';
import { getScoreTone } from '../../utils/healthScore';
import { InfoTooltip } from '../Tooltip';

interface PillarsBreakdownProps {
  health: HealthScoreResult | null;
  loading: boolean;
}

export function PillarsBreakdown({ health, loading }: PillarsBreakdownProps) {
  if (loading || !health) {
    return (
      <section className="rounded-2xl border border-zinc-800/80 bg-[#111114] p-5">
        <div className="h-4 w-52 animate-pulse rounded bg-zinc-800" />
        <div className="mt-5 space-y-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="space-y-1.5">
              <div className="flex justify-between">
                <div className="h-3.5 w-36 animate-pulse rounded bg-zinc-800" />
                <div className="h-3.5 w-10 animate-pulse rounded bg-zinc-800" />
              </div>
              <div className="h-2 w-full animate-pulse rounded-full bg-zinc-800" />
            </div>
          ))}
        </div>
      </section>
    );
  }

  const { pillars, derived } = health;

  const items = [
    {
      name: 'Absorción mensual (30d)',
      weight: '35%',
      score: pillars.scoreAbsorcion,
      detail: `${derived.absorptionRate30d.toFixed(0)}% cerrados / creados`,
      tooltip:
        'Mide si el equipo cierra al mismo ritmo que recibe tickets nuevos. >= 70 verde (saludable), 40-69 ámbar, < 40 rojo.',
    },
    {
      name: 'Carga de PRs abiertos',
      weight: '25%',
      score: pillars.scorePRs,
      detail: `${derived.prDensity1k.toFixed(1)} PRs / 1k★`,
      tooltip:
        'Penaliza colas grandes de PRs relativos al tamaño del repo, ya que el código sin mergear genera conflictos rápidamente.',
    },
    {
      name: 'Carga de Issues abiertos',
      weight: '15%',
      score: pillars.scoreIssues,
      detail: `${derived.issueDensity1k.toFixed(1)} issues / 1k★`,
      tooltip:
        'Evalúa el volumen real de issues abiertos (excluyendo PRs) por cada 1.000 estrellas.',
    },
    {
      name: 'Equilibrio PR / Issue',
      weight: '15%',
      score: pillars.scoreEquilibrio,
      detail: `Ratio ${derived.prIssueRatio.toFixed(2)}x`,
      tooltip:
        'Un ratio <= 0.5 obtiene 100 puntos. Valores altos revelan que entran más PRs de los que el equipo logra revisar.',
    },
    {
      name: 'Frescura de la cola',
      weight: '10%',
      score: pillars.scoreFrescura,
      detail: `${derived.stalePercentage.toFixed(0)}% estancados (+60d)`,
      tooltip:
        'Porcentaje de la cola abierta con actividad reciente en los últimos 60 días. Cuanto menos estancamiento, mayor puntuación.',
    },
  ];

  return (
    <section className="rounded-2xl border border-zinc-800/80 bg-[#111114] p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">
            Desglose de los 5 pilares
          </h2>
          <p className="text-xs text-zinc-500">
            Fórmula transparente ponderada de 0 a 100
          </p>
        </div>
        <div className="flex items-center gap-3 text-[11px] text-zinc-400">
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
          const tone = getScoreTone(item.score);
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

          return (
            <div key={item.name} className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5">
                  <span className="font-medium text-zinc-200">{item.name}</span>
                  <span className="rounded bg-zinc-800/90 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                    {item.weight}
                  </span>
                  <InfoTooltip text={item.tooltip} align="left" />
                </div>
                <div className="flex items-center gap-2.5 font-mono tabular-nums">
                  <span className="hidden text-[11px] text-zinc-500 sm:inline">
                    {item.detail}
                  </span>
                  <span className={`w-10 text-right font-semibold ${textColor}`}>
                    {Math.round(item.score)}
                  </span>
                </div>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800/90">
                <div
                  className={`h-full rounded-full transition-all duration-700 ease-out ${barColor}`}
                  style={{ width: `${Math.min(100, Math.max(2, item.score))}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
