import { tr } from '../../../i18n';
import { useEffect } from 'react';
import * as THREE from 'three';
import { disposeThreeSubtree } from '../walkThreeMedia';
import type { InteractiveEntry } from './walkTypes';
import type { WalkStateResult } from './useWalkState';
import type { WalkNavigationResult } from './useWalkNavigation';
import { bindWalkInput } from './walkInput';
import { startWalkAnimation } from './walkAnimation';

export function useWalkRenderer(state: WalkStateResult, navigation: WalkNavigationResult) {
  const {
    containerRef, rendererRef, sceneRef, cameraRef, roomGroupRef, setWebglError,
    toggleLightMode, stopAutoTour, clearPendingFpsResume, attemptPointerLock, interactiveMapRef,
  } = state;
  const {
    triggerRoomTransition, toggleAerialMode, openTeleportOverlay, toggleMapOverlay,
    activateTarget,
  } = navigation;

  // Initialize Three.js WebGLRenderer, Scene, Camera & Event Listeners once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError(tr('Tu navegador no pudo iniciar WebGL para el modo Recorrer 3D.'));
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth || 800, container.clientHeight || 540);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.outline = 'none';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#07070d');
    scene.fog = new THREE.FogExp2('#07070d', 0.018);

    const camera = new THREE.PerspectiveCamera(
      62,
      (container.clientWidth || 800) / Math.max(1, container.clientHeight || 540),
      0.1,
      90
    );
    camera.rotation.order = 'YXZ';

    const roomGroup = new THREE.Group();
    scene.add(roomGroup);

    rendererRef.current = renderer;
    sceneRef.current = scene;
    cameraRef.current = camera;
    roomGroupRef.current = roomGroup;

    const raycaster = new THREE.Raycaster();
    raycaster.far = 18;
    const ndcVec = new THREE.Vector2();

    const findInteractiveEntry = (obj: THREE.Object3D | null): InteractiveEntry | null => {
      let cur: THREE.Object3D | null = obj;
      while (cur) {
        const id = cur.userData?.walkTargetId as string | undefined;
        if (id) {
          return interactiveMapRef.current.get(id) ?? null;
        }
        cur = cur.parent;
      }
      return null;
    };

    const pickTargetAt = (nx: number, ny: number): InteractiveEntry | null => {
      const grp = roomGroupRef.current;
      if (!grp) return null;
      ndcVec.set(nx, ny);
      raycaster.setFromCamera(ndcVec, camera);
      const hits = raycaster.intersectObjects(grp.children, true);
      for (const hit of hits) {
        const entry = findInteractiveEntry(hit.object);
        if (entry) return entry;
        // Stop raycast through opaque walls/floor
        if (hit.object.userData?.blocksRaycast) break;
      }
      return null;
    };

    const unbindInput = bindWalkInput(state, navigation, renderer, pickTargetAt);

    const resizeObserver = new ResizeObserver(() => {
      const w = container.clientWidth || 800;
      const h = container.clientHeight || 540;
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    const stopAnimation = startWalkAnimation(state, navigation, renderer, scene, camera, pickTargetAt);

    return () => {
      stopAnimation();
      resizeObserver.disconnect();
      unbindInput();
      if (document.pointerLockElement === renderer.domElement) {
        document.exitPointerLock?.();
      }
      if (roomGroupRef.current) {
        disposeThreeSubtree(roomGroupRef.current);
      }
      renderer.dispose();
      if (renderer.domElement.parentNode) {
        renderer.domElement.parentNode.removeChild(renderer.domElement);
      }
      rendererRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      roomGroupRef.current = null;
    };
  }, [
    activateTarget,
    triggerRoomTransition,
    attemptPointerLock,
    clearPendingFpsResume,
    toggleAerialMode,
    openTeleportOverlay,
    toggleMapOverlay,
    toggleLightMode,
    stopAutoTour,
  ]);
}
