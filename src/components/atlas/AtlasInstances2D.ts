import * as THREE from 'three';
import {
  isSameGraphTopology,
  type AtlasGraphNode,
  type AtlasVisibleGraph,
  type PhysicsBody,
} from '../../utils/codeAtlasPhysics';

function dynAttr(count: number, width: number) {
  return new THREE.InstancedBufferAttribute(new Float32Array(count * width), width).setUsage(
    THREE.DynamicDrawUsage
  );
}

/**
 * Pure O(N) 2D hit-test in world coordinates (topmost drawn node wins: spheres above files).
 * Shared by WebGL 2D and unit tests.
 */
export function hitTest2DWorld(
  graph: AtlasVisibleGraph,
  bodies: ReadonlyMap<string, PhysicsBody>,
  wx: number,
  wy: number,
  zoom: number,
  visibleKeys?: ReadonlyMap<string, unknown> | null
): AtlasGraphNode | null {
  const nodes = graph.nodes;
  let fileHit: AtlasGraphNode | null = null;

  for (let i = nodes.length - 1; i >= 0; i -= 1) {
    const node = nodes[i];
    if (node.transition?.exiting) continue;
    if (visibleKeys && !visibleKeys.has(node.key)) continue;
    const b = bodies.get(node.key);
    if (!b) continue;
    if (node.kind === 'file' || node.kind === 'cluster') {
      if (fileHit) continue;
      const half = node.radius + 4 / zoom;
      if (Math.abs(wx - b.x) <= half && Math.abs(wy - b.y) <= half) {
        fileHit = node;
      }
    } else {
      const dx = wx - b.x;
      const dy = wy - b.y;
      const hitR = node.radius * 1.18 + 3 / zoom;
      if (dx * dx + dy * dy <= hitR * hitR) {
        return node;
      }
    }
  }
  return fileHit;
}

