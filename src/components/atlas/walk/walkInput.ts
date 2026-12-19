import { tr } from '../../../i18n';
import * as THREE from 'three';
import { type InteractiveEntry, JUMP_IMPULSE } from './walkTypes';
import type { WalkStateResult } from './useWalkState';
import type { WalkNavigationResult } from './useWalkNavigation';

export function bindWalkInput(
  state: WalkStateResult,
  navigation: WalkNavigationResult,
  renderer: THREE.WebGLRenderer,
  pickTargetAt: (x: number, y: number) => InteractiveEntry | null,
) {
  const {
    soundRef, setWebglError, setPointerLocked, setPendingFpsResume, pendingFpsResumeRef,
    aerialModeRef, setTeleportOpen, setMapOpen, overlaysOpenRef, tourPlayingRef, glideTargetRef,
    roomPlanRef, propsRef, toggleLightMode, stopAutoTour, clearPendingFpsResume,
    attemptPointerLock, playerRef, keysRef, dragLookRef, pointerNdcRef, interactiveMapRef,
    aimedIdRef, panelVisibleRef,
  } = state;
  const {
    triggerRoomTransition, toggleAerialMode, openTeleportOverlay, toggleMapOverlay,
    activateTarget,
  } = navigation;

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    if (document.pointerLockElement === renderer.domElement) {
      const hit = pickTargetAt(0, 0);
      if (hit) activateTarget(hit.target);
      return;
    }
    if (pendingFpsResumeRef.current) {
      attemptPointerLock(false);
      return;
    }
    dragLookRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
    };
    try {
      renderer.domElement.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };

  const onPointerMove = (e: PointerEvent) => {
    if (document.pointerLockElement === renderer.domElement) {
      const p = playerRef.current;
      p.yaw -= e.movementX * 0.0022;
      p.pitch = Math.max(-1.18, Math.min(1.18, p.pitch - e.movementY * 0.0022));
      return;
    }

    const bounds = renderer.domElement.getBoundingClientRect();
    if (bounds.width > 0 && bounds.height > 0) {
      pointerNdcRef.current.x = ((e.clientX - bounds.left) / bounds.width) * 2 - 1;
      pointerNdcRef.current.y = -((e.clientY - bounds.top) / bounds.height) * 2 + 1;
      pointerNdcRef.current.inside = true;
    }

    if (dragLookRef.current.active) {
      const dx = e.clientX - dragLookRef.current.lastX;
      const dy = e.clientY - dragLookRef.current.lastY;
      if (Math.hypot(e.clientX - dragLookRef.current.startX, e.clientY - dragLookRef.current.startY) > 5) {
        dragLookRef.current.moved = true;
        glideTargetRef.current = null;
        if (tourPlayingRef.current) stopAutoTour();
      }
      dragLookRef.current.lastX = e.clientX;
      dragLookRef.current.lastY = e.clientY;
      const p = playerRef.current;
      p.yaw -= dx * 0.0042;
      p.pitch = Math.max(-1.22, Math.min(1.18, p.pitch - dy * 0.0038));
    }
  };

  const onPointerUp = (e: PointerEvent) => {
    if (!dragLookRef.current.active) return;
    const wasMoved = dragLookRef.current.moved;
    dragLookRef.current.active = false;
    try {
      renderer.domElement.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    if (!wasMoved) {
      const bounds = renderer.domElement.getBoundingClientRect();
      const nx = ((e.clientX - bounds.left) / bounds.width) * 2 - 1;
      const ny = -((e.clientY - bounds.top) / bounds.height) * 2 + 1;
      const hit = pickTargetAt(nx, ny);
      if (hit) activateTarget(hit.target);
    }
  };

  const onPointerLeave = () => {
    pointerNdcRef.current.inside = false;
  };

  const isInputFocused = () => {
    const el = document.activeElement;
    if (!el) return false;
    if (document.querySelector('dialog[open]')) return true;
    const tag = el.tagName.toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || (el as HTMLElement).isContentEditable;
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!panelVisibleRef.current || isInputFocused()) return;
    const code = e.code;

    if (overlaysOpenRef.current) {
      if (code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setTeleportOpen(false);
        setMapOpen(false);
      }
      return;
    }

    if (
      code === 'KeyW' ||
      code === 'KeyA' ||
      code === 'KeyS' ||
      code === 'KeyD' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'ShiftLeft' ||
      code === 'ShiftRight' ||
      code === 'KeyC'
    ) {
      keysRef.current.add(code);
      if (code !== 'ShiftLeft' && code !== 'ShiftRight' && code !== 'KeyC') {
        glideTargetRef.current = null;
        if (tourPlayingRef.current) stopAutoTour();
      }
      if (code.startsWith('Arrow')) e.preventDefault();
      return;
    }

    if (code === 'Space' && !e.repeat) {
      const p = playerRef.current;
      if (!aerialModeRef.current && p.jumpY <= 0.01) {
        e.preventDefault();
        p.jumpVy = JUMP_IMPULSE;
        soundRef.current?.playLiftCue(true);
      }
      return;
    }

    if (code === 'Tab' && !e.repeat) {
      e.preventDefault();
      glideTargetRef.current = null;
      toggleAerialMode();
      return;
    }

    if (code === 'KeyT' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      openTeleportOverlay();
      return;
    }

    if (code === 'KeyM' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      toggleMapOverlay();
      return;
    }

    if (code === 'KeyL' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      toggleLightMode();
      return;
    }

    if ((code === 'KeyE' || code === 'Enter') && !e.repeat) {
      const activeId = aimedIdRef.current;
      if (activeId) {
        const entry = interactiveMapRef.current.get(activeId);
        if (entry) {
          e.preventDefault();
          activateTarget(entry.target);
        }
      }
      return;
    }

    if (code === 'KeyI' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      clearPendingFpsResume();
      if (document.pointerLockElement) {
        document.exitPointerLock?.();
      }
      propsRef.current.onToggleInspector();
      return;
    }

    if (code === 'KeyB' || code === 'Backspace') {
      const parentDoor = roomPlanRef.current.doors.find(
        (d) => d.role === 'parent' || d.role === 'lobby'
      );
      if (parentDoor) {
        e.preventDefault();
        stopAutoTour();
        triggerRoomTransition(parentDoor.destination);
      }
    }
  };

  const onKeyUp = (e: KeyboardEvent) => {
    keysRef.current.delete(e.code);
  };

  const onBlur = () => {
    keysRef.current.clear();
    dragLookRef.current.active = false;
  };

  const onPointerLockChange = () => {
    const locked = document.pointerLockElement === renderer.domElement;
    setPointerLocked(locked);
    if (locked) {
      pendingFpsResumeRef.current = false;
      setPendingFpsResume(false);
    }
  };

  const onContextLost = (e: Event) => {
    e.preventDefault();
    setWebglError(tr('Se perdió el contexto WebGL.'));
  };

  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  renderer.domElement.addEventListener('pointerleave', onPointerLeave);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  document.addEventListener('pointerlockchange', onPointerLockChange);
  renderer.domElement.addEventListener('webglcontextlost', onContextLost);

  return () => {
    renderer.domElement.removeEventListener('pointerdown', onPointerDown);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onBlur);
    document.removeEventListener('pointerlockchange', onPointerLockChange);
    renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
  };
}
