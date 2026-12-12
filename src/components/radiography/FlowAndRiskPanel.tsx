import { AlertTriangle, GitMerge, Hourglass, Users } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { HealthScoreResult, RepoActivityMetrics } from '../../types/github';
import { InfoTooltip } from '../Tooltip';

interface FlowAndRiskPanelProps {
  metrics: RepoActivityMetrics | null;
  health: HealthScoreResult | null;
  loading: boolean;
}

export function FlowAndRiskPanel({ metrics, health, loading }: FlowAndRiskPanelProps) {
  if (loading || !metrics || !health) {
    return (
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="h-72 animate-pulse rounded-2xl border border-zinc-800/80 bg-[#111114] p-5" />
        <div className="h-72 animate-pulse rounded-2xl border border-zinc-800/80 bg-[#111114] p-5" />
      </section>
    );
  }

  const netDelta = metrics.created30d - metrics.closed30d;
  const flowData = [
    {
      name: 'Entradas (30d)',
      value: metrics.created30d,
      color: '#818cf8',
    },
    {
      name: 'Salidas (30d)',
      value: metrics.closed30d,
      color: '#10b981',
    },
    ...(metrics.mergedPrs30d !== null
      ? [
          {
            name: 'PRs mergeados',
            value: metrics.mergedPrs30d,
            color: '#38bdf8',
          },
        ]
      : []),
  ];

  const stalePct = health.derived.stalePercentage;
  const totalOpen = metrics.openIssues + metrics.openPrs;
  // Strictly aligned with Frescura pillar (70/40 -> <=30% emerald, 31-60% amber, >60% rose)
  const staleColor =
    stalePct > 60 ? 'bg-rose-500' : stalePct > 30 ? 'bg-amber-500' : 'bg-emerald-500';

  const { busFactor } = metrics;
  const highBusFactorRisk = busFactor.top2Pct > 70 && busFactor.totalSampled >= 5;
  const busFactorTooltip =
    busFactor.source === 'recent_commits'
      ? `Mide qué porcentaje de los últimos ${busFactor.totalSampled} commits concentran el top 1, top 2 y top 3 de autores. Si el top 2 supera el 70% (con ≥5 commits), existe riesgo de concentración.`
      : `Mide la concentración de actividad entre los top contribuidores históricos del repositorio (${busFactor.totalSampled} commits contabilizados). Si el top 2 supera el 70%, existe dependencia crítica.`;

  return (
    <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {/* Left: 30-day Flow Chart */}
      <div className="flex flex-col justify-between rounded-2xl border border-zinc-800/80 bg-[#111114] p-5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5">
              <h2 className="text-sm font-semibold text-zinc-100">
                Flujo de entradas vs. salidas (30d)
              </h2>
              <InfoTooltip text="Compara issues y PRs creados frente a los cerrados en los últimos 30 días. Si las salidas superan o igualan las entradas, la cola no crece." />
            </div>
            <p className="mt-0.5 text-xs text-zinc-500">
              Balance neto:{' '}
              <span
                className={`font-mono font-medium ${
                  netDelta <= 0 ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {netDelta > 0 ? `+${netDelta} en cola` : `${netDelta} en cola`}
              </span>
            </p>
          </div>

          {metrics.mergedPrs30d !== null && (
            <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/25 bg-sky-500/10 px-2.5 py-1 font-mono text-[11px] text-sky-300">
              <GitMerge className="h-3 w-3" />
              {metrics.mergedPrs30d} merges
            </span>
          )}
        </div>

        <div className="mt-4 h-52 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={flowData} margin={{ top: 10, right: 8, left: -18, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} />
              <XAxis
                dataKey="name"
                tick={{ fill: '#a1a1aa', fontSize: 11 }}
                axisLine={{ stroke: '#27272a' }}
                tickLine={false}
              />
              <YAxis
                tick={{ fill: '#71717a', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                allowDecimals={false}
              />
              <RechartsTooltip
                cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                contentStyle={{
                  backgroundColor: '#18181c',
                  border: '1px solid #3f3f46',
                  borderRadius: '10px',
                  fontSize: '12px',
                  color: '#f4f4f5',
                }}
                labelStyle={{ color: '#a1a1aa', fontWeight: 500, marginBottom: '2px' }}
                itemStyle={{ color: '#f4f4f5', fontWeight: 600 }}
                formatter={(value: number) => [`${value} elementos`, 'Volumen']}
              />
              <Bar dataKey="value" radius={[6, 6, 0, 0]} maxBarSize={54}>
                {flowData.map((entry) => (
                  <Cell key={entry.name} fill={entry.color} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Right: Stale Queue + Bus Factor */}
      <div className="flex flex-col gap-4 rounded-2xl border border-zinc-800/80 bg-[#111114] p-5">
        {/* Stale queue */}
        <div>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Hourglass className="h-3.5 w-3.5 text-zinc-400" />
              <h2 className="text-sm font-semibold text-zinc-100">
                Cola estancada (+60 días sin actividad)
              </h2>
              <InfoTooltip
                text="Porcentaje de PRs e issues abiertos cuya última actualización fue hace más de 60 días. Verde: ≤ 30% (pilar Frescura ≥70). Ámbar: 31–60%. Rojo: > 60%."
                align="right"
              />
            </div>
            <span className="font-mono text-sm font-semibold tabular-nums text-zinc-100">
              {stalePct.toFixed(0)}%
            </span>
          </div>

          <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-zinc-800">
            <div
              className={`h-full rounded-full transition-all duration-700 ${staleColor}`}
              style={{ width: `${Math.min(100, Math.max(stalePct > 0 ? 3 : 0, stalePct))}%` }}
            />
          </div>
          <p className="mt-1.5 text-xs text-zinc-500">
            <span className="font-mono text-zinc-300">{metrics.staleOpen60d}</span> de{' '}
            <span className="font-mono text-zinc-300">{totalOpen}</span> tickets abiertos llevan
            más de 2 meses sin movimiento.
          </p>
        </div>

        <div className="h-px bg-zinc-800/80" />

        {/* Bus Factor */}
        <div className="flex-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Users className="h-3.5 w-3.5 text-zinc-400" />
              <h3 className="text-sm font-semibold text-zinc-100">
                Concentración / Bus Factor
              </h3>
              <InfoTooltip
                text={busFactorTooltip}
                align="right"
              />
            </div>
            <span className="font-mono text-[11px] text-zinc-500">
              {busFactor.source === 'recent_commits'
                ? `Últimos ${busFactor.totalSampled} commits`
                : 'Top contribuidores'}
            </span>
          </div>

          <div className="mt-3 grid grid-cols-3 gap-2">
            <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 px-2.5 py-2">
              <div className="text-[11px] text-zinc-500">Top 1 autor</div>
              <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-zinc-100">
                {busFactor.top1Pct.toFixed(0)}%
              </div>
            </div>
            <div
              className={`rounded-xl border px-2.5 py-2 ${
                highBusFactorRisk
                  ? 'border-amber-500/40 bg-amber-500/10'
                  : 'border-zinc-800/80 bg-zinc-950/60'
              }`}
            >
              <div className="text-[11px] text-zinc-500">Top 2 autores</div>
              <div
                className={`mt-0.5 font-mono text-lg font-bold tabular-nums ${
                  highBusFactorRisk ? 'text-amber-300' : 'text-zinc-100'
                }`}
              >
                {busFactor.top2Pct.toFixed(0)}%
              </div>
            </div>
            <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 px-2.5 py-2">
              <div className="text-[11px] text-zinc-500">Top 3 autores</div>
              <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-zinc-100">
                {busFactor.top3Pct.toFixed(0)}%
              </div>
            </div>
          </div>

          {highBusFactorRisk && (
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>
                Riesgo de concentración: 1–2 personas concentran el{' '}
                <strong className="font-mono">{busFactor.top2Pct.toFixed(0)}%</strong> de la
                actividad reciente.
              </span>
            </div>
          )}

          {busFactor.topContributors.length > 0 && (
            <div className="mt-3 space-y-1.5">
              {busFactor.topContributors.slice(0, 3).map((c) => (
                <div key={c.login} className="flex items-center gap-2 text-xs">
                  <span className="w-28 truncate font-mono text-zinc-300">{c.login}</span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-800">
                    <div
                      className="h-full rounded-full bg-indigo-400/80"
                      style={{ width: `${Math.min(100, c.percentage)}%` }}
                    />
                  </div>
                  <span className="w-10 text-right font-mono tabular-nums text-zinc-400">
                    {c.percentage.toFixed(0)}%
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