function createBackdropMesh() {
  const geometry = new THREE.PlaneGeometry(2, 2);
  const material = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uResolution: { value: new THREE.Vector2(1, 1) },
      uCam: { value: new THREE.Vector3(0, 0, 1) }, // (cam.x, cam.y, cam.zoom)
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec2 uResolution;
      uniform vec3 uCam;
      varying vec2 vUv;

      void main() {
        // Screen pixel coords (y down to match Canvas 2D cosmic gradient)
        vec2 px = vec2(vUv.x, 1.0 - vUv.y) * uResolution;
        vec2 center = vec2(uResolution.x * 0.5, uResolution.y * 0.45);
        float maxR = max(uResolution.x, uResolution.y) * 0.78;
        float dist = clamp((length(px - center) - 20.0) / max(1.0, maxR - 20.0), 0.0, 1.0);
        vec3 col = mix(vec3(0.0706, 0.0706, 0.1333), vec3(0.0314, 0.0314, 0.0471), dist);

        // Subtle parallax dot grid matching Canvas 2D (42 world units, hidden when zoomed far out)
        float zoom = uCam.z;
        float gridStep = 42.0 * zoom;
        if (gridStep >= 14.0) {
          vec2 worldPx = (px - uResolution * 0.5) / zoom + uCam.xy;
          vec2 cell = fract(worldPx / 42.0) * gridStep;
          float d = min(cell.x, gridStep - cell.x);
          float e = min(cell.y, gridStep - cell.y);
          float dotMask = smoothstep(1.35, 0.35, max(d, e));
          col = mix(col, vec3(0.5804, 0.6392, 0.7216), dotMask * 0.12);
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 0;
  return { mesh, material };
}

function createFilesBatch(capacity: number) {
  const geometry = new THREE.PlaneGeometry(2, 2);
  const aPos = dynAttr(capacity, 4); // (x, -y, halfSize, alpha)
  const aColor = dynAttr(capacity, 4); // (r, g, b, flags: bit0=binary, bit1=highlight, bit2=hot)
  geometry.setAttribute('aPos', aPos);
  geometry.setAttribute('aColor', aColor);

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uZoom: { value: 1 },
      uDpr: { value: 1 },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute vec4 aPos;
      attribute vec4 aColor;
      varying vec2 vLocal;
      varying vec4 vColor;
      varying float vHalf;
      varying float vAlpha;

      void main() {
        float halfSize = aPos.z;
        vHalf = halfSize;
        vAlpha = aPos.w;
        vColor = aColor;
        // Pad quad slightly (1.45x) so hover/hot glow never clips
        float pad = 1.45;
        vLocal = position.xy * pad;
        vec2 world = aPos.xy + vLocal * halfSize;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uZoom;
      uniform float uDpr;
      uniform float uTime;
      varying vec2 vLocal;
      varying vec4 vColor;
      varying float vHalf;
      varying float vAlpha;

      float sdRoundBox(vec2 p, vec2 b, float r) {
        vec2 q = abs(p) - b + vec2(r);
        return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
      }

      void main() {
        if (vAlpha <= 0.005 || vHalf <= 0.05) discard;
        float flags = vColor.a;
        float isBinary = step(0.5, mod(flags, 2.0));
        float isHi = step(0.5, mod(floor(flags * 0.5), 2.0));
        float isHot = step(0.5, floor(flags * 0.25));

        float cornerPx = clamp(vHalf * 0.32, 2.5, 6.0);
        float cornerNorm = min(0.5, cornerPx / max(1.0, vHalf));
        float d = sdRoundBox(vLocal, vec2(1.0), cornerNorm);
        float cssPx = max(0.001, 1.0 / max(0.05, vHalf * uZoom));
        float aaPx = cssPx / max(1.0, uDpr);

        // Optional soft outer glow for hovered/selected/hot squares (GPU thermal heartbeat on hot!)
        float glowAlpha = 0.0;
        if (isHi > 0.5 || isHot > 0.5) {
          float pulse = isHot > 0.5 && uTime > 0.0 ? (0.82 + 0.36 * (0.5 + 0.5 * sin(uTime * 3.1))) : 1.0;
          glowAlpha = exp(-max(0.0, d) * 4.8) * (isHi > 0.5 ? 0.44 : 0.36 * pulse);
        }

        // Crisp rounded square fill with diagonal gradient (node.color -> #181822)
        float fillMask = 1.0 - smoothstep(-aaPx, aaPx, d);
        float gradT = clamp((vLocal.x - vLocal.y) * 0.5 + 0.5, 0.0, 1.0);
        vec3 darkEnd = vec3(0.0941, 0.0941, 0.1333);
        vec3 fillCol = mix(vColor.rgb, darkEnd, gradT);

        // Diagonal subtle hatch on binary files
        if (isBinary > 0.5 && fillMask > 0.01) {
          float diag = abs(vLocal.x - vLocal.y);
          float hatch = 1.0 - smoothstep(cssPx * 0.5, cssPx * 1.25, diag);
          fillCol = mix(fillCol, vec3(1.0), hatch * 0.24);
        }

        // Crisp border stroke (consistent thickness across 1x & 2x DPR)
        float strokeW = (isHi > 0.5 ? 2.0 : 1.1) * cssPx;
        float borderMask = 1.0 - smoothstep(0.0, aaPx, abs(d + strokeW * 0.5) - strokeW * 0.5);
        vec3 borderCol = isHi > 0.5 ? vec3(1.0) : vColor.rgb;
        float borderAlpha = isHi > 0.5 ? 1.0 : 0.86;

        vec3 col = vColor.rgb;
        float outA = glowAlpha;

        if (fillMask > 0.001) {
          col = mix(col, fillCol, fillMask);
          outA = max(outA, fillMask);
        }
        if (borderMask > 0.001) {
          col = mix(col, borderCol, borderMask * borderAlpha);
          outA = max(outA, borderMask * borderAlpha);
        }

        outA *= vAlpha;
        if (outA <= 0.004) discard;
        gl_FragColor = vec4(col, outA);
      }
    `,
  });

  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  mesh.count = 0;
  return { mesh, material, aPos, aColor };
}

function createRingsBatch(capacity: number) {
  const geometry = new THREE.PlaneGeometry(2, 2);
  const aPos = dynAttr(capacity, 4); // (x, -y, ringOuterR, alpha)
  const aArc = dynAttr(capacity, 4); // (startAngle, sweepAngle, innerRatio, outerRatio)
  const aColor = dynAttr(capacity, 3); // (r, g, b)
  geometry.setAttribute('aPos', aPos);
  geometry.setAttribute('aArc', aArc);
  geometry.setAttribute('aColor', aColor);

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uZoomDpr: { value: 1 },
    },
    vertexShader: /* glsl */ `
      attribute vec4 aPos;
      attribute vec4 aArc;
      attribute vec3 aColor;
      varying vec2 vLocal;
      varying vec4 vArc;
      varying vec3 vColor;
      varying float vOuterR;
      varying float vAlpha;

      void main() {
        vOuterR = aPos.z;
        vAlpha = aPos.w;
        vArc = aArc;
        vColor = aColor;
        vLocal = position.xy * 1.08;
        vec2 world = aPos.xy + vLocal * vOuterR;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uZoomDpr;
      varying vec2 vLocal;
      varying vec4 vArc;
      varying vec3 vColor;
      varying float vOuterR;
      varying float vAlpha;

      const float TWO_PI = 6.28318530718;

      void main() {
        if (vAlpha <= 0.005 || vOuterR <= 0.5) discard;
        float dist = length(vLocal);
        float pxNorm = max(0.002, 1.15 / max(0.5, vOuterR * uZoomDpr));

        float rInner = vArc.z;
        float rOuter = vArc.w;
        float radialMask =
          smoothstep(rInner - pxNorm, rInner + pxNorm, dist) *
          (1.0 - smoothstep(rOuter - pxNorm, rOuter + pxNorm, dist));
        if (radialMask <= 0.004) discard;

        // Clockwise angle from 12 o'clock (0 at top, increasing clockwise)
        float cwAngle = mod(atan(vLocal.x, vLocal.y) + TWO_PI, TWO_PI);
        float rel = mod(cwAngle - vArc.x + TWO_PI, TWO_PI);
        float sweep = vArc.y;
        float angPx = pxNorm / max(0.25, dist);

        float angMask = 1.0;
        if (sweep < TWO_PI - 0.005) {
          float fromStart = smoothstep(0.0, angPx, rel);
          float fromEnd = 1.0 - smoothstep(sweep - angPx, sweep, rel);
          angMask = fromStart * fromEnd;
        }

        float a = radialMask * angMask * vAlpha;
        if (a <= 0.004) discard;
        gl_FragColor = vec4(vColor, a);
      }
    `,
  });

  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  mesh.count = 0;
  return { mesh, material, aPos, aArc, aColor };
}

function createSpheresBatch(capacity: number) {
  const geometry = new THREE.PlaneGeometry(2, 2);
  const aPos = dynAttr(capacity, 4); // (x, -y, radius, alpha)
  const aColor = dynAttr(capacity, 4); // (r, g, b, flags: bit0=hi, bit1=hot, bit2=pinned, bit3=expandable, bit4=expanded, bit5=hasRing)
  const aGlow = dynAttr(capacity, 3); // (gr, gg, gb)
  geometry.setAttribute('aPos', aPos);
  geometry.setAttribute('aColor', aColor);
  geometry.setAttribute('aGlow', aGlow);

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uZoom: { value: 1 },
      uDpr: { value: 1 },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute vec4 aPos;
      attribute vec4 aColor;
      attribute vec3 aGlow;
      varying vec2 vLocal;
      varying vec4 vColor;
      varying vec3 vGlow;
      varying float vRadius;
      varying float vAlpha;

      void main() {
        vRadius = aPos.z;
        vAlpha = aPos.w;
        vColor = aColor;
        vGlow = aGlow;
        // Quad extends to 1.85 * radius to hold ambient aura + dashed pinned halo + badge
        vLocal = position.xy * 1.85;
        vec2 world = aPos.xy + vLocal * vRadius;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uZoom;
      uniform float uDpr;
      uniform float uTime;
      varying vec2 vLocal;
      varying vec4 vColor;
      varying vec3 vGlow;
      varying float vRadius;
      varying float vAlpha;

      void main() {
        if (vAlpha <= 0.005 || vRadius <= 0.05) discard;
        float flags = vColor.a;
        float isHi = step(0.5, mod(flags, 2.0));
        float isHot = step(0.5, mod(floor(flags * 0.5), 2.0));
        float isPinned = step(0.5, mod(floor(flags * 0.25), 2.0));
        float isExpandable = step(0.5, mod(floor(flags * 0.125), 2.0));
        float isExpanded = step(0.5, mod(floor(flags * 0.0625), 2.0));
        float hasRing = step(0.5, floor(flags * 0.03125));

        float screenR = vRadius * uZoom;
        float cssPx = max(0.002, 1.0 / max(0.5, screenR));
        float aaPx = cssPx / max(1.0, uDpr);
        float dist = length(vLocal);

        // 1. Ambient outer aura (0.6..1.75 * radius) with gentle GPU heartbeat on hot folders
        float auraT = clamp((dist - 0.6) / 1.15, 0.0, 1.0);
        float heatPulse = isHot > 0.5 && uTime > 0.0 ? (0.82 + 0.36 * (0.5 + 0.5 * sin(uTime * 3.1))) : 1.0;
        float auraStrength = isHot > 0.5 ? 0.44 * heatPulse : (isHi > 0.5 ? 0.32 : 0.16);
        float auraA = (1.0 - auraT) * (1.0 - auraT) * auraStrength;
        vec3 col = vGlow;
        float outA = auraA;

        // 2. Dashed anchor halo when pinned by user drag
        if (isPinned > 0.5) {
          float pinR = 1.0 + (hasRing > 0.5 ? 11.0 : 5.0) / max(8.0, vRadius);
          float pinStroke = 1.25 * cssPx;
          float pinBand = 1.0 - smoothstep(0.0, aaPx, abs(dist - pinR) - pinStroke * 0.5);
          if (pinBand > 0.005) {
            float ang = atan(vLocal.y, vLocal.x) + 3.14159265;
            float dash = step(0.5, fract(ang * (pinR * vRadius / 8.0)));
            float pa = pinBand * dash * 0.5;
            col = mix(col, vec3(1.0), pa);
            outA = max(outA, pa);
          }
        }

        // 3. Glossy radial sphere body (matching Canvas 2D gradient stops)
        float bodyMask = 1.0 - smoothstep(1.0 - aaPx, 1.0 + aaPx, dist);
        if (bodyMask > 0.002) {
          vec2 lightOff = vec2(-0.34, 0.36);
          float hl = clamp((length(vLocal - lightOff) - 0.08) / 1.24, 0.0, 1.0);
          vec3 bodyCol;
          if (hl < 0.24) {
            bodyCol = mix(vec3(1.0), vColor.rgb, hl / 0.24);
          } else if (hl < 0.84) {
            bodyCol = mix(vColor.rgb, vGlow, (hl - 0.24) / 0.60);
          } else {
            bodyCol = mix(vGlow, vec3(0.0706, 0.0706, 0.1098), (hl - 0.84) / 0.16);
          }

          float rimW = (isHi > 0.5 ? 2.4 : 1.15) * cssPx;
          float rimMask = 1.0 - smoothstep(0.0, aaPx, abs(dist - 1.0 + rimW * 0.35) - rimW * 0.5);
          float rimAlpha = isHi > 0.5 ? 0.98 : 0.28;
          bodyCol = mix(bodyCol, vec3(1.0), rimMask * rimAlpha);

          col = mix(col, bodyCol, bodyMask);
          outA = max(outA, bodyMask);
        }

        // 4. Crisp top-right (+ / -) badge when sphere is large enough on screen (>= 10px CSS)
        if (isExpandable > 0.5 && screenR >= 10.0) {
          vec2 badgeCenter = vec2(0.72, 0.72);
          float br = clamp(vRadius * 0.24, 6.0, 8.5) / max(1.0, vRadius);
          vec2 bp = vLocal - badgeCenter;
          float bd = length(bp);
          float badgeMask = 1.0 - smoothstep(br - aaPx, br + aaPx, bd);
          if (badgeMask > 0.005) {
            vec3 bCol = vec3(0.047, 0.047, 0.078);
            float bRim = 1.0 - smoothstep(0.0, aaPx, abs(bd - br + cssPx * 0.5) - cssPx * 0.6);
            bCol = mix(bCol, vColor.rgb, bRim);

            // Draw crisp "-" bar (and "|" bar when collapsed for "+")
            float armLen = br * 0.48;
            float armThick = max(cssPx * 0.7, br * 0.14);
            float hBar =
              (1.0 - smoothstep(armThick - aaPx * 0.5, armThick + aaPx * 0.5, abs(bp.y))) *
              (1.0 - smoothstep(armLen - aaPx * 0.5, armLen + aaPx * 0.5, abs(bp.x)));
            float vBar = 0.0;
            if (isExpanded < 0.5) {
              vBar =
                (1.0 - smoothstep(armThick - aaPx * 0.5, armThick + aaPx * 0.5, abs(bp.x))) *
                (1.0 - smoothstep(armLen - aaPx * 0.5, armLen + aaPx * 0.5, abs(bp.y)));
            }
            float glyph = max(hBar, vBar);
            bCol = mix(bCol, vec3(0.957, 0.957, 0.961), glyph);

            col = mix(col, bCol, badgeMask);
            outA = max(outA, badgeMask);
          }
        }

        outA *= vAlpha;
        if (outA <= 0.004) discard;
        gl_FragColor = vec4(col, outA);
      }
    `,
  });

  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  mesh.count = 0;
  return { mesh, material, aPos, aColor, aGlow };
}

function createEdgesBatch(capacity: number) {
  const geometry = new THREE.BufferGeometry();
  const positions = new THREE.BufferAttribute(new Float32Array(capacity * 6), 3).setUsage(
    THREE.DynamicDrawUsage
  );
  const colors = new THREE.BufferAttribute(new Float32Array(capacity * 8), 4).setUsage(
    THREE.DynamicDrawUsage
  );
  geometry.setAttribute('position', positions);
  geometry.setAttribute('color', colors);

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    vertexShader: /* glsl */ `
      attribute vec4 color;
      varying vec4 vColor;
      void main() {
        vColor = color;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec4 vColor;
      void main() {
        if (vColor.a <= 0.005) discard;
        gl_FragColor = vColor;
      }
    `,
  });

  const lines = new THREE.LineSegments(geometry, material);
  lines.frustumCulled = false;
  lines.renderOrder = 1;
  return { lines, positions, colors };
}

