import { tr } from '../../../i18n';
import { ArrowLeft, ChevronRight, Eye, Layers } from 'lucide-react';
import type { WalkGallery } from './useWalkGallery';

export function WalkBreadcrumbs({ gallery }: { gallery: WalkGallery }) {
  const { aerialMode, roomPlan, stopAutoTour } = gallery.state;
  const { triggerRoomTransition, toggleAerialMode } = gallery.navigation;

  const parentDoor = roomPlan.doors.find((d) => d.role === 'parent' || d.role === 'lobby') ?? null;
  return (
    <>
      {/* Top-Left: Interactive Breadcrumb Navigation & Wing Switcher */}
      <div className="pointer-events-auto absolute left-3 top-3 z-20 flex max-w-[calc(100%-520px)] flex-wrap items-center gap-1.5">
        {parentDoor && (
          <button
            type="button"
            onClick={() => {
              stopAutoTour();
              triggerRoomTransition(parentDoor.destination);
            }}
            title={tr('Subir a la sala anterior (tecla B)')}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-700/90 bg-[#0d0d16]/90 px-2 py-1 text-[11px] font-medium text-zinc-200 backdrop-blur-md hover:border-indigo-400/60 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {tr('Subir')}
          </button>
        )}

        <nav
          aria-label={tr('Ruta actual en la galería 3D')}
          className="flex flex-wrap items-center gap-0.5 rounded-lg border border-zinc-800/90 bg-[#0d0d16]/90 px-2.5 py-1 font-mono text-[11px] text-zinc-300 shadow-lg backdrop-blur-md"
        >
          <span
            className="mr-1.5 h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: roomPlan.accentColor }}
          />
          {roomPlan.breadcrumbs.map((crumb, idx) => {
            const isCurrent = idx === roomPlan.breadcrumbs.length - 1;
            return (
              <span key={`${crumb.label}-${idx}`} className="inline-flex items-center gap-0.5">
                {idx > 0 && <ChevronRight className="h-3 w-3 text-zinc-600" />}
                <button
                  type="button"
                  onClick={() => {
                    if (!isCurrent) {
                      stopAutoTour();
                      triggerRoomTransition(crumb.location);
                    }
                  }}
                  disabled={isCurrent}
                  className={`rounded px-1 py-0.5 transition-colors ${
                    isCurrent
                      ? 'font-semibold text-white'
                      : 'text-zinc-400 hover:bg-zinc-800 hover:text-indigo-200'
                  }`}
                >
                  {crumb.label}
                </button>
              </span>
            );
          })}
        </nav>

        {aerialMode && (
          <button
            type="button"
            onClick={toggleAerialMode}
            title={tr('Volver a la altura de ojos (Tab)')}
            className="inline-flex items-center gap-1 rounded-lg border border-sky-400/50 bg-sky-500/20 px-2 py-1 font-mono text-[10px] font-medium text-sky-100 backdrop-blur-md hover:bg-sky-500/30"
          >
            <Eye className="h-3 w-3" />
            {tr('Vista aérea · Tab')}
          </button>
        )}

        {roomPlan.totalWings > 1 && roomPlan.location.kind === 'dir' && (
          <div className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/40 bg-[#0e0e19]/90 px-2 py-1 font-mono text-[10px] text-indigo-200 backdrop-blur-md">
            <Layers className="h-3 w-3" />
            <button
              type="button"
              disabled={roomPlan.wing === 0}
              onClick={() =>
                roomPlan.location.kind === 'dir' &&
                triggerRoomTransition({ ...roomPlan.location, wing: roomPlan.wing - 1 })
              }
              className="rounded px-1 hover:bg-zinc-800 disabled:opacity-35"
              title={tr('Ala anterior')}
            >
              ‹
            </button>
            <span>
              {tr('Ala')} {roomPlan.wing + 1}/{roomPlan.totalWings}
            </span>
            <button
              type="button"
              disabled={roomPlan.wing >= roomPlan.totalWings - 1}
              onClick={() =>
                roomPlan.location.kind === 'dir' &&
                triggerRoomTransition({ ...roomPlan.location, wing: roomPlan.wing + 1 })
              }
              className="rounded px-1 hover:bg-zinc-800 disabled:opacity-35"
              title={tr('Siguiente ala')}
            >
              ›
            </button>
          </div>
        )}
      </div>

    </>
  );
}
