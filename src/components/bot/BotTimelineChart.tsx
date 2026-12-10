import { ArrowUpRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { BotActivityEvent } from '../../types/github';
import {
  BOT_ACTION_META,
  type BotRepoSummary,
  buildBotTimeBuckets,
  formatEventDateTime,
} from '../../utils/botMonitor';
import { formatCompactNumber } from '../../utils/format';

interface BotTimelineChartProps {
  events: BotActivityEvent[];
  repoSummaries: BotRepoSummary[];
  fromMs: number;
  toMs: number;
  hoveredRepoFullName: string | null;
  onHoverRepo: (repoFullName: string | null) => void;
  onOpenRepoRadiography: (repoFullName: string) => void;
}

type TimelineGroupMode = 'repo' | 'kind';

function TimelineDarkTooltip({
  active,
  payload,
  mode,
  colorMap,
  highlightedName,
}: {
  active?: boolean;
  payload?: Array<{
    name?: string;
    value?: number;
    color?: string;
    payload?: { fullRange?: string; total?: number };
  }>;
  mode: TimelineGroupMode;
  colorMap: Map<string, string>;
  highlightedName?: string | null;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const meta = payload[0]?.payload;
  const nonZero = payload
    .filter((p) => Number(p.value ?? 0) > 0)
    .sort((a, b) => Number(b.value ?? 0) - Number(a.value ?? 0));

  return (
    <div className="min-w-[215px] rounded-xl border border-zinc-700/90 bg-[#18181c]/95 px-3 py-2.5 text-xs shadow-2xl backdrop-blur-md">
      <div className="mb-2 flex items-center justify-between gap-3 border-b border-zinc-800 pb-1.5 font-mono text-[11px] text-zinc-400">
        <span>{meta?.fullRange ?? ''}</span>
        <span className="text-zinc-200">{meta?.total ?? 0} acc.</span>
      </div>
      {nonZero.length === 0 ? (
        <p className="text-[11px] text-zinc-500">Sin actividad en este tramo</p>
      ) : (
        <div className="space-y-1">
          {nonZero.map((item) => {
            const name = String(item.name ?? '');
            const isHi = highlightedName === name;
            return (
              <div
                key={name}
                className={`flex items-center justify-between gap-4 rounded px-1.5 py-0.5 -mx-1.5 text-[11px] ${
                  isHi ? 'bg-zinc-800/90' : ''
                }`}
              >
                <span className="inline-flex items-center gap-1.5 text-zinc-300">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{
                      backgroundColor:
                        mode === 'repo' ? colorMap.get(name) ?? item.color : item.color,
                    }}
                  />
                  <span className={mode === 'repo' ? 'font-mono' : ''}>{name}</span>
                </span>
                <span className="font-mono font-semibold tabular-nums text-zinc-100">
                  {item.value}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function BotTimelineChart({
  events,
  repoSummaries,
  fromMs,
  toMs,
  hoveredRepoFullName,
  onHoverRepo,
  onOpenRepoRadiography,
}: BotTimelineChartProps) {
  const [groupMode, setGroupMode] = useState<TimelineGroupMode>('repo');

  const topRepoNames = useMemo(
    () => repoSummaries.slice(0, 8).map((r) => r.repoShortName),
    [repoSummaries]
  );

  const colorMap = useMemo(
    () => new Map(repoSummaries.map((r) => [r.repoShortName, r.color])),
    [repoSummaries]
  );

  const hoveredShortName = useMemo(() => {
    if (!hoveredRepoFullName) return null;
    const match = repoSummaries.find(
      (r) => r.repoFullName.toLowerCase() === hoveredRepoFullName.toLowerCase()
    );
    return match?.repoShortName ?? null;
  }, [hoveredRepoFullName, repoSummaries]);

  const { buckets, granularityLabel } = useMemo(
    () => buildBotTimeBuckets(events, fromMs, toMs, topRepoNames),
    [events, fromMs, toMs, topRepoNames]
  );

  const chartData = useMemo(() => {
    return buckets.map((b) => {
      if (groupMode === 'repo') {
        const row: Record<string, string | number> = {
          label: b.label,
          fullRange: b.fullRange,
          total: b.total,
        };
        let others = 0;
        const topSet = new Set(topRepoNames);
        for (const repo of topRepoNames) {
          row[repo] = b.counts[repo] ?? 0;
        }
        for (const [repoName, cnt] of Object.entries(b.counts)) {
          if (!topSet.has(repoName)) others += cnt;
        }
        if (repoSummaries.length > topRepoNames.length) {
          row['Otros'] = others;
        }
        return row;
      }

      return {
        label: b.label,
        fullRange: b.fullRange,
        total: b.total,
        [BOT_ACTION_META.pr_created.label]: b.byKind.pr_created,
        [BOT_ACTION_META.pr_merged.label]: b.byKind.pr_merged,
        [BOT_ACTION_META.issue_solved.label]: b.byKind.issue_solved,
        [BOT_ACTION_META.issue_created.label]: b.byKind.issue_created,
        [BOT_ACTION_META.triage_comment.label]: b.byKind.triage_comment,
      };
    });
  }, [buckets, groupMode, topRepoNames, repoSummaries.length]);

  const seriesKeys = useMemo(() => {
    if (groupMode === 'repo') {
      const list = [...topRepoNames];
      if (repoSummaries.length > topRepoNames.length) list.push('Otros');
      return list;
    }
    return [
      BOT_ACTION_META.pr_created.label,
      BOT_ACTION_META.pr_merged.label,
      BOT_ACTION_META.issue_solved.label,
      BOT_ACTION_META.issue_created.label,
      BOT_ACTION_META.triage_comment.label,
    ];
  }, [groupMode, topRepoNames, repoSummaries.length]);

  const kindColorByLabel = useMemo(
    () =>
      new Map<string, string>([
        [BOT_ACTION_META.pr_created.label, BOT_ACTION_META.pr_created.color],
        [BOT_ACTION_META.pr_merged.label, BOT_ACTION_META.pr_merged.color],
        [BOT_ACTION_META.issue_solved.label, BOT_ACTION_META.issue_solved.color],
        [BOT_ACTION_META.issue_created.label, BOT_ACTION_META.issue_created.color],
        [BOT_ACTION_META.triage_comment.label, BOT_ACTION_META.triage_comment.color],
      ]),
    []
  );

  if (events.length === 0) {
    return (
      <div className="mt-4 rounded-xl border border-dashed border-zinc-800 bg-zinc-950/60 px-6 py-12 text-center text-xs text-zinc-400">
        No hay actividad para graficar en el rango seleccionado.
      </div>
    );
  }

  return (
    <div className="mt-4 space-y-5">
      {/* Chart Header + Group Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-zinc-400">
          Distribución temporal adaptada al rango seleccionado (
          <span className="font-mono text-zinc-200">{granularityLabel}</span>)
        </div>

        <div className="inline-flex items-center rounded-lg border border-zinc-800 bg-zinc-950/80 p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setGroupMode('repo')}
            className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
              groupMode === 'repo'
                ? 'bg-zinc-800 text-zinc-100'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Por repositorio
          </button>
          <button
            type="button"
            onClick={() => setGroupMode('kind')}
            className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
              groupMode === 'kind'
                ? 'bg-zinc-800 text-zinc-100'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Por tipo de acción
          </button>
        </div>
      </div>

      {/* Stacked Bar Timeline Chart */}
      <div className="h-[290px] w-full rounded-xl border border-zinc-800/80 bg-[#0b0b0f] p-3">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={chartData} margin={{ top: 10, right: 12, left: -16, bottom: 2 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} />
            <XAxis
              dataKey="label"
              tick={{ fill: '#a1a1aa', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
              axisLine={{ stroke: '#27272a' }}
              tickLine={false}
              interval="preserveStartEnd"
              minTickGap={20}
            />
            <YAxis
              allowDecimals={false}
              tick={{ fill: '#a1a1aa', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
              axisLine={false}
              tickLine={false}
            />
            <RechartsTooltip
              cursor={{ fill: 'rgba(255,255,255,0.04)' }}
              content={
                <TimelineDarkTooltip
                  mode={groupMode}
                  colorMap={colorMap}
                  highlightedName={groupMode === 'repo' ? hoveredShortName : null}
                />
              }
            />
            {seriesKeys.map((seriesKey) => {
              const fill =
                groupMode === 'repo'
                  ? seriesKey === 'Otros'
                    ? '#52525b'
                    : colorMap.get(seriesKey) ?? '#818cf8'
                  : kindColorByLabel.get(seriesKey) ?? '#818cf8';
              const isDimmed =
                groupMode === 'repo' &&
                hoveredShortName !== null &&
                hoveredShortName !== seriesKey;
              return (
                <Bar
                  key={seriesKey}
                  dataKey={seriesKey}
                  stackId="bot"
                  fill={fill}
                  fillOpacity={isDimmed ? 0.2 : 0.9}
                  radius={[2, 2, 0, 0]}
                />
              );
            })}
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Per-Repository Breakdown Table */}
      <div className="overflow-x-auto rounded-xl border border-zinc-800/80 bg-zinc-950/60">
        <table className="w-full min-w-[680px] text-left text-xs">
          <thead>
            <tr className="border-b border-zinc-800/90 text-[11px] text-zinc-400">
              <th className="px-3.5 py-2.5 font-medium">Repositorio</th>
              <th className="px-3 py-2.5 text-right font-medium">% Actividad</th>
              <th className="px-3 py-2.5 text-right font-medium">PRs creados</th>
              <th className="px-3 py-2.5 text-right font-medium">PRs mergeados</th>
              <th className="px-3 py-2.5 text-right font-medium">Issues resueltos</th>
              <th className="px-3 py-2.5 text-right font-medium">Triage / Issues</th>
              <th className="px-3 py-2.5 text-right font-medium">Última actividad</th>
              <th className="px-3 py-2.5 text-right font-medium">Salud</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800/60">
            {repoSummaries.map((repo) => {
              const isHovered =
                hoveredRepoFullName?.toLowerCase() === repo.repoFullName.toLowerCase();
              return (
                <tr
                  key={repo.repoFullName}
                  onMouseEnter={() => onHoverRepo(repo.repoFullName)}
                  onMouseLeave={() => onHoverRepo(null)}
                  className={`transition-colors ${
                    isHovered ? 'bg-zinc-900/90' : 'hover:bg-zinc-900/50'
                  }`}
                >
                  <td className="px-3.5 py-2.5">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: repo.color }}
                      />
                      <a
                        href={repo.repoUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono font-medium text-zinc-100 hover:text-indigo-300"
                      >
                        {repo.repoFullName}
                      </a>
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-zinc-200">
                    {repo.sharePct.toFixed(1)}%
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-indigo-300">
                    {formatCompactNumber(repo.prsCreated)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-300">
                    {formatCompactNumber(repo.prsMerged)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-cyan-300">
                    {formatCompactNumber(repo.issuesSolved)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-purple-300">
                    {formatCompactNumber(repo.triageActions + repo.issuesCreated)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono text-[11px] text-zinc-400">
                    {formatEventDateTime(repo.lastSeenMs)}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => onOpenRepoRadiography(repo.repoFullName)}
                      title={`Abrir radiografía completa de ${repo.repoFullName}`}
                      className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-300 transition-colors hover:border-indigo-500/40 hover:text-indigo-200"
                    >
                      Radiografía
                      <ArrowUpRight className="h-3 w-3" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
