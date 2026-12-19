import { filterCommits, type RadarGroup } from '../../utils/attribution';
import { tr } from '../../i18n';
import {
  AlertTriangle,
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  Calendar,
  GitBranch,
  KeyRound,
  Loader2,
  Sparkles,
  Users,
  Zap,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { fetchPortfolioDevelopersByRange } from '../../services/githubApi';
import type { DeveloperRangeKey, PortfolioDevelopersBundle } from '../../types/github';
import { formatCompactNumber } from '../../utils/format';
import {
  type DeveloperSortBy,
  type RepoAttentionEntry,
  type SortDirection,
  aggregateAndSortDevelopers,
  buildDemoDevelopersBundle,
} from '../../utils/portfolioAttention';

interface SharedDevelopersPanelProps {
  group: RadarGroup;
  entries: RepoAttentionEntry[];
  visibleRepos: Set<string>;
  hasToken: boolean;
  isDemo: boolean;
  hoveredRepoName: string | null;
  onHoverRepo: (fullName: string | null) => void;
  onSelectRepo: (fullName: string) => void;
  onOpenTokenModal: () => void;
}

const DEV_RANGES: Array<{ key: DeveloperRangeKey; label: string; description: string }> = [
  { key: '24h', get label() { return tr('Últimas 24h'); }, get description() { return tr('Commits de las últimas 24 horas'); } },
  { key: '7d', get label() { return tr('1 semana'); }, get description() { return tr('Commits de los últimos 7 días'); } },
  { key: '30d', get label() { return tr('1 mes'); }, get description() { return tr('Commits de los últimos 30 días'); } },
  { key: '90d', get label() { return tr('3 meses'); }, get description() { return tr('Commits de los últimos 90 días'); } },
  { key: 'all', get label() { return tr('Desde creación'); }, get description() { return tr('Historial completo desde la creación de cada repo'); } },
];

const SORT_OPTIONS: Array<{ key: DeveloperSortBy; label: string }> = [
  { key: 'repos', get label() { return tr('Nº repos'); } },
  { key: 'commits', label: 'Commits' },
  { key: 'repoPct', get label() { return tr('% proyecto'); } },
];

export function SharedDevelopersPanel({
  group,
  entries,
  visibleRepos,
  hasToken,
  isDemo,
  hoveredRepoName,
  onHoverRepo,
  onSelectRepo,
  onOpenTokenModal,
}: SharedDevelopersPanelProps) {
  const [range, setRange] = useState<DeveloperRangeKey>('30d');
  const [sortBy, setSortBy] = useState<DeveloperSortBy>('repos');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [targetRepoFullName, setTargetRepoFullName] = useState<string | null>(null);
  const [onlyShared, setOnlyShared] = useState(false);
  const [showAllDevs, setShowAllDevs] = useState(false);

  const [bundlesByRange, setBundlesByRange] = useState<
    Partial<Record<DeveloperRangeKey, PortfolioDevelopersBundle>>
  >({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  const entriesSignature = useMemo(
    () => entries.map((e) => e.fullName.toLowerCase()).join('|'),
    [entries]
  );

  // Reset cached bundles when analyzed repository set changes
  useEffect(() => {
    setBundlesByRange({});
    setError(null);
    setLoading(false);
    setTargetRepoFullName(null);
    setShowAllDevs(false);
  }, [entriesSignature, isDemo, hasToken]);

  // Clear targeted project filter if that repo was hidden in the Radar
  useEffect(() => {
    if (targetRepoFullName && !visibleRepos.has(targetRepoFullName.toLowerCase())) {
      setTargetRepoFullName(null);
    }
  }, [targetRepoFullName, visibleRepos]);

  const source = bundlesByRange[range] ?? null;
  const activeBundle = useMemo(() => source ? filterCommits(source, group) : null, [source, group]);
  const unknownCommits = source?.repos.filter(r => visibleRepos.has(r.fullName.toLowerCase()))
    .flatMap(r => r.contributors).reduce((sum, c) => sum + (c.kind === 'unknown' ? c.commits : 0), 0) ?? 0;

  // Fetch time-aligned contributor activity for the chosen range
  useEffect(() => {
    if (entries.length === 0) return;
    if (activeBundle) {
      setError(null);
      setLoading(false);
      return;
    }

    if (isDemo) {
      const demoBundle = buildDemoDevelopersBundle(entries, range);
      setBundlesByRange((prev) => ({ ...prev, [range]: demoBundle }));
      setError(null);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetchPortfolioDevelopersByRange(
      entries.map((e) => ({ fullName: e.fullName, shortName: e.shortName })),
      range,
      { signal: controller.signal }
    )
      .then((res) => {
        if (!controller.signal.aborted) {
          setBundlesByRange((prev) => ({ ...prev, [range]: res }));
        }
      })
      .catch((err) => {
        if ((err as Error)?.name === 'AbortError') return;
        setError(
          err instanceof Error
            ? err.message
            : tr('No se pudieron cargar los commits por rango desde GitHub.')
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [entries, range, activeBundle, isDemo, retryTick]);

  const colorByFullName = useMemo(
    () => new Map(entries.map((e) => [e.fullName.toLowerCase(), e.color])),
    [entries]
  );

  const visibleEntries = useMemo(
    () => entries.filter((e) => visibleRepos.has(e.fullName.toLowerCase())),
    [entries, visibleRepos]
  );

  const sortedDevelopers = useMemo(() => {
    if (!activeBundle) return [];
    return aggregateAndSortDevelopers({
      bundle: activeBundle,
      visibleRepoKeys: visibleRepos,
      colorByFullName,
      sortBy,
      sortDir,
      targetRepoFullName: sortBy === 'repoPct' ? targetRepoFullName : null,
      onlyShared,
    });
  }, [
    activeBundle,
    visibleRepos,
    colorByFullName,
    sortBy,
    sortDir,
    targetRepoFullName,
    onlyShared,
  ]);

  const visibleRepoStats = useMemo(() => {
    if (!activeBundle) {
      return {
        totalCommits: 0,
        sharedCount: 0,
        totalDevs: 0,
        loadedVisibleCount: 0,
        truncatedRepos: [] as string[],
      };
    }
    const visibleData = activeBundle.repos.filter((r) =>
      visibleRepos.has(r.fullName.toLowerCase())
    );
    const totalCommits = visibleData.reduce((acc, r) => acc + r.sampledCommits, 0);
    const truncatedRepos = (source?.repos ?? [])
      .filter(r => r.truncated && visibleRepos.has(r.fullName.toLowerCase()))
      .map((r) =>
        range === 'all'
          ? `${r.shortName} (top ${r.contributors.length})`
          : `${r.shortName} (${r.sampledCommits}/${r.totalCommitsInRange})`
      );

    // Count all unique & shared developers over visible repos (before onlyShared filter)
    const allDevs = aggregateAndSortDevelopers({
      bundle: activeBundle,
      visibleRepoKeys: visibleRepos,
      colorByFullName,
      sortBy: 'repos',
      sortDir: 'desc',
      targetRepoFullName: null,
      onlyShared: false,
    });

    return {
      totalCommits,
      totalDevs: allDevs.length,
      sharedCount: allDevs.filter((d) => d.repos.length >= 2).length,
      loadedVisibleCount: visibleData.length,
      truncatedRepos,
    };
  }, [activeBundle, source, visibleRepos, colorByFullName, range]);

  const activeRangeMeta = DEV_RANGES.find((r) => r.key === range) ?? DEV_RANGES[2];
  const hoveredKey = hoveredRepoName ? hoveredRepoName.toLowerCase() : null;
  // Only dim cards/bars when the hovered repo is actually visible in the Radar
  const activeHoveredKey = hoveredKey && visibleRepos.has(hoveredKey) ? hoveredKey : null;
  const targetShortName = targetRepoFullName
    ? visibleEntries.find(
        (e) => e.fullName.toLowerCase() === targetRepoFullName.toLowerCase()
      )?.shortName ?? null
    : null;

  const displayedDevelopers = showAllDevs
    ? sortedDevelopers
    : sortedDevelopers.slice(0, 12);

  return (
    <div className="mt-4 space-y-3.5">
      <p className="text-xs text-zinc-400">{tr('Commits por autor. Sin cuenta identificada en la muestra: {0}.', unknownCommits)} {tr('Porcentaje entre los commits del grupo seleccionado.')}</p>
      {/* Control Bar: Time Range + Sort Controls + Shared Filter */}
      <div className="flex flex-col gap-3 rounded-xl border border-zinc-800/80 bg-zinc-950/70 p-3.5">
        {/* Row 1: Time Range Selector */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-400">
              <Calendar className="h-3.5 w-3.5 text-indigo-400" />
              {tr('Rango:')}
            </span>
            {DEV_RANGES.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => {
                  setRange(r.key);
                  setError(null);
                  setShowAllDevs(false);
                }}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  range === r.key
                    ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200'
                    : 'border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setOnlyShared((prev) => !prev)}
            aria-pressed={onlyShared}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
              onlyShared
                ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200'
                : 'border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
            }`}
          >
            <Users className="h-3 w-3" />
            {tr('Solo compartidos (≥2 repos)')}
          </button>
        </div>

        {/* Row 2: Sort Selector + Project Picker (when sorting by %) + Direction Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/70 pt-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-zinc-400">{tr('Ordenar por:')}</span>
            <div className="inline-flex items-center rounded-lg border border-zinc-800 bg-zinc-900/80 p-0.5 text-[11px]">
              {SORT_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setSortBy(opt.key)}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                    sortBy === opt.key
                      ? 'bg-zinc-800 text-zinc-100'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {sortBy === 'repoPct' && (
              <select
                aria-label={tr('Seleccionar proyecto para ordenar por porcentaje')}
                value={targetRepoFullName ?? '__any__'}
                onChange={(e) =>
                  setTargetRepoFullName(e.target.value === '__any__' ? null : e.target.value)
                }
                className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 font-mono text-[11px] text-zinc-100 outline-none transition-colors focus:border-indigo-500"
              >
                <option value="__any__">{tr('Máx. % (cualquier proyecto)')}</option>
                {visibleEntries.map((entry) => (
                  <option key={entry.fullName} value={entry.fullName}>
                    {tr('% en')} {entry.shortName}
                  </option>
                ))}
              </select>
            )}
          </div>

          <button
            type="button"
            onClick={() => setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'))}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/80 px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white"
            title={tr('Cambiar dirección del orden')}
          >
            {sortDir === 'desc' ? (
              <>
                <ArrowDownWideNarrow className="h-3.5 w-3.5 text-indigo-400" />
                {tr('Mayor a menor')}
              </>
            ) : (
              <>
                <ArrowUpNarrowWide className="h-3.5 w-3.5 text-indigo-400" />
                {tr('Menor a mayor')}
              </>
            )}
          </button>
        </div>
      </div>

      {/* Transparent Scope, Counts & Source Metadata Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-medium text-zinc-300">{activeRangeMeta.description}</span>
          {activeBundle && (
            <>
              <span className="text-zinc-600">·</span>
              <span>
                {visibleRepoStats.loadedVisibleCount < visibleEntries.length
                  ? tr('{0} de {1} repos visibles cargados', visibleRepoStats.loadedVisibleCount, visibleEntries.length)
                  : `${visibleEntries.length} ${visibleEntries.length === 1 ? tr('repo visible') : tr('repos visibles')}`}
              </span>
              <span className="text-zinc-600">·</span>
              <span>
                {visibleRepoStats.totalDevs}{' '}
                {visibleRepoStats.totalDevs === 1 ? tr('desarrollador') : tr('desarrolladores')} (
                {visibleRepoStats.sharedCount} {tr('compartidos)')}
              </span>
              <span className="text-zinc-600">·</span>
              <span className="font-mono text-zinc-300">
                {formatCompactNumber(visibleRepoStats.totalCommits)} commits
              </span>
            </>
          )}
        </div>

        {activeBundle && (
          <span className="inline-flex items-center gap-1 font-mono text-[10px]">
            {activeBundle.source === 'demo' ? (
              <span className="inline-flex items-center gap-1 text-indigo-400">
                <Sparkles className="h-3 w-3" />
                {tr('Datos demo')}
              </span>
            ) : activeBundle.source === 'graphql' ? (
              <span className="inline-flex items-center gap-1 text-emerald-400">
                <Zap className="h-3 w-3" />
                {tr('GraphQL · coste')} {activeBundle.graphqlCost} pts
              </span>
            ) : (
              <span className="text-zinc-400">
                {range === 'all' ? tr('REST Core · historial completo') : tr('REST Core (sin token)')}
              </span>
            )}
          </span>
        )}
      </div>

      {/* Truncation Transparency Note (when a busy repo exceeds sample cap) */}
      {visibleRepoStats.truncatedRepos.length > 0 && (
        <div className="rounded-lg border border-amber-500/20 bg-amber-500/[0.05] px-3 py-1.5 text-[11px] text-amber-200/90">
          {tr('Muestra acotada en repos muy activos:')}{' '}
          <span className="font-mono">{visibleRepoStats.truncatedRepos.join(', ')}</span>{tr('. Los % corresponden a los commits analizados dentro del rango elegido.')}
        </div>
      )}

      {/* Loading / Error / Empty / Developer Cards */}
      {loading && !activeBundle ? (
        <div className="flex h-48 flex-col items-center justify-center gap-2 rounded-xl border border-zinc-800/80 bg-zinc-950/60 text-xs text-indigo-300">
          <Loader2 className="h-5 w-5 animate-spin" />
          <span>
            {tr('Analizando commits de')} {activeRangeMeta.label.toLowerCase()} {tr('en')}{' '}
            {entries.length} {tr('repositorios...')}
          </span>
        </div>
      ) : error ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setRetryTick((t) => t + 1);
              }}
              className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-medium text-rose-100 hover:bg-rose-500/25"
            >
              {tr('Reintentar')}
            </button>
            {!hasToken && (
              <button
                type="button"
                onClick={onOpenTokenModal}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-400"
              >
                <KeyRound className="h-3.5 w-3.5" />
                {tr('Conectar GitHub Token')}
              </button>
            )}
          </div>
        </div>
      ) : displayedDevelopers.length === 0 ? (
        <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-6 text-center text-xs text-zinc-400">
          {onlyShared
            ? tr('Ningún desarrollador hizo commits en 2 o más repos visibles durante "{0}".', activeRangeMeta.label)
            : tr('No se registraron commits en los repositorios visibles durante "{0}".', activeRangeMeta.label)}
          {onlyShared && (
            <button
              type="button"
              onClick={() => setOnlyShared(false)}
              className="ml-2 font-medium text-indigo-400 hover:text-indigo-300"
            >
              {tr('Mostrar todos')}
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="text-[10px] text-zinc-500">
            {tr('Barra superior: reparto del propio desarrollador entre repos · Píldoras (%): peso de sus commits en cada repositorio.')}
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {displayedDevelopers.map((dev) => {
              const isMutedByTarget =
                sortBy === 'repoPct' && Boolean(targetRepoFullName) && !dev.inTargetRepo;
              return (
                <div
                  key={dev.login}
                  className={`rounded-xl border p-3.5 transition-colors ${
                    isMutedByTarget
                      ? 'border-zinc-800/60 bg-zinc-950/35 opacity-60'
                      : 'border-zinc-800/80 bg-zinc-950/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      {dev.avatarUrl ? (
                        <img
                          src={dev.avatarUrl}
                          alt={dev.login}
                          className="h-6 w-6 shrink-0 rounded-full border border-zinc-800 object-cover"
                        />
                      ) : (
                        <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-[10px] font-semibold text-zinc-300">
                          {dev.login.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <span className="truncate font-mono text-xs font-semibold text-zinc-100">
                        {dev.login}
                      </span>
                      {dev.repos.length >= 2 && (
                        <span className="shrink-0 rounded bg-indigo-500/15 px-1.5 py-0.5 text-[9px] font-medium text-indigo-300">
                          {tr('compartido')}
                        </span>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] text-zinc-400">
                      <GitBranch className="h-3 w-3 text-zinc-500" />
                      <span className={sortBy === 'repos' ? 'font-semibold text-zinc-100' : ''}>
                        {dev.repos.length} {dev.repos.length === 1 ? 'repo' : 'repos'}
                      </span>
                      <span className="text-zinc-600">·</span>
                      <span className={sortBy === 'commits' ? 'font-semibold text-zinc-100' : ''}>
                        {formatCompactNumber(dev.totalCommits)} commits
                      </span>
                    </div>
                  </div>

                  {/* Highlight pill when sorting by % of project */}
                  {sortBy === 'repoPct' && (
                    <div className="mt-1.5 text-[10px] text-zinc-400">
                      {targetShortName ? (
                        dev.inTargetRepo ? (
                          <span>
                            {tr('Aporta')}{' '}
                            <strong className="font-mono text-indigo-300">
                              {dev.targetRepoPct.toFixed(1)}%
                            </strong>{' '}
                            {tr('de los commits de')}{' '}
                            <span className="font-mono text-zinc-200">{targetShortName}</span>
                          </span>
                        ) : (
                          <span className="text-zinc-500">
                            {tr('Sin commits en')} <span className="font-mono">{targetShortName}</span> {tr('en este rango')}
                          </span>
                        )
                      ) : (
                        <span>
                          {tr('Mayor peso:')}{' '}
                          <strong className="font-mono text-indigo-300">
                            {dev.maxRepoPct.toFixed(1)}%
                          </strong>{' '}
                          {tr('en')} <span className="font-mono text-zinc-200">{dev.topRepoShortName}</span>
                        </span>
                      )}
                    </div>
                  )}

                  {/* Mini visual split of how this developer divides their own commits across repos */}
                  {dev.totalCommits > 0 && (
                    <div className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-zinc-900">
                      {dev.repos.map((r) => {
                        const devSharePct = (r.commits / dev.totalCommits) * 100;
                        const isHovered = activeHoveredKey === r.fullName.toLowerCase();
                        const isDimmed = activeHoveredKey !== null && !isHovered;
                        return (
                          <div
                            key={`bar-${dev.login}-${r.fullName}`}
                            title={tr('{0}: {1} commits ({2}% de {3})', r.shortName, r.commits, devSharePct.toFixed(0), dev.login)}
                            style={{
                              width: `${Math.max(devSharePct, 2)}%`,
                              backgroundColor: r.color,
                              opacity: isDimmed ? 0.25 : 0.9,
                            }}
                            className="h-full border-r border-zinc-950/70 transition-opacity duration-150 last:border-r-0"
                          />
                        );
                      })}
                    </div>
                  )}

                  {/* Interactive Repo Badges (showing % of each project + commit count) */}
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {dev.repos.map((r) => {
                      const rKey = r.fullName.toLowerCase();
                      const isHovered = activeHoveredKey === rKey;
                      const isDimmed = activeHoveredKey !== null && !isHovered;
                      const isTargetHighlight =
                        sortBy === 'repoPct' &&
                        Boolean(targetRepoFullName) &&
                        rKey === targetRepoFullName?.toLowerCase();

                      return (
                        <button
                          key={r.fullName}
                          type="button"
                          onClick={() => onSelectRepo(r.fullName)}
                          onMouseEnter={() => onHoverRepo(r.fullName)}
                          onMouseLeave={() => onHoverRepo(null)}
                          title={tr('{0}: {1} commits en {2} ({3}% del proyecto en {4}) · Clic para abrir radiografía', dev.login, r.commits, r.shortName, r.percentage.toFixed(1), activeRangeMeta.label)}
                          style={{
                            borderColor: isHovered || isTargetHighlight ? r.color : undefined,
                            boxShadow: isHovered ? `0 0 10px ${r.color}40` : undefined,
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors duration-150 ${
                            isHovered
                              ? 'bg-zinc-800 text-white'
                              : isTargetHighlight
                                ? 'bg-zinc-900 text-zinc-100'
                                : isDimmed
                                  ? 'border-zinc-800/70 bg-zinc-900/40 opacity-45'
                                  : 'border-zinc-800 bg-zinc-900/80 hover:border-zinc-700'
                          }`}
                        >
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ backgroundColor: r.color }}
                          />
                          <span className="font-mono text-zinc-200">{r.shortName}</span>
                          <span className="font-mono text-[10px] font-semibold tabular-nums text-zinc-100">
                            {r.percentage.toFixed(0)}%
                          </span>
                          <span className="font-mono text-[10px] tabular-nums text-zinc-500">
                            ({formatCompactNumber(r.commits)})
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {sortedDevelopers.length > 12 && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => setShowAllDevs((prev) => !prev)}
                className="rounded-lg border border-zinc-800 bg-zinc-950/80 px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white"
              >
                {showAllDevs
                  ? tr('Mostrar menos')
                  : tr('Ver todos los desarrolladores ({0})', sortedDevelopers.length)}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
