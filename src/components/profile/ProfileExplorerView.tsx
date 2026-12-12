import {
  Activity,
  ArrowLeft,
  AlertTriangle,
  BarChart3,
  Bot,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  GitFork,
  GitPullRequest,
  KeyRound,
  Loader2,
  Play,
  Search,
  Sparkles,
  Square,
  Star,
  Trophy,
  UserSearch,
  Users,
  Zap,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  GitHubProfile,
  ProfileRepoItem,
  RepoAnalysis,
} from '../../types/github';
import { formatCompactNumber, formatRelativeDate, parseOrgInput } from '../../utils/format';
import { getScoreTone } from '../../utils/healthScore';
import { RateLimitBanner } from '../RateLimitBanner';
import { PortfolioChanges } from '../Changes';
import { QueryPanel } from '../QueryPanel';
import { ModePanel, usePanelVisible } from '../ModePanel';
import { RepoReport } from '../radiography/RepoReport';
import { DeveloperAttentionPanel } from './DeveloperAttentionPanel';

interface ProfileExplorerViewProps {
  profile: GitHubProfile | null;
  repos: ProfileRepoItem[];
  analyses: Record<string, RepoAnalysis>;
  selectedRepoNames: Set<string>;
  activeRepoName: string | null;
  loadingProfile: boolean;
  isAnalyzing: boolean;
  progress: { completed: number; total: number } | null;
  error: { message: string; isRateLimit: boolean; resetAt?: number | null } | null;
  hasToken: boolean;
  comparedRepoNames: Set<string>;
  onSearchProfile: (username: string) => void;
  onLoadDemoProfile: () => void;
  onToggleSelectRepo: (fullName: string) => void;
  onSetSelectedRepos: (names: string[]) => void;
  onAnalyzeSelected: () => void;
  onCancelAnalysis: () => void;
  onSelectActiveRepo: (fullName: string) => void;
  onRefreshSingleRepo: (owner: string, repo: string) => void;
  onSendAllToComparator: (analysesList: RepoAnalysis[]) => void;
  onAddSingleToComparator: (analysis: RepoAnalysis) => void;
  onOpenBotMonitor?: (orgLogin: string) => void;
  onOpenTokenModal: () => void;
}

type RepoSortBy = 'pushed' | 'stars' | 'name';

const PROFILE_PRESETS = ['storytold', 'boykopovar', 'Mpinedo04'];

