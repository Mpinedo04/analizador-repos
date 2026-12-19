import { tr } from '../../../i18n';
import {
  Compass, Crosshair, Eye, Flame, Map as MapIcon, Maximize2, Minimize2, Moon, PanelRightClose,
  PanelRightOpen, Search, Sparkles, Sun, Volume2, VolumeX,
} from 'lucide-react';
import type { WalkGallery } from './useWalkGallery';

export function WalkControls({ gallery }: { gallery: WalkGallery }) {
  const {
    heatActive, heatLoading, onToggleHeat, isFullscreen, inspectorOpen, onToggleFullscreen,
    minimapPlayerRef, pointerLocked, lightMode, soundMuted, aerialMode, mapOpen, tourIndex,
    roomPlan, toggleLightMode, toggleSound, stopAutoTour,
  } = gallery.state;
  const {
    triggerRoomTransition, toggleAerialMode, openTeleportOverlay, toggleMapOverlay,
    startAutoTour, requestFpsLock, handleToggleInspectorClick,
  } = gallery.navigation;

  return (
    <>
      {/* Top-Right: Compact Walk Controls + Live Overhead Room Minimap */}
      <div className="pointer-events-auto absolute right-3 top-3 z-20 flex flex-col items-end gap-2">
        <div className="flex flex-wrap items-center justify-end gap-1 rounded-xl border border-zinc-800/90 bg-[#0b0b13]/90 p-1 shadow-xl backdrop-blur-md">
          <button
            type="button"
            onClick={requestFpsLock}
            aria-pressed={pointerLocked}
            title={
              pointerLocked
                ? tr('Soltar ratón de cámara FPS (Esc)')
                : tr('Activar cámara libre FPS a pantalla completa (Esc para soltar)')
            }
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
              pointerLocked
                ? 'bg-indigo-500/25 text-indigo-100'
                : 'text-zinc-300 hover:bg-zinc-800 hover:text-white'
            }`}
          >
            <Crosshair className="h-3.5 w-3.5" />
            {pointerLocked ? tr('FPS activo') : tr('Cámara FPS')}
          </button>

          <button
            type="button"
            onClick={openTeleportOverlay}
            title={tr('Teletransporte rápido a cualquier archivo o sala (tecla T)')}
            aria-label={tr('Teletransporte rápido (T)')}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
          >
            <Search className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">{tr('Ir a')}</span>
            <kbd className="rounded bg-zinc-800/90 px-1 font-mono text-[9px] text-zinc-400">T</kbd>
          </button>

          <button
            type="button"
            onClick={toggleMapOverlay}
            aria-pressed={mapOpen}
            title={tr('Abrir mapa ampliado de la sala y árbol del repo (tecla M)')}
            aria-label={tr('Mapa ampliado (M)')}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
              mapOpen
                ? 'bg-indigo-500/25 text-indigo-100'
                : 'text-zinc-300 hover:bg-zinc-800 hover:text-white'
            }`}
          >
            <MapIcon className="h-3.5 w-3.5" />
            <kbd className="rounded bg-zinc-800/90 px-1 font-mono text-[9px] text-zinc-400">M</kbd>
          </button>

          <button
            type="button"
            onClick={() => (tourIndex >= 0 ? stopAutoTour() : startAutoTour())}
            aria-pressed={tourIndex >= 0}
            title={tr('Piloto automático: recorrido guiado por los archivos más grandes o calientes')}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
              tourIndex >= 0
                ? 'bg-violet-500/25 text-violet-100'
                : 'text-zinc-300 hover:bg-zinc-800 hover:text-white'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Tour</span>
          </button>

          {onToggleHeat && (
            <button
              type="button"
              onClick={onToggleHeat}
              disabled={heatLoading}
              aria-pressed={heatActive}
              title={tr('Activar/desactivar Calor · 30 días en monolitos y puertas')}
              aria-label={tr('Calor 30 días')}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                heatActive
                  ? 'bg-orange-500/25 text-orange-100'
                  : 'text-zinc-300 hover:bg-zinc-800 hover:text-white'
              }`}
            >
              <Flame className="h-3.5 w-3.5" />
              <span className="hidden 2xl:inline">{tr('Calor')}</span>
            </button>
          )}

          <button
            type="button"
            onClick={toggleAerialMode}
            aria-pressed={aerialMode}
            title={tr('Vista aérea rápida de la sala (tecla Tab)')}
            aria-label={tr('Vista aérea (Tab)')}
            className={`rounded-lg p-1.5 transition-colors ${
              aerialMode
                ? 'bg-sky-500/25 text-sky-100'
                : 'text-zinc-300 hover:bg-zinc-800 hover:text-white'
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={toggleLightMode}
            aria-pressed={lightMode === 'light'}
            title={
              lightMode === 'light'
                ? tr('Cambiar a Noche neón (tecla L)')
                : tr('Cambiar a Galería clara de museo (tecla L)')
            }
            aria-label={tr('Cambiar iluminación de galería (L)')}
            className={`rounded-lg p-1.5 transition-colors ${
              lightMode === 'light'
                ? 'bg-amber-400/25 text-amber-100'
                : 'text-zinc-300 hover:bg-zinc-800 hover:text-white'
            }`}
          >
            {lightMode === 'light' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={toggleSound}
            aria-pressed={!soundMuted}
            title={soundMuted ? tr('Activar sonido ambiental (pasos y portales)') : tr('Silenciar sonido ambiental')}
            aria-label={soundMuted ? tr('Activar sonido') : tr('Silenciar sonido')}
            className={`rounded-lg p-1.5 transition-colors ${
              !soundMuted
                ? 'bg-emerald-500/25 text-emerald-100'
                : 'text-zinc-400 hover:bg-zinc-800 hover:text-white'
            }`}
          >
            {soundMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={handleToggleInspectorClick}
            aria-pressed={inspectorOpen}
            title={
              inspectorOpen
                ? tr('Ocultar panel Inspector (tecla I)')
                : tr('Mostrar panel Inspector (tecla I)')
            }
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
              inspectorOpen
                ? 'bg-indigo-500/25 text-indigo-100'
                : 'text-zinc-300 hover:bg-zinc-800 hover:text-white'
            }`}
          >
            {inspectorOpen ? (
              <PanelRightClose className="h-3.5 w-3.5" />
            ) : (
              <PanelRightOpen className="h-3.5 w-3.5" />
            )}
            <span className="hidden lg:inline">Inspector</span>
          </button>

          <button
            type="button"
            onClick={onToggleFullscreen}
            title={isFullscreen ? tr('Salir de pantalla completa (Esc)') : tr('Pantalla completa')}
            aria-label={isFullscreen ? tr('Salir de pantalla completa') : tr('Abrir pantalla completa')}
            className={`inline-flex items-center gap-1 rounded-lg transition-colors ${
              isFullscreen
                ? 'bg-zinc-800/90 px-2 py-1 text-[11px] font-medium text-zinc-100 hover:bg-zinc-700 hover:text-white'
                : 'p-1.5 text-zinc-300 hover:bg-zinc-800 hover:text-white'
            }`}
          >
            {isFullscreen ? (
              <>
                <Minimize2 className="h-3.5 w-3.5" />
                <span>{tr('Salir')}</span>
              </>
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {/* Live 2D Overhead Architectural Minimap (clickable to open Expanded Map M) */}
        <div className="overflow-hidden rounded-xl border border-zinc-800/90 bg-[#0b0b13]/90 p-1.5 shadow-xl backdrop-blur-md">
          <button
            type="button"
            onClick={toggleMapOverlay}
            title={tr('Ampliar mapa y árbol del repositorio (tecla M)')}
            className="mb-1 flex w-full items-center justify-between gap-2 rounded px-1 py-0.5 font-mono text-[9px] text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-100"
          >
            <span className="inline-flex items-center gap-1">
              <Compass className="h-2.5 w-2.5 text-indigo-400" />
              <span>{tr('PLANO')}</span>
              <kbd className="rounded bg-zinc-800 px-1 text-[8px] text-zinc-300">M</kbd>
            </span>
            <span className="shrink-0">
              {roomPlan.frames.length + roomPlan.exhibits.length} obj · {roomPlan.doors.length} {tr('pta')}
            </span>
          </button>
          <svg width="140" height="140" viewBox="0 0 140 140" className="block rounded-lg bg-[#07070d]">
            <rect
              x="16"
              y="16"
              width="108"
              height="108"
              rx="4"
              fill="#0e0e18"
              stroke={roomPlan.accentColor}
              strokeOpacity="0.45"
              strokeWidth="1.5"
            />
            <line
              x1="70"
              y1="22"
              x2="70"
              y2="118"
              stroke={roomPlan.accentColor}
              strokeOpacity="0.18"
              strokeDasharray="3 3"
              strokeWidth="1"
            />
            {roomPlan.frames.map((f) => {
              const mx = f.wall === 'west' ? 18 : 122;
              const my = 70 + (f.z / Math.max(1, roomPlan.roomDepth)) * 108;
              return (
                <rect
                  key={`mm-${f.id}`}
                  x={mx - 1.5}
                  y={my - 4}
                  width="3"
                  height="8"
                  rx="1"
                  fill={f.heatColor ?? f.file.languageColor}
                  opacity={roomPlan.hasActiveFilter && !f.matched ? 0.2 : 0.95}
                />
              );
            })}
            {roomPlan.exhibits.map((ex) => {
              const mx = 70 + (ex.x / Math.max(1, roomPlan.roomWidth)) * 108;
              const my = 70 + (ex.z / Math.max(1, roomPlan.roomDepth)) * 108;
              return (
                <rect
                  key={`mm-${ex.id}`}
                  x={mx - 3}
                  y={my - 3}
                  width="6"
                  height="6"
                  rx={ex.kind === 'pedestal' ? 3 : 1}
                  fill={ex.heatColor ?? ex.file.languageColor}
                  opacity={roomPlan.hasActiveFilter && !ex.matched ? 0.2 : 0.95}
                />
              );
            })}
            {roomPlan.doors.map((d) => {
              const mx = 70 + (d.x / Math.max(1, roomPlan.roomWidth)) * 108;
              const my = d.wall === 'north' ? 16 : 124;
              return (
                <rect
                  key={`mm-${d.id}`}
                  x={mx - 6}
                  y={my - 2.5}
                  width="12"
                  height="5"
                  rx="1.5"
                  fill={d.heatColor ?? d.accentColor}
                  className="cursor-pointer"
                  onClick={() => {
                    stopAutoTour();
                    triggerRoomTransition(d.destination);
                  }}
                >
                  <title>{tr('{0} — Clic para ir', d.label)}</title>
                </rect>
              );
            })}
            <g ref={minimapPlayerRef} transform="translate(70, 108) rotate(0)">
              <path d="M 0 0 L -8 -16 L 8 -16 Z" fill="#818cf8" fillOpacity="0.28" />
              <circle cx="0" cy="0" r="3.5" fill="#ffffff" stroke="#818cf8" strokeWidth="1.5" />
            </g>
          </svg>
        </div>
      </div>

    </>
  );
}