export interface Instance2DRecord {
  key: string;
  isBox: boolean;
  index: number;
  color: THREE.Color;
  glow: THREE.Color;
  firstRing: number;
  ringCount: number;
  x: number;
  y: number;
}

interface Connection2D {
  src: Instance2DRecord;
  dst: Instance2DRecord;
  sourceKey: string;
  targetKey: string;
  color: THREE.Color;
  target: AtlasGraphNode;
}

export class AtlasInstances2D {
  private readonly backdrop;
  private readonly files;
  private readonly rings;
  private readonly spheres;
  private readonly edges;
  private readonly objects: THREE.Object3D[];
  private connections: Connection2D[] = [];
  private lastGraph: AtlasVisibleGraph | null = null;
  readonly records = new Map<string, Instance2DRecord>();

  constructor(
    private readonly scene: THREE.Scene,
    readonly capacity: number,
    readonly ringCapacity: number,
    readonly edgeCapacity: number
  ) {
    this.backdrop = createBackdropMesh();
    this.edges = createEdgesBatch(edgeCapacity);
    this.files = createFilesBatch(capacity);
    this.rings = createRingsBatch(ringCapacity);
    this.spheres = createSpheresBatch(capacity);
    this.objects = [
      this.backdrop.mesh,
      this.edges.lines,
      this.files.mesh,
      this.rings.mesh,
      this.spheres.mesh,
    ];
    scene.add(...this.objects);
  }

