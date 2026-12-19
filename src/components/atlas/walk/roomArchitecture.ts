import { tr } from '../../../i18n';
import * as THREE from 'three';
import type { GalleryRoomPlan } from '../../../utils/atlasGalleryLayout';
import { createFloorGridTexture, createRoomBannerTexture } from './textures';

export function buildRoomArchitecture(roomGroup: THREE.Group, roomPlan: GalleryRoomPlan, isLight: boolean) {
  const { roomWidth: W, roomDepth: D, roomHeight: H, accentColor } = roomPlan;
  const halfW = W / 2;
  const halfD = D / 2;
  const accent = new THREE.Color(accentColor);

  // ---- Lighting ----
  const hemi = isLight
    ? new THREE.HemisphereLight('#ffffff', '#d6d3cb', 1.65)
    : new THREE.HemisphereLight('#dbeafe', '#13131f', 1.25);
  const dirLight = isLight
    ? new THREE.DirectionalLight('#fffdf8', 1.15)
    : new THREE.DirectionalLight('#f8fafc', 0.85);
  dirLight.position.set(4, H + 4, 5);
  roomGroup.add(hemi, dirLight);

  // Overhead spine point lights for crisp gallery depth & reflection
  const lightCount = Math.max(2, Math.min(4, Math.ceil(D / 8)));
  for (let i = 0; i < lightCount; i += 1) {
    const lz = -halfD + ((i + 0.5) / lightCount) * D;
    const pt = new THREE.PointLight(isLight ? '#ffffff' : '#eef2ff', isLight ? 11.5 : 8.5, 24, 1.4);
    pt.position.set(0, H - 0.65, lz);
    roomGroup.add(pt);
  }

  // ---- Architectural Shell (Floor, Ceiling, Walls, Pilasters & LED Strips) ----
  const floorTex = createFloorGridTexture(accentColor, isLight);
  floorTex.repeat.set(Math.max(4, Math.round(W / 1.6)), Math.max(4, Math.round(D / 1.6)));
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(W, D),
    new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: isLight ? 0.68 : 0.42,
      metalness: isLight ? 0.06 : 0.22,
    })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.userData.blocksRaycast = true;
  roomGroup.add(floor);

  // Central promenade guide rails on the floor
  const railMat = new THREE.MeshStandardMaterial({
    color: accent,
    emissive: accent,
    emissiveIntensity: isLight ? 0.35 : 0.72,
    roughness: 0.3,
  });
  for (const rx of [-1.25, 1.25]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.012, Math.max(4, D - 3.6)), railMat);
    rail.position.set(rx, 0.008, 0);
    roomGroup.add(rail);
  }

  // Ceiling + luminous skylight coves
  const ceiling = new THREE.Mesh(
    new THREE.PlaneGeometry(W, D),
    new THREE.MeshStandardMaterial({
      color: isLight ? '#f4f2ec' : '#0b0b12',
      roughness: 0.9,
      metalness: 0.05,
    })
  );
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = H;
  roomGroup.add(ceiling);

  const skylightMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    emissive: isLight ? '#fffdf8' : '#c7d2fe',
    emissiveIntensity: isLight ? 1.15 : 0.95,
    roughness: 0.2,
  });
  const skylightStrip = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.06, Math.max(4, D - 3.2)), skylightMat);
  skylightStrip.position.set(0, H - 0.04, 0);
  roomGroup.add(skylightStrip);

  // Four matte museum walls
  const wallMat = new THREE.MeshStandardMaterial({
    color: isLight ? '#ece9e1' : '#12121c',
    roughness: isLight ? 0.9 : 0.82,
    metalness: isLight ? 0.04 : 0.14,
  });
  const northWall = new THREE.Mesh(new THREE.PlaneGeometry(W, H), wallMat);
  northWall.position.set(0, H / 2, -halfD);
  northWall.userData.blocksRaycast = true;

  const southWall = new THREE.Mesh(new THREE.PlaneGeometry(W, H), wallMat);
  southWall.position.set(0, H / 2, halfD);
  southWall.rotation.y = Math.PI;
  southWall.userData.blocksRaycast = true;

  const westWall = new THREE.Mesh(new THREE.PlaneGeometry(D, H), wallMat);
  westWall.position.set(-halfW, H / 2, 0);
  westWall.rotation.y = Math.PI / 2;
  westWall.userData.blocksRaycast = true;

  const eastWall = new THREE.Mesh(new THREE.PlaneGeometry(D, H), wallMat);
  eastWall.position.set(halfW, H / 2, 0);
  eastWall.rotation.y = -Math.PI / 2;
  eastWall.userData.blocksRaycast = true;

  roomGroup.add(northWall, southWall, westWall, eastWall);

  // Baseboard & upper cornice architectural strips
  const ledMat = new THREE.MeshStandardMaterial({
    color: accent,
    emissive: accent,
    emissiveIntensity: isLight ? 0.32 : 0.85,
    roughness: 0.25,
  });
  const addPerimeterStrips = (y: number, thickness: number) => {
    const nStrip = new THREE.Mesh(new THREE.BoxGeometry(W - 0.2, thickness, 0.05), ledMat);
    nStrip.position.set(0, y, -halfD + 0.03);
    const sStrip = new THREE.Mesh(new THREE.BoxGeometry(W - 0.2, thickness, 0.05), ledMat);
    sStrip.position.set(0, y, halfD - 0.03);
    const wStrip = new THREE.Mesh(new THREE.BoxGeometry(0.05, thickness, D - 0.2), ledMat);
    wStrip.position.set(-halfW + 0.03, y, 0);
    const eStrip = new THREE.Mesh(new THREE.BoxGeometry(0.05, thickness, D - 0.2), ledMat);
    eStrip.position.set(halfW - 0.03, y, 0);
    roomGroup.add(nStrip, sStrip, wStrip, eStrip);
  };
  addPerimeterStrips(0.07, 0.05);
  addPerimeterStrips(H - 0.14, 0.045);

  // Architectural pilasters along West & East walls
  const pilasterMat = new THREE.MeshStandardMaterial({
    color: isLight ? '#d8d4ca' : '#181825',
    roughness: 0.72,
    metalness: isLight ? 0.06 : 0.25,
  });
  const pilasterCount = Math.max(2, Math.floor(D / 5.5));
  for (let i = 0; i <= pilasterCount; i += 1) {
    const pz = -halfD + 1.2 + (i / pilasterCount) * (D - 2.4);
    for (const sx of [-1, 1]) {
      const pil = new THREE.Mesh(new THREE.BoxGeometry(0.18, H, 0.24), pilasterMat);
      pil.position.set(sx * (halfW - 0.09), H / 2, pz);
      roomGroup.add(pil);
    }
  }

  // Room Header Banner mounted high on the North wall
  const bannerTex = createRoomBannerTexture(
    roomPlan.totalWings > 1 ? tr('{0} · Ala {1}/{2}', roomPlan.title, roomPlan.wing + 1, roomPlan.totalWings) : roomPlan.title,
    roomPlan.subtitle,
    accentColor
  );
  const banner = new THREE.Mesh(
    new THREE.PlaneGeometry(Math.min(7.2, W - 2.4), 1.15),
    new THREE.MeshBasicMaterial({ map: bannerTex })
  );
  banner.position.set(0, H - 0.92, -halfD + 0.08);
  roomGroup.add(banner);
}
