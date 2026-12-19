import { tr } from '../../../i18n';
import {
  AlertTriangle, ArrowUpRight, CheckCircle2, KeyRound, Loader2, Pause, Play, Plus, Sparkles,
  Trash2, X, Zap,
} from 'lucide-react';
import { formatBytes, formatDirLinesLabel, formatExactInt } from '../../../utils/codeAtlas';
import type { AtlasStudio } from './useAtlasStudio';

export function AtlasRepoBar({ studio }: { studio: AtlasStudio }) {
  const {
    hasToken, onOpenRadiography, onOpenTokenModal, repos, visibleRepoKeys, setVisibleRepoKeys,
    setFitSignal, addPanelOpen, setAddPanelOpen, locCacheCount,
  } = studio.state;
  const {
    loaderRef, loaderStatus, selectedRepos, history, historical, metric, reposByFullName,
    globalProgress,
  } = studio.model;
  const {
    toggleRepoVisibility, soloRepo, removeRepo, clearAllRepos, handleClearLocCache,
  } = studio.actions;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/60 px-3 py-1.5">
      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto sm:basis-72 sm:flex-wrap">
        {repos.every((r) => r.isDemo) && (
          <span className="inline-flex items-center gap-1 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[10px] font-medium text-indigo-300">
            <Sparkles className="h-3 w-3" />
            Demo
          </span>
        )}

        {repos.map((repo) => {
          const key = repo.fullName.toLowerCase();
          const isVisible = visibleRepoKeys.has(key);
          const root = (historical ? reposByFullName.get(key) : repo)?.dirs.get('');
          const isExact = (root?.pending ?? 0) === 0;
          return (
            <div
              key={repo.fullName}
              className={`inline-flex shrink-0 items-center rounded-lg border text-[11px] transition-colors ${
                isVisible
                  ? 'border-zinc-700/90 bg-zinc-950/90 text-zinc-100'
                  : 'border-zinc-800/70 bg-zinc-950/40 text-zinc-500 opacity-55'
              }`}
            >
              <button
                type="button"
                onClick={() => toggleRepoVisibility(repo.fullName)}
                onDoubleClick={() => soloRepo(repo.fullName)}
                title={tr('Clic: ocultar/mostrar · Doble clic: aislar')}
                aria-pressed={isVisible}
                className="inline-flex items-center gap-1.5 px-2 py-1"
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{
                    backgroundColor: '#818cf8',
                    opacity: isVisible ? 1 : 0.35,
                  }}
                />
                <span className={`font-mono font-semibold ${!isVisible ? 'line-through' : ''}`}>
                  {repo.name}
                </span>
                {root && (
                  <span
                    title={formatDirLinesLabel(root, metric)}
                    className="font-mono text-[10px] tabular-nums text-zinc-400"
                  >
                    {metric === 'bytes'
                      ? formatBytes(root.size)
                      : `${formatExactInt(metric === 'nonBlank' ? root.nonBlank : root.lines)}${root.pending > 0 ? '+' : ''}`}
                  </span>
                )}
                {historical ? (
                  !root && isVisible && <span className="text-[10px] text-zinc-500">{tr('Sin versión')}</span>
                ) : isExact ? (
                  <CheckCircle2
                    className="h-3 w-3 text-emerald-400"
                    aria-label={tr('100% exacto')}
                  />
                ) : (
                  <Loader2
                    className="h-3 w-3 animate-spin text-amber-300"
                    aria-label={tr('Contando líneas exactas')}
                  />
                )}
              </button>
              <button
                type="button"
                onClick={() => onOpenRadiography(repo.fullName, repo.isDemo)}
                title={tr('Abrir Radiografía de {0}', repo.fullName)}
                aria-label={tr('Abrir Radiografía de {0}', repo.fullName)}
                className="border-l border-zinc-800 px-1 py-1 text-zinc-500 hover:text-indigo-300"
              >
                <ArrowUpRight className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => removeRepo(repo.fullName)}
                title={tr('Quitar {0}', repo.fullName)}
                aria-label={tr('Quitar {0}', repo.fullName)}
                className="border-l border-zinc-800 px-1 py-1 text-zinc-500 hover:text-rose-400"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          );
        })}

        {selectedRepos.length < repos.length && (
          <button
            type="button"
            onClick={() => {
              setVisibleRepoKeys(new Set(repos.map((r) => r.fullName.toLowerCase())));
              setFitSignal((n) => n + 1);
            }}
            className="rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-2 py-1 text-[10px] font-medium text-indigo-200 hover:bg-indigo-500/25"
          >
            {tr('Ver todos (')}{repos.length})
          </button>
        )}
      </div>

      <div className="flex max-w-full shrink-0 flex-wrap items-center gap-1.5">
        {/* Compact live exact LOC progress & cache controls */}
        {!historical && !repos.every((r) => r.isDemo) && (
          <div className="flex items-center gap-1.5 text-[11px]">
            {globalProgress.pendingFiles === 0 ? (
              <span className="hidden items-center gap-1 font-medium text-emerald-300 xl:inline-flex">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {tr('100% exacto')}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-amber-200">
                {!loaderStatus.paused && !loaderStatus.rateLimited ? (
                  <span className="relative flex h-2 w-2 items-center justify-center">
                    <span className="rp-radar-ping absolute inline-flex h-full w-full rounded-full bg-indigo-400" />
                    <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-indigo-400" />
                  </span>
                ) : (
                  <AlertTriangle className="h-3 w-3 text-amber-400" />
                )}
                <span className="font-mono text-[10px]">
                  {formatExactInt(globalProgress.doneFiles)}/{formatExactInt(globalProgress.totalFiles)} ({globalProgress.pct}%)
                </span>
              </span>
            )}

            {history.lens !== 'size' ? null : loaderStatus.transport === 'raw_cdn' ? (
              <span
                title={tr('Lectura exacta vía raw.githubusercontent.com fijada al commit del árbol (Archivos sin cuota)')}
                className="hidden items-center gap-0.5 font-mono text-[10px] text-emerald-400/90 xl:inline-flex"
              >
                <Zap className="h-3 w-3" />
                {tr('Archivos sin cuota')}
              </span>
            ) : loaderStatus.transport === 'graphql' ? (
              <span
                title={tr('Lectura exacta en lotes GraphQL serializados (~40 blobs por punto)')}
                className="hidden items-center gap-0.5 font-mono text-[10px] text-emerald-400/80 xl:inline-flex"
              >
                <Zap className="h-3 w-3" />
                GQL
              </span>
            ) : null}

            {globalProgress.pendingFiles > 0 && (
              !hasToken && loaderStatus.unauthBudgetLeft <= 0 ? (
                <>
                  <button
                    type="button"
                    onClick={() => loaderRef.current?.grantExtraUnauthBudget(20)}
                    className="rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-[10px] font-medium text-amber-200 hover:bg-amber-500/25"
                  >
                    {tr('+20 archivos')}
                  </button>
                  <button
                    type="button"
                    onClick={onOpenTokenModal}
                    className="inline-flex items-center gap-1 rounded-md bg-indigo-500 px-2 py-1 text-[10px] font-medium text-white hover:bg-indigo-400"
                  >
                    <KeyRound className="h-3 w-3" />
                    Token
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    loaderRef.current?.setPaused(
                      !(loaderStatus.paused || loaderStatus.rateLimited)
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-[10px] text-zinc-200 hover:border-indigo-500/40"
                >
                  {loaderStatus.paused || loaderStatus.rateLimited ? (
                    <Play className="h-3 w-3" />
                  ) : (
                    <Pause className="h-3 w-3" />
                  )}
                  {loaderStatus.paused || loaderStatus.rateLimited ? tr('Reanudar') : tr('Pausar')}
                </button>
              )
            )}

            <button
              type="button"
              onClick={handleClearLocCache}
              title={tr('Vacía los conteos exactos guardados por SHA en este navegador')}
              className="rounded-md border border-zinc-800 bg-zinc-950/70 px-2 py-1 text-[10px] text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
            >
              {tr('Caché (')}{formatExactInt(locCacheCount)})
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={() => setAddPanelOpen((v) => !v)}
          aria-expanded={addPanelOpen}
          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
            addPanelOpen
              ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200'
              : 'border-zinc-700/80 bg-zinc-900 text-zinc-200 hover:border-indigo-500/40 hover:text-white'
          }`}
        >
          <Plus className="h-3.5 w-3.5" />
          <span className="sr-only sm:not-sr-only">{tr('Añadir repos')}</span>
        </button>
        <button
          type="button"
          onClick={clearAllRepos}
          aria-label={tr('Vaciar espacio')} title={tr('Vaciar espacio y volver al inicio')}
          className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 px-2 py-1 text-[11px] text-zinc-400 transition-colors hover:border-rose-500/35 hover:text-rose-300"
        >
          <Trash2 className="h-3 w-3" />
          <span className="hidden sm:inline">{tr('Vaciar')}</span>
        </button>
      </div>
    </div>
  );
}
