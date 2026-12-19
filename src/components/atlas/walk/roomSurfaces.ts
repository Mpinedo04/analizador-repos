import * as THREE from 'three';
import { fetchAtlasFileImage } from '../../../services/atlasCodeFetcher';
import {
  createPortalInteriorTexture, createDoorSignTexture, createPlacardTexture,
  createArtworkPlaceholderTexture,
} from './textures';
import type { WalkStateResult } from './useWalkState';

export interface RoomResources {
  roomGroup: THREE.Group;
  frameDarkMat: THREE.MeshStandardMaterial;
  isLight: boolean;
  controller: AbortController;
  extraTextures: THREE.Texture[];
}

export function buildRoomSurfaces(state: WalkStateResult, resources: RoomResources) {
  const { pulsingHeatRef, roomPlan, propsRef, interactiveMapRef } = state;
  const { roomGroup, frameDarkMat, isLight, controller, extraTextures } = resources;

  for (let dIdx = 0; dIdx < roomPlan.doors.length; dIdx += 1) {
    const door = roomPlan.doors[dIdx];
    const doorGrp = new THREE.Group();
    doorGrp.position.set(door.x, 0, door.z);
    doorGrp.rotation.y = door.yaw;
    doorGrp.userData.walkTargetId = door.id;

    const dimmed = roomPlan.hasActiveFilter && !door.matched;
    const doorAccentHex = door.heatColor ?? door.accentColor;
    const dColor = new THREE.Color(doorAccentHex);
    const baseEmissive = dimmed ? 0.14 : door.heatCount > 0 ? 0.95 : 0.78;
    const rimMat = new THREE.MeshStandardMaterial({
      color: dColor,
      emissive: dColor,
      emissiveIntensity: baseEmissive,
      roughness: 0.25,
      metalness: 0.35,
    });

    if (door.heatCount > 0 && !dimmed) {
      pulsingHeatRef.current.push({ material: rimMat, base: baseEmissive, phase: dIdx * 0.8 });
    }

    const dw = door.width;
    const dh = door.height;

    const leftPost = new THREE.Mesh(new THREE.BoxGeometry(0.16, dh, 0.24), frameDarkMat);
    leftPost.position.set(-dw / 2, dh / 2, 0.06);
    const rightPost = new THREE.Mesh(new THREE.BoxGeometry(0.16, dh, 0.24), frameDarkMat);
    rightPost.position.set(dw / 2, dh / 2, 0.06);
    const topBeam = new THREE.Mesh(new THREE.BoxGeometry(dw + 0.16, 0.18, 0.26), frameDarkMat);
    topBeam.position.set(0, dh + 0.06, 0.06);

    const leftNeon = new THREE.Mesh(new THREE.BoxGeometry(0.045, dh - 0.04, 0.06), rimMat);
    leftNeon.position.set(-dw / 2 + 0.09, dh / 2, 0.16);
    const rightNeon = new THREE.Mesh(new THREE.BoxGeometry(0.045, dh - 0.04, 0.06), rimMat);
    rightNeon.position.set(dw / 2 - 0.09, dh / 2, 0.16);
    const topNeon = new THREE.Mesh(new THREE.BoxGeometry(dw - 0.14, 0.05, 0.06), rimMat);
    topNeon.position.set(0, dh - 0.02, 0.16);

    const portalTex = createPortalInteriorTexture(doorAccentHex);
    const portalPane = new THREE.Mesh(
      new THREE.PlaneGeometry(dw - 0.2, dh - 0.06),
      new THREE.MeshBasicMaterial({
        map: portalTex,
        transparent: dimmed,
        opacity: dimmed ? 0.35 : 1,
      })
    );
    portalPane.position.set(0, dh / 2, 0.08);

    const signTex = createDoorSignTexture(door, isLight);
    const signMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(dw + 0.42, 0.92),
      new THREE.MeshBasicMaterial({
        map: signTex,
        transparent: dimmed,
        opacity: dimmed ? 0.35 : 1,
      })
    );
    signMesh.position.set(0, dh + 0.62, 0.16);

    const threshold = new THREE.Mesh(new THREE.BoxGeometry(dw - 0.18, 0.015, 0.65), rimMat);
    threshold.position.set(0, 0.009, 0.42);

    doorGrp.add(
      leftPost,
      rightPost,
      topBeam,
      leftNeon,
      rightNeon,
      topNeon,
      portalPane,
      signMesh,
      threshold
    );
    roomGroup.add(doorGrp);

    interactiveMapRef.current.set(door.id, {
      target: { kind: 'door', id: door.id, door },
      group: doorGrp,
      highlightMaterials: [rimMat],
      baseEmissiveIntensity: baseEmissive,
    });
  }

  // ---- 2. Wall Framed Artworks (Images & SVGs with live zero-quota textures) ----
  for (const frame of roomPlan.frames) {
    const fGrp = new THREE.Group();
    fGrp.position.set(frame.x, frame.y, frame.z);
    fGrp.rotation.y = frame.yaw;
    fGrp.userData.walkTargetId = frame.id;

    const dimmed = roomPlan.hasActiveFilter && !frame.matched;
    const frameAccentHex = frame.heatColor ?? frame.file.languageColor;
    const fColor = new THREE.Color(frameAccentHex);
    const baseEmissive = dimmed ? 0.1 : frame.heatCount > 0 ? 0.92 : 0.62;
    const trimMat = new THREE.MeshStandardMaterial({
      color: fColor,
      emissive: fColor,
      emissiveIntensity: baseEmissive,
      roughness: 0.25,
    });

    const fw = frame.width;
    const fh = frame.height;

    const backing = new THREE.Mesh(new THREE.BoxGeometry(fw + 0.18, fh + 0.18, 0.1), frameDarkMat);
    backing.position.set(0, 0, 0.04);

    const topTrim = new THREE.Mesh(new THREE.BoxGeometry(fw + 0.2, 0.035, 0.12), trimMat);
    topTrim.position.set(0, fh / 2 + 0.095, 0.05);
    const botTrim = new THREE.Mesh(new THREE.BoxGeometry(fw + 0.2, 0.035, 0.12), trimMat);
    botTrim.position.set(0, -fh / 2 - 0.095, 0.05);

    const lamp = new THREE.Mesh(
      new THREE.BoxGeometry(fw * 0.55, 0.04, 0.22),
      new THREE.MeshStandardMaterial({
        color: '#27273a',
        emissive: '#f8fafc',
        emissiveIntensity: dimmed ? 0.12 : 0.55,
      })
    );
    lamp.position.set(0, fh / 2 + 0.24, 0.18);

    const placeholderTex = createArtworkPlaceholderTexture(frame.file);
    const artMat = new THREE.MeshBasicMaterial({
      map: placeholderTex,
      transparent: dimmed,
      opacity: dimmed ? 0.25 : 1,
    });
    const artMesh = new THREE.Mesh(new THREE.PlaneGeometry(fw, fh), artMat);
    artMesh.position.set(0, 0, 0.105);

    const placardTex = createPlacardTexture(
      frame.file.name,
      frame.file.language,
      frame.heatCount > 0 ? `${frame.metricLabel} · 🔥 ${frame.heatCount}` : frame.metricLabel,
      frameAccentHex
    );
    const placard = new THREE.Mesh(
      new THREE.PlaneGeometry(1.55, 0.38),
      new THREE.MeshBasicMaterial({
        map: placardTex,
        transparent: dimmed,
        opacity: dimmed ? 0.3 : 1,
      })
    );
    placard.position.set(0, -fh / 2 - 0.36, 0.08);

    fGrp.add(backing, topTrim, botTrim, lamp, artMesh, placard);
    roomGroup.add(fGrp);

    interactiveMapRef.current.set(frame.id, {
      target: { kind: 'frame', id: frame.id, frame },
      group: fGrp,
      highlightMaterials: [trimMat],
      baseEmissiveIntensity: baseEmissive,
    });

    const repo = propsRef.current.reposByFullName.get(frame.repoFullName.toLowerCase());
    if (repo) {
      void fetchAtlasFileImage(repo, frame.file, controller.signal)
        .then((res) => {
          if (controller.signal.aborted || res.status !== 'ready') return;

          const loadUrl = (url: string, allowFallback: boolean) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
              if (controller.signal.aborted) return;
              const tex = new THREE.Texture(img);
              tex.colorSpace = THREE.SRGBColorSpace;
              tex.anisotropy = 4;
              tex.needsUpdate = true;
              extraTextures.push(tex);

              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                const imgAspect = img.naturalWidth / img.naturalHeight;
                const frameAspect = fw / fh;
                if (imgAspect > frameAspect) {
                  artMesh.scale.set(1, frameAspect / imgAspect, 1);
                } else {
                  artMesh.scale.set(imgAspect / frameAspect, 1, 1);
                }
              }
              artMat.map = tex;
              artMat.needsUpdate = true;
            };
            img.onerror = () => {
              if (!controller.signal.aborted && allowFallback && res.fallbackUrl) {
                loadUrl(res.fallbackUrl, false);
              }
            };
            img.src = url;
          };
          loadUrl(res.url, true);
        })
        .catch(() => {});
    }
  }
}
