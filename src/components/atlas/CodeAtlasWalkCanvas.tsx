import { tr } from '../../i18n';
import { Crosshair } from 'lucide-react';
import { useWalkGallery } from './walk/useWalkGallery';
import type { CodeAtlasWalkCanvasProps } from './walk/walkTypes';
import { WalkBreadcrumbs } from './walk/WalkBreadcrumbs';
import { WalkControls } from './walk/WalkControls';
import { WalkPrompts } from './walk/WalkPrompts';

export default function CodeAtlasWalkCanvas(props: CodeAtlasWalkCanvasProps) {
  const gallery = useWalkGallery(props);
  const {
    onFallbackTo2D, containerRef, webglError, pointerLocked, pendingFpsResume, aimedTarget,
    fading, attemptPointerLock,
  } = gallery.state;

  if (webglError) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-[#08080e] p-6 text-center text-xs text-zinc-300">
        <p>{webglError}</p>
        <button
          type="button"
          onClick={onFallbackTo2D}
          className="rounded-lg border border-indigo-500/50 bg-indigo-500/20 px-3 py-1.5 font-medium text-indigo-100 hover:bg-indigo-500/30"
        >
          {tr('Volver a 2D')}
        </button>
      </div>
    );
  }

  return (
    <div className="relative h-full w-full select-none overflow-hidden bg-[#07070d]">
      {/* Live Three.js First-Person Canvas Container */}
      <div ref={containerRef} className="h-full w-full" aria-label={tr('Galería 3D en primera persona')} />

      {/* Smooth 130ms fade overlay during doorway room transitions */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 z-30 bg-[#05050a] transition-opacity duration-150 ${
          fading ? 'opacity-90' : 'opacity-0'
        }`}
      />

      {/* Minimal Center Reticle (visible when FPS Pointer Lock is active) */}
      {pointerLocked && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2"
        >
          <span
            className={`block rounded-full border transition-all ${
              aimedTarget
                ? 'h-3.5 w-3.5 border-indigo-300 bg-indigo-400/40 shadow-[0_0_10px_rgba(129,140,248,0.9)]'
                : 'h-2 w-2 border-white/75 bg-white/40'
            }`}
          />
        </div>
      )}

      {/* Subtle one-click fallback if the browser blocked instant Pointer Lock resume (e.g. after Esc or <1.2s cooldown) */}
      {pendingFpsResume && !pointerLocked && (
        <button
          type="button"
          onClick={() => attemptPointerLock(false)}
          className="pointer-events-auto absolute left-1/2 top-14 z-20 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-indigo-400/50 bg-[#0d0d17]/95 px-3 py-1.5 text-[11px] font-medium text-indigo-100 shadow-xl backdrop-blur-md transition-colors hover:bg-indigo-500/25"
        >
          <Crosshair className="h-3.5 w-3.5 text-indigo-300" />
          {tr('Haz clic en la escena para retomar cámara FPS')}
        </button>
      )}

      <WalkBreadcrumbs gallery={gallery} />
      <WalkControls gallery={gallery} />
      <WalkPrompts gallery={gallery} />
    </div>
  );
}
