import { useMemo, useState } from 'react';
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
import type { ComparisonMetricKey, RepoAnalysis } from '../../types/github';
import { formatCompactNumber, formatDecimal } from '../../utils/format';
import { getScoreTone } from '../../utils/healthScore';
import { InfoTooltip } from '../Tooltip';

interface ComparisonChartProps {
  items: RepoAnalysis[];
  onSelectRepo: (analysis: RepoAnalysis) => void;
}

interface MetricOption {
  key: ComparisonMetricKey;
  label: string;
  shortLabel: string;
  tooltip: string;
  format: (v: number) => string;
  formatAxis?: (v: number) => string;
  getValue: (item: RepoAnalysis) => number;
  getColor: (item: RepoAnalysis) => string;
}

function toneHex(tone: 'emerald' | 'amber' | 'rose'): string {
  return tone === 'emerald' ? '#10b981' : tone === 'amber' ? '#f59e0b' : '#f43f5e';
}

const METRIC_OPTIONS: MetricOption[] = [
  {
    key: 'globalScore',
    label: 'Índice de Salud (0–100)',
    shortLabel: 'Salud',
    tooltip: 'Puntuación compuesta de 0 a 100 combinando los 5 pilares. Más alto es mejor.',
    format: (v) => `${Math.round(v)} / 100`,
    getValue: (i) => i.health?.globalScore ?? 0,
    getColor: (i) => toneHex(getScoreTone(i.health?.globalScore ?? 0)),
  },
  {
    key: 'absorptionRate30d',
    label: 'Absorción mensual (30d)',
    shortLabel: 'Absorción 30d',
    tooltip: 'Porcentaje de cierres frente a entradas en los últimos 30 días. ≥100% drena la cola; ≥70% verde, 40–69% ámbar, <40% rojo.',
    format: (v) => `${Math.round(v)}%`,
    formatAxis: (v) => `${Math.round(v)}%`,
    getValue: (i) => i.health?.derived.absorptionRate30d ?? 0,
    getColor: (i) => toneHex(getScoreTone(Math.round(i.health?.pillars.scoreAbsorcion ?? 0))),
  },
  {
    key: 'openPrs',
    label: 'PRs abiertos',
    shortLabel: 'PRs abiertos',
    tooltip: 'Número absoluto de Pull Requests abiertos reales (separados de los issues).',
    format: (v) => `${formatCompactNumber(Math.round(v))} PRs`,
    getValue: (i) => i.metrics?.openPrs ?? 0,
    getColor: () => '#818cf8',
  },
  {
    key: 'openIssues',
    label: 'Issues abiertos',
    shortLabel: 'Issues abiertos',
    tooltip: 'Número absoluto de issues abiertos reales sin mezclar con Pull Requests.',
    format: (v) => `${formatCompactNumber(Math.round(v))} issues`,
    getValue: (i) => i.metrics?.openIssues ?? 0,
    getColor: () => '#38bdf8',
  },
  {
    key: 'prIssueRatio',
    label: 'Ratio PR / Issue',
    shortLabel: 'Ratio PR/Iss',
    tooltip: 'Relación entre PRs abiertos e issues abiertos. ≤0.5x óptimo, ≤0.93x verde; >1.2x con >50 PRs alerta de cuello de botella.',
    format: (v) => `${formatDecimal(v, 2)}x`,
    formatAxis: (v) => `${formatDecimal(v, 1)}x`,
    getValue: (i) => i.health?.derived.prIssueRatio ?? 0,
    getColor: (i) => {
      const ratio = i.health?.derived.prIssueRatio ?? 0;
      const openPrs = i.metrics?.openPrs ?? 0;
      if (ratio > 1.2 && openPrs > 50) return '#f43f5e';
      return toneHex(getScoreTone(Math.round(i.health?.pillars.scoreEquilibrio ?? 0)));
    },
  },
  {
    key: 'stalePercentage',
    label: 'Cola estancada (+60d)',
    shortLabel: 'Estancados +60d',
    tooltip: 'Porcentaje de la cola abierta sin actividad desde hace más de 60 días. ≤30% verde, 31–60% ámbar, >60% rojo.',
    format: (v) => `${Math.round(v)}%`,
    formatAxis: (v) => `${Math.round(v)}%`,
    getValue: (i) => i.health?.derived.stalePercentage ?? 0,
    getColor: (i) => toneHex(getScoreTone(Math.round(i.health?.pillars.scoreFrescura ?? 0))),
  },
  {
    key: 'prDensity1k',
    label: 'PRs / 1k estrellas',
    shortLabel: 'PRs / 1k★',
    tooltip: 'Densidad de PRs abiertos por cada 1.000 estrellas (base mínima 100★). ≤17 verde, 18–60 ámbar, >60 rojo.',
    format: (v) => `${formatDecimal(v, 1)} / 1k★`,
    getValue: (i) => i.health?.derived.prDensity1k ?? 0,
    getColor: (i) => toneHex(getScoreTone(Math.round(i.health?.pillars.scorePRs ?? 0))),
  },
  {
    key: 'weightedPressure1k',
    label: 'Presión ponderada',
    shortLabel: 'Presión pond.',
    tooltip: '(PRs × 2 + Issues) por cada 1.000 estrellas. Pondera doble los PRs porque envejecen con conflictos de merge.',
    format: (v) => `${formatDecimal(v, 1)} pts/1k★`,
    getValue: (i) => i.health?.derived.weightedPressure1k ?? 0,
    getColor: (i) => {
      const v = i.health?.derived.weightedPressure1k ?? 0;
      return v <= 60 ? '#10b981' : v <= 150 ? '#f59e0b' : '#f43f5e';
    },
  },
  {
    key: 'stars',
    label: 'Estrellas',
    shortLabel: 'Estrellas',
    tooltip: 'Popularidad total en GitHub para contrastar hype frente a la salud real.',
    format: (v) => `${formatCompactNumber(v)} ★`,
    getValue: (i) => i.metadata?.stars ?? 0,
    getColor: () => '#fbbf24',
  },
];

