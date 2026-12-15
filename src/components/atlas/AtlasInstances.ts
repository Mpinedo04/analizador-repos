import * as THREE from 'three';
import {
  isSameGraphTopology,
  type AtlasGraphNode,
  type AtlasVisibleGraph,
} from '../../utils/codeAtlasPhysics';

function attribute(count: number, width: number) {
  return new THREE.InstancedBufferAttribute(new Float32Array(count * width), width).setUsage(
    THREE.DynamicDrawUsage
  );
}

// Keep the original Three lighting and tone mapping. Each instance carries its
// own glow and alpha so selecting a node never changes its neighbors.
function litBatch(
  geometry: THREE.BufferGeometry,
  material: THREE.MeshStandardMaterial,
  count: number,
  ring = false
) {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const light = attribute(count, 4);
  geometry.setAttribute('atlasLight', light);
  material.customProgramCacheKey = () => (ring ? 'atlas-ring' : 'atlas-solid');
  material.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'attribute vec4 atlasLight; varying vec4 vAtlasLight;\n' +
      shader.vertexShader.replace(
        '#include <color_vertex>',
        '#include <color_vertex>\nvAtlasLight = atlasLight;'
      );
    shader.fragmentShader =
      'varying vec4 vAtlasLight;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        '#include <color_fragment>\ndiffuseColor.a *= vAtlasLight.a; totalEmissiveRadiance += vAtlasLight.rgb;'
      );
    if (ring) {
      // Sweep a single unit torus through each language's angular interval.
      shader.vertexShader =
        'attribute vec2 atlasArc;\n' +
        shader.vertexShader
          .replace(
            '#include <beginnormal_vertex>',
            `
          float u = atlasArc.x + uv.x * atlasArc.y;
          vec2 radial = vec2(cos(u), sin(u));
          vec3 objectNormal = vec3(radial * cos(uv.y * 6.28318530718), normal.z);
        `
          )
          .replace(
            '#include <begin_vertex>',
            'vec3 transformed = vec3(1.24 * radial, 0.0) + objectNormal * 0.055;'
          );
    }
  };
  return { mesh, light, keys: [] as string[] };
}

function outlines(matrix: THREE.InstancedBufferAttribute, count: number) {
  const geometry = new THREE.InstancedBufferGeometry();
  const edges = new THREE.EdgesGeometry(new THREE.BoxGeometry());
  geometry.setAttribute('position', edges.getAttribute('position'));
  geometry.setAttribute('atlasMatrix', matrix);
  const tint = attribute(count, 4);
  geometry.setAttribute('atlasTint', tint);
  const material = new THREE.LineBasicMaterial({ transparent: true });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'attribute mat4 atlasMatrix; attribute vec4 atlasTint; varying vec4 vAtlasTint;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        'vec3 transformed = (atlasMatrix * vec4(position,1.0)).xyz; vAtlasTint = atlasTint;'
      );
    shader.fragmentShader =
      'varying vec4 vAtlasTint;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        '#include <color_fragment>\ndiffuseColor *= vAtlasTint;'
      );
  };
  const lines = new THREE.LineSegments(geometry, material);
  lines.frustumCulled = false;
  lines.renderOrder = 2;
  return { lines, tint };
}

function links(count: number) {
  const geometry = new THREE.BufferGeometry();
  const positions = new THREE.BufferAttribute(new Float32Array(count * 6), 3).setUsage(
    THREE.DynamicDrawUsage
  );
  const colors = new THREE.BufferAttribute(new Float32Array(count * 6), 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', positions);
  geometry.setAttribute('color', colors);
  const lines = new THREE.LineSegments(
    geometry,
    new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.42,
    })
  );
  lines.frustumCulled = false;
  return { lines, positions, colors };
}

export interface PickableRecord {
  position: THREE.Vector3;
  pickRadius: number;
}

/**
 * Pure O(N) analytical ray-sphere intersection picking (zero triangle checks on CPU).
 * Selects the closest frontmost sphere/cube bounding sphere hit along the ray.
 */
export function pickAnalyticalSphere(
  ray: THREE.Ray,
  records: ReadonlyMap<string, PickableRecord>
): string | null {
  const { origin, direction } = ray;
  const ox0 = origin.x;
  const oy0 = origin.y;
  const oz0 = origin.z;
  const dx = direction.x;
  const dy = direction.y;
  const dz = direction.z;

  let bestKey: string | null = null;
  let bestDist = Infinity;

  for (const [key, rec] of records) {
    const r = rec.pickRadius;
    if (r <= 0.001) continue;
    const vx = rec.position.x - ox0;
    const vy = rec.position.y - oy0;
    const vz = rec.position.z - oz0;
    const proj = vx * dx + vy * dy + vz * dz;
    if (proj < 0) continue;
    const d2 = vx * vx + vy * vy + vz * vz - proj * proj;
    const r2 = r * r;
    if (d2 > r2) continue;
    const hitDist = proj - Math.sqrt(r2 - d2);
    if (hitDist > 0 && hitDist < bestDist) {
      bestDist = hitDist;
      bestKey = key;
    }
  }
  return bestKey;
}

