import * as THREE from 'three';

/** Recursively disposes every Geometry, Material, and Texture inside an Object3D subtree */
export function disposeThreeSubtree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry && typeof mesh.geometry.dispose === 'function') {
      mesh.geometry.dispose();
    }
    const mat = mesh.material;
    const disposeMat = (m: THREE.Material) => {
      for (const value of Object.values(m)) {
        if (value && typeof value === 'object' && 'isTexture' in value) {
          (value as THREE.Texture).dispose();
        }
      }
      m.dispose();
    };
    if (Array.isArray(mat)) {
      mat.forEach(disposeMat);
    } else if (mat) {
      disposeMat(mat);
    }
  });
}

/**
 * Centers and uniformly scales any loaded GLTF/GLB scene so its largest dimension
 * fits cleanly inside `targetExtent` meters, returning mesh & triangle statistics.
 */
export function normalizeGltfToExtent(
  scene: THREE.Object3D,
  targetExtent: number
): { group: THREE.Group; meshCount: number; triangleCount: number } {
  const wrapper = new THREE.Group();
  wrapper.add(scene);
  scene.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(scene);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const maxDim = Math.max(size.x, size.y, size.z, 0.0001);
  const scale = targetExtent / maxDim;
  scene.scale.multiplyScalar(scale);
  scene.position.sub(center.multiplyScalar(scale));

  let meshCount = 0;
  let triangleCount = 0;
  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry) {
      meshCount += 1;
      const geo = mesh.geometry;
      if (geo.index) {
        triangleCount += Math.floor(geo.index.count / 3);
      } else {
        const pos = geo.getAttribute('position');
        if (pos) triangleCount += Math.floor(pos.count / 3);
      }
    }
  });

  return { group: wrapper, meshCount, triangleCount };
}

/**
 * Builds a sleek multi-part PBR architectural prism sculpture for offline Demo `.glb` previews
 * (used both on the museum pedestal and in the interactive OrbitControls modal viewer).
 */
export function buildDemoSculptureGroup(accentHex = '#f472b6', extent = 1.6): {
  group: THREE.Group;
  meshCount: number;
  triangleCount: number;
} {
  const group = new THREE.Group();
  const accent = new THREE.Color(accentHex);

  const core = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.42, 0),
    new THREE.MeshPhysicalMaterial({
      color: accent,
      emissive: accent,
      emissiveIntensity: 0.25,
      roughness: 0.16,
      metalness: 0.72,
      clearcoat: 1,
      clearcoatRoughness: 0.1,
    })
  );

  const outerRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.68, 0.048, 20, 64),
    new THREE.MeshStandardMaterial({
      color: '#e2e8f0',
      roughness: 0.22,
      metalness: 0.88,
    })
  );
  outerRing.rotation.x = Math.PI / 3;

  const innerRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.56, 0.032, 16, 48),
    new THREE.MeshStandardMaterial({
      color: '#38bdf8',
      emissive: '#38bdf8',
      emissiveIntensity: 0.4,
      roughness: 0.25,
      metalness: 0.75,
    })
  );
  innerRing.rotation.y = Math.PI / 3;
  innerRing.rotation.x = -Math.PI / 4;

  const satGeo = new THREE.SphereGeometry(0.085, 16, 12);
  const satMat = new THREE.MeshStandardMaterial({
    color: '#fbbf24',
    emissive: '#fbbf24',
    emissiveIntensity: 0.45,
    roughness: 0.2,
    metalness: 0.8,
  });
  for (let i = 0; i < 3; i += 1) {
    const a = (i / 3) * Math.PI * 2;
    const sat = new THREE.Mesh(satGeo, satMat);
    sat.position.set(Math.cos(a) * 0.68, Math.sin(a) * 0.34, Math.sin(a) * 0.58);
    group.add(sat);
  }

  group.add(core, outerRing, innerRing);
  const normalized = normalizeGltfToExtent(group, extent);
  return normalized;
}

/**
 * Generates a high-contrast studio equirectangular skybox texture for offline Demo `.hdr` previews
 * (renders rich reflections on chrome spheres AND works as a navigable 360° dome!).
 */
export function createDemoHdriEquirectTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  // Vertical twilight-to-studio sky gradient
  const sky = ctx.createLinearGradient(0, 0, 0, 512);
  sky.addColorStop(0.0, '#090d24');
  sky.addColorStop(0.28, '#172554');
  sky.addColorStop(0.47, '#fb923c');
  sky.addColorStop(0.51, '#fef08a');
  sky.addColorStop(0.55, '#1e293b');
  sky.addColorStop(0.75, '#0f172a');
  sky.addColorStop(1.0, '#060812');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 1024, 512);

  // Key sun / studio softbox lights
  const drawLight = (x: number, y: number, r: number, color0: string, color1: string) => {
    const g = ctx.createRadialGradient(x, y, 4, x, y, r);
    g.addColorStop(0, color0);
    g.addColorStop(1, color1);
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  };
  drawLight(240, 215, 130, 'rgba(255,250,220,0.98)', 'rgba(251,146,60,0)');
  drawLight(760, 145, 120, 'rgba(129,140,248,0.85)', 'rgba(129,140,248,0)');
  drawLight(540, 100, 95, 'rgba(56,189,248,0.72)', 'rgba(56,189,248,0)');

  // Architectural softbox strips for crisp chrome highlights
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.fillRect(110, 72, 160, 20);
  ctx.fillRect(680, 68, 190, 24);
  ctx.fillStyle = 'rgba(45, 212, 191, 0.65)';
  ctx.fillRect(400, 185, 180, 12);

  // Subtle equirectangular horizon & floor grid
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.12)';
  ctx.lineWidth = 1.5;
  for (let y = 264; y < 512; y += 32) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(1024, y);
    ctx.stroke();
  }
  for (let x = 0; x < 1024; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 256);
    ctx.lineTo(x, 512);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
