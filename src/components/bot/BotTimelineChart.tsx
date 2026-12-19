import { tr, translateLabel, locale } from '../../i18n';
import { AlertTriangle, ArrowUpRight, CheckCircle2, KeyRound } from 'lucide-react';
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
import type { BotActivityEvent, BotExactTimeline } from '../../types/github';
import {
  BOT_ACTION_META,
  type BotRepoSummary,
  buildBotBucketGrid,
  buildBotTimeBuckets,
  formatEventDateTime,
} from '../../utils/botMonitor';
import { formatCompactNumber } from '../../utils/format';

interface BotTimelineChartProps {
  events: BotActivityEvent[];
  repoSummaries: BotRepoSummary[];
  fromMs: number;
  toMs: number;
  exactTimeline?: BotExactTimeline;
  samplingStrategy?: 'complete' | 'stratified' | 'recent_only';
  hasHiddenRepos?: boolean;
  hoveredRepoFullName: string | null;
  onHoverRepo: (repoFullName: string | null) => void;
  onOpenRepoRadiography: (repoFullName: string) => void;
  onOpenTokenModal?: () => void;
}

type TimelineGroupMode = 'repo' | 'kind';

function TimelineDarkTooltip({
  active,
  payload,
  mode,
  colorMap,
  highlightedName,
  unitLabel,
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
  unitLabel: string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const meta = payload[0]?.payload;
  const nonZero = payload
    .filter((p) => Number(p.value ?? 0) > 0)
    .sort((a, b) => Number(b.value ?? 0) - Number(a.value ?? 0));

  return (
    <div className="min-w-[225px] rounded-xl border border-zinc-700/90 bg-[#18181c]/95 px-3 py-2.5 text-xs shadow-2xl backdrop-blur-md">
      <div className="mb-2 flex items-center justify-between gap-3 border-b border-zinc-800 pb-1.5 font-mono text-[11px] text-zinc-400">
        <span>{meta?.fullRange ?? ''}</span>
        <span className="text-zinc-200">
          {formatCompactNumber(meta?.total ?? 0)} {unitLabel}
        </span>
      </div>
      {nonZero.length === 0 ? (
        <p className="text-[11px] text-zinc-500">{tr('Sin actividad en este tramo')}</p>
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
                        mode === 'repo'
                          ? name === tr('Otros')
                            ? '#71717a'
                            : colorMap.get(name) ?? item.color
                          : item.color,
                    }}
                  />
                  <span className={mode === 'repo' ? 'font-mono' : ''}>{name}</span>
                </span>
                <span className="font-mono font-semibold tabular-nums text-zinc-100">
                  {formatCompactNumber(Number(item.value ?? 0))}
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
  exactTimeline,
  samplingStrategy,
  hasHiddenRepos = false,
  hoveredRepoFullName,
  onHoverRepo,
  onOpenRepoRadiography,
  onOpenTokenModal,
}: BotTimelineChartProps) {
  const [groupMode, setGroupMode] = useState<TimelineGroupMode>('repo');

  const visibleShortSet = useMemo(
    () => new Set(repoSummaries.map((r) => r.repoShortName)),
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

  const useExactGraphQL = Boolean(exactTimeline && exactTimeline.buckets.length > 0);

  const visibleExactTop = useMemo(
    () =>
      useExactGraphQL && exactTimeline
        ? exactTimeline.topRepos.filter((shortName) => visibleShortSet.has(shortName))
        : [],
    [useExactGraphQL, exactTimeline, visibleShortSet]
  );

  // When filtering repos under high-volume exact GraphQL, exact `byKind` is org-wide and
  // repos outside `topRepos` aren't broken out per bucket -> switch transparently to sampled events
  const useSampledSubsetFallback = Boolean(
    useExactGraphQL &&
      hasHiddenRepos &&
      (groupMode === 'kind' || (groupMode === 'repo' && visibleExactTop.length === 0 && events.length > 0))
  );
  const useExactForCurrentView = Boolean(useExactGraphQL && !useSampledSubsetFallback);

  const localTopRepoNames = useMemo(
    () => repoSummaries.slice(0, 8).map((r) => r.repoShortName),
    [repoSummaries]
  );

  const localBucketed = useMemo(
    () =>
      useExactForCurrentView
        ? null
        : buildBotTimeBuckets(events, fromMs, toMs, localTopRepoNames),
    [locale, useExactForCurrentView, events, fromMs, toMs, localTopRepoNames]
  );

  const granularityLabel = useExactForCurrentView
    ? translateLabel(exactTimeline!.granularityLabel)
    : translateLabel(localBucketed?.granularityLabel ?? tr('por tramo'));

  // Active series keys (respects unified repo hiding/soloing cleanly!)
  const { chartData, seriesKeys } = useMemo(() => {
    if (useExactForCurrentView && exactTimeline) {
      // Keep cached counts while formatting their time intervals in the current locale.
      const { specs } = buildBotBucketGrid(fromMs, toMs);
      const buckets = exactTimeline.buckets.map((bucket, index) => ({
        ...bucket, label: specs[index]?.label ?? bucket.label,
        fullRange: specs[index]?.fullRange ?? bucket.fullRange,
      }));
      if (groupMode === 'repo') {
        const includeOthers = exactTimeline.hasOthers && !hasHiddenRepos;
        const keys = includeOthers ? [...visibleExactTop, tr('Otros')] : visibleExactTop;

        const rows = buckets.map((b) => {
          const row: Record<string, string | number> = {
            label: b.label,
            fullRange: b.fullRange,
            total: 0,
          };
          let sum = 0;
          for (const repoKey of visibleExactTop) {
            const v = b.repoCounts[repoKey] ?? 0;
            row[repoKey] = v;
            sum += v;
          }
          if (includeOthers) {
            const ov = b.repoCounts['Otros'] ?? 0;
            row[tr('Otros')] = ov;
            sum += ov;
          }
          row.total = sum;
          return row;
        });

        return { chartData: rows, seriesKeys: keys };
      }

      // Exact GraphQL by action kind (full unfiltered org/scope)
      const keys = [
        BOT_ACTION_META.pr_created.label,
        BOT_ACTION_META.pr_merged.label,
        BOT_ACTION_META.issue_solved.label,
        BOT_ACTION_META.issue_created.label,
      ];
      const rows = buckets.map((b) => {
        const total =
          b.byKind.pr_created +
          b.byKind.pr_merged +
          b.byKind.issue_solved +
          b.byKind.issue_created;
        return {
          label: b.label,
          fullRange: b.fullRange,
          total,
          [BOT_ACTION_META.pr_created.label]: b.byKind.pr_created,
          [BOT_ACTION_META.pr_merged.label]: b.byKind.pr_merged,
          [BOT_ACTION_META.issue_solved.label]: b.byKind.issue_solved,
          [BOT_ACTION_META.issue_created.label]: b.byKind.issue_created,
        };
      });
      return { chartData: rows, seriesKeys: keys };
    }

    // Complete local/demo, REST, or filtered-subset sampled bucketed path
    const buckets = localBucketed?.buckets ?? [];
    if (groupMode === 'repo') {
      const hasOthers = repoSummaries.length > localTopRepoNames.length;
      const keys = hasOthers ? [...localTopRepoNames, tr('Otros')] : [...localTopRepoNames];
      const topSet = new Set(localTopRepoNames);

      const rows = buckets.map((b) => {
        const row: Record<string, string | number> = {
          label: b.label,
          fullRange: b.fullRange,
          total: b.total,
        };
        let others = 0;
        for (const repo of localTopRepoNames) {
          row[repo] = b.counts[repo] ?? 0;
        }
        for (const [repoName, cnt] of Object.entries(b.counts)) {
          if (!topSet.has(repoName)) others += cnt;
        }
        if (hasOthers) row[tr('Otros')] = others;
        return row;
      });
      return { chartData: rows, seriesKeys: keys };
    }

    const keys = [
      BOT_ACTION_META.pr_created.label,
      BOT_ACTION_META.pr_merged.label,
      BOT_ACTION_META.issue_solved.label,
      BOT_ACTION_META.issue_created.label,
      BOT_ACTION_META.triage_comment.label,
    ];
    const rows = buckets.map((b) => ({
      label: b.label,
      fullRange: b.fullRange,
      total: b.total,
      [BOT_ACTION_META.pr_created.label]: b.byKind.pr_created,
      [BOT_ACTION_META.pr_merged.label]: b.byKind.pr_merged,
      [BOT_ACTION_META.issue_solved.label]: b.byKind.issue_solved,
      [BOT_ACTION_META.issue_created.label]: b.byKind.issue_created,
      [BOT_ACTION_META.triage_comment.label]: b.byKind.triage_comment,
    }));
    return { chartData: rows, seriesKeys: keys };
  }, [
    locale,
    fromMs,
    toMs,
    useExactForCurrentView,
    exactTimeline,
    groupMode,
    visibleExactTop,
    hasHiddenRepos,
    localBucketed,
    repoSummaries.length,
    localTopRepoNames,
  ]);

  const kindColorByLabel = useMemo(
    () =>
      new Map<string, string>([
        [BOT_ACTION_META.pr_created.label, BOT_ACTION_META.pr_created.color],
        [BOT_ACTION_META.pr_merged.label, BOT_ACTION_META.pr_merged.color],
        [BOT_ACTION_META.issue_solved.label, BOT_ACTION_META.issue_solved.color],
        [BOT_ACTION_META.issue_created.label, BOT_ACTION_META.issue_created.color],
        [BOT_ACTION_META.triage_comment.label, BOT_ACTION_META.triage_comment.color],
      ]),
    [locale]
  );

  if (events.length === 0 && !useExactGraphQL) {
    return (
      <div className="mt-4 rounded-xl border border-dashed border-zinc-800 bg-zinc-950/60 px-6 py-12 text-center text-xs text-zinc-400">
        {tr('No hay actividad para graficar en el rango seleccionado.')}
      </div>
    );
  }

  return (
    <div className="mt-4 space-y-5">
      {/* Warning banner ONLY when running unauthenticated REST on a truncated high-volume window */}
      {samplingStrategy === 'recent_only' && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>
              <strong>{tr('Muestra parcial sin token (REST):')}</strong> {tr('GitHub devuelve solo los 100 items más recientes por consulta, por lo que los días anteriores pueden aparecer vacíos en bots muy activos. Conecta un GitHub Token para activar conteos exactos por tramo vía GraphQL.')}
            </span>
          </div>
          {onOpenTokenModal && (
            <button
              type="button"
              onClick={onOpenTokenModal}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-amber-500/20 px-3 py-1.5 text-[11px] font-semibold text-amber-100 hover:bg-amber-500/30"
            >
              <KeyRound className="h-3.5 w-3.5" />
              {tr('Añadir Token')}
            </button>
          )}
        </div>
      )}

      {/* Chart Header + Group Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
          <span>
            {useExactForCurrentView && groupMode === 'repo'
              ? tr('PRs + issues creados exactos por repositorio')
              : tr('Distribución temporal adaptada al rango')}{' '}
            (<span className="font-mono text-zinc-200">{granularityLabel}</span>)
          </span>

          {useExactForCurrentView ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
              <CheckCircle2 className="h-3 w-3" />
              {tr('Conteo exacto GraphQL (sin truncamiento)')}
            </span>
          ) : useSampledSubsetFallback ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 font-mono text-[10px] text-cyan-200">
              {tr('Subconjunto filtrado · muestra estratificada (')}{events.length} {tr('eventos)')}
            </span>
          ) : null}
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
            {tr('Por repositorio')}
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
            {tr('Por tipo de acción')}
          </button>
        </div>
      </div>

      {/* Stacked Bar Timeline Chart */}
      <div className="h-[290px] w-full rounded-xl border border-zinc-800/80 bg-[#0b0b0f] p-3">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={chartData} margin={{ top: 10, right: 12, left: -10, bottom: 2 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} />
            <XAxis
              dataKey="label"
              tick={{ fill: '#a1a1aa', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
              axisLine={{ stroke: '#27272a' }}
              tickLine={false}
              interval="preserveStartEnd"
              minTickGap={18}
            />
            <YAxis
              allowDecimals={false}
              tickFormatter={(v) => formatCompactNumber(Number(v))}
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
                  unitLabel={useExactGraphQL && groupMode === 'repo' ? tr('creados') : tr('acc.')}
                />
              }
            />
            {seriesKeys.map((seriesKey) => {
              const fill =
                groupMode === 'repo'
                  ? seriesKey === tr('Otros')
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
              <th className="px-3.5 py-2.5 font-medium">{tr('Repositorio')}</th>
              <th className="px-3 py-2.5 text-right font-medium">{tr('% Actividad')}</th>
              <th className="px-3 py-2.5 text-right font-medium">{tr('PRs creados')}</th>
              <th className="px-3 py-2.5 text-right font-medium">{tr('PRs mergeados')}</th>
              <th className="px-3 py-2.5 text-right font-medium">{tr('Issues resueltos')}</th>
              <th className="px-3 py-2.5 text-right font-medium">Triage / Issues</th>
              <th className="px-3 py-2.5 text-right font-medium">{tr('Última actividad')}</th>
              <th className="px-3 py-2.5 text-right font-medium">{tr('Salud')}</th>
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
                      title={tr('Abrir radiografía completa de {0}', repo.repoFullName)}
                      className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-300 transition-colors hover:border-indigo-500/40 hover:text-indigo-200"
                    >
                      {tr('Radiografía')}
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
