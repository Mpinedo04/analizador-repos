import { tr, translateLabel } from '../../../i18n';
import { DoorOpen, FileCode2, Image as ImageIcon, MousePointerClick } from 'lucide-react';
import { computeApproachSpawn, type WalkSearchEntry } from '../../../utils/atlasGalleryLayout';
import {
  formatBytes, formatExactInt, isGltfModelPath, isHdriPath, isPlayableAudioPath,
  isPlayableVideoPath, isPreviewableImagePath, isSvgPath,
} from '../../../utils/codeAtlas';
import { WalkAutoTourBar, WalkExpandedMapModal, WalkTeleportModal } from '../WalkOverlays';
import type { WalkGallery } from './useWalkGallery';

export function WalkPrompts({ gallery }: { gallery: WalkGallery }) {
  const {
    visibleRepos, heat, isFullscreen, aimedTarget, setAerialMode, teleportOpen, setTeleportOpen,
    mapOpen, setMapOpen, tourStops, tourIndex, tourPlaying, setTourPlaying, glideTargetRef,
    roomPlan, searchCatalog, stopAutoTour, playerRef,
  } = gallery.state;
  const { triggerRoomTransition, stepAutoTour } = gallery.navigation;

  return (
    <>
      {/* Center-Bottom: Dynamic Aimed Object Inspection Prompt */}
      {aimedTarget && tourIndex < 0 && (
        <div
          className={`pointer-events-none absolute left-1/2 z-20 flex -translate-x-1/2 items-center gap-2.5 rounded-xl border border-indigo-400/45 bg-[#0e0e18]/95 px-3.5 py-2 text-xs shadow-2xl backdrop-blur-md ${
            isFullscreen ? 'bottom-11' : 'bottom-14'
          }`}
        >
          {aimedTarget.kind === 'door' ? (
            <>
              <DoorOpen className="h-4 w-4 shrink-0" style={{ color: aimedTarget.door.heatColor ?? aimedTarget.door.accentColor }} />
              <div>
                <div className="font-mono font-semibold text-white">
                  {aimedTarget.door.label}
                  {aimedTarget.door.heatCount > 0 && (
                    <span className="ml-1.5 text-[10px] text-orange-300">
                      🔥 {aimedTarget.door.heatCount}
                    </span>
                  )}
                </div>
                <div className="text-[10px] text-zinc-400">
                  {aimedTarget.door.previewSummary || aimedTarget.door.subtitle}
                </div>
              </div>
              <span className="ml-1 rounded-md border border-indigo-400/40 bg-indigo-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-indigo-100">
                {tr('Clic / E → Entrar')}
              </span>
            </>
          ) : aimedTarget.kind === 'frame' ? (
            <>
              <ImageIcon className="h-4 w-4 shrink-0" style={{ color: aimedTarget.frame.file.languageColor }} />
              <div>
                <div className="font-mono font-semibold text-white">{aimedTarget.frame.file.name}</div>
                <div className="text-[10px] text-zinc-400">
                  {translateLabel(aimedTarget.frame.file.language)} · {aimedTarget.frame.metricLabel}
                </div>
              </div>
              <span className="ml-1 rounded-md border border-teal-400/40 bg-teal-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-teal-100">
                {isSvgPath(aimedTarget.frame.file.path) ? tr('Clic / E → Ver SVG') : tr('Clic / E → Ver imagen')}
              </span>
            </>
          ) : (
            <>
              <FileCode2 className="h-4 w-4 shrink-0" style={{ color: aimedTarget.exhibit.heatColor ?? aimedTarget.exhibit.file.languageColor }} />
              <div>
                <div className="font-mono font-semibold text-white">
                  {aimedTarget.exhibit.file.name}
                  {aimedTarget.exhibit.isLargestInRoom && (
                    <span className="ml-1.5 text-[10px] text-amber-300">{tr('★ Mayor')}</span>
                  )}
                  {aimedTarget.exhibit.heatCount > 0 && (
                    <span className="ml-1.5 text-[10px] text-orange-300">
                      🔥 {aimedTarget.exhibit.heatCount}
                    </span>
                  )}
                </div>
                <div className="text-[10px] text-zinc-400">
                  {translateLabel(aimedTarget.exhibit.file.language)} · {aimedTarget.exhibit.metricLabel} ·{' '}
                  {formatBytes(aimedTarget.exhibit.file.size)}
                </div>
              </div>
              <span className="ml-1 rounded-md border border-indigo-400/40 bg-indigo-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-indigo-100">
                {isGltfModelPath(aimedTarget.exhibit.file.path)
                  ? tr('Clic / E → Inspeccionar 3D')
                  : isHdriPath(aimedTarget.exhibit.file.path)
                    ? tr('Clic / E → Ver entorno 360°')
                    : isPlayableAudioPath(aimedTarget.exhibit.file.path)
                      ? tr('Clic / E → Reproducir audio')
                      : isPlayableVideoPath(aimedTarget.exhibit.file.path)
                        ? tr('Clic / E → Reproducir vídeo')
                        : isPreviewableImagePath(aimedTarget.exhibit.file.path)
                          ? tr('Clic / E → Ver imagen')
                          : tr('Clic / E → Abrir')}
              </span>
            </>
          )}
        </div>
      )}

      {/* Guided Auto-Walk Tour Control Bar */}
      {tourIndex >= 0 && tourStops[tourIndex] && (
        <WalkAutoTourBar
          stop={tourStops[tourIndex]}
          index={tourIndex}
          total={tourStops.length}
          playing={tourPlaying}
          isFullscreen={isFullscreen}
          onStep={stepAutoTour}
          onTogglePlay={() => setTourPlaying((p) => !p)}
          onStop={stopAutoTour}
        />
      )}

      {/* Bottom-Left: Subtle Controls Legend */}
      <div
        className={`pointer-events-none absolute left-3 z-10 hidden items-center gap-1.5 rounded-lg border border-zinc-800/80 bg-[#0b0b12]/90 px-2.5 py-1 font-mono text-[10px] text-zinc-300 backdrop-blur-sm md:inline-flex ${
          isFullscreen ? 'bottom-3' : 'bottom-14'
        }`}
      >
        <MousePointerClick className="h-3 w-3 text-indigo-400" />
        <span>
          {tr('WASD: caminar · Espacio/C: saltar/agachar · Tab: aérea · T: buscar · M: mapa · L: luz · E: abrir · I: inspector')}
        </span>
      </div>

      {/* Quick-Teleport Search Modal (`T`) */}
      {teleportOpen && (
        <WalkTeleportModal
          entries={searchCatalog}
          onSelect={(entry: WalkSearchEntry) => {
            setTeleportOpen(false);
            stopAutoTour();
            triggerRoomTransition(entry.location, entry.targetId);
          }}
          onClose={() => setTeleportOpen(false)}
        />
      )}

      {/* Expanded Room Floorplan & Repo Tree Map Modal (`M`) */}
      {mapOpen && (
        <WalkExpandedMapModal
          roomPlan={roomPlan}
          visibleRepos={visibleRepos}
          heat={heat}
          playerPos={{ x: playerRef.current.x, z: playerRef.current.z, yaw: playerRef.current.yaw }}
          onTeleportLocation={(dest) => {
            stopAutoTour();
            triggerRoomTransition(dest);
          }}
          onApproachInRoom={(targetId) => {
            stopAutoTour();
            setAerialMode(false);
            glideTargetRef.current = computeApproachSpawn(roomPlan, targetId);
          }}
          onClose={() => setMapOpen(false)}
        />
      )}

      {/* Empty Room Friendly Notice */}
      {roomPlan.doors.filter((d) => d.role === 'child' || d.role === 'repo').length === 0 &&
        roomPlan.frames.length === 0 &&
        roomPlan.exhibits.length === 0 && (
          <div className="pointer-events-none absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 rounded-xl border border-zinc-800 bg-[#0e0e17]/90 px-4 py-3 text-center text-xs text-zinc-300 backdrop-blur-md">
            {tr('Esta carpeta no contiene archivos directos ni subcarpetas (')}{formatExactInt(roomPlan.totalFilesInDir)}).
          </div>
        )}
    </>
  );
}
