import * as THREE from 'three';
import type { GalleryPedestalEmblem } from '../../../utils/atlasGalleryLayout';

export function buildEmblemMesh(emblem: GalleryPedestalEmblem, colorHex: string): THREE.Group {
  const grp = new THREE.Group();
  const color = new THREE.Color(colorHex);

  if (emblem === '3d') {
    const core = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.28, 0),
      new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.35,
        roughness: 0.25,
        metalness: 0.5,
      })
    );
    const cage = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(0.36, 0)),
      new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.65 })
    );
    grp.add(core, cage);
    return grp;
  }

  if (emblem === 'hdri') {
    const orb = new THREE.Mesh(
      new THREE.SphereGeometry(0.27, 24, 18),
      new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.55,
        roughness: 0.12,
        metalness: 0.85,
      })
    );
    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(0.38, 0.025, 10, 36),
      new THREE.MeshStandardMaterial({
        color: '#fde68a',
        emissive: color,
        emissiveIntensity: 0.7,
        roughness: 0.2,
      })
    );
    halo.rotation.x = Math.PI * 0.38;
    grp.add(orb, halo);
    return grp;
  }

  if (emblem === 'engine') {
    const oct = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.29, 0),
      new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.42,
        roughness: 0.22,
        metalness: 0.6,
      })
    );
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.39, 0.02, 8, 32),
      new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.65,
      })
    );
    ring.rotation.y = Math.PI * 0.25;
    ring.rotation.x = Math.PI * 0.32;
    grp.add(oct, ring);
    return grp;
  }

  if (emblem === 'doc') {
    for (let i = 0; i < 3; i += 1) {
      const sheet = new THREE.Mesh(
        new THREE.BoxGeometry(0.38, 0.48, 0.03),
        new THREE.MeshStandardMaterial({
          color: i === 0 ? color : '#27273a',
          emissive: color,
          emissiveIntensity: i === 0 ? 0.32 : 0.1,
          roughness: 0.4,
        })
      );
      sheet.position.set((i - 1) * 0.06, (1 - i) * 0.03, -i * 0.06);
      sheet.rotation.y = (i - 1) * 0.14;
      grp.add(sheet);
    }
    return grp;
  }

  if (emblem === 'media') {
    const knot = new THREE.Mesh(
      new THREE.TorusKnotGeometry(0.22, 0.065, 48, 8),
      new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.45,
        roughness: 0.25,
        metalness: 0.45,
      })
    );
    grp.add(knot);
    return grp;
  }

  const cube = new THREE.Mesh(
    new THREE.BoxGeometry(0.38, 0.38, 0.38),
    new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: 0.3,
      roughness: 0.3,
      metalness: 0.5,
    })
  );
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(0.4, 0.4, 0.4)),
    new THREE.LineBasicMaterial({ color: '#e4e4e7', transparent: true, opacity: 0.55 })
  );
  grp.add(cube, edges);
  return grp;
}
