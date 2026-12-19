import { useCallback, useEffect, useRef } from 'react';
import {
  buildWalkTourStops, computeApproachSpawn, type GalleryLocation, type WalkTourStop,
} from '../../../utils/atlasGalleryLayout';
import { type WalkTarget, galleryLocationKey } from './walkTypes';
import type { WalkStateResult } from './useWalkState';

export function useWalkNavigation(state: WalkStateResult) {
  const {
    visibleRepos, metric, heat, tourTriggerSignal, onToggleInspector, rendererRef, soundRef,
    setFading, setAerialMode, setTeleportOpen, setMapOpen, tourStops, setTourStops, tourIndex,
    setTourIndex, tourPlaying, setTourPlaying, pendingFocusTargetIdRef, glideTargetRef,
    roomPlanRef, propsRef, stopAutoTour, clearPendingFpsResume, attemptPointerLock, playerRef,
    keysRef, transitioningRef,
  } = state;

  const triggerRoomTransition = useCallback(
    (destination: GalleryLocation, focusTargetId?: string | null) => {
      if (transitioningRef.current) return;
      const sameRoom = galleryLocationKey(destination) === galleryLocationKey(roomPlanRef.current.location);
      if (sameRoom) {
        if (focusTargetId) {
          glideTargetRef.current = computeApproachSpawn(roomPlanRef.current, focusTargetId);
        }
        return;
      }
      pendingFocusTargetIdRef.current = focusTargetId ?? null;
      glideTargetRef.current = null;
      setAerialMode(false);
      soundRef.current?.playPortalWhoosh();
      transitioningRef.current = true;
      setFading(true);
      window.setTimeout(() => {
        propsRef.current.onNavigateLocation(destination);
        window.setTimeout(() => {
          setFading(false);
          transitioningRef.current = false;
        }, 110);
      }, 130);
    },
    []
  );

  const toggleAerialMode = useCallback(() => {
    setAerialMode((prev) => {
      const next = !prev;
      const p = playerRef.current;
      if (next) {
        p.aerialSavedPitch = p.pitch;
      } else {
        p.pitch = Math.max(-0.5, Math.min(0.4, p.aerialSavedPitch));
      }
      soundRef.current?.playLiftCue(next);
      return next;
    });
  }, []);

  const openTeleportOverlay = useCallback(() => {
    clearPendingFpsResume();
    setMapOpen(false);
    if (document.pointerLockElement) document.exitPointerLock?.();
    setTeleportOpen(true);
  }, [clearPendingFpsResume]);

  const toggleMapOverlay = useCallback(() => {
    clearPendingFpsResume();
    setTeleportOpen(false);
    if (document.pointerLockElement) document.exitPointerLock?.();
    setMapOpen((v) => !v);
  }, [clearPendingFpsResume]);

  const applyWalkTourStop = useCallback(
    (stop: WalkTourStop) => {
      const sameRoom = galleryLocationKey(stop.location) === galleryLocationKey(roomPlanRef.current.location);
      if (sameRoom) {
        glideTargetRef.current = computeApproachSpawn(roomPlanRef.current, stop.targetId);
      } else {
        triggerRoomTransition(stop.location, stop.targetId);
      }
    },
    [triggerRoomTransition]
  );

  const startAutoTour = useCallback(() => {
    const stops = buildWalkTourStops({ visibleRepos, metric, heat, maxStops: 5 });
    if (stops.length === 0) return;
    setAerialMode(false);
    setTeleportOpen(false);
    setMapOpen(false);
    setTourStops(stops);
    setTourIndex(0);
    setTourPlaying(true);
    applyWalkTourStop(stops[0]);
  }, [visibleRepos, metric, heat, applyWalkTourStop]);

  const stepAutoTour = useCallback(
    (delta: number) => {
      if (tourStops.length === 0) return;
      const nextIdx = (tourIndex + delta + tourStops.length) % tourStops.length;
      setTourIndex(nextIdx);
      applyWalkTourStop(tourStops[nextIdx]);
    },
    [tourStops, tourIndex, applyWalkTourStop]
  );

  // Sync top-bar Tour button click from CodeAtlasView when in Walk Mode
  const lastTourTriggerRef = useRef(tourTriggerSignal);
  useEffect(() => {
    if (tourTriggerSignal === lastTourTriggerRef.current) return;
    lastTourTriggerRef.current = tourTriggerSignal;
    if (tourIndex >= 0) {
      stopAutoTour();
    } else {
      startAutoTour();
    }
  }, [tourTriggerSignal, tourIndex, stopAutoTour, startAutoTour]);

  // Auto-advance guided tour stops smoothly
  useEffect(() => {
    if (!tourPlaying || tourStops.length === 0 || tourIndex < 0) return;
    const timer = window.setTimeout(() => {
      if (tourIndex + 1 >= tourStops.length) {
        setTourPlaying(false);
      } else {
        const nextIdx = tourIndex + 1;
        setTourIndex(nextIdx);
        applyWalkTourStop(tourStops[nextIdx]);
      }
    }, 3800);
    return () => window.clearTimeout(timer);
  }, [tourPlaying, tourStops, tourIndex, applyWalkTourStop]);

  const activateTarget = useCallback(
    (target: WalkTarget) => {
      if (target.kind === 'door') {
        stopAutoTour();
        triggerRoomTransition(target.door.destination);
        return;
      }
      const repoFullName =
        target.kind === 'frame' ? target.frame.repoFullName : target.exhibit.repoFullName;
      const file = target.kind === 'frame' ? target.frame.file : target.exhibit.file;
      const repo = propsRef.current.reposByFullName.get(repoFullName.toLowerCase());
      if (!repo) return;
      keysRef.current.clear();
      const wasFpsLocked = document.pointerLockElement === rendererRef.current?.domElement;
      if (wasFpsLocked) {
        document.exitPointerLock?.();
      }
      soundRef.current?.playModalCue(true);
      propsRef.current.onSelectFile?.(repo.fullName, file);
      propsRef.current.onOpenFile(repo, file, { wasFpsLocked });
    },
    [triggerRoomTransition, stopAutoTour]
  );

  const requestFpsLock = () => {
    const el = rendererRef.current?.domElement;
    if (!el) return;
    clearPendingFpsResume();
    if (document.pointerLockElement === el) {
      document.exitPointerLock?.();
    } else {
      propsRef.current.onEnterFpsFullscreen();
      attemptPointerLock(false);
    }
  };

  const handleToggleInspectorClick = () => {
    clearPendingFpsResume();
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    onToggleInspector();
  };

  return {
    triggerRoomTransition, toggleAerialMode, openTeleportOverlay, toggleMapOverlay,
    startAutoTour, stepAutoTour, activateTarget, requestFpsLock, handleToggleInspectorClick,
  };
}

export type WalkNavigationResult = ReturnType<typeof useWalkNavigation>;