export function ProfileExplorerView({
  profile,
  repos,
  analyses,
  selectedRepoNames,
  activeRepoName,
  loadingProfile,
  isAnalyzing,
  progress,
  error,
  hasToken,
  comparedRepoNames,
  onSearchProfile,
  onLoadDemoProfile,
  onToggleSelectRepo,
  onSetSelectedRepos,
  onAnalyzeSelected,
  onCancelAnalysis,
  onSelectActiveRepo,
  onRefreshSingleRepo,
  onSendAllToComparator,
  onAddSingleToComparator,
  onOpenBotMonitor,
  onOpenTokenModal,
}: ProfileExplorerViewProps) {
  const [query, setQuery] = useState(profile?.login ?? '');
  const [inputError, setInputError] = useState<string | null>(null);

  // Picker filters
  const [pickerExpanded, setPickerExpanded] = useState(true);
  const [repoFilter, setRepoFilter] = useState('');
  const [hideForks, setHideForks] = useState(true);
  const [hideArchived, setHideArchived] = useState(true);
  const [sortBy, setSortBy] = useState<RepoSortBy>('pushed');
  const [detail, setDetail] = useState(false);
  const position = useRef<{ y: number; source: Element | null } | null>(null);
  const back = useRef<HTMLButtonElement>(null);
  const visible = usePanelVisible();
  const openRepo = (name: string) => {
    position.current = { y: window.scrollY, source: document.activeElement };
    onSelectActiveRepo(name);
    setDetail(true);
  };
  useLayoutEffect(() => {
    if (detail) {
      back.current?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    } else if (position.current) {
      const { source, y } = position.current;
      if (source instanceof HTMLElement) source.focus({ preventScroll: true });
      window.scrollTo(0, y);
      position.current = null;
    }
  }, [detail]);

  useEffect(() => {
    if (!detail || !visible) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('[aria-modal=true], aside, [role=tooltip]')) {
        setDetail(false);
      }
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [detail, visible]);

  useEffect(() => {
    if (profile?.login) {
      setQuery(profile.login);
      setInputError(null);
      setRepoFilter('');
    }
  }, [profile]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = query.trim().replace(/^@/, '');
    const parsed = parseOrgInput(cleaned);
    if (!parsed) {
      setInputError('Introduce un usuario u organización válidos (ej. storytold o URL de GitHub).');
      return;
    }
    setInputError(null);
    onSearchProfile(parsed);
  };

  const filteredRepos = useMemo(() => {
    const q = repoFilter.trim().toLowerCase();
    return repos
      .filter((r) => {
        if (hideForks && r.isFork) return false;
        if (hideArchived && r.archived) return false;
        if (!q) return true;
        return (
          r.name.toLowerCase().includes(q) ||
          (r.description ?? '').toLowerCase().includes(q) ||
          (r.language ?? '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (sortBy === 'stars') return b.stars - a.stars;
        if (sortBy === 'name') return a.name.localeCompare(b.name);
        return new Date(b.pushedAt).getTime() - new Date(a.pushedAt).getTime();
      });
  }, [repos, repoFilter, hideForks, hideArchived, sortBy]);

  const analyzedList = useMemo(() => {
    return Object.values(analyses)
      .filter((a) => a.loadingPhase === 'complete' && a.health && a.metadata && a.metrics)
      .sort((a, b) => (b.health?.globalScore ?? 0) - (a.health?.globalScore ?? 0));
  }, [analyses]);

  const summary = useMemo(() => {
    if (analyzedList.length < 2) return null;
    const avgScore = Math.round(
      analyzedList.reduce((acc, a) => acc + (a.health?.globalScore ?? 0), 0) /
        analyzedList.length
    );
    const best = analyzedList[0];
    const worst = analyzedList[analyzedList.length - 1];
    const totalPrs = analyzedList.reduce((acc, a) => acc + (a.metrics?.openPrs ?? 0), 0);
    return { avgScore, best, worst, totalPrs, count: analyzedList.length };
  }, [analyzedList]);

  const activeAnalysis = activeRepoName
    ? analyses[activeRepoName.toLowerCase()] ?? analyzedList[0] ?? null
    : analyzedList[0] ?? null;

  const hasResults = analyzedList.length > 0;
  useEffect(() => {
    if (!isAnalyzing) setPickerExpanded(!hasResults || !!error);
  }, [isAnalyzing, hasResults, profile, error]);

  const selectedCount = selectedRepoNames.size;
  const estGraphqlPts = Math.max(1, Math.ceil(selectedCount / 3));

  return (
    <>
      {detail && activeAnalysis && (
        <div className="space-y-4">
          <button type="button" ref={back} className="rp-control" onClick={() => setDetail(false)}>
            <ArrowLeft size={16} /> Volver {analyzedList.length > 1 ? 'al Radar' : 'al perfil'}
          </button>
          {error && <p role="alert" className="text-sm text-rose-300">{error.message}</p>}
          <RepoReport
            key={activeAnalysis.fullName}
            analysis={activeAnalysis}
            hasToken={hasToken}
            isInComparator={comparedRepoNames.has(activeAnalysis.fullName.toLowerCase())}
            onRefresh={() => {
              if (activeAnalysis.metadata) onRefreshSingleRepo(activeAnalysis.metadata.owner, activeAnalysis.metadata.name);
            }}
            onOpenTokenModal={onOpenTokenModal}
            onAddToComparator={onAddSingleToComparator}
          />
        </div>
      )}
      <ModePanel active={!detail}>
        <div className="space-y-5">
          <QueryPanel title="Usuario / Org" editLabel="Buscar otro perfil"
            result={loadingProfile ? null : profile?.name || profile?.login || null}>
            <section className="rounded-2xl border border-zinc-800/90 bg-[#111114] p-5 sm:p-6">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <h1 className="text-lg font-semibold tracking-tight text-zinc-100 sm:text-xl">
                    Explorador de Usuario / Organización
                  </h1>
                  <p className="text-xs text-zinc-400 sm:text-sm">
                    Introduce un perfil de GitHub, elige exactamente qué repositorios analizar y consulta sus radiografías completas aquí mismo.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onLoadDemoProfile}
                  className="inline-flex w-fit items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/80 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-indigo-500/40 hover:text-indigo-300"
                >
                  <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
                  Probar perfil demo (storytold)
                </button>
              </div>

              <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-2.5 sm:flex-row">
                <div className="relative flex-1">
                  <UserSearch className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      if (inputError) setInputError(null);
                    }}
                    placeholder="Escribe un usuario u org (ej. storytold, boykopovar) o pega su URL..."
                    aria-label="Usuario u organización de GitHub"
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 py-2.5 pl-10 pr-4 font-mono text-sm text-zinc-100 placeholder-zinc-500 transition-colors focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500/40"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loadingProfile}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-500 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {loadingProfile ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Buscando...
                    </>
                  ) : (
                    'Cargar repos'
                  )}
                </button>
              </form>

              {inputError && <p className="mt-2 text-xs text-rose-400">{inputError}</p>}

              {/* Quick profile presets */}
              <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-zinc-500">Perfiles rápidos:</span>
                {PROFILE_PRESETS.map((preset) => {
                  const isActive = profile?.login.toLowerCase() === preset.toLowerCase();
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setQuery(preset);
                        setInputError(null);
                        onSearchProfile(preset);
                      }}
                      className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] transition-colors ${
                        isActive
                          ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200'
                          : 'border-zinc-800/80 bg-zinc-950/60 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                      }`}
                    >
                      @{preset}
                    </button>
                  );
                })}
              </div>
            </section>
          </QueryPanel>

          {/* Error / Rate Limit Banner */}
          {error && (
            <RateLimitBanner
              message={error.message}
              isRateLimit={error.isRateLimit}
              resetAt={error.resetAt}
              onOpenTokenModal={onOpenTokenModal}
              onLoadDemo={onLoadDemoProfile}
            />
          )}

          {/* Empty State */}
          {!profile && !loadingProfile && !error && (
            <section className="rounded-2xl border border-dashed border-zinc-800/90 bg-[#111114]/60 px-6 py-12 text-center">
              <UserSearch className="mx-auto h-8 w-8 text-zinc-600" />
              <h2 className="mt-3 text-sm font-semibold text-zinc-200">
                Explora cualquier cuenta o empresa de GitHub
              </h2>
              <p className="mx-auto mt-1 max-w-lg text-xs text-zinc-500">
                Lista todos sus repositorios públicos, selecciona exactamente los que quieres auditar y lanza sus radiografías completas en bloque (con tu token usa GraphQL en segundos).
              </p>
              <button
                type="button"
                onClick={onLoadDemoProfile}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-indigo-500 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-indigo-400"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Probar con perfil demo (storytold)
              </button>
            </section>
          )}

          {/* Profile Loading Skeleton */}
          {loadingProfile && (
            <section className="rounded-2xl border border-zinc-800/80 bg-[#111114] p-6">
              <div className="flex items-center gap-3.5">
                <div className="h-12 w-12 animate-pulse rounded-xl bg-zinc-800" />
                <div className="space-y-2">
                  <div className="h-4 w-44 animate-pulse rounded bg-zinc-800" />
                  <div className="h-3 w-72 animate-pulse rounded bg-zinc-800/70" />
                </div>
              </div>
              <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="h-20 animate-pulse rounded-xl border border-zinc-800/70 bg-zinc-950/60"
                  />
                ))}
              </div>
            </section>
          )}

          {/* Profile Header + Selectable Repo Picker */}
          {profile && !loadingProfile && (
            <section className="rounded-2xl border border-zinc-800/90 bg-[#111114]">
              {/* Profile Identity Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <img
                    src={profile.avatarUrl}
                    alt={profile.login}
                    className="h-10 w-10 shrink-0 rounded-xl border border-zinc-800 bg-zinc-900 object-cover"
                  />
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={profile.htmlUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 text-base font-semibold text-zinc-100 hover:text-indigo-300"
                      >
                        <span>{profile.name || profile.login}</span>
                        <span className="font-mono text-xs font-normal text-zinc-500">
                          @{profile.login}
                        </span>
                        <ExternalLink className="h-3.5 w-3.5 text-zinc-500" />
                      </a>
                      <span className="rounded-full border border-zinc-700/80 bg-zinc-900 px-2 py-0.5 text-[10px] font-medium text-zinc-300">
                        {profile.type === 'Organization' ? 'Organización' : 'Usuario'}
                      </span>
                    </div>
                    {pickerExpanded && profile.bio && (
                      <p className="mt-1 line-clamp-2 text-xs text-zinc-400">{profile.bio}</p>
                    )}
                    <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] text-zinc-500">
                      <span className="font-mono text-zinc-300">
                        {repos.length} repos cargados{' '}
                        {profile.publicRepos > repos.length
                          ? `(de ${profile.publicRepos} públicos)`
                          : ''}
                      </span>
                      {pickerExpanded && profile.followers > 0 && (
                        <span className="inline-flex items-center gap-1 font-mono">
                          <Users className="h-3 w-3" />
                          {formatCompactNumber(profile.followers)} seguidores
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {!pickerExpanded && hasResults && (
                    <button type="button" className="rp-control" onClick={() => onSendAllToComparator(analyzedList)}>
                      <BarChart3 size={15} /> Enviar al Comparador ({analyzedList.length})
                    </button>
                  )}
                  {onOpenBotMonitor && (
                    <button
                      type="button"
                      onClick={() => onOpenBotMonitor(profile.login)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/35 bg-indigo-500/10 px-3 py-1.5 text-xs font-medium text-indigo-200 transition-colors hover:bg-indigo-500/20"
                    >
                      <Bot className="h-3.5 w-3.5" />
                      <span>
                        {profile.login.toLowerCase() === 'storytold'
                          ? 'Monitorizar AutoCraft Bot'
                          : 'Monitorizar bots'}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    aria-expanded={pickerExpanded}
                    onClick={() => setPickerExpanded((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-zinc-100"
                  >
                    <span>{pickerExpanded ? 'Ocultar selector' : 'Mostrar selector de repos'}</span>
                    {pickerExpanded ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>

              {pickerExpanded && (
                <div className="p-5">
                  {/* Filter & Selection Toolbar */}
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                        <input
                          type="text"
                          value={repoFilter}
                          onChange={(e) => setRepoFilter(e.target.value)}
                          placeholder="Filtrar repos..."
                          className="w-44 rounded-lg border border-zinc-800 bg-zinc-950 py-1.5 pl-8 pr-2.5 text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none sm:w-52"
                        />
                      </div>

                      <select
                        aria-label="Ordenar repositorios"
                        value={sortBy}
                        onChange={(e) => setSortBy(e.target.value as RepoSortBy)}
                        className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200 focus:border-indigo-500 focus:outline-none"
                      >
                        <option value="pushed">Orden: Último push</option>
                        <option value="stars">Orden: Más estrellas</option>
                        <option value="name">Orden: Nombre</option>
                      </select>

                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-zinc-800/80 bg-zinc-950/60 px-2.5 py-1.5 text-xs text-zinc-300">
                        <input
                          type="checkbox"
                          checked={hideForks}
                          onChange={(e) => setHideForks(e.target.checked)}
                          className="h-3.5 w-3.5 rounded accent-indigo-500"
                        />
                        Sin forks
                      </label>

                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-zinc-800/80 bg-zinc-950/60 px-2.5 py-1.5 text-xs text-zinc-300">
                        <input
                          type="checkbox"
                          checked={hideArchived}
                          onChange={(e) => setHideArchived(e.target.checked)}
                          className="h-3.5 w-3.5 rounded accent-indigo-500"
                        />
                        Sin archivados
                      </label>
                    </div>

                    {/* Quick select shortcuts */}
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="text-zinc-500">Selección rápida:</span>
                      <button
                        type="button"
                        onClick={() =>
                          onSetSelectedRepos(filteredRepos.slice(0, 5).map((r) => r.fullName))
                        }
                        className="rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 font-medium text-zinc-300 hover:border-indigo-500/40 hover:text-indigo-200"
                      >
                        Top 5
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onSetSelectedRepos(filteredRepos.slice(0, 10).map((r) => r.fullName))
                        }
                        className="rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 font-medium text-zinc-300 hover:border-indigo-500/40 hover:text-indigo-200"
                      >
                        Top 10
                      </button>
                      {selectedCount > 0 && (
                        <button
                          type="button"
                          onClick={() => onSetSelectedRepos([])}
                          className="rounded-md border border-zinc-800 px-2 py-1 text-zinc-400 hover:text-rose-300"
                        >
                          Limpiar
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Selectable Repo Grid */}
                  {filteredRepos.length === 0 ? (
                    <div className="mt-4 rounded-xl border border-dashed border-zinc-800 py-8 text-center text-xs text-zinc-500">
                      Ningún repositorio coincide con los filtros actuales. Prueba desactivar «Sin forks» o limpiar el filtro.
                    </div>
                  ) : (
                    <div className="mt-4 grid max-h-[340px] grid-cols-1 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
                      {filteredRepos.map((repo) => {
                        const key = repo.fullName.toLowerCase();
                        const isSelected = selectedRepoNames.has(key);
                        const done = analyses[key];
                        const score = done?.health?.globalScore;
                        const tone = score !== undefined ? getScoreTone(score) : null;

                        return (
                          <button
                            key={repo.fullName}
                            type="button"
                            onClick={() => onToggleSelectRepo(repo.fullName)}
                            aria-pressed={isSelected}
                            className={`flex flex-col justify-between rounded-xl border p-3 text-left transition-all ${
                              isSelected
                                ? 'border-indigo-500/60 bg-indigo-500/10 ring-1 ring-indigo-500/20'
                                : 'border-zinc-800/80 bg-zinc-950/60 hover:border-zinc-700 hover:bg-zinc-900/60'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2">
                                <span
                                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                                    isSelected
                                      ? 'border-indigo-400 bg-indigo-500 text-white'
                                      : 'border-zinc-700 bg-zinc-900'
                                  }`}
                                >
                                  {isSelected && <Check className="h-3 w-3" />}
                                </span>
                                <span className="truncate font-mono text-xs font-semibold text-zinc-100">
                                  {repo.name}
                                </span>
                              </div>

                              {score !== undefined && tone && (
                                <span
                                  className={`shrink-0 rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
                                    tone === 'emerald'
                                      ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                                      : tone === 'amber'
                                        ? 'border-amber-500/30 bg-amber-500/15 text-amber-300'
                                        : 'border-rose-500/30 bg-rose-500/15 text-rose-300'
                                  }`}
                                >
                                  {score}
                                </span>
                              )}
                            </div>

                            {repo.description && (
                              <p className="mt-1.5 line-clamp-1 text-[11px] text-zinc-500">
                                {repo.description}
                              </p>
                            )}

                            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-zinc-400">
                              <span className="inline-flex items-center gap-1 font-mono tabular-nums text-zinc-300">
                                <Star className="h-3 w-3 text-amber-400" />
                                {formatCompactNumber(repo.stars)}
                              </span>
                              {repo.language && (
                                <span className="truncate text-zinc-400">{repo.language}</span>
                              )}
                              <span className="inline-flex items-center gap-1 text-zinc-500">
                                <Clock className="h-2.5 w-2.5" />
                                {formatRelativeDate(repo.pushedAt)}
                              </span>
                              {repo.isFork && (
                                <span className="inline-flex items-center gap-0.5 rounded bg-zinc-800 px-1 text-[9px] text-zinc-400">
                                  <GitFork className="h-2.5 w-2.5" />
                                  fork
                                </span>
                              )}
                              {repo.archived && (
                                <span className="rounded bg-zinc-800 px-1 text-[9px] text-zinc-400">
                                  archivado
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Bottom Action Bar */}
                  <div className="mt-4 flex flex-col gap-3 rounded-xl border border-zinc-800/80 bg-zinc-950/70 p-3.5 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-medium text-zinc-200">
                        <CheckSquare className="h-4 w-4 text-indigo-400" />
                        <strong className="font-mono">{selectedCount}</strong>{' '}
                        {selectedCount === 1 ? 'repo seleccionado' : 'repos seleccionados'}
                      </span>

                      {profile.isDemo ? <span className="text-indigo-300">Demo local</span> : hasToken ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-300">
                          <Zap className="h-3 w-3" />
                          GraphQL rápido (~{estGraphqlPts} pts de 5.000/h)
                        </span>
                      ) : (
                        <span className="inline-flex flex-wrap items-center gap-1.5 text-[11px] text-amber-300/90">
                          <span>Sin token: máx. 2–3 repos recomendados</span>
                          <button
                            type="button"
                            onClick={onOpenTokenModal}
                            className="inline-flex items-center gap-1 underline hover:text-amber-200"
                          >
                            <KeyRound className="h-3 w-3" />
                            Añadir Token
                          </button>
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {analyzedList.length > 0 && (
                        <button
                          type="button"
                          onClick={() => onSendAllToComparator(analyzedList)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-indigo-500/40 hover:text-indigo-200"
                        >
                          <BarChart3 className="h-3.5 w-3.5" />
                          Enviar al Comparador ({analyzedList.length})
                        </button>
                      )}

                      {isAnalyzing ? (
                        <button
                          type="button"
                          onClick={onCancelAnalysis}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-4 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-500/25"
                        >
                          <Square className="h-3 w-3 fill-current" />
                          Detener ({progress?.completed ?? 0}/{progress?.total ?? selectedCount})
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={selectedCount === 0}
                          onClick={() => {
                            onAnalyzeSelected();
                            if (profile.isDemo) setPickerExpanded(false);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Play className="h-3.5 w-3.5 fill-current" />
                          Analizar seleccionados ({selectedCount})
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Progress Strip while analyzing */}
          {isAnalyzing && progress && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-4 py-2.5 text-xs text-indigo-200">
              <div className="flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
                <span>
                  Analizando repositorios seleccionados ({progress.completed}/{progress.total})...
                </span>
              </div>
              <div className="h-1.5 w-32 overflow-hidden rounded-full bg-zinc-900">
                <div
                  className="h-full rounded-full bg-indigo-400 transition-all duration-300"
                  style={{
                    width: `${Math.max(8, Math.round((progress.completed / Math.max(1, progress.total)) * 100))}%`,
                  }}
                />
              </div>
            </div>
          )}

          {/* Summary Strip of Analyzed Selected Repos */}
          {summary && (
            <section className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              <div className="rounded-2xl border border-zinc-800/80 bg-[#111114] p-4">
                <div className="flex items-center gap-1.5 text-xs text-zinc-400">
                  <Activity className="h-3.5 w-3.5 text-indigo-400" />
                  <span>Salud media ({summary.count} repos)</span>
                </div>
                <div
                  className={`mt-2 font-mono text-xl font-bold tabular-nums ${
                    getScoreTone(summary.avgScore) === 'emerald'
                      ? 'text-emerald-400'
                      : getScoreTone(summary.avgScore) === 'amber'
                        ? 'text-amber-400'
                        : 'text-rose-400'
                  }`}
                >
                  {summary.avgScore}
                  <span className="text-xs font-normal text-zinc-500"> / 100</span>
                </div>
              </div>

              {(() => {
                const bestTone =
                  summary.best.health?.diagnosis.severity === 'danger'
                    ? 'rose'
                    : getScoreTone(summary.best.health?.globalScore ?? 0);
                const bestBox =
                  bestTone === 'emerald'
                    ? 'border-emerald-500/20 bg-emerald-500/[0.04] hover:border-emerald-500/40'
                    : bestTone === 'amber'
                      ? 'border-amber-500/20 bg-amber-500/[0.04] hover:border-amber-500/40'
                      : 'border-rose-500/20 bg-rose-500/[0.04] hover:border-rose-500/40';
                const bestLabel =
                  bestTone === 'emerald'
                    ? 'text-emerald-300'
                    : bestTone === 'amber'
                      ? 'text-amber-300'
                      : 'text-rose-300';
                const bestMeta =
                  bestTone === 'emerald'
                    ? 'text-emerald-400'
                    : bestTone === 'amber'
                      ? 'text-amber-400'
                      : 'text-rose-400';

                const worstTone =
                  summary.worst.health?.diagnosis.severity === 'danger'
                    ? 'rose'
                    : getScoreTone(summary.worst.health?.globalScore ?? 0);
                const worstBox =
                  worstTone === 'emerald'
                    ? 'border-emerald-500/20 bg-emerald-500/[0.04] hover:border-emerald-500/40'
                    : worstTone === 'amber'
                      ? 'border-amber-500/20 bg-amber-500/[0.04] hover:border-amber-500/40'
                      : 'border-rose-500/20 bg-rose-500/[0.04] hover:border-rose-500/40';
                const worstLabel =
                  worstTone === 'emerald'
                    ? 'text-emerald-300'
                    : worstTone === 'amber'
                      ? 'text-amber-300'
                      : 'text-rose-300';
                const worstMeta =
                  worstTone === 'emerald'
                    ? 'text-emerald-400'
                    : worstTone === 'amber'
                      ? 'text-amber-400'
                      : 'text-rose-400';

                return (
                  <>
                    <button
                      type="button"
                      onClick={() => openRepo(summary.best.fullName)}
                      className={`rounded-2xl border p-4 text-left transition-colors ${bestBox}`}
                    >
                      <div className={`flex items-center gap-1.5 text-xs ${bestLabel}`}>
                        <Trophy className="h-3.5 w-3.5" />
                        <span>Más saludable</span>
                      </div>
                      <div className="mt-2 truncate font-mono text-sm font-semibold text-zinc-100">
                        {summary.best.metadata?.name ?? summary.best.fullName}
                      </div>
                      <div className={`mt-0.5 font-mono text-xs ${bestMeta}`}>
                        {summary.best.health?.globalScore}/100 · {summary.best.health?.diagnosis.label}
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => openRepo(summary.worst.fullName)}
                      className={`rounded-2xl border p-4 text-left transition-colors ${worstBox}`}
                    >
                      <div className={`flex items-center gap-1.5 text-xs ${worstLabel}`}>
                        <AlertTriangle className="h-3.5 w-3.5" />
                        <span>Requiere más atención</span>
                      </div>
                      <div className="mt-2 truncate font-mono text-sm font-semibold text-zinc-100">
                        {summary.worst.metadata?.name ?? summary.worst.fullName}
                      </div>
                      <div className={`mt-0.5 font-mono text-xs ${worstMeta}`}>
                        {summary.worst.health?.globalScore}/100 · {summary.worst.health?.diagnosis.label}
                      </div>
                    </button>
                  </>
                );
              })()}

              <div className="rounded-2xl border border-zinc-800/80 bg-[#111114] p-4">
                <div className="flex items-center gap-1.5 text-xs text-zinc-400">
                  <GitPullRequest className="h-3.5 w-3.5 text-purple-400" />
                  <span>PRs abiertos combinados</span>
                </div>
                <div className="mt-2 font-mono text-xl font-bold tabular-nums text-zinc-100">
                  {formatCompactNumber(summary.totalPrs)}
                </div>
                <div className="mt-0.5 text-[11px] text-zinc-500">
                  En los repositorios analizados
                </div>
              </div>
            </section>
          )}

          {hasResults && <PortfolioChanges items={analyzedList} onSelect={openRepo} />}

          {/* Developer Attention Radar (Portfolio Share + 4-Quadrant Matrix + 6w Stream + Shared Devs) */}
          {analyzedList.length >= 2 && (
            <DeveloperAttentionPanel
              analyses={analyzedList}
              hasToken={hasToken}
              onSelectRepo={openRepo}
              onOpenTokenModal={onOpenTokenModal}
            />
          )}

          {/* Analyzed Repos Switcher Cards */}
          {analyzedList.length > 0 && (
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-zinc-100">
                    Repositorios analizados ({analyzedList.length})
                  </h2>
                  <p className="text-xs text-zinc-500">
                    Abre una radiografía y vuelve al mismo punto con tus filtros.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {analyzedList.map((item) => {
                  const score = item.health?.globalScore ?? 0;
                  const tone = getScoreTone(score);
                  const isActive =
                    activeAnalysis?.fullName.toLowerCase() === item.fullName.toLowerCase();

                  const scoreStyle =
                    tone === 'emerald'
                      ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                      : tone === 'amber'
                        ? 'border-amber-500/30 bg-amber-500/15 text-amber-300'
                        : 'border-rose-500/30 bg-rose-500/15 text-rose-300';

                  return (
                    <button
                      key={item.fullName}
                      type="button"
                      onClick={() => openRepo(item.fullName)}
                      className={`flex flex-col justify-between rounded-2xl border p-4 text-left transition-all ${
                        isActive
                          ? 'border-indigo-500/70 bg-indigo-500/[0.08] ring-1 ring-indigo-500/30'
                          : 'border-zinc-800/80 bg-[#111114] hover:border-zinc-700'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="truncate font-mono text-xs font-semibold text-zinc-100">
                            {item.metadata?.name ?? item.fullName}
                          </div>
                          <div
                            className={`mt-0.5 text-[11px] ${
                              item.health?.diagnosis.severity === 'healthy'
                                ? 'text-emerald-400/90'
                                : item.health?.diagnosis.severity === 'warning'
                                  ? 'text-amber-400/90'
                                  : 'text-rose-400/90'
                            }`}
                          >
                            {item.health?.diagnosis.label}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 rounded-lg border px-2 py-1 font-mono text-sm font-bold tabular-nums ${scoreStyle}`}
                        >
                          {score}
                        </span>
                      </div>

                      <div className="mt-3 grid grid-cols-3 gap-2 border-t border-zinc-800/70 pt-2.5 font-mono text-[11px] tabular-nums">
                        <div>
                          <div className="text-[10px] text-zinc-500">PRs</div>
                          <div className="text-zinc-200">
                            {formatCompactNumber(item.metrics?.openPrs ?? 0)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-zinc-500">Issues</div>
                          <div className="text-zinc-200">
                            {formatCompactNumber(item.metrics?.openIssues ?? 0)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-zinc-500">Absorción</div>
                          <div className="text-zinc-200">
                            {Math.round(item.health?.derived.absorptionRate30d ?? 0)}%
                          </div>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </ModePanel>
    </>
  );
}
