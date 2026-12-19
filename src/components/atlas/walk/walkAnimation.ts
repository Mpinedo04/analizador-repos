import * as THREE from 'three';
import { resolveWalkMovement } from '../../../utils/atlasGalleryLayout';
import {
  type InteractiveEntry, EYE_HEIGHT, CROUCH_HEIGHT, WALK_SPEED, SPRINT_SPEED, GRAVITY,
  wrapAngleDiff,
} from './walkTypes';
import type { WalkStateResult } from './useWalkState';
import type { WalkNavigationResult } from './useWalkNavigation';

export function startWalkAnimation(
  state: WalkStateResult,
  navigation: WalkNavigationResult,
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  pickTargetAt: (x: number, y: number) => InteractiveEntry | null,
) {
  const {
    minimapPlayerRef, soundRef, setAimedTarget, aerialModeRef, overlaysOpenRef, glideTargetRef,
    pulsingHeatRef, roomPlanRef, playerRef, keysRef, dragLookRef, pointerNdcRef,
    interactiveMapRef, animatedEmblemsRef, aimedIdRef, transitioningRef, panelVisibleRef,
  } = state;
  const { triggerRoomTransition } = navigation;

  const forwardVec = new THREE.Vector3();
  const rightVec = new THREE.Vector3();
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let rafId = 0;
  let lastTs = performance.now();

  const animate = (ts: number) => {
    rafId = requestAnimationFrame(animate);
    if (!panelVisibleRef.current) {
      lastTs = ts;
      return;
    }

    const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
    lastTs = ts;
    const p = playerRef.current;
    const plan = roomPlanRef.current;

    // 1A. Smooth automatic glide (Auto-Walk Tour or in-room Map approach)
    const glide = glideTargetRef.current;
    let moving = false;
    if (glide && !transitioningRef.current) {
      const k = 1 - Math.exp(-dt * 4.8);
      p.x += (glide.x - p.x) * k;
      p.z += (glide.z - p.z) * k;
      p.yaw += wrapAngleDiff(glide.yaw - p.yaw) * k;
      p.pitch += (glide.pitch - p.pitch) * k;
      const dist = Math.hypot(glide.x - p.x, glide.z - p.z);
      const aDiff = Math.abs(wrapAngleDiff(glide.yaw - p.yaw)) + Math.abs(glide.pitch - p.pitch);
      if (dist > 0.14) {
        moving = true;
        p.bobPhase += dt * 7.5;
      }
      if (dist < 0.04 && aDiff < 0.025) {
        p.x = glide.x;
        p.z = glide.z;
        p.yaw = glide.yaw;
        p.pitch = glide.pitch;
        glideTargetRef.current = null;
      }
    }

    // 1B. Manual Walk / Sprint / Crouch / Jump / Aerial movement
    const keys = keysRef.current;
    let moveF = 0;
    let moveR = 0;
    if (!overlaysOpenRef.current) {
      if (keys.has('KeyW') || keys.has('ArrowUp')) moveF += 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) moveF -= 1;
      if (keys.has('KeyD') || keys.has('ArrowRight')) moveR += 1;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) moveR -= 1;
    }

    const manualMoving = moveF !== 0 || moveR !== 0;
    if (manualMoving && !transitioningRef.current) {
      moving = true;
      const len = Math.hypot(moveF, moveR);
      moveF /= len;
      moveR /= len;
      const crouching = keys.has('KeyC') && !aerialModeRef.current;
      const sprinting = !crouching && (keys.has('ShiftLeft') || keys.has('ShiftRight'));
      const speed = crouching ? WALK_SPEED * 0.58 : sprinting ? SPRINT_SPEED : WALK_SPEED;

      // Forward vector in XZ plane for YXZ Euler yaw (yaw=0 looks along -Z)
      forwardVec.set(-Math.sin(p.yaw), 0, -Math.cos(p.yaw));
      rightVec.set(Math.cos(p.yaw), 0, -Math.sin(p.yaw));

      const targetX = p.x + (forwardVec.x * moveF + rightVec.x * moveR) * speed * dt;
      const targetZ = p.z + (forwardVec.z * moveF + rightVec.z * moveR) * speed * dt;
      const resolved = resolveWalkMovement({ x: p.x, z: p.z }, { x: targetX, z: targetZ }, plan);
      p.x = resolved.x;
      p.z = resolved.z;
      p.bobPhase += dt * (sprinting ? 11.5 : crouching ? 5.6 : 8.2);

      // Stride-synced subtle footsteps when grounded
      if (!aerialModeRef.current && p.jumpY <= 0.02) {
        const strideIdx = Math.floor(p.bobPhase / Math.PI);
        if (strideIdx !== p.lastStrideIdx) {
          p.lastStrideIdx = strideIdx;
          soundRef.current?.playFootstep(sprinting);
        }
      }

      // Automatic walk-through doorway trigger (disabled in aerial overview)
      if (!aerialModeRef.current && ts - p.spawnAtMs > 850) {
        for (const door of plan.doors) {
          const dx = p.x - door.x;
          const dz = p.z - door.z;
          if (Math.abs(dx) < door.width * 0.44 && Math.abs(dz) < 1.15) {
            triggerRoomTransition(door.destination);
            break;
          }
        }
      }
    }

    // Vertical physics: jump gravity + smooth crouch + Tab aerial overview
    if (p.jumpY > 0 || p.jumpVy > 0) {
      p.jumpY += p.jumpVy * dt;
      p.jumpVy -= GRAVITY * dt;
      if (p.jumpY <= 0) {
        p.jumpY = 0;
        p.jumpVy = 0;
      }
    }

    const targetEyeY = aerialModeRef.current
      ? Math.max(EYE_HEIGHT + 1.4, plan.roomHeight - 0.58)
      : keys.has('KeyC')
        ? CROUCH_HEIGHT
        : EYE_HEIGHT;
    p.eyeY += (targetEyeY - p.eyeY) * (1 - Math.exp(-dt * 9.5));

    if (aerialModeRef.current && !dragLookRef.current.active && document.pointerLockElement !== renderer.domElement) {
      p.pitch += (-1.12 - p.pitch) * (1 - Math.exp(-dt * 7.5));
    }

    const bobOffset = !reducedMotion && moving && !aerialModeRef.current && p.jumpY <= 0.01
      ? Math.sin(p.bobPhase) * 0.032
      : 0;
    camera.position.set(p.x, p.eyeY + p.jumpY + bobOffset, p.z);
    camera.rotation.y = p.yaw;
    camera.rotation.x = p.pitch;

    // 2. Gentle levitation & rotation for pedestal emblems + 30-day Heat thermal pulsing
    const tSec = ts * 0.001;
    for (const item of animatedEmblemsRef.current) {
      if (!reducedMotion) {
        item.mesh.rotation.y = tSec * 0.85 + item.phase;
        item.mesh.position.y = item.baseY + Math.sin(tSec * 2.0 + item.phase) * 0.055;
      }
    }
    if (!reducedMotion) {
      for (const h of pulsingHeatRef.current) {
        h.material.emissiveIntensity = h.base + Math.sin(tSec * 3.1 + h.phase) * 0.28;
      }
    }

    // 3. Interactive raycast highlight (center reticle in Pointer Lock, cursor otherwise)
    const isLocked = document.pointerLockElement === renderer.domElement;
    const hitEntry = overlaysOpenRef.current
      ? null
      : isLocked
        ? pickTargetAt(0, 0)
        : pointerNdcRef.current.inside && !dragLookRef.current.active
          ? pickTargetAt(pointerNdcRef.current.x, pointerNdcRef.current.y)
          : null;

    const nextAimId = hitEntry?.target.id ?? null;
    if (nextAimId !== aimedIdRef.current) {
      if (aimedIdRef.current) {
        const prev = interactiveMapRef.current.get(aimedIdRef.current);
        if (prev) {
          for (const m of prev.highlightMaterials) m.emissiveIntensity = prev.baseEmissiveIntensity;
        }
      }
      aimedIdRef.current = nextAimId;
      if (hitEntry) {
        for (const m of hitEntry.highlightMaterials) {
          m.emissiveIntensity = Math.max(0.95, hitEntry.baseEmissiveIntensity * 2.1);
        }
        soundRef.current?.playHoverTick();
      }
      setAimedTarget(hitEntry?.target ?? null);
      renderer.domElement.style.cursor = hitEntry
        ? 'pointer'
        : dragLookRef.current.active
          ? 'grabbing'
          : 'grab';
    }

    // 4. Live overhead minimap player arrow update (zero React state churn!)
    const playerSvg = minimapPlayerRef.current;
    if (playerSvg) {
      const mx = 70 + (p.x / Math.max(1, plan.roomWidth)) * 108;
      const my = 70 + (p.z / Math.max(1, plan.roomDepth)) * 108;
      const deg = (-p.yaw * 180) / Math.PI;
      playerSvg.setAttribute('transform', `translate(${mx.toFixed(1)}, ${my.toFixed(1)}) rotate(${deg.toFixed(1)})`);
    }

    renderer.render(scene, camera);
  };

  rafId = requestAnimationFrame(animate);
  return () => cancelAnimationFrame(rafId);
}
