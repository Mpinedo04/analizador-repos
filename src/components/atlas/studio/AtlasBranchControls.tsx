import { tr } from '../../../i18n';
import {
  ChevronsDown, EyeOff, FoldVertical, Folder, Loader2, RotateCcw, UnfoldVertical, X,
} from 'lucide-react';
import { RateLimitBanner } from '../../RateLimitBanner';
import type { AtlasStudio } from './useAtlasStudio';

export function AtlasBranchControls({ studio }: { studio: AtlasStudio }) {
  const {
    hasToken, onOpenTokenModal, dimension, loadingRepo, loadingLabel, hydratingSubtreeLabel,
    apiError, cacheNotice,
  } = studio.state;
  const {
    loaderStatus, historical, visibleRepos, globalProgress, selectedNode, selectedDirRepo,
    selectedBranchState,
  } = studio.model;
  const { handleLoadDemoFamily } = studio.loading;
  const {
    handleExpandBranchOneLevel, handleExpandBranchAll, handleCollapseBranch,
  } = studio.navigation;
  const { handleExcludeFolder, handleRestoreExcludedFolder } = studio.actions;

  return (
    <>
      {/* Contextual Selected-Branch Controls (expand/collapse strictly inside selected folder, or omit it) */}
      {dimension !== 'walk' &&
        selectedNode &&
        selectedNode.kind === 'dir' &&
        selectedDirRepo &&
        selectedBranchState && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/70 bg-[#10101a] px-3 py-1.5 text-[11px]">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
              {tr('Rama:')}
            </span>
            <span
              className="inline-flex min-w-0 items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold text-zinc-100"
              style={{
                borderColor: `${selectedNode.color}55`,
                backgroundColor: `${selectedNode.color}18`,
              }}
            >
              <Folder className="h-3 w-3 shrink-0" style={{ color: selectedNode.color }} />
              <span className="truncate max-w-[220px] sm:max-w-[360px]">
                {selectedNode.path}
              </span>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {selectedBranchState.canExpandMore && (
              <button
                type="button"
                onClick={() =>
                  handleExpandBranchOneLevel(selectedNode.repoFullName, selectedNode.path)
                }
                title={tr('Desplegar +1 nivel solo dentro de "{0}" sin tocar el resto del repo ({1}{2} subcarpetas disponibles)', selectedNode.path, selectedBranchState.remainingDirsCount, selectedBranchState.hasMoreThanCap ? '+' : '')}
                className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/45 bg-indigo-500/15 px-2 py-0.5 text-[11px] font-medium text-indigo-100 transition-colors hover:bg-indigo-500/25"
              >
                <UnfoldVertical className="h-3 w-3" />
                {selectedBranchState.isExpanded ? tr('Desplegar +1') : tr('Desplegar')}
              </button>
            )}
            {selectedBranchState.remainingDirsCount > 1 && (
              <button
                type="button"
                onClick={() =>
                  handleExpandBranchAll(selectedNode.repoFullName, selectedNode.path)
                }
                title={tr('Desplegar toda la ramificación dentro de "{0}" sin abrir carpetas hermanas', selectedNode.path)}
                className="inline-flex items-center gap-1 rounded-lg border border-violet-500/45 bg-violet-500/15 px-2 py-0.5 text-[11px] font-medium text-violet-100 transition-colors hover:bg-violet-500/25"
              >
                <ChevronsDown className="h-3 w-3" />
                {tr('Toda la rama')}
              </button>
            )}
            {selectedBranchState.isExpanded && (
              <button
                type="button"
                onClick={() =>
                  handleCollapseBranch(selectedNode.repoFullName, selectedNode.path)
                }
                title={tr('Colapsar "{0}" y todas sus subcarpetas', selectedNode.path)}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[11px] font-medium text-zinc-200 transition-colors hover:border-zinc-600 hover:text-white"
              >
                <FoldVertical className="h-3 w-3" />
                {tr('Colapsar rama')}
              </button>
            )}
            {!historical && (
              <button
                type="button"
                onClick={() =>
                  handleExcludeFolder(selectedNode.repoFullName, selectedNode.path)
                }
                title={tr('Omitir "{0}" y todos sus archivos y subcarpetas del análisis', selectedNode.path)}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2 py-0.5 text-[11px] font-medium text-rose-200 transition-colors hover:border-rose-400/60 hover:bg-rose-500/20"
              >
                <EyeOff className="h-3 w-3" />
                {tr('Omitir carpeta')}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Inline notices (loading, subtree hydration, omitted folders, rate-limit, truncated, cache cleared) */}
      {(loadingRepo ||
        hydratingSubtreeLabel ||
        apiError ||
        cacheNotice ||
        loaderStatus.rateLimited ||
        globalProgress.truncatedRepos.length > 0 ||
        (!historical && visibleRepos.some((r) => r.excludedDirs && r.excludedDirs.length > 0))) && (
        <div className="space-y-1.5 border-t border-zinc-800/70 bg-[#0d0d14] px-3 py-2 text-[11px]">
          {loadingRepo && loadingLabel && (
            <div className="flex items-center gap-2 text-indigo-200">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" />
              <span>{loadingLabel}</span>
            </div>
          )}
          {!loadingRepo && hydratingSubtreeLabel && (
            <div className="flex items-center gap-2 text-sky-200">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
              <span>{hydratingSubtreeLabel}</span>
            </div>
          )}
          {apiError && (
            <RateLimitBanner
              message={apiError.message}
              isRateLimit={apiError.isRateLimit}
              resetAt={apiError.resetAt}
              onOpenTokenModal={onOpenTokenModal}
              onLoadDemo={handleLoadDemoFamily}
            />
          )}
          {cacheNotice && <p className="text-emerald-300">{cacheNotice}</p>}
          {loaderStatus.rateLimited && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-amber-200">
              <span>
                {tr('⚠ Límite de la API alcanzado: los totales de líneas aún están incompletos (bytes sí es 100% exacto).')}
              </span>
              {!hasToken && (
                <button
                  type="button"
                  onClick={onOpenTokenModal}
                  className="rounded-md bg-indigo-500 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-indigo-400"
                >
                  {tr('Conectar Token')}
                </button>
              )}
            </div>
          )}
          {!historical && visibleRepos.some((r) => r.excludedDirs && r.excludedDirs.length > 0) && (
            <div className="flex flex-wrap items-center gap-1.5 text-rose-200">
              <span className="inline-flex items-center gap-1 font-medium text-rose-300">
                <EyeOff className="h-3 w-3" />
                {tr('Carpetas omitidas:')}
              </span>
              {visibleRepos.flatMap((r) =>
                (r.excludedDirs ?? []).map((pat) => (
                  <span
                    key={`${r.fullName}::${pat}`}
                    className="inline-flex items-center gap-1 rounded-md border border-rose-500/35 bg-rose-500/10 px-1.5 py-0.5 font-mono text-[10px] text-rose-100"
                  >
                    {visibleRepos.length > 1 && (
                      <span className="text-rose-300/80">{r.name}:</span>
                    )}
                    {pat}
                    <button
                      type="button"
                      onClick={() => handleRestoreExcludedFolder(r.fullName, pat)}
                      title={tr('Volver a incluir "{0}" en {1}', pat, r.fullName)}
                      aria-label={tr('Restaurar {0} en {1}', pat, r.fullName)}
                      className="rounded text-rose-300 hover:bg-rose-500/25 hover:text-white"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </span>
                ))
              )}
              {visibleRepos.reduce((sum, r) => sum + (r.excludedDirs?.length ?? 0), 0) > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    for (const r of visibleRepos) {
                      if (r.excludedDirs?.length) {
                        handleRestoreExcludedFolder(r.fullName, null);
                      }
                    }
                  }}
                  className="inline-flex items-center gap-1 text-[10px] text-rose-300 hover:text-white hover:underline"
                >
                  <RotateCcw className="h-2.5 w-2.5" />
                  {tr('Restaurar todas')}
                </button>
              )}
            </div>
          )}
          {globalProgress.truncatedRepos.length > 0 && (
            <p className="text-amber-200">
              {tr('⚠ Repositorio enorme (raíz completa, algunas subcarpetas profundas bajo demanda):')}{' '}
              {globalProgress.truncatedRepos.map((r, idx) => (
                <span key={r.fullName}>
                  {idx > 0 && ', '}
                  <span className="font-mono">{r.fullName}</span>
                  {r.unexpandedCount > 0 && (
                    <span className="text-amber-300/90">
                      {' '}
                      ({r.unexpandedCount} {r.unexpandedCount === 1 ? tr('carpeta') : tr('carpetas')} {tr('al hacer clic)')}
                    </span>
                  )}
                </span>
              ))}
              .
            </p>
          )}
        </div>
      )}
    </>
  );
}
