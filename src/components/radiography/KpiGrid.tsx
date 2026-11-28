import { Activity, CircleDot, GitPullRequest, Scale } from 'lucide-react';
import type { HealthScoreResult, RepoActivityMetrics } from '../../types/github';
import { formatCompactNumber, formatDecimal } from '../../utils/format';
import { InfoTooltip } from '../Tooltip';

interface KpiGridProps {
  metrics: RepoActivityMetrics | null;
  health: HealthScoreResult | null;
  loading: boolean;
}

export function KpiGrid({ metrics, health, loading }: KpiGridProps) {
  if (loading || !metrics || !health) {
    return (
      <section className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, idx) => (
          <div
            key={idx}
            className="rounded-2xl border border-zinc-800/80 bg-[#111114] p-4"
          >
            <div className="h-3.5 w-28 animate-pulse rounded bg-zinc-800" />
            <div className="mt-3 h-7 w-20 animate-pulse rounded bg-zinc-800" />
            <div className="mt-2.5 h-3 w-36 animate-pulse rounded bg-zinc-800/70" />
          </div>
        ))}
      </section>
    );
  }

  const { derived } = health;

  const kpis = [
    {
      label: 'PRs / 1k estrellas',
      value: formatDecimal(derived.prDensity1k, 1),
      subtext: `${formatCompactNumber(metrics.openPrs)} PRs abiertos reales`,
      icon: GitPullRequest,
      tone:
        derived.prDensity1k <= 18
          ? 'text-emerald-400'
          : derived.prDensity1k <= 45
            ? 'text-amber-400'
            : 'text-rose-400',
      tooltip:
        'Pull Requests abiertos por cada 1.000 estrellas (mín. base 100★). Bueno: < 18. Alto (> 45) indica cola de código sin revisar.',
    },
    {
      label: 'Issues / 1k estrellas',
      value: formatDecimal(derived.issueDensity1k, 1),
      subtext: `${formatCompactNumber(metrics.openIssues)} issues reales (sin PRs)`,
      icon: CircleDot,
      tone:
        derived.issueDensity1k <= 35
          ? 'text-emerald-400'
          : derived.issueDensity1k <= 85
            ? 'text-amber-400'
            : 'text-rose-400',
      tooltip:
        'Issues abiertos reales (separados de los PRs) por cada 1.000 estrellas. Bueno: < 35. Muy alto (> 85) señala acumulación de bugs o peticiones.',
    },
    {
      label: 'Absorción (30d)',
      value: `${formatDecimal(derived.absorptionRate30d, 0)}%`,
      subtext: `${metrics.closed30d} cerrados vs ${metrics.created30d} nuevos`,
      icon: Activity,
      tone:
        derived.absorptionRate30d >= 85
          ? 'text-emerald-400'
          : derived.absorptionRate30d >= 55
            ? 'text-amber-400'
            : 'text-rose-400',
      tooltip:
        'Porcentaje de tickets cerrados frente a los creados en los últimos 30 días. Bueno: >= 85% (cola estable o decreciendo). Malo: < 50%.',
    },
    {
      label: 'Ratio PR / Issue',
      value: `${formatDecimal(derived.prIssueRatio, 2)}x`,
      subtext: `Presión pond.: ${formatDecimal(derived.weightedPressure1k, 1)} / 1k★`,
      icon: Scale,
      tone:
        derived.prIssueRatio <= 0.6
          ? 'text-emerald-400'
          : derived.prIssueRatio <= 1.2
            ? 'text-amber-400'
            : 'text-rose-400',
      tooltip:
        'Relación entre PRs abiertos e Issues abiertos. Bueno: <= 0.6x. Por encima de 1.2x con muchos PRs sugiere cuello de botella en revisión o CI.',
    },
  ];

  return (
    <section className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
      {kpis.map((kpi) => {
        const Icon = kpi.icon;
        return (
          <div
            key={kpi.label}
            className="rounded-2xl border border-zinc-800/80 bg-[#111114] p-4 transition-colors hover:border-zinc-700/80"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">
                <Icon className="h-3.5 w-3.5 text-zinc-500" />
                <span>{kpi.label}</span>
              </div>
              <InfoTooltip text={kpi.tooltip} align="right" />
            </div>

            <div className={`mt-2.5 font-mono text-2xl font-bold tabular-nums ${kpi.tone}`}>
              {kpi.value}
            </div>

            <p className="mt-1.5 truncate text-xs text-zinc-500">{kpi.subtext}</p>
          </div>
        );
      })}
    </section>
  );
}