type Instance = {
  position: THREE.Vector3;
  pickRadius: number;
  batch: ReturnType<typeof litBatch>;
  index: number;
  glow: THREE.Color;
  firstRing: number;
  ringCount: number;
};

export class AtlasInstances {
  private readonly spheres;
  private readonly cubes;
  private readonly rings;
  private readonly wire;
  private readonly links;
  private readonly arcs;
  private readonly transform = new THREE.Object3D();
  private readonly objects;
  private connections: { a: THREE.Vector3; b: THREE.Vector3; color: THREE.Color; target: AtlasGraphNode }[] =
    [];
  private lastGraph: AtlasVisibleGraph | null = null;
  readonly records = new Map<string, Instance>();

  constructor(
    private readonly scene: THREE.Scene,
    readonly capacity: number,
    readonly ringCapacity: number
  ) {
    this.spheres = litBatch(
      new THREE.SphereGeometry(1, 22, 16),
      new THREE.MeshPhysicalMaterial({
        roughness: 0.2,
        metalness: 0.14,
        clearcoat: 0.88,
        clearcoatRoughness: 0.12,
        transparent: true,
      }),
      capacity
    );
    this.cubes = litBatch(
      new THREE.BoxGeometry(),
      new THREE.MeshStandardMaterial({
        roughness: 0.28,
        metalness: 0.22,
        transparent: true,
      }),
      capacity
    );
    this.rings = litBatch(
      new THREE.TorusGeometry(1.24, 0.055, 6, 44),
      new THREE.MeshStandardMaterial({
        roughness: 0.3,
        metalness: 0.15,
        transparent: true,
      }),
      ringCapacity,
      true
    );
    this.rings.mesh.renderOrder = 1;
    this.arcs = attribute(ringCapacity, 2);
    this.rings.mesh.geometry.setAttribute('atlasArc', this.arcs);
    this.wire = outlines(this.cubes.mesh.instanceMatrix, capacity);
    this.links = links(capacity);
    this.objects = [this.spheres.mesh, this.cubes.mesh, this.rings.mesh, this.wire.lines, this.links.lines];
    scene.add(...this.objects);
  }

  sync(graph: AtlasVisibleGraph) {
    const color = new THREE.Color();
    const white = new THREE.Color(0xffffff);

    // Fast in-place path when only live line counts / radii / colors changed (zero GC churn!)
    if (this.lastGraph && isSameGraphTopology(this.lastGraph, graph)) {
      let ringsNeedFullReslot = false;
      for (const node of graph.nodes) {
        const rec = this.records.get(node.key);
        if (!rec || rec.ringCount !== node.languageRing.length) {
          ringsNeedFullReslot = true;
          break;
        }
      }

      if (!ringsNeedFullReslot) {
        for (const node of graph.nodes) {
          const isBox = node.kind === 'file' || node.kind === 'cluster';
          const rec = this.records.get(node.key)!;
          rec.batch.mesh.setColorAt(rec.index, color.set(node.color));
          rec.glow.set(isBox ? node.color : node.glowColor);
          if (isBox) {
            color.lerp(white, 0.42);
            this.wire.tint.setXYZW(rec.index, color.r, color.g, color.b, 0.65);
          }
          if (rec.ringCount > 0) {
            const total = node.languageRing.reduce((sum, lang) => sum + lang.percentage, 0) || 100;
            let start = 0;
            for (let k = 0; k < node.languageRing.length; k += 1) {
              const lang = node.languageRing[k];
              const slice = (lang.percentage / total) * Math.PI * 2;
              const j = rec.firstRing + k;
              this.arcs.setXY(j, start, Math.max(0.04, slice - (node.languageRing.length > 1 ? 0.055 : 0)));
              this.rings.mesh.setColorAt(j, color.set(lang.color));
              this.rings.light.setXYZW(j, color.r * 0.42, color.g * 0.42, color.b * 0.42, 0.94);
              start += slice;
            }
          }
        }
        for (const batch of [this.spheres, this.cubes, this.rings]) {
          if (batch.mesh.instanceColor) batch.mesh.instanceColor.needsUpdate = true;
        }
        this.arcs.needsUpdate = true;
        for (let i = 0; i < this.connections.length; i += 1) {
          const edge = graph.edges[i];
          const conn = this.connections[i];
          conn.color.set(edge.color);
          conn.target = graph.nodeByKey.get(edge.targetKey)!;
        }
        this.lastGraph = graph;
        return;
      }
    }

    this.records.clear();
    for (const batch of [this.spheres, this.cubes, this.rings]) {
      batch.mesh.count = 0;
      batch.keys.length = 0;
    }
    for (const node of graph.nodes) {
      const isBox = node.kind === 'file' || node.kind === 'cluster';
      const batch = isBox ? this.cubes : this.spheres;
      const index = batch.mesh.count++;
      batch.keys.push(node.key);
      batch.mesh.setColorAt(index, color.set(node.color));
      if (isBox) {
        color.lerp(white, 0.42);
        this.wire.tint.setXYZW(index, color.r, color.g, color.b, 0.65);
      }
      this.records.set(node.key, {
        position: new THREE.Vector3(),
        pickRadius: 0,
        batch,
        index,
        glow: new THREE.Color(isBox ? node.color : node.glowColor),
        firstRing: this.rings.mesh.count,
        ringCount: node.languageRing.length,
      });
      const total = node.languageRing.reduce((sum, lang) => sum + lang.percentage, 0) || 100;
      let start = 0;
      for (const lang of node.languageRing) {
        const slice = (lang.percentage / total) * Math.PI * 2;
        const j = this.rings.mesh.count++;
        this.arcs.setXY(j, start, Math.max(0.04, slice - (node.languageRing.length > 1 ? 0.055 : 0)));
        this.rings.mesh.setColorAt(j, color.set(lang.color));
        this.rings.light.setXYZW(j, color.r * 0.42, color.g * 0.42, color.b * 0.42, 0.94);
        start += slice;
      }
    }
    for (const batch of [this.spheres, this.cubes, this.rings]) {
      if (batch.mesh.instanceColor) batch.mesh.instanceColor.needsUpdate = true;
    }
    this.arcs.needsUpdate = true;
    this.wire.lines.geometry.instanceCount = this.cubes.mesh.count;
    this.connections = graph.edges.map((edge) => ({
      a: this.records.get(edge.sourceKey)!.position,
      b: this.records.get(edge.targetKey)!.position,
      color: new THREE.Color(edge.color),
      target: graph.nodeByKey.get(edge.targetKey)!,
    }));
    this.links.lines.geometry.setDrawRange(0, this.connections.length * 2);
    this.lastGraph = graph;
  }

