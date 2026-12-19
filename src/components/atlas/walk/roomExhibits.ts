import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import {
  MAX_PEDESTAL_GLB_BYTES, MAX_PEDESTAL_HDR_BYTES, fetchAtlasFileCode, fetchAtlasFileMedia,
} from '../../../services/atlasCodeFetcher';
import { formatBytes, isGltfModelPath, isHdriPath } from '../../../utils/codeAtlas';
import {
  buildDemoSculptureGroup, createDemoHdriEquirectTexture, disposeThreeSubtree,
  normalizeGltfToExtent,
} from '../walkThreeMedia';
import { MAX_PEDESTAL_GLB_PER_WING } from './walkTypes';
import { createPlacardTexture, createMonolithScreenTexture } from './textures';
import { buildEmblemMesh } from './emblems';
import type { WalkStateResult } from './useWalkState';
import type { RoomResources } from './roomSurfaces';

export function buildRoomExhibits(state: WalkStateResult, resources: RoomResources) {
  const { pulsingHeatRef, roomPlan, propsRef, interactiveMapRef, animatedEmblemsRef } = state;
  const { roomGroup, frameDarkMat, isLight, controller, extraTextures } = resources;

  // ---- 3. Floor Exhibits (Monoliths with Heat/Giant/Leader cues & Live GLB/HDRI Pedestals) ----
  let glbPedestalsLoaded = 0;

  for (let idx = 0; idx < roomPlan.exhibits.length; idx += 1) {
    const ex = roomPlan.exhibits[idx];
    const exGrp = new THREE.Group();
    exGrp.position.set(ex.x, 0, ex.z);
    exGrp.rotation.y = ex.yaw;
    exGrp.userData.walkTargetId = ex.id;

    const dimmed = roomPlan.hasActiveFilter && !ex.matched;
    const exAccentHex = ex.heatColor ?? ex.file.languageColor;
    const eColor = new THREE.Color(exAccentHex);
    const baseEmissive = dimmed ? 0.1 : ex.heatCount > 0 ? 0.92 : 0.58;
    const glowMat = new THREE.MeshStandardMaterial({
      color: eColor,
      emissive: eColor,
      emissiveIntensity: baseEmissive,
      roughness: 0.25,
      metalness: 0.35,
    });

    // Warm thermal floor aura ring when 30-day Heat is active on this file
    if (ex.heatCount > 0 && !dimmed) {
      const heatRingMat = new THREE.MeshStandardMaterial({
        color: eColor,
        emissive: eColor,
        emissiveIntensity: 0.95,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
      });
      const heatRing = new THREE.Mesh(
        new THREE.RingGeometry(Math.max(ex.width, ex.depth) * 0.62, Math.max(ex.width, ex.depth) * 0.82, 32),
        heatRingMat
      );
      heatRing.rotation.x = -Math.PI / 2;
      heatRing.position.y = 0.014;
      exGrp.add(heatRing);
      pulsingHeatRef.current.push({ material: heatRingMat, base: 0.95, phase: idx * 0.65 });
    }

    if (ex.kind === 'monolith') {
      const mw = ex.width;
      const md = ex.depth;
      const mh = ex.height;

      const plinth = new THREE.Mesh(
        new THREE.BoxGeometry(mw + 0.24, 0.24, md + 0.24),
        frameDarkMat
      );
      plinth.position.set(0, 0.12, 0);

      const collar = new THREE.Mesh(new THREE.BoxGeometry(mw + 0.12, 0.04, md + 0.12), glowMat);
      collar.position.set(0, 0.26, 0);

      const bodyMat = new THREE.MeshStandardMaterial({
        color: isLight ? '#161824' : '#10111c',
        emissive: eColor,
        emissiveIntensity: dimmed ? 0.03 : isLight ? 0.06 : ex.heatCount > 0 ? 0.22 : 0.12,
        roughness: isLight ? 0.42 : 0.3,
        metalness: isLight ? 0.38 : 0.45,
        transparent: dimmed,
        opacity: dimmed ? 0.3 : 0.96,
      });
      const body = new THREE.Mesh(new THREE.BoxGeometry(mw, mh - 0.28, md), bodyMat);
      body.position.set(0, 0.28 + (mh - 0.28) / 2, 0);

      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(mw + 0.01, mh - 0.27, md + 0.01)),
        new THREE.LineBasicMaterial({
          color: eColor,
          transparent: true,
          opacity: dimmed ? 0.2 : 0.85,
        })
      );
      edges.position.copy(body.position);

      // Giant file vertical luminous corner ribs (>= 1,000 lines or >= 1 MiB)
      if (ex.isGiantFile && !dimmed) {
        const ribGeo = new THREE.BoxGeometry(0.032, mh - 0.34, 0.032);
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            const rib = new THREE.Mesh(ribGeo, glowMat);
            rib.position.set(sx * (mw / 2 + 0.016), 0.28 + (mh - 0.28) / 2, sz * (md / 2 + 0.016));
            exGrp.add(rib);
          }
        }
      }

      // Largest-in-room golden floating crown ring
      if (ex.isLargestInRoom && !dimmed) {
        const crownMat = new THREE.MeshStandardMaterial({
          color: '#fbbf24',
          emissive: '#f59e0b',
          emissiveIntensity: 0.9,
          roughness: 0.2,
          metalness: 0.8,
        });
        const crown = new THREE.Mesh(new THREE.TorusGeometry(Math.max(mw, md) * 0.42, 0.025, 12, 36), crownMat);
        crown.rotation.x = Math.PI / 2;
        crown.position.set(0, mh + 0.24, 0);
        exGrp.add(crown);
        animatedEmblemsRef.current.push({ mesh: crown, baseY: mh + 0.24, phase: idx * 0.7 });
      }

      const screenMeta = {
        isLargestInRoom: ex.isLargestInRoom,
        isGiantFile: ex.isGiantFile,
        heatCount: ex.heatCount,
        heatColor: ex.heatColor,
      };
      const screenH = Math.min(1.42, Math.max(0.95, mh - 0.55));
      const screenW = mw - 0.12;
      const screenTex = createMonolithScreenTexture(ex.file, ex.metricLabel, undefined, screenMeta);
      const screenMat = new THREE.MeshBasicMaterial({
        map: screenTex,
        transparent: dimmed,
        opacity: dimmed ? 0.25 : 1,
      });
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(screenW, screenH), screenMat);
      screen.position.set(0, Math.min(mh - screenH / 2 - 0.14, 1.58), md / 2 + 0.012);

      const cap = new THREE.Mesh(new THREE.BoxGeometry(mw + 0.04, 0.045, md + 0.04), glowMat);
      cap.position.set(0, mh + 0.02, 0);

      exGrp.add(plinth, collar, body, edges, screen, cap);
      roomGroup.add(exGrp);

      interactiveMapRef.current.set(ex.id, {
        target: { kind: 'exhibit', id: ex.id, exhibit: ex },
        group: exGrp,
        highlightMaterials: [glowMat],
        baseEmissiveIntensity: baseEmissive,
      });

      const repo = propsRef.current.reposByFullName.get(ex.repoFullName.toLowerCase());
      if (repo && idx < 12) {
        void fetchAtlasFileCode(repo, ex.file, controller.signal)
          .then((res) => {
            if (controller.signal.aborted || res.status !== 'ready') return;
            const liveTex = createMonolithScreenTexture(ex.file, ex.metricLabel, res.lines, screenMeta);
            extraTextures.push(liveTex);
            screenMat.map = liveTex;
            screenMat.needsUpdate = true;
          })
          .catch(() => {});
      }
    } else {
      // Illuminated Museum Pedestal + Vitrine + Live 3D Model / HDRI Orb / Floating Emblem
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.04, 0.92), frameDarkMat);
      plinth.position.set(0, 0.52, 0);

      const collar = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.045, 0.96), glowMat);
      collar.position.set(0, 1.05, 0);

      const vitrine = new THREE.Mesh(
        new THREE.BoxGeometry(0.84, 0.96, 0.84),
        new THREE.MeshPhysicalMaterial({
          color: isLight ? '#ffffff' : '#e2e8f0',
          transparent: true,
          opacity: dimmed ? 0.06 : isLight ? 0.18 : 0.14,
          roughness: 0.08,
          metalness: 0.1,
        })
      );
      vitrine.position.set(0, 1.56, 0);

      const vitrineEdges = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(0.84, 0.96, 0.84)),
        new THREE.LineBasicMaterial({
          color: eColor,
          transparent: true,
          opacity: dimmed ? 0.18 : 0.72,
        })
      );
      vitrineEdges.position.copy(vitrine.position);

      const emblemHolder = new THREE.Group();
      emblemHolder.position.set(0, 1.56, 0);
      const initialEmblem = buildEmblemMesh(ex.emblem ?? 'binary', ex.file.languageColor);
      emblemHolder.add(initialEmblem);
      animatedEmblemsRef.current.push({
        mesh: emblemHolder,
        baseY: 1.56,
        phase: idx * 0.9,
      });

      const placardTex = createPlacardTexture(
        ex.file.name,
        ex.file.language,
        ex.heatCount > 0 ? `${formatBytes(ex.file.size)} · 🔥 ${ex.heatCount}` : formatBytes(ex.file.size),
        exAccentHex
      );
      const placard = new THREE.Mesh(
        new THREE.PlaneGeometry(0.84, 0.24),
        new THREE.MeshBasicMaterial({
          map: placardTex,
          transparent: dimmed,
          opacity: dimmed ? 0.3 : 1,
        })
      );
      placard.position.set(0, 0.72, 0.468);

      exGrp.add(plinth, collar, vitrine, vitrineEdges, emblemHolder, placard);
      roomGroup.add(exGrp);

      interactiveMapRef.current.set(ex.id, {
        target: { kind: 'exhibit', id: ex.id, exhibit: ex },
        group: exGrp,
        highlightMaterials: [glowMat],
        baseEmissiveIntensity: baseEmissive,
      });

      const repo = propsRef.current.reposByFullName.get(ex.repoFullName.toLowerCase());
      // Live real .glb / .gltf 3D model inside the vitrine (capped at 4/wing & <=15 MB)
      if (repo && isGltfModelPath(ex.file.path) && glbPedestalsLoaded < MAX_PEDESTAL_GLB_PER_WING) {
        glbPedestalsLoaded += 1;
        if (repo.isDemo) {
          disposeThreeSubtree(emblemHolder);
          emblemHolder.clear();
          emblemHolder.add(buildDemoSculptureGroup(ex.file.languageColor, 0.68).group);
        } else if (ex.file.size <= MAX_PEDESTAL_GLB_BYTES) {
          void fetchAtlasFileMedia(repo, ex.file, controller.signal, {}, MAX_PEDESTAL_GLB_BYTES)
            .then((res) => {
              if (controller.signal.aborted || res.status !== 'ready') return;
              const tryLoad = (targetUrl: string, allowFallback: boolean) => {
                const loader = new GLTFLoader();
                loader.setCrossOrigin('anonymous');
                loader.load(
                  targetUrl,
                  (gltf) => {
                    if (controller.signal.aborted) {
                      disposeThreeSubtree(gltf.scene);
                      return;
                    }
                    const { group } = normalizeGltfToExtent(gltf.scene, 0.68);
                    disposeThreeSubtree(emblemHolder);
                    emblemHolder.clear();
                    emblemHolder.add(group);
                  },
                  undefined,
                  () => {
                    if (!controller.signal.aborted && allowFallback && res.fallbackUrl) {
                      tryLoad(res.fallbackUrl, false);
                    }
                  }
                );
              };
              tryLoad(res.url, true);
            })
            .catch(() => {});
        }
      } else if (repo && isHdriPath(ex.file.path)) {
        // Live .hdr equirectangular preview orb inside the vitrine
        const mountHdrOrb = (tex: THREE.Texture) => {
          if (controller.signal.aborted) {
            tex.dispose();
            return;
          }
          extraTextures.push(tex);
          disposeThreeSubtree(emblemHolder);
          emblemHolder.clear();
          const orb = new THREE.Mesh(
            new THREE.SphereGeometry(0.32, 32, 24),
            new THREE.MeshBasicMaterial({ map: tex })
          );
          emblemHolder.add(orb);
        };

        if (repo.isDemo) {
          mountHdrOrb(createDemoHdriEquirectTexture());
        } else if (ex.file.size <= MAX_PEDESTAL_HDR_BYTES) {
          void fetchAtlasFileMedia(repo, ex.file, controller.signal, {}, MAX_PEDESTAL_HDR_BYTES)
            .then((res) => {
              if (controller.signal.aborted || res.status !== 'ready') return;
              const tryHdr = (targetUrl: string, allowFallback: boolean) => {
                const loader = new HDRLoader();
                loader.setCrossOrigin('anonymous');
                loader.load(
                  targetUrl,
                  (tex) => mountHdrOrb(tex),
                  undefined,
                  () => {
                    if (!controller.signal.aborted && allowFallback && res.fallbackUrl) {
                      tryHdr(res.fallbackUrl, false);
                    }
                  }
                );
              };
              tryHdr(res.url, true);
            })
            .catch(() => {});
        }
      }
    }
  }
}
