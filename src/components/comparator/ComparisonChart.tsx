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
  getValue: (item: RepoAnalysis) => number;
  getColor: (item: RepoAnalysis) => string;
}

const METRIC_OPTIONS: MetricOption[] = [
  {
    key: 'globalScore',
    label: 'Índice de Salud (0–100)',
    shortLabel: 'Salud',
    tooltip: 'Puntuación compuesta de 0 a 100 combinando los 5 pilares. Más alto es mejor.',
    format: (v) => `${Math.round(v)} / 100`,
    getValue: (i) => i.health?.globalScore ?? 0,
    getColor: (i) => {
      const tone = getScoreTone(i.health?.globalScore ?? 0);
      return tone === 'emerald' ? '#10b981' : tone === 'amber' ? '#f59e0b' : '#f43f5e';
    },
  },
  {
    key: 'openPrs',
    label: 'PRs abiertos',
    shortLabel: 'PRs abiertos',
    tooltip: 'Número absoluto de Pull Requests abiertos reales (obtenidos vía Search API).',
    format: (v) => `${Math.round(v)} PRs`,
    getValue: (i) => i.metrics?.openPrs ?? 0,
    getColor: () => '#818cf8',
  },
  {
    key: 'openIssues',
    label: 'Issues abiertos',
    shortLabel: 'Issues abiertos',
    tooltip: 'Número absoluto de issues abiertos reales sin mezclar con Pull Requests.',
    format: (v) => `${Math.round(v)} issues`,
    getValue: (i) => i.metrics?.openIssues ?? 0,
    getColor: () => '#38bdf8',
  },
  {
    key: 'prDensity1k',
    label: 'PRs / 1k estrellas',
    shortLabel: 'PRs / 1k★',
    tooltip: 'Densidad de PRs abiertos por cada 1.000 estrellas (base mínima 100★). Menor valor indica menos cola pendiente.',
    format: (v) => `${formatDecimal(v, 1)} / 1k★`,
    getValue: (i) => i.health?.derived.prDensity1k ?? 0,
    getColor: (i) => {
      const v = i.health?.derived.prDensity1k ?? 0;
      return v <= 18 ? '#10b981' : v <= 45 ? '#f59e0b' : '#f43f5e';
    },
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
              domain={selectedKey === 'globalScore' ? [0, 100] : [0, 'auto']}
              tick={{ fill: '#71717a', fontSize: 11 }}
              axisLine={{ stroke: '#27272a' }}
              tickLine={false}
            />
            <YAxis
              type="category"
              dataKey="fullName"
              width={165}
              tick={{ fill: '#d4d4d8', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' }}
              axisLine={false}
              tickLine={false}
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
              formatter={(value: number) => [activeMetric.format(value), activeMetric.label]}
              labelFormatter={(label: string) => label}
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
