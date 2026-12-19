import { tr } from '../../../i18n';
import {
  Box, Circle, Compass, Focus, FoldVertical, Footprints, ImageDown, LayoutGrid, Magnet,
  Maximize2, Minimize2, Package, PanelRightClose, PanelRightOpen, PinOff, RotateCw, ScanEye,
  Search, Tag, UnfoldVertical, X,
} from 'lucide-react';
import { formatExactInt } from '../../../utils/codeAtlas';
import type { AtlasStudio } from './useAtlasStudio';

export function AtlasToolbar({ studio }: { studio: AtlasStudio }) {
  const {
    onOpenShareCard, expandedKeys, dimension, setDimension, layoutMode, gravityEnabled,
    setGravityEnabled, setMetric, showLabels, setShowLabels, autoRotate3D, setAutoRotate3D,
    clustersOnlyFilter, xrayMode, searchQuery, setSearchQuery, setFocusRequest, setFitSignal,
    setUnpinSignal, pinnedCount, isFullscreen, dimSlider, metricSlider, inspectorOpen,
    setInspectorOpen, toggleFullscreen,
  } = studio.state;
  const { historical, metric, visibleRepos } = studio.model;
  const { handleEnterWalkMode, handleExpandOneLevel } = studio.navigation;
  const { handleCollapseAll, handleSearchKeyDown } = studio.actions;
  const {
    portfolioMerged, clusterCount, clusterHiddenTotal, handleToggleClustersFilter,
  } = studio.legend;
  const {
    activeTourStop, stopTour, handleStartTour, handleToggleXray, handleToggleLayoutMode,
  } = studio.tour;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
      <div className="flex flex-wrap items-center gap-1.5 max-sm:w-full max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:[&>*]:shrink-0">
        {/* 2D vs 3D WebGL Switcher with sliding pill */}
        <div
          ref={dimSlider.containerRef}
          className="relative inline-flex items-center rounded-lg border border-zinc-800 bg-zinc-950/90 p-0.5 text-[11px]"
        >
          <span
            aria-hidden="true"
            className="rp-slide-pill bg-indigo-500 shadow-sm"
            style={dimSlider.indicatorStyle}
          />
          <button
            type="button"
            data-slide-key="2d"
            onClick={() => { setFocusRequest(null); setDimension('2d'); }}
            aria-pressed={dimension === '2d'}
            className={`relative z-10 inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-semibold transition-colors ${
              dimension === '2d'
                ? 'text-white'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Circle className="h-3 w-3" />
            2D
          </button>
          <button
            type="button"
            data-slide-key="3d"
            onClick={() => { setFocusRequest(null); setDimension('3d'); }}
            aria-pressed={dimension === '3d'}
            className={`relative z-10 inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-semibold transition-colors ${
              dimension === '3d'
                ? 'text-white'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Box className="h-3 w-3" />
            3D
          </button>
          <button
            type="button"
            data-slide-key="walk"
            onClick={handleEnterWalkMode}
            aria-pressed={dimension === 'walk'}
            title={tr('Recorrer el repositorio en primera persona por habitaciones, cuadros de imágenes y monolitos de código')}
            className={`relative z-10 inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-semibold transition-colors ${
              dimension === 'walk'
                ? 'text-white'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Footprints className="h-3 w-3" />
            {tr('Recorrer')}
          </button>
        </div>

        {/* Exact Metric Selector (Lines | Non-Blank | Real Bytes) with sliding pill */}
        <div
          ref={metricSlider.containerRef}
          className="relative inline-flex items-center rounded-lg border border-zinc-800 bg-zinc-950/80 p-0.5 text-[11px]"
        >
          <span
            aria-hidden="true"
            className="rp-slide-pill bg-zinc-800"
            style={metricSlider.indicatorStyle}
          />
          {([
            ['lines', tr('Líneas')],
            ['nonBlank', tr('Sin vacías')],
            ['bytes', 'Bytes'],
            ['files', tr('Archivos')],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              data-slide-key={key}
              onClick={() => setMetric(key)}
              disabled={historical && key !== 'bytes'}
              title={
                historical
                  ? tr('La evolución muestra el tamaño de cada versión en bytes')
                  : key === 'files'
                    ? tr('Porcentaje y tamaño por número total de archivos (incluye imágenes, 3D, HDRI, código…)')
                    : undefined
              }
              className={`relative z-10 rounded-md px-2 py-1 font-medium transition-colors disabled:opacity-40 ${
                metric === key
                  ? 'text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {dimension !== 'walk' && (
          <>
            <button
              type="button"
              onClick={handleToggleLayoutMode}
              aria-pressed={layoutMode === 'grid'}
              title={
                layoutMode === 'grid'
                  ? tr('Volver al mapa flotante interactivo (constelación)')
                  : tr('Ordenar carpetas (bolas) y archivos (cuadrados) en cuadrícula de mayor a menor')
              }
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                layoutMode === 'grid'
                  ? 'border-sky-400/55 bg-sky-500/20 text-sky-100'
                  : 'border-zinc-800 bg-zinc-950/70 text-zinc-300 hover:border-sky-400/40 hover:text-sky-200'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              {tr('Ordenar por tamaño')}
            </button>

            <button
              type="button"
              onClick={handleExpandOneLevel}
              title={tr('Desplegar un nivel de subcarpetas en todos los repos visibles')}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950/70 px-2 py-1 text-[11px] font-medium text-zinc-300 hover:border-indigo-500/40 hover:text-indigo-200"
            >
              <UnfoldVertical className="h-3.5 w-3.5" />
              {tr('Desplegar')}
            </button>

            {expandedKeys.size > 0 && (
              <button
                type="button"
                onClick={handleCollapseAll}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950/70 px-2 py-1 text-[11px] font-medium text-zinc-300 hover:border-zinc-700 hover:text-white"
              >
                <FoldVertical className="h-3.5 w-3.5" />
                {tr('Colapsar')}
              </button>
            )}

            {(clusterCount > 0 || clustersOnlyFilter) && (
              <button
                type="button"
                onClick={handleToggleClustersFilter}
                aria-pressed={clustersOnlyFilter}
                title={
                  clustersOnlyFilter
                    ? tr('Mostrando solo las cajitas de packs sin desplegar (+N). Pulsa para volver a ver todo')
                    : tr('Filtrar y resaltar {0} {1} (+{2} archivos ocultos) para abrirlos manualmente', clusterCount, clusterCount === 1 ? tr('pack sin desplegar') : tr('packs sin desplegar'), formatExactInt(clusterHiddenTotal))
                }
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                  clustersOnlyFilter
                    ? 'border-amber-400/60 bg-amber-500/20 text-amber-100'
                    : 'border-amber-500/35 bg-amber-500/10 text-amber-200 hover:border-amber-400/55 hover:bg-amber-500/15'
                }`}
              >
                <Package className="h-3.5 w-3.5" />
                {tr('Packs +N (')}{clusterCount})
              </button>
            )}

            {pinnedCount > 0 && (
              <button
                type="button"
                onClick={() => setUnpinSignal((n) => n + 1)}
                title={tr('Soltar las bolas que has movido manualmente para que vuelvan a ordenarse solas')}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25"
              >
                <PinOff className="h-3 w-3" />
                {tr('Soltar fijos (')}{pinnedCount})
              </button>
            )}

            {layoutMode === 'graph' && (
              <button
                type="button"
                onClick={() => setGravityEnabled((v) => !v)}
                aria-pressed={gravityEnabled}
                title={
                  gravityEnabled
                    ? tr('Gravedad central activa: atrae suavemente las bolas hacia el origen. Pulsa para dejarlas flotar libres')
                    : tr('Gravedad desactivada: las bolas flotan libres donde se despliegan sin volver al centro')
                }
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                  gravityEnabled
                    ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200'
                    : 'border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:border-indigo-500/35 hover:text-zinc-200'
                }`}
              >
                <Magnet className="h-3 w-3" />
                {tr('Gravedad')}
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowLabels((v) => !v)}
              aria-pressed={showLabels}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                showLabels
                  ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200'
                  : 'border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Tag className="h-3 w-3" />
              {tr('Etiquetas')}
            </button>

            {dimension === '3d' && (
              <button
                type="button"
                onClick={() => setAutoRotate3D((v) => !v)}
                aria-pressed={autoRotate3D}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                  autoRotate3D
                    ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
                    : 'border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <RotateCw className="h-3 w-3" />
                {tr('Auto-rotar')}
              </button>
            )}

            <button
              type="button"
              onClick={() => setFitSignal((n) => n + 1)}
              title={tr('Centrar y encuadrar todos los nodos en el lienzo')}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950/70 px-2 py-1 text-[11px] font-medium text-zinc-300 hover:border-zinc-700 hover:text-white"
            >
              <Focus className="h-3 w-3" />
              {tr('Encuadrar')}
            </button>

            <button
              type="button"
              onClick={() => (activeTourStop ? stopTour() : handleStartTour())}
              aria-pressed={Boolean(activeTourStop)}
              title={tr('Tour guiado automático por los módulos más grandes o archivos más calientes')}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                activeTourStop
                  ? 'border-violet-400/50 bg-violet-500/20 text-violet-200'
                  : 'border-zinc-800 bg-zinc-950/70 text-zinc-300 hover:border-violet-400/40 hover:text-violet-200'
              }`}
            >
              <Compass className="h-3 w-3" />
              Tour
            </button>

            <button
              type="button"
              onClick={handleToggleXray}
              aria-pressed={xrayMode}
              title={tr('Modo Rayos X: aísla el lenguaje seleccionado atenuando el resto del árbol')}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                xrayMode
                  ? 'border-cyan-400/50 bg-cyan-500/20 text-cyan-200'
                  : 'border-zinc-800 bg-zinc-950/70 text-zinc-300 hover:border-cyan-400/40 hover:text-cyan-200'
              }`}
            >
              <ScanEye className="h-3 w-3" />
              {tr('Rayos X')}
            </button>
          </>
        )}

        {onOpenShareCard && (
          <button
            type="button"
            onClick={() => onOpenShareCard(visibleRepos, portfolioMerged, metric)}
            title={tr('Generar tarjeta visual 3D en PNG para compartir')}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950/70 px-2 py-1 text-[11px] font-medium text-zinc-300 hover:border-indigo-400/40 hover:text-indigo-200"
          >
            <ImageDown className="h-3 w-3" />
            <span className="hidden xl:inline">{tr('Tarjeta PNG')}</span>
          </button>
        )}
      </div>

      <div className="flex items-center gap-1.5">
        {/* Quick node search */}
        <div className="relative w-[135px] sm:w-[155px] xl:w-[195px]">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={handleSearchKeyDown}
            placeholder={tr('Buscar…')}
            aria-label={tr('Buscar carpeta o archivo en el mapa')}
            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 py-1 pl-7 pr-6 text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label={tr('Limpiar búsqueda')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => setInspectorOpen((v) => !v)}
          aria-pressed={inspectorOpen}
          title={inspectorOpen ? tr('Ocultar panel Inspector (más espacio para el mapa)') : tr('Mostrar panel Inspector')}
          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
            inspectorOpen
              ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200'
              : 'border-zinc-800 bg-zinc-950/70 text-zinc-300 hover:border-zinc-700 hover:text-white'
          }`}
        >
          {inspectorOpen ? (
            <PanelRightClose className="h-3.5 w-3.5" />
          ) : (
            <PanelRightOpen className="h-3.5 w-3.5" />
          )}
          <span className="hidden md:inline">Inspector</span>
        </button>

        <button
          type="button"
          onClick={toggleFullscreen}
          aria-pressed={isFullscreen}
          title={isFullscreen ? tr('Salir de pantalla completa (Esc)') : tr('Pantalla completa')}
          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
            isFullscreen
              ? 'border-indigo-500/50 bg-indigo-500 text-white'
              : 'border-zinc-800 bg-zinc-950/70 text-zinc-300 hover:border-indigo-500/40 hover:text-white'
          }`}
        >
          {isFullscreen ? (
            <Minimize2 className="h-3.5 w-3.5" />
          ) : (
            <Maximize2 className="h-3.5 w-3.5" />
          )}
          <span className="hidden xl:inline">
            {isFullscreen ? tr('Salir') : tr('Pantalla completa')}
          </span>
        </button>
      </div>
    </div>
  );
}
