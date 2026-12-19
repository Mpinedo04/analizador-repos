import { tr, translateLabel } from '../../i18n';
import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ComparisonMetricKey, RepoAnalysis } from '../../types/github';
import { formatCompactNumber } from '../../utils/format';
import { METRIC_OPTIONS, type MetricOption } from './metrics';
import { InfoTooltip } from '../Tooltip';

interface ComparisonChartProps {
  items: RepoAnalysis[];
  onSelectRepo: (analysis: RepoAnalysis) => void;
}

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
      <div className={`mt-0.5 text-[11px] ${diagColor}`}>{translateLabel(row.diagnosis)}</div>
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
  const [pair, setPair] = useState<string[]>([]);
  const [selectedKey, setSelectedKey] = useState<ComparisonMetricKey>('globalScore');

  const activeMetric = METRIC_OPTIONS.find((m) => m.key === selectedKey) ?? METRIC_OPTIONS[0];

  const completed = useMemo(
    () => items.filter((i) => i.loadingPhase === 'complete' && i.metadata && i.health),
    [items]
  );

  const focused =
    pair.length === 2 && pair.every((name) => completed.some((item) => item.fullName === name));
  const chartData = useMemo(() => {
    return completed
      .filter((item) => !focused || pair.includes(item.fullName))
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
  }, [completed, activeMetric, focused, pair]);

  if (completed.length === 0) return null;

  const chartHeight = Math.max(130, chartData.length * 42 + 36);

  return (
    <section className="rp-panel sm:p-6">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex items-center gap-1.5">
            <h2 className="rp-report-title">
              {activeMetric.label}
            </h2>
            <InfoTooltip text={activeMetric.tooltip} align="left" />
          </div>
          <p className="mt-0.5 text-xs text-zinc-500">
            {tr('Ordenado de mayor a menor · Haz clic en cualquier barra para abrir su radiografía')}
          </p>
        </div>

        <div className="rp-metrics flex flex-wrap gap-1.5">
          {METRIC_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              aria-pressed={opt.key === selectedKey}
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

      {completed.length >= 2 && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            className="rp-control"
            aria-pressed={focused}
            onClick={() =>
              setPair(focused ? [] : completed.slice(0, 2).map((item) => item.fullName))
            }
          >
            {focused ? tr('Ver todos') : tr('Cara a cara')}
          </button>
          {focused &&
            pair.map((name, index) => (
              <select
                key={index}
                aria-label={tr('Repositorio {0} para comparar', index + 1)}
                value={name}
                className="max-w-full rounded-lg border border-indigo-400/40 bg-zinc-900 p-2 text-indigo-200"
                onChange={(event) =>
                  setPair(pair.map((v, i) => (i === index ? event.target.value : v)))
                }
              >
                {completed.map((item) => (
                  <option key={item.fullName} disabled={pair[1 - index] === item.fullName}>
                    {item.fullName}
                  </option>
                ))}
              </select>
            ))}
        </div>
      )}
      <div className="invisible h-0 overflow-hidden sm:visible sm:h-auto">
        <div style={{ height: chartHeight }} className="mt-3">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={chartData}
              layout="vertical"
              margin={{ top: 4, right: 84, left: 0, bottom: 4 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#27272a" horizontal={false} />
              <XAxis
                type="number"
                domain={
                  selectedKey === 'globalScore' || selectedKey === 'stalePercentage'
                    ? [0, 100]
                    : [0, 'auto']
                }
                tick={{ fill: '#9797af', fontSize: 12 }}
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
                tick={{ fill: '#d4d4d8', fontSize: 12, fontFamily: 'JetBrains Mono, monospace' }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(lbl: string) =>
                  truncateLabel(
                    chartData.every(
                      (row) =>
                        row.analysis.metadata?.owner === chartData[0].analysis.metadata?.owner
                    )
                      ? (lbl.split('/').pop() ?? lbl)
                      : lbl,
                    22
                  )
                }
              />
              <RechartsTooltip
                cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                content={<ComparisonChartTooltip metric={activeMetric} />}
              />
              <Bar
                dataKey="value"
                radius={[5, 5, 5, 5]}
                barSize={18}
                className="cursor-pointer"
                onClick={(entry) => {
                  const payload = entry as unknown as { analysis?: RepoAnalysis };
                  if (payload?.analysis) {
                    onSelectRepo(payload.analysis);
                  }
                }}
              >
                <LabelList
                  dataKey="value"
                  position="right"
                  fill="#e4e4e7"
                  fontSize={12}
                  offset={8}
                  formatter={(v: number) => activeMetric.format(Number(v))}
                />
                {chartData.map((entry) => (
                  <Cell key={entry.fullName} fill={entry.color} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
      <div className="mt-3 space-y-3 sm:hidden">
        {chartData.map((row) => (
          <button
            type="button"
            key={row.fullName}
            className="block w-full text-left text-xs"
            onClick={() => onSelectRepo(row.analysis)}
          >
            <span className="flex items-center justify-between gap-2">
              <span className="truncate">{row.fullName}</span>
              <strong className="shrink-0 font-mono">{activeMetric.format(row.value)}</strong>
            </span>
            <span className="mt-1.5 block rounded-full bg-zinc-800">
              <span
                className="block h-2 rounded-full"
                style={{
                  background: row.color,
                  width: `${(100 * row.value) / (['globalScore', 'stalePercentage'].includes(selectedKey) ? 100 : Math.max(1, chartData[0].value))}%`,
                }}
              />
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