function truncateLabel(text: string, maxLen = 22): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1)}…`;
}

function ComparisonChartTooltip({
  active,
  payload,
  metric,
}: {
  active?: boolean;
  payload?: Array<{
    value?: number;
    payload?: {
      fullName: string;
      diagnosis: string;
      severity: 'healthy' | 'warning' | 'danger';
      color: string;
    };
  }>;
  metric: MetricOption;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  const val = Number(payload[0]?.value ?? 0);
  if (!row) return null;

  const diagColor =
    row.severity === 'healthy'
      ? 'text-emerald-300'
      : row.severity === 'warning'
        ? 'text-amber-300'
        : 'text-rose-300';

  return (
    <div className="min-w-[215px] rounded-xl border border-zinc-700/90 bg-[#18181c]/95 px-3 py-2.5 text-xs shadow-2xl backdrop-blur-md">
      <div className="font-mono font-semibold text-zinc-100">{row.fullName}</div>
      <div className={`mt-0.5 text-[11px] ${diagColor}`}>{row.diagnosis}</div>
      <div className="mt-2 flex items-center justify-between gap-4 border-t border-zinc-800 pt-1.5 text-[11px]">
        <span className="text-zinc-400">{metric.shortLabel}</span>
        <span className="font-mono font-semibold tabular-nums text-zinc-100">
          {metric.format(val)}
        </span>
      </div>
    </div>
  );
}

export function ComparisonChart({ items, onSelectRepo }: ComparisonChartProps) {
  const [selectedKey, setSelectedKey] = useState<ComparisonMetricKey>('globalScore');

  const activeMetric =
    METRIC_OPTIONS.find((m) => m.key === selectedKey) ?? METRIC_OPTIONS[0];

  const completed = useMemo(
    () => items.filter((i) => i.loadingPhase === 'complete' && i.metadata && i.health),
    [items]
  );

  const chartData = useMemo(() => {
    return completed
      .map((item) => ({
        fullName: item.fullName,
        shortName: item.metadata?.name ?? item.fullName,
        value: activeMetric.getValue(item),
        color: activeMetric.getColor(item),
        diagnosis: item.health?.diagnosis.label ?? '',
        severity: item.health?.diagnosis.severity ?? 'warning',
        analysis: item,
      }))
      .sort((a, b) => b.value - a.value);
  }, [completed, activeMetric]);

  if (completed.length === 0) return null;

  const chartHeight = Math.max(220, chartData.length * 42 + 36);

  return (
    <section className="rounded-2xl border border-zinc-800/80 bg-[#111114] p-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex items-center gap-1.5">
            <h2 className="text-sm font-semibold text-zinc-100">
              Comparativa visual — {activeMetric.label}
            </h2>
            <InfoTooltip text={activeMetric.tooltip} align="left" />
          </div>
          <p className="mt-0.5 text-xs text-zinc-500">
            Ordenado de mayor a menor · Haz clic en cualquier barra para abrir su radiografía
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {METRIC_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => setSelectedKey(opt.key)}
              className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                opt.key === selectedKey
                  ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200'
                  : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
              }`}
            >
              {opt.shortLabel}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 w-full" style={{ height: chartHeight }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={chartData}
            layout="vertical"
            margin={{ top: 4, right: 24, left: 10, bottom: 4 }}
          >
            <CartesianGrid strokeDasharray="3 3" stroke="#27272a" horizontal={false} />
            <XAxis
              type="number"
              domain={
                selectedKey === 'globalScore' || selectedKey === 'stalePercentage'
                  ? [0, 100]
                  : [0, 'auto']
              }
              tick={{ fill: '#71717a', fontSize: 11 }}
              axisLine={{ stroke: '#27272a' }}
              tickLine={false}
              tickFormatter={(v: number) =>
                activeMetric.formatAxis ? activeMetric.formatAxis(v) : formatCompactNumber(v)
              }
            />
            <YAxis
              type="category"
              dataKey="fullName"
              width={165}
              tick={{ fill: '#d4d4d8', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' }}
              axisLine={false}
              tickLine={false}
              tickFormatter={(lbl: string) => truncateLabel(lbl, 22)}
            />
            <RechartsTooltip
              cursor={{ fill: 'rgba(255,255,255,0.04)' }}
              content={<ComparisonChartTooltip metric={activeMetric} />}
            />
            <Bar
              dataKey="value"
              radius={[0, 6, 6, 0]}
              barSize={22}
              className="cursor-pointer"
              onClick={(entry) => {
                const payload = entry as unknown as { analysis?: RepoAnalysis };
                if (payload?.analysis) {
                  onSelectRepo(payload.analysis);
                }
              }}
            >
              {chartData.map((entry) => (
                <Cell key={entry.fullName} fill={entry.color} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}
