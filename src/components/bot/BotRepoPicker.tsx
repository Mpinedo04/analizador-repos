import { tr, translateLabel, locale } from '../../i18n';
import {
  AlertTriangle,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Clock,
  FolderGit2,
  Loader2,
  Play,
  Search,
  Square,
  Star,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { ProfileRepoItem } from '../../types/github';
import { MAX_MANUAL_BOT_REPOS } from '../../utils/botMonitor';
import { formatCompactNumber, formatRelativeDate } from '../../utils/format';

interface BotRepoPickerProps {
  orgName: string;
  repos: ProfileRepoItem[];
  loading: boolean;
  error: string | null;
  expanded: boolean;
  isDemoMode: boolean;
  selectedRepos: string[];
  hasPendingSelection?: boolean;
  onOpenPicker: () => void;
  onToggleExpanded: () => void;
  onToggleRepo: (fullName: string) => void;
  onSetSelectedRepos: (fullNames: string[]) => void;
  onApplySelection: (reposToApply?: string[]) => void;
}

type PickerSortBy = 'pushed' | 'stars' | 'name';

export function BotRepoPicker({
  orgName,
  repos,
  loading,
  error,
  expanded,
  isDemoMode,
  selectedRepos,
  hasPendingSelection = false,
  onOpenPicker,
  onToggleExpanded,
  onToggleRepo,
  onSetSelectedRepos,
  onApplySelection,
}: BotRepoPickerProps) {
  const [filterQuery, setFilterQuery] = useState('');
  const [hideForks, setHideForks] = useState(true);
  const [hideArchived, setHideArchived] = useState(true);
  const [sortBy, setSortBy] = useState<PickerSortBy>('pushed');

  const selectedSet = useMemo(
    () => new Set(selectedRepos.map((r) => r.toLowerCase())),
    [selectedRepos]
  );

  const filteredRepos = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    return repos
      .filter((r) => {
        if (hideForks && r.isFork) return false;
        if (hideArchived && r.archived) return false;
        if (!q) return true;
        return (
          r.name.toLowerCase().includes(q) ||
          (isDemoMode ? translateLabel(r.description ?? '') : r.description ?? '').toLowerCase().includes(q) ||
          (r.language ?? '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (sortBy === 'stars') return b.stars - a.stars;
        if (sortBy === 'name') return a.name.localeCompare(b.name);
        return new Date(b.pushedAt).getTime() - new Date(a.pushedAt).getTime();
      });
  }, [repos, filterQuery, hideForks, hideArchived, sortBy, isDemoMode, locale]);

  const atMaxLimit = selectedRepos.length >= MAX_MANUAL_BOT_REPOS;

  const handleSelectTop = (count: number) => {
    const topNames = filteredRepos
      .slice(0, Math.min(count, MAX_MANUAL_BOT_REPOS))
      .map((r) => r.fullName);
    onSetSelectedRepos(topNames);
  };

  return (
    <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/65">
      {/* Compact Trigger / Summary Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5">
        <div className="flex min-w-0 flex-[1_1_270px] flex-wrap items-center gap-2 text-[11px] [overflow-wrap:anywhere]">
          <span className="inline-flex max-w-full flex-wrap items-center gap-1.5 [overflow-wrap:anywhere] font-medium text-zinc-300">
            <FolderGit2 className="h-3.5 w-3.5 text-indigo-400" />
            {tr('Repositorios')}
          </span>

          {selectedRepos.length === 0 ? (
            <span className="text-zinc-400">
              {tr('Automático (')}<span className="font-mono text-zinc-200">{orgName}</span> · top{' '}
              {MAX_MANUAL_BOT_REPOS} {tr('por backlog/actividad)')}
            </span>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-indigo-200">
                {selectedRepos.length}/{MAX_MANUAL_BOT_REPOS} {tr('elegidos')}
              </span>
              {selectedRepos.slice(0, 5).map((full) => {
                const short = full.split('/')[1] ?? full;
                return (
                  <span
                    key={`sel-chip-${full}`}
                    className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900/90 px-1.5 py-0.5 font-mono text-[10px] text-zinc-200"
                  >
                    {short}
                    <button
                      type="button"
                      onClick={() => onToggleRepo(full)}
                      aria-label={tr('Quitar {0}', short)}
                      className="text-zinc-500 transition-colors hover:text-rose-300"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </span>
                );
              })}
              {selectedRepos.length > 5 && (
                <span className="font-mono text-[10px] text-zinc-500">
                  +{selectedRepos.length - 5} {tr('más')}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex max-w-full flex-wrap items-center gap-1.5 [overflow-wrap:anywhere]">
          {!expanded && hasPendingSelection && (
            <button
              type="button"
              onClick={() => onApplySelection()}
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-500 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-indigo-400"
            >
              <Play className="h-3 w-3" />
              {tr('Aplicar')}
            </button>
          )}

          {selectedRepos.length > 0 && (
            <button
              type="button"
              onClick={() => {
                onSetSelectedRepos([]);
                onApplySelection([]);
              }}
              className="rounded-lg border border-zinc-800 bg-zinc-900/80 px-2.5 py-1 text-[11px] font-medium text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-200"
            >
              {tr('Volver a automático')}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              if (!expanded && repos.length === 0) {
                onOpenPicker();
              } else {
                onToggleExpanded();
              }
            }}
            disabled={loading}
            aria-expanded={expanded}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
              expanded
                ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200'
                : 'border-zinc-800 bg-zinc-900/90 text-zinc-200 hover:border-indigo-500/40 hover:text-indigo-200'
            }`}
          >
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" />
            ) : (
              <CheckSquare className="h-3.5 w-3.5 text-indigo-400" />
            )}
            <span>
              {loading
                ? tr('Cargando repos de {0}...', orgName)
                : expanded
                  ? tr('Ocultar selector')
                  : selectedRepos.length > 0
                    ? tr('Editar repos ({0})', selectedRepos.length)
                    : tr('Elegir repos de {0}', orgName)}
            </span>
            {!loading &&
              (expanded ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              ))}
          </button>
        </div>
      </div>

      {/* Expandable Checkbox Selector Body */}
      {expanded && (
        <div className="space-y-3 border-t border-zinc-800/80 p-3.5">
          {error ? (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              <span className="inline-flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                {error}
              </span>
              <button
                type="button"
                onClick={onOpenPicker}
                className="rounded-md border border-rose-400/30 bg-rose-500/20 px-2 py-0.5 text-[11px] font-medium text-rose-100 hover:bg-rose-500/30"
              >
                {tr('Reintentar')}
              </button>
            </div>
          ) : loading && repos.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-6 text-xs text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
              <span>{tr('Listando repositorios públicos de')} {orgName}...</span>
            </div>
          ) : (
            <>
              {/* Filter, Sort & Quick Presets Toolbar */}
              <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-full sm:w-60">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                    <input
                      type="text"
                      value={filterQuery}
                      onChange={(e) => setFilterQuery(e.target.value)}
                      placeholder={tr('Filtrar por nombre o lenguaje...')}
                      className="w-full rounded-lg border border-zinc-800 bg-[#111114] py-1.5 pl-8 pr-2.5 text-xs text-zinc-200 placeholder-zinc-500 focus:border-indigo-500/50 focus:outline-none"
                    />
                  </div>

                  <div className="inline-flex items-center rounded-lg border border-zinc-800 bg-[#111114] p-0.5 text-[11px]">
                    {(
                      [
                        { key: 'pushed', label: tr('Recientes') },
                        { key: 'stars', label: tr('Estrellas') },
                        { key: 'name', label: 'A–Z' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setSortBy(opt.key)}
                        className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
                          sortBy === opt.key
                            ? 'bg-zinc-800 text-zinc-100'
                            : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-zinc-400">
                    <input
                      type="checkbox"
                      checked={hideForks}
                      onChange={(e) => setHideForks(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-zinc-700 bg-zinc-900 accent-indigo-500"
                    />
                    {tr('Sin forks')}
                  </label>

                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-zinc-400">
                    <input
                      type="checkbox"
                      checked={hideArchived}
                      onChange={(e) => setHideArchived(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-zinc-700 bg-zinc-900 accent-indigo-500"
                    />
                    {tr('Sin archivados')}
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => handleSelectTop(6)}
                    className="rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white"
                  >
                    Top 6
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectTop(12)}
                    className="rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white"
                  >
                    Top 12
                  </button>
                  <button
                    type="button"
                    onClick={() => onSetSelectedRepos([])}
                    className="rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-200"
                  >
                    {tr('Limpiar')}
                  </button>
                </div>
              </div>

              {/* Scrollable Checkbox Repo Grid */}
              {filteredRepos.length === 0 ? (
                <p className="py-6 text-center text-xs text-zinc-500">
                  {tr('Ningún repositorio de')} <span className="font-mono">{orgName}</span> {tr('coincide con el filtro.')}
                </p>
              ) : (
                <div className="grid max-h-60 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredRepos.map((repo) => {
                    const isChecked = selectedSet.has(repo.fullName.toLowerCase());
                    const isDisabled = !isChecked && atMaxLimit;
                    return (
                      <button
                        key={repo.fullName}
                        type="button"
                        disabled={isDisabled}
                        onClick={() => onToggleRepo(repo.fullName)}
                        aria-pressed={isChecked}
                        className={`flex items-start gap-2.5 rounded-xl border p-2.5 text-left transition-colors ${
                          isChecked
                            ? 'border-indigo-500/55 bg-indigo-500/12 text-zinc-100'
                            : isDisabled
                              ? 'cursor-not-allowed border-zinc-800/50 bg-zinc-950/30 text-zinc-500 opacity-45'
                              : 'border-zinc-800/80 bg-[#111114] text-zinc-300 hover:border-zinc-700 hover:bg-zinc-900/70'
                        }`}
                      >
                        {isChecked ? (
                          <CheckSquare className="mt-0.5 h-4 w-4 shrink-0 text-indigo-400" />
                        ) : (
                          <Square className="mt-0.5 h-4 w-4 shrink-0 text-zinc-600" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-mono text-xs font-semibold">
                              {repo.name}
                            </span>
                            <span className="inline-flex shrink-0 items-center gap-0.5 font-mono text-[10px] text-zinc-400">
                              <Star className="h-2.5 w-2.5 text-amber-400/80" />
                              {formatCompactNumber(repo.stars)}
                            </span>
                          </div>
                          {repo.description && (
                            <p className="mt-0.5 line-clamp-1 text-[10px] text-zinc-500">
                              {isDemoMode ? translateLabel(repo.description) : repo.description}
                            </p>
                          )}
                          <div className="mt-1 flex items-center gap-2 font-mono text-[10px] text-zinc-500">
                            {repo.language && (
                              <span className="text-zinc-400">{repo.language}</span>
                            )}
                            <span className="inline-flex items-center gap-0.5">
                              <Clock className="h-2.5 w-2.5" />
                              {formatRelativeDate(repo.pushedAt)}
                            </span>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Footer Apply Strip */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/80 pt-2.5 text-[11px]">
                <span className="text-zinc-400">
                  {filteredRepos.length} {tr('de')} {repos.length} {tr('repos visibles')}
                  {isDemoMode ? tr(' (catálogo demo storytold)') : ''} ·{' '}
                  <strong className="font-mono text-zinc-200">
                    {selectedRepos.length}/{MAX_MANUAL_BOT_REPOS}
                  </strong>{' '}
                  {tr('seleccionados')}
                  {atMaxLimit && (
                    <span className="ml-1.5 text-amber-300">{tr('(máximo')} {MAX_MANUAL_BOT_REPOS} {tr('por consulta)')}</span>
                  )}
                </span>

                <button
                  type="button"
                  onClick={() => onApplySelection()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-400"
                >
                  <Play className="h-3 w-3" />
                  {selectedRepos.length > 0
                    ? tr('Analizar {0} {1}', selectedRepos.length, selectedRepos.length === 1 ? tr('repo elegido') : tr('repos elegidos'))
                    : tr('Analizar {0} en automático', orgName)}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
