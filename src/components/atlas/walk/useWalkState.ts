import { locale } from '../../../i18n';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  buildGalleryRoomPlan, buildWalkSearchCatalog, type GalleryLocation, type GalleryRoomPlan,
  type WalkTourStop,
} from '../../../utils/atlasGalleryLayout';
import { WalkSoundEngine } from '../../../utils/walkAudio';
import { usePanelVisible } from '../../ModePanel';
import {
  type CodeAtlasWalkCanvasProps, type WalkTarget, type InteractiveEntry, EYE_HEIGHT,
  WALK_THEME_STORAGE_KEY, type GalleryLightMode, readStoredLightMode,
} from './walkTypes';

export function useWalkState({
  visibleRepos,
  reposByFullName,
  location,
  metric,
  languageFilter,
  searchQuery,
  heat,
  heatActive = false,
  heatLoading = false,
  onToggleHeat,
  tourTriggerSignal = 0,
  isFullscreen,
  inspectorOpen,
  onNavigateLocation,
  onSelectFile,
  onOpenFile,
  resumeFpsRef,
  onToggleInspector,
  onEnterFpsFullscreen,
  onToggleFullscreen,
  onFallbackTo2D,
}: CodeAtlasWalkCanvasProps) {
  const panelVisible = usePanelVisible();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const roomGroupRef = useRef<THREE.Group | null>(null);
  const minimapPlayerRef = useRef<SVGGElement | null>(null);
  const soundRef = useRef<WalkSoundEngine | null>(null);
  if (!soundRef.current) {
    soundRef.current = new WalkSoundEngine();
  }

  const [webglError, setWebglError] = useState<string | null>(null);
  const [pointerLocked, setPointerLocked] = useState(false);
  const [pendingFpsResume, setPendingFpsResume] = useState(false);
  const pendingFpsResumeRef = useRef(false);
  const [aimedTarget, setAimedTarget] = useState<WalkTarget | null>(null);
  const [fading, setFading] = useState(false);
  const [lightMode, setLightMode] = useState<GalleryLightMode>(() => readStoredLightMode());
  const [soundMuted, setSoundMuted] = useState(() => soundRef.current?.isMuted() ?? true);
  const [aerialMode, setAerialMode] = useState(false);
  const aerialModeRef = useRef(false);
  aerialModeRef.current = aerialMode;

  const [teleportOpen, setTeleportOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const overlaysOpenRef = useRef(false);
  overlaysOpenRef.current = teleportOpen || mapOpen;

  // Guided Auto-Walk Tour state
  const [tourStops, setTourStops] = useState<WalkTourStop[]>([]);
  const [tourIndex, setTourIndex] = useState(-1);
  const [tourPlaying, setTourPlaying] = useState(false);
  const tourPlayingRef = useRef(false);
  tourPlayingRef.current = tourPlaying;

  const pendingFocusTargetIdRef = useRef<string | null>(null);
  const previousLocationRef = useRef<GalleryLocation | null>(null);
  const lastLocationKeyRef = useRef<string | null>(null);
  const glideTargetRef = useRef<{ x: number; z: number; yaw: number; pitch: number } | null>(null);
  const pulsingHeatRef = useRef<Array<{ material: THREE.MeshStandardMaterial; base: number; phase: number }>>([]);

  const roomPlan: GalleryRoomPlan = useMemo(
    () =>
      buildGalleryRoomPlan({
        visibleRepos,
        location,
        metric,
        languageFilter,
        searchQuery,
        heat,
      }),
    [locale, visibleRepos, location, metric, languageFilter, searchQuery, heat]
  );

  const searchCatalog = useMemo(
    () => (teleportOpen ? buildWalkSearchCatalog(visibleRepos, metric, heat) : []),
    [locale, teleportOpen, visibleRepos, metric, heat]
  );

  const roomPlanRef = useRef(roomPlan);
  roomPlanRef.current = roomPlan;

  const propsRef = useRef({
    reposByFullName,
    onNavigateLocation,
    onSelectFile,
    onOpenFile,
    onToggleInspector,
    onEnterFpsFullscreen,
  });
  propsRef.current = {
    reposByFullName,
    onNavigateLocation,
    onSelectFile,
    onOpenFile,
    onToggleInspector,
    onEnterFpsFullscreen,
  };

  useEffect(() => {
    const engine = soundRef.current;
    return () => {
      engine?.dispose();
    };
  }, []);

  const toggleLightMode = useCallback(() => {
    setLightMode((prev) => {
      const next: GalleryLightMode = prev === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem(WALK_THEME_STORAGE_KEY, next);
      } catch {
        // Ignore storage failures
      }
      return next;
    });
  }, []);

  const toggleSound = useCallback(() => {
    const engine = soundRef.current;
    if (!engine) return;
    const nextMuted = !engine.isMuted();
    engine.setMuted(nextMuted);
    setSoundMuted(nextMuted);
    if (!nextMuted) {
      engine.playModalCue(true);
    }
  }, []);

  const stopAutoTour = useCallback(() => {
    setTourPlaying(false);
    setTourIndex(-1);
    setTourStops([]);
    glideTargetRef.current = null;
  }, []);

  const clearPendingFpsResume = useCallback(() => {
    pendingFpsResumeRef.current = false;
    setPendingFpsResume(false);
  }, []);

  const attemptPointerLock = useCallback((markPendingOnFail: boolean) => {
    const el = rendererRef.current?.domElement;
    if (!el || !panelVisibleRef.current) return;
    if (document.pointerLockElement === el) {
      pendingFpsResumeRef.current = false;
      setPendingFpsResume(false);
      return;
    }
    const markPending = () => {
      if (!markPendingOnFail) return;
      pendingFpsResumeRef.current = true;
      setPendingFpsResume(true);
    };
    try {
      const res = el.requestPointerLock?.() as unknown as Promise<void> | undefined;
      if (res && typeof res.then === 'function') {
        void res
          .then(() => {
            pendingFpsResumeRef.current = false;
            setPendingFpsResume(false);
          })
          .catch(() => {
            markPending();
          });
      } else if (markPendingOnFail) {
        window.setTimeout(() => {
          if (document.pointerLockElement !== el && !document.querySelector('dialog[open]')) {
            markPending();
          }
        }, 90);
      }
    } catch {
      markPending();
    }
  }, []);

  useEffect(() => {
    if (!resumeFpsRef) return;
    resumeFpsRef.current = () => {
      soundRef.current?.playModalCue(false);
      attemptPointerLock(true);
    };
    return () => {
      resumeFpsRef.current = null;
    };
  }, [resumeFpsRef, attemptPointerLock]);

  useEffect(() => {
    if (!isFullscreen) {
      clearPendingFpsResume();
      if (document.pointerLockElement && document.pointerLockElement === rendererRef.current?.domElement) {
        document.exitPointerLock?.();
      }
    }
  }, [isFullscreen, clearPendingFpsResume]);

  // Player kinematic state (mutated inside rAF at 60 fps, zero React churn)
  const playerRef = useRef({
    x: 0,
    z: 4,
    yaw: 0,
    pitch: -0.04,
    eyeY: EYE_HEIGHT,
    jumpY: 0,
    jumpVy: 0,
    bobPhase: 0,
    lastStrideIdx: 0,
    aerialSavedPitch: -0.04,
    spawnAtMs: 0,
  });
  const keysRef = useRef<Set<string>>(new Set());
  const dragLookRef = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
  }>({ active: false, moved: false, startX: 0, startY: 0, lastX: 0, lastY: 0 });
  const pointerNdcRef = useRef<{ x: number; y: number; inside: boolean }>({
    x: 0,
    y: 0,
    inside: false,
  });

  const interactiveMapRef = useRef<Map<string, InteractiveEntry>>(new Map());
  const animatedEmblemsRef = useRef<Array<{ mesh: THREE.Object3D; baseY: number; phase: number }>>([]);
  const aimedIdRef = useRef<string | null>(null);
  const transitioningRef = useRef(false);
  const panelVisibleRef = useRef(panelVisible);
  panelVisibleRef.current = panelVisible;

  return {
    visibleRepos, metric, heat, heatActive, heatLoading, onToggleHeat, tourTriggerSignal,
    isFullscreen, inspectorOpen, onToggleInspector, onToggleFullscreen, onFallbackTo2D,
    containerRef, rendererRef, sceneRef, cameraRef, roomGroupRef, minimapPlayerRef, soundRef,
    webglError, setWebglError, pointerLocked, setPointerLocked, pendingFpsResume,
    setPendingFpsResume, pendingFpsResumeRef, aimedTarget, setAimedTarget, fading, setFading,
    lightMode, soundMuted, aerialMode, setAerialMode, aerialModeRef, teleportOpen,
    setTeleportOpen, mapOpen, setMapOpen, overlaysOpenRef, tourStops, setTourStops, tourIndex,
    setTourIndex, tourPlaying, setTourPlaying, tourPlayingRef, pendingFocusTargetIdRef,
    previousLocationRef, lastLocationKeyRef, glideTargetRef, pulsingHeatRef, roomPlan,
    searchCatalog, roomPlanRef, propsRef, toggleLightMode, toggleSound, stopAutoTour,
    clearPendingFpsResume, attemptPointerLock, playerRef, keysRef, dragLookRef, pointerNdcRef,
    interactiveMapRef, animatedEmblemsRef, aimedIdRef, transitioningRef, panelVisibleRef,
  };
}

export type WalkStateResult = ReturnType<typeof useWalkState>;