  private writeRingsForNode(node: AtlasGraphNode, firstRing: number, tmpColor: THREE.Color) {
    const total = node.languageRing.reduce((sum, l) => sum + l.percentage, 0) || 100;
    const gap = node.languageRing.length > 1 ? 0.055 : 0;
    let start = 0;
    for (let k = 0; k < node.languageRing.length; k += 1) {
      const lang = node.languageRing[k];
      const slice = (lang.percentage / total) * (Math.PI * 2);
      const sweep = Math.max(0.03, slice - gap);
      const j = firstRing + k;
      this.rings.aArc.setXY(j, start, sweep);
      tmpColor.set(lang.color);
      this.rings.aColor.setXYZ(j, tmpColor.r, tmpColor.g, tmpColor.b);
      start += slice;
    }
  }

  sync(graph: AtlasVisibleGraph) {
    const tmpColor = new THREE.Color();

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
          const rec = this.records.get(node.key)!;
          rec.color.set(node.color);
          rec.glow.set(rec.isBox ? node.color : node.glowColor);
          if (rec.ringCount > 0) {
            this.writeRingsForNode(node, rec.firstRing, tmpColor);
          }
        }
        for (let i = 0; i < this.connections.length; i += 1) {
          const edge = graph.edges[i];
          const conn = this.connections[i];
          conn.color.set(edge.color);
          conn.target = graph.nodeByKey.get(edge.targetKey)!;
        }
        this.rings.aArc.needsUpdate = true;
        this.rings.aColor.needsUpdate = true;
        this.lastGraph = graph;
        return;
      }
    }

    // Full topology sync
    this.records.clear();
    this.files.mesh.count = 0;
    this.spheres.mesh.count = 0;
    this.rings.mesh.count = 0;

    for (const node of graph.nodes) {
      const isBox = node.kind === 'file' || node.kind === 'cluster';
      const index = isBox ? this.files.mesh.count++ : this.spheres.mesh.count++;
      const firstRing = this.rings.mesh.count;
      const ringCount = isBox ? 0 : node.languageRing.length;

      this.records.set(node.key, {
        key: node.key,
        isBox,
        index,
        color: new THREE.Color(node.color),
        glow: new THREE.Color(isBox ? node.color : node.glowColor),
        firstRing,
        ringCount,
        x: 0,
        y: 0,
      });

      if (ringCount > 0) {
        this.rings.mesh.count += ringCount;
        this.writeRingsForNode(node, firstRing, tmpColor);
      }
    }

    this.rings.aArc.needsUpdate = true;
    this.rings.aColor.needsUpdate = true;

    this.connections = [];
    for (const edge of graph.edges) {
      const src = this.records.get(edge.sourceKey);
      const dst = this.records.get(edge.targetKey);
      const target = graph.nodeByKey.get(edge.targetKey);
      if (!src || !dst || !target) continue;
      this.connections.push({
        src,
        dst,
        sourceKey: edge.sourceKey,
        targetKey: edge.targetKey,
        color: new THREE.Color(edge.color),
        target,
      });
    }
    this.edges.lines.geometry.setDrawRange(0, this.connections.length * 2);
    this.lastGraph = graph;
  }

  updateBackdrop(
    width: number,
    height: number,
    camX: number,
    camY: number,
    zoom: number,
    dpr: number,
    timeSec = 0
  ) {
    this.backdrop.material.uniforms.uResolution.value.set(width, height);
    this.backdrop.material.uniforms.uCam.value.set(camX, camY, zoom);
    this.files.material.uniforms.uZoom.value = zoom;
    this.files.material.uniforms.uDpr.value = dpr;
    this.files.material.uniforms.uTime.value = timeSec;
    this.rings.material.uniforms.uZoomDpr.value = zoom * dpr;
    this.spheres.material.uniforms.uZoom.value = zoom;
    this.spheres.material.uniforms.uDpr.value = dpr;
    this.spheres.material.uniforms.uTime.value = timeSec;
  }

  updateNode(
    rec: Instance2DRecord,
    node: AtlasGraphNode,
    x: number,
    y: number,
    radius: number,
    alpha: number,
    isHovered: boolean,
    isSelected: boolean,
    pinned: boolean,
    zoom: number
  ) {
    rec.x = x;
    rec.y = y;
    const glY = -y;
    const isHi = isHovered || isSelected;
    const isHot = (node.touches ?? 0) >= 3;

    if (rec.isBox) {
      const half = radius * (isHovered ? 1.18 : isSelected ? 1.1 : 1);
      const flags =
        (node.fileEntry?.binary ? 1 : 0) + (isHi ? 2 : 0) + (isHot ? 4 : 0);
      this.files.aPos.setXYZW(rec.index, x, glY, half, alpha);
      this.files.aColor.setXYZW(rec.index, rec.color.r, rec.color.g, rec.color.b, flags);
    } else {
      const r = radius * (isHovered ? 1.07 : isSelected ? 1.04 : 1);
      const flags =
        (isHi ? 1 : 0) +
        (isHot ? 2 : 0) +
        (pinned ? 4 : 0) +
        (node.expandable ? 8 : 0) +
        (node.expanded ? 16 : 0) +
        (rec.ringCount > 0 ? 32 : 0);
      this.spheres.aPos.setXYZW(rec.index, x, glY, r, alpha);
      this.spheres.aColor.setXYZW(rec.index, rec.color.r, rec.color.g, rec.color.b, flags);
      this.spheres.aGlow.setXYZ(rec.index, rec.glow.r, rec.glow.g, rec.glow.b);

      if (rec.ringCount > 0) {
        const showRing = r * zoom >= 4.0 || isHi;
        const ringR = r + Math.max(3.5, Math.min(6.5, r * 0.14));
        const ringW = Math.max(2.6, Math.min(4.8, r * 0.11));
        const outerR = ringR + ringW * 0.5;
        const innerRatio = Math.max(0.1, (ringR - ringW * 0.5) / outerR);
        const ringAlpha = showRing ? alpha : 0;
        for (let j = rec.firstRing; j < rec.firstRing + rec.ringCount; j += 1) {
          this.rings.aPos.setXYZW(j, x, glY, outerR, ringAlpha);
          this.rings.aArc.setZ(j, innerRatio);
          this.rings.aArc.setW(j, 1.0);
        }
      }
    }
  }

  flush(
    focusPathSet: ReadonlySet<string>,
    hasFilter: boolean,
    matches: (node: AtlasGraphNode) => boolean,
    hideEdges = false
  ) {
    this.files.aPos.needsUpdate = true;
    this.files.aColor.needsUpdate = true;
    this.spheres.aPos.needsUpdate = true;
    this.spheres.aColor.needsUpdate = true;
    this.spheres.aGlow.needsUpdate = true;
    this.rings.aPos.needsUpdate = true;
    this.rings.aArc.needsUpdate = true;

    this.edges.lines.visible = !hideEdges;
    if (hideEdges) return;

    const { positions, colors } = this.edges;
    let vi = 0;
    for (let e = 0; e < this.connections.length; e += 1) {
      const c = this.connections[e];
      positions.setXYZ(vi, c.src.x, -c.src.y, 0);
      positions.setXYZ(vi + 1, c.dst.x, -c.dst.y, 0);

      const isHi = focusPathSet.has(c.targetKey) && focusPathSet.has(c.sourceKey);
      let r = c.color.r;
      let g = c.color.g;
      let b = c.color.b;
      let a = 0.28;
      if (isHi) {
        a = 0.85;
      } else if (hasFilter && !matches(c.target)) {
        r = 0.58;
        g = 0.64;
        b = 0.72;
        a = 0.06;
      }
      colors.setXYZW(vi, r, g, b, a);
      colors.setXYZW(vi + 1, r, g, b, a);
      vi += 2;
    }
    positions.needsUpdate = true;
    colors.needsUpdate = true;
  }

  dispose() {
    this.scene.remove(...this.objects);
    for (const obj of this.objects) {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      }
      if (obj instanceof THREE.InstancedMesh) obj.dispose();
    }
    this.records.clear();
    this.connections = [];
    this.lastGraph = null;
  }
}
