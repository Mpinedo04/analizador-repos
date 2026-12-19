import { tr } from '../../../i18n';
import {
  Bookmark, Building2, Check, ChevronUp, EyeOff, Import, KeyRound, Loader2, Plus, Sparkles, X,
} from 'lucide-react';
import { formatCompactNumber } from '../../../utils/format';
import { MAX_MULTI_REPOS } from './studioTypes';
import type { AtlasStudio } from './useAtlasStudio';

export function AtlasRepoPicker({ studio }: { studio: AtlasStudio }) {
  const {
    hasToken, watchlists, importableRepoNames, onOpenTokenModal, setAddPanelOpen, repoInput,
    setRepoInput, excludeInput, setExcludeInput, orgInput, setOrgInput, loadingRepo, formError,
    setFormError, orgPickerOpen, setOrgPickerOpen, orgPickerLoading, orgPickerLogin,
    orgSelected, setOrgSelected, orgFilter, setOrgFilter, orgHideForks, setOrgHideForks,
    orgHideArchived, setOrgHideArchived, orgSort, setOrgSort,
  } = studio.state;
  const {
    loadRepositories, handleLoadDemoFamily, handleAddSingleSubmit, handleSearchOrg,
    filteredOrgRepos, handleLoadOrgSelected,
  } = studio.loading;
  const { hasRepos } = studio.legend;

  return (
    <section
      className={
        hasRepos
          ? 'border-t border-zinc-800/80 bg-[#0d0d13] p-3.5'
          : 'rounded-2xl border border-zinc-800/90 bg-[#111114] p-4 sm:p-5'
      }
    >
      {hasRepos && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="font-semibold text-zinc-100">{tr('Añadir o cambiar repositorios')}</span>
            <button
              type="button"
              onClick={handleLoadDemoFamily}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-300 hover:text-indigo-200"
            >
              <Sparkles className="h-3 w-3" />
              {tr('Cargar demo (5 repos storytold)')}
            </button>
            {importableRepoNames.length > 0 && (
              <button
                type="button"
                onClick={() => void loadRepositories(importableRepoNames, { replace: false })}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-300 hover:text-sky-200"
              >
                <Import className="h-3 w-3" />
                {tr('Traer')} {importableRepoNames.length}{' '}
                {importableRepoNames.length === 1 ? tr('repo abierto') : tr('repos abiertos')}
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setAddPanelOpen(false)}
            aria-label={tr('Cerrar selector de repositorios')}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 px-2 py-1 text-[11px] text-zinc-400 hover:border-zinc-700 hover:text-white"
          >
            <X className="h-3 w-3" />
            {tr('Cerrar')}
          </button>
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Add individual repository (accumulates cleanly!) */}
            <form
              onSubmit={handleAddSingleSubmit}
              className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3.5"
            >
              <label
                htmlFor="atlas-repo-input"
                className="mb-2 block text-xs font-medium text-zinc-300"
              >
                {tr('Añadir repositorio al espacio (puedes meter varios)')}
              </label>
              <div className="flex gap-2">
                <input
                  id="atlas-repo-input"
                  type="text"
                  value={repoInput}
                  onChange={(e) => {
                    setRepoInput(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder={tr('owner/repo o URL de GitHub…')}
                  className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={loadingRepo}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-500 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-indigo-400 disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {tr('Añadir')}
                </button>
              </div>
              <div className="mt-2.5">
                <label
                  htmlFor="atlas-exclude-input"
                  className="mb-1 flex items-center gap-1.5 text-[11px] text-zinc-400"
                >
                  <EyeOff className="h-3 w-3 text-rose-400" />
                  {tr('Omitir carpetas al cargar')} <span className="text-zinc-500">{tr('(opcional)')}</span>
                </label>
                <input
                  id="atlas-exclude-input"
                  type="text"
                  value={excludeInput}
                  onChange={(e) => setExcludeInput(e.target.value)}
                  placeholder={tr('ej. lean, vendor, dist (separadas por coma)')}
                  className="w-full rounded-lg border border-zinc-800/90 bg-zinc-900/90 px-2.5 py-1.5 font-mono text-[11px] text-zinc-100 placeholder-zinc-500 focus:border-rose-400/60 focus:outline-none"
                />
                <p className="mt-1 text-[10px] text-zinc-500">
                  {tr('Ideal para repos gigantes: las carpetas indicadas ni se descargan ni se cuentan. También puedes omitir cualquier carpeta luego desde el mapa o el Inspector.')}
                </p>
              </div>
            </form>

            {/* Load multiple repos from any Organization / User via Checkbox Picker */}
            <form
              onSubmit={handleSearchOrg}
              className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3.5"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <label
                  htmlFor="atlas-org-input"
                  className="text-xs font-medium text-zinc-300"
                >
                  {tr('Elegir varios repos de una organización o usuario')}
                </label>
                {!hasToken && (
                  <button
                    type="button"
                    onClick={onOpenTokenModal}
                    className="inline-flex items-center gap-1 text-[11px] text-amber-400 hover:underline"
                  >
                    <KeyRound className="h-3 w-3" />
                    {tr('Token recomendado')}
                  </button>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  id="atlas-org-input"
                  type="text"
                  value={orgInput}
                  onChange={(e) => {
                    setOrgInput(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder={tr('Ej. storytold, vercel, tailwindlabs…')}
                  className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={orgPickerLoading}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3.5 py-2 text-xs font-medium text-indigo-200 transition-colors hover:bg-indigo-500/25 disabled:opacity-50"
                >
                  {orgPickerLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Building2 className="h-3.5 w-3.5" />
                  )}
                  {tr('Elegir repos')}
                </button>
              </div>
            </form>
          </div>

          {/* Saved Watchlists Quick Loaders */}
          {watchlists.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-zinc-800/70 pt-3 text-[11px]">
              <span className="inline-flex items-center gap-1 text-zinc-500">
                <Bookmark className="h-3 w-3" />
                {tr('Tus listas:')}
              </span>
              {watchlists.map((wl) => (
                <button
                  key={wl.id}
                  type="button"
                  disabled={loadingRepo}
                  onClick={() => void loadRepositories(wl.repos, { replace: false })}
                  className="rounded-lg border border-zinc-800 bg-zinc-950/70 px-2.5 py-1 text-zinc-300 transition-colors hover:border-indigo-500/40 hover:text-indigo-200 disabled:opacity-50"
                >
                  {wl.name}{' '}
                  <span className="font-mono text-[10px] text-zinc-500">({wl.repos.length})</span>
                </button>
              ))}
            </div>
          )}

          {formError && <p className="mt-2.5 text-xs text-rose-400">{tr(formError)}</p>}

          {/* Collapsible Org Multi-Repo Checkbox Selector */}
          {orgPickerOpen && (
            <div className="mt-4 rounded-xl border border-indigo-500/30 bg-zinc-950/80 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-zinc-100">
                  {orgPickerLoading
                    ? tr('Listando repositorios…')
                    : tr('Repositorios de @{0} ({1})', orgPickerLogin ?? '', filteredOrgRepos.length)}
                </div>
                <button
                  type="button"
                  onClick={() => setOrgPickerOpen(false)}
                  className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-zinc-200"
                >
                  {tr('Cerrar')}
                  <ChevronUp className="h-3.5 w-3.5" />
                </button>
              </div>

              {orgPickerLoading ? (
                <div className="flex h-28 items-center justify-center gap-2 text-xs text-indigo-300">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {tr('Consultando repositorios públicos…')}
                </div>
              ) : (
                <>
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={orgFilter}
                        onChange={(e) => setOrgFilter(e.target.value)}
                        placeholder={tr('Filtrar por nombre o lenguaje…')}
                        className="w-44 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                      />
                      <select
                        value={orgSort}
                        onChange={(e) => setOrgSort(e.target.value as 'pushed' | 'stars' | 'name')}
                        className="rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-200"
                      >
                        <option value="pushed">{tr('Último push')}</option>
                        <option value="stars">{tr('Más estrellas')}</option>
                        <option value="name">A–Z</option>
                      </select>
                      <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-zinc-300">
                        <input
                          type="checkbox"
                          checked={orgHideForks}
                          onChange={(e) => setOrgHideForks(e.target.checked)}
                          className="accent-indigo-500"
                        />
                        {tr('Sin forks')}
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-zinc-300">
                        <input
                          type="checkbox"
                          checked={orgHideArchived}
                          onChange={(e) => setOrgHideArchived(e.target.checked)}
                          className="accent-indigo-500"
                        />
                        {tr('Sin archivados')}
                      </label>
                    </div>

                    <div className="flex items-center gap-1.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() =>
                          setOrgSelected(
                            new Set(filteredOrgRepos.slice(0, 5).map((r) => r.fullName.toLowerCase()))
                          )
                        }
                        className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-zinc-300 hover:border-indigo-500/40"
                      >
                        Top 5
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setOrgSelected(
                            new Set(filteredOrgRepos.slice(0, 8).map((r) => r.fullName.toLowerCase()))
                          )
                        }
                        className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-zinc-300 hover:border-indigo-500/40"
                      >
                        Top 8
                      </button>
                      <button
                        type="button"
                        onClick={() => setOrgSelected(new Set())}
                        className="rounded border border-zinc-800 px-2 py-0.5 text-zinc-400 hover:text-rose-300"
                      >
                        {tr('Limpiar')}
                      </button>
                    </div>
                  </div>

                  <div className="mt-2.5 grid max-h-[210px] grid-cols-1 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
                    {filteredOrgRepos.map((repo) => {
                      const key = repo.fullName.toLowerCase();
                      const checked = orgSelected.has(key);
                      return (
                        <button
                          key={repo.fullName}
                          type="button"
                          onClick={() =>
                            setOrgSelected((prev) => {
                              const next = new Set(prev);
                              if (next.has(key)) next.delete(key);
                              else if (next.size < MAX_MULTI_REPOS) next.add(key);
                              return next;
                            })
                          }
                          aria-pressed={checked}
                          className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors ${
                            checked
                              ? 'border-indigo-500/60 bg-indigo-500/15 text-white'
                              : 'border-zinc-800/80 bg-zinc-900/60 text-zinc-300 hover:border-zinc-700'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border ${
                                checked
                                  ? 'border-indigo-400 bg-indigo-500 text-white'
                                  : 'border-zinc-700 bg-zinc-950'
                              }`}
                            >
                              {checked && <Check className="h-2.5 w-2.5" />}
                            </span>
                            <span className="truncate font-mono text-[11px]">{repo.name}</span>
                          </div>
                          <span className="shrink-0 font-mono text-[10px] text-zinc-500">
                            {repo.language ?? ''} · {formatCompactNumber(repo.stars)}★
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/70 pt-2.5">
                    <span className="text-[11px] text-zinc-400">
                      <strong className="font-mono text-zinc-100">{orgSelected.size}</strong> {tr('seleccionados (máx.')} {MAX_MULTI_REPOS} {tr('a la vez)')}
                    </span>
                    <button
                      type="button"
                      disabled={orgSelected.size === 0 || loadingRepo}
                      onClick={handleLoadOrgSelected}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-40"
                    >
                      {tr('Cargar seleccionados (')}{orgSelected.size})
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </section>
  );
}
