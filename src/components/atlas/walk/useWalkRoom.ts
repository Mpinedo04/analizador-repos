import { useEffect } from 'react';
import * as THREE from 'three';
import { computeApproachSpawn, computePortalExitSpawn } from '../../../utils/atlasGalleryLayout';
import { disposeThreeSubtree } from '../walkThreeMedia';
import { EYE_HEIGHT, galleryLocationKey } from './walkTypes';
import type { WalkStateResult } from './useWalkState';
import { buildRoomArchitecture } from './roomArchitecture';
import { buildRoomSurfaces } from './roomSurfaces';
import { buildRoomExhibits } from './roomExhibits';

export function useWalkRoom(state: WalkStateResult) {
  const {
    sceneRef, roomGroupRef, setAimedTarget, lightMode, pendingFocusTargetIdRef,
    previousLocationRef, lastLocationKeyRef, pulsingHeatRef, roomPlan, playerRef,
    interactiveMapRef, animatedEmblemsRef, aimedIdRef,
  } = state;

  // Rebuild 3D architectural room whenever roomPlan or lightMode changes (disposing previous room cleanly!)
  useEffect(() => {
    const roomGroup = roomGroupRef.current;
    const scene = sceneRef.current;
    if (!roomGroup || !scene) return;

    const controller = new AbortController();
    const extraTextures: THREE.Texture[] = [];
    const isLight = lightMode === 'light';

    // Update scene backdrop & fog to match Day/Night museum lighting
    scene.background = new THREE.Color(isLight ? '#e4e0d8' : '#07070d');
    scene.fog = new THREE.FogExp2(isLight ? '#e4e0d8' : '#07070d', isLight ? 0.008 : 0.018);

    // Dispose old room GPU assets completely
    disposeThreeSubtree(roomGroup);
    roomGroup.clear();
    interactiveMapRef.current.clear();
    animatedEmblemsRef.current = [];
    pulsingHeatRef.current = [];
    aimedIdRef.current = null;
    setAimedTarget(null);

    // Preserve standing pose if rebuilding the SAME room (e.g. toggling Light/Dark or Calor 30d)
    const nextLocKey = galleryLocationKey(roomPlan.location);
    const sameRoom = lastLocationKeyRef.current === nextLocKey;
    const prevLocation = sameRoom ? null : previousLocationRef.current;
    lastLocationKeyRef.current = nextLocKey;
    previousLocationRef.current = roomPlan.location;
    const pendingFocus = pendingFocusTargetIdRef.current;
    pendingFocusTargetIdRef.current = null;

    if (!sameRoom || pendingFocus) {
      const pose = pendingFocus
        ? computeApproachSpawn(roomPlan, pendingFocus)
        : computePortalExitSpawn(roomPlan, prevLocation);
      playerRef.current = {
        x: pose.x,
        z: pose.z,
        yaw: pose.yaw,
        pitch: pose.pitch,
        eyeY: EYE_HEIGHT,
        jumpY: 0,
        jumpVy: 0,
        bobPhase: 0,
        lastStrideIdx: 0,
        aerialSavedPitch: pose.pitch,
        spawnAtMs: performance.now(),
      };
    }

    buildRoomArchitecture(roomGroup, roomPlan, isLight);
    const frameDarkMat = new THREE.MeshStandardMaterial({
      color: isLight ? '#2c2d38' : '#171723',
      roughness: 0.45,
      metalness: 0.4,
    });
    const resources = { roomGroup, frameDarkMat, isLight, controller, extraTextures };
    buildRoomSurfaces(state, resources);
    buildRoomExhibits(state, resources);

    return () => {
      controller.abort();
      for (const tex of extraTextures) tex.dispose();
    };
  }, [roomPlan, lightMode]);
}
