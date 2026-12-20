import { tr, translateLabel } from '../../../i18n';
import { ChevronLeft, ChevronRight, Layers, Package, Pause, Play, X } from 'lucide-react';
import { DEPTH_LEVEL_PALETTE, formatBytes, formatExactInt } from '../../../utils/codeAtlas';
import type { AtlasStudio } from './useAtlasStudio';

export function AtlasLegend({ studio }: { studio: AtlasStudio }) {
  const {
    dimension, languageFilter, setLanguageFilter, depthFilter, setDepthFilter,
    clustersOnlyFilter, setClustersOnlyFilter, tourStops, tourIndex, tourPlaying,
    setTourPlaying, legendOpen, setLegendOpen, showAllLegendTypes, setShowAllLegendTypes,
    walkImmersive, layoutMode,
  } = studio.state;
  const { history, historical, metric, graph } = studio.model;
  const {
    portfolioMerged, hudTypeStats, sphereCount, fileNodeCount, clusterCount, clusterHiddenTotal,
    handleToggleClustersFilter, totalVisibleBytes,
  } = studio.legend;
  const { activeTourStop, stopTour, handleStepTour } = studio.tour;

  return (
    <>
      {/* Floating Guided Tour HUD */}
      {activeTourStop && (
        <div className="pointer-events-auto absolute left-1/2 top-12 z-20 flex w-[min(460px,calc(100%-1.5rem))] -translate-x-1/2 items-center justify-between gap-3 rounded-xl border border-violet-400/40 bg-[#0d0d16]/92 px-3 py-2 text-xs shadow-2xl backdrop-blur-md">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: activeTourStop.accentColor }}
              />
              <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-violet-300">
                Tour {tourIndex + 1}/{tourStops.length}
              </span>
              <span className="truncate font-mono text-xs font-semibold text-zinc-100">
                {activeTourStop.title}
              </span>
            </div>
            <p className="mt-0.5 truncate text-[11px] text-zinc-400">
              {activeTourStop.caption}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => handleStepTour(-1)}
              aria-label={tr('Parada anterior del tour')}
              className="rounded-md border border-zinc-800 bg-zinc-900/80 p-1 text-zinc-300 hover:border-zinc-700 hover:text-white"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setTourPlaying((p) => !p)}
              aria-label={tourPlaying ? tr('Pausar tour') : tr('Reanudar tour')}
              className="rounded-md border border-violet-400/40 bg-violet-500/20 p-1 text-violet-200 hover:bg-violet-500/30"
            >
              {tourPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => handleStepTour(1)}
              aria-label={tr('Siguiente parada del tour')}
              className="rounded-md border border-zinc-800 bg-zinc-900/80 p-1 text-zinc-300 hover:border-zinc-700 hover:text-white"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={stopTour}
              aria-label={tr('Cerrar tour')}
              className="rounded-md p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Integrated Translucent Bottom Visual Legend HUD (hidden in immersive Walk fullscreen) */}
      {!walkImmersive && (
      <div className={`pointer-events-none z-20 flex items-end justify-between gap-2 ${
        layoutMode === 'grid' && dimension !== 'walk' ? 'relative mx-3 mb-2.5' : 'absolute bottom-2.5 left-3 right-3'
      }`}>
        {legendOpen ? (
          <div className="pointer-events-auto flex max-h-[105px] max-w-full flex-wrap overflow-y-auto items-center gap-x-3 gap-y-1.5 rounded-xl border border-zinc-800/90 bg-[#0c0c13]/95 px-3 py-1.5 text-[10px] shadow-xl backdrop-blur-md">
            {!history.heat && dimension !== 'walk' && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="mr-0.5 font-semibold text-zinc-400">{tr('Bolas (niveles):')}</span>
              {DEPTH_LEVEL_PALETTE.slice(
                0,
                graph.nodes.some((n) => (n.kind === 'dir' || n.kind === 'repo') && n.depth >= 6) ? 7 : 6
              ).map((lvl) => {
                const isActive = depthFilter === lvl.depth;
                return (
                  <button
                    key={lvl.depth}
                    type="button"
                    onClick={() => {
                      setClustersOnlyFilter(false);
                      setDepthFilter(isActive ? null : lvl.depth);
                    }}
                    aria-pressed={isActive}
                    style={{
                      borderColor: isActive ? lvl.color : undefined,
                    }}
                    title={tr('Filtrar solo {0}', lvl.label)}
                    className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 transition-colors ${
                      isActive
                        ? 'bg-zinc-800 text-white'
                        : 'border-zinc-800/90 bg-zinc-950/70 text-zinc-300 hover:border-zinc-700'
                    }`}
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: lvl.color }}
                    />
                    {lvl.short}
                  </button>
                );
              })}
              {depthFilter !== null && (
                <button
                  type="button"
                  onClick={() => setDepthFilter(null)}
                  title={tr('Quitar filtro de nivel')}
                  className="inline-flex items-center gap-0.5 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-1.5 py-0.5 text-indigo-200 hover:bg-indigo-500/25"
                >
                  <X className="h-2.5 w-2.5" />
                  {tr('Quitar nivel')}
                </button>
              )}
            </div>

            )}
            {(clusterCount > 0 || clustersOnlyFilter) && dimension !== 'walk' && (
              <>
                <span className="hidden h-3 w-px bg-zinc-800 sm:inline-block" />
                <button
                  type="button"
                  onClick={handleToggleClustersFilter}
                  aria-pressed={clustersOnlyFilter}
                  title={tr('Resaltar solo los {0} packs de archivos sin desplegar (+{1} archivos ocultos)', clusterCount, formatExactInt(clusterHiddenTotal))}
                  className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 transition-colors ${
                    clustersOnlyFilter
                      ? 'border-amber-400/70 bg-amber-500/20 text-amber-100'
                      : 'border-amber-500/35 bg-zinc-950/70 text-amber-200 hover:border-amber-400/55'
                  }`}
                >
                  <Package className="h-2.5 w-2.5" />
                  {tr('Packs +N (')}{clusterCount})
                  {clustersOnlyFilter && <X className="h-2.5 w-2.5" />}
                </button>
              </>
            )}
            {portfolioMerged.stats.length > 0 && (
              <>
                {!history.heat && dimension !== 'walk' && (
                  <span className="hidden h-3 w-px bg-zinc-800 sm:inline-block" />
                )}
                <div className="flex flex-wrap items-center gap-1">
                  <span className="mr-0.5 font-semibold text-zinc-400">{tr('Tipos:')}</span>
                  {hudTypeStats.map((lang) => {
                    const isActive = languageFilter === lang.language;
                    const pctLabel =
                      metric === 'files'
                        ? `${lang.percentage.toFixed(1)}%`
                        : lang.percentage > 0
                          ? `${lang.percentage.toFixed(1)}%`
                          : tr('{0}% arch.', lang.filePercentage.toFixed(1));
                    return (
                      <button
                        key={`hud-lang-${translateLabel(lang.language)}`}
                        type="button"
                        onClick={() => {
                          setClustersOnlyFilter(false);
                          setLanguageFilter(isActive ? null : lang.language);
                        }}
                        aria-pressed={isActive}
                        title={tr('{0} · {1} archivos ({2}% del total) · {3}{4}', translateLabel(lang.language), formatExactInt(lang.files), lang.filePercentage.toFixed(1), formatBytes(lang.bytes), lang.lines > 0 ? tr(' · {0} líneas', formatExactInt(lang.lines)) : '')}
                        style={{
                          borderColor: isActive ? lang.color : undefined,
                        }}
                        className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 transition-colors ${
                          isActive
                            ? 'bg-zinc-800 text-white'
                            : 'border-zinc-800/90 bg-zinc-950/70 text-zinc-300 hover:border-zinc-700'
                        }`}
                      >
                        <span
                          className="h-2 w-2 rounded-[2px]"
                          style={{ backgroundColor: lang.color }}
                        />
                        <span>{translateLabel(lang.language)}</span>
                        <span className="font-mono text-zinc-400">{pctLabel}</span>
                      </button>
                    );
                  })}
                  {portfolioMerged.stats.length > 10 && (
                    <button
                      type="button"
                      onClick={() => setShowAllLegendTypes((v) => !v)}
                      className="rounded-md border border-zinc-800 bg-zinc-950/80 px-1.5 py-0.5 font-mono text-zinc-400 hover:border-zinc-700 hover:text-zinc-100"
                    >
                      {showAllLegendTypes
                        ? tr('Menos')
                        : tr('+{0} más', portfolioMerged.stats.length - hudTypeStats.length)}
                    </button>
                  )}
                  {languageFilter && (
                    <button
                      type="button"
                      onClick={() => setLanguageFilter(null)}
                      className="inline-flex items-center gap-0.5 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-1.5 py-0.5 text-indigo-200 hover:bg-indigo-500/25"
                    >
                      <X className="h-2.5 w-2.5" />
                      {tr('Quitar filtro')}
                    </button>
                  )}
                </div>
              </>
            )}

            <span className="hidden h-3 w-px bg-zinc-800 xl:inline-block" />
            <span className="hidden font-mono text-zinc-500 xl:inline">
              {graph.nodes.length} {tr('nodos (')}{sphereCount} {tr('bolas ·')} {fileNodeCount} {tr('archivos) ·')}{' '}
              {formatBytes(totalVisibleBytes)}
            </span>

            <button
              type="button"
              onClick={() => setLegendOpen(false)}
              title={tr('Minimizar leyenda')}
              aria-label={tr('Minimizar leyenda visual')}
              className="ml-auto rounded px-1 py-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setLegendOpen(true)}
            className="pointer-events-auto inline-flex items-center gap-1.5 rounded-lg border border-zinc-800/90 bg-[#0c0c13]/85 px-2.5 py-1 text-[10px] font-medium text-zinc-300 shadow-lg backdrop-blur-md hover:border-indigo-500/40 hover:text-white"
          >
            <Layers className="h-3 w-3 text-indigo-400" />
            {tr('Leyenda')}
            {historical && (
              <span className="flex h-1.5 w-24 overflow-hidden rounded-full">
                {portfolioMerged.stats.map((stat) =>
                  <span key={stat.language} style={{ width: stat.percentage + '%', backgroundColor: stat.color }} />)}
              </span>
            )}
          </button>
        )}
      </div>
      )}
    </>
  );
}