  update(
    rec: Instance,
    scale: number,
    spin: number,
    tilt: number,
    light: number,
    opacity: number,
    outline: number,
    showRing: boolean
  ) {
    const { batch, index, glow } = rec;
    const clampedScale = Math.max(0.00001, scale);
    rec.pickRadius =
      opacity <= 0.02 || scale <= 0.01
        ? 0
        : batch === this.cubes
          ? clampedScale * 0.78
          : clampedScale * 1.08;
    const transform = this.transform;
    transform.position.copy(rec.position);
    transform.scale.setScalar(clampedScale);
    if (batch === this.cubes) {
      transform.rotation.set(tilt, spin, 0);
      this.wire.tint.setW(index, outline);
    } else {
      transform.rotation.set(0, 0, 0);
    }
    transform.updateMatrix();
    batch.mesh.setMatrixAt(index, transform.matrix);
    batch.light.setXYZW(index, glow.r * light, glow.g * light, glow.b * light, opacity);
    if (rec.ringCount) {
      transform.rotation.set(Math.PI * 0.38, Math.PI * 0.12, spin);
      if (!showRing) transform.scale.setScalar(0.00001);
      transform.updateMatrix();
      for (let j = rec.firstRing; j < rec.firstRing + rec.ringCount; j++) {
        this.rings.mesh.setMatrixAt(j, transform.matrix);
        this.rings.light.setW(j, showRing ? 0.94 : 0);
      }
    }
  }

  flush(matches: (node: AtlasGraphNode) => boolean, hideEdges = false) {
    for (const batch of [this.spheres, this.cubes, this.rings]) {
      batch.mesh.instanceMatrix.needsUpdate = true;
      batch.light.needsUpdate = true;
    }
    this.wire.tint.needsUpdate = true;
    this.links.lines.visible = !hideEdges;
    if (hideEdges) return;
    const { positions, colors } = this.links;
    let i = 0;
    for (const { a, b, color, target } of this.connections) {
      positions.setXYZ(i, a.x, a.y, a.z);
      positions.setXYZ(i + 1, b.x, b.y, b.z);
      const power = matches(target) ? 0.85 : 0.15;
      colors.setXYZ(i, color.r * power, color.g * power, color.b * power);
      colors.setXYZ(i + 1, color.r * power, color.g * power, color.b * power);
      i += 2;
    }
    positions.needsUpdate = colors.needsUpdate = true;
  }

  pick(raycaster: THREE.Raycaster) {
    return pickAnalyticalSphere(raycaster.ray, this.records);
  }

  dispose() {
    this.scene.remove(...this.objects);
    for (const obj of this.objects) {
      obj.geometry.dispose();
      obj.material.dispose();
      if (obj instanceof THREE.InstancedMesh) obj.dispose();
    }
    this.records.clear();
    this.lastGraph = null;
  }
}
