import { AlertTriangle, Focus, Maximize2, Minimize2, Minus, Plus } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { AtlasRepoModel, AtlasSizeMetric } from '../../types/github';
import { formatBytes } from '../../utils/codeAtlas';
import type { AtlasGraphNode, AtlasVisibleGraph, PhysicsBody } from '../../utils/codeAtlasPhysics';
import {
  countPinnedBodies,
  displayRadius,
  stepAtlasPhysics,
  syncPhysicsBodies,
  translateSubtree,
  unpinAllBodies,
} from '../../utils/codeAtlasPhysics';
import { formatCompactNumber } from '../../utils/format';
import { usePanelVisible } from '../ModePanel';
import { AtlasHoverHud } from './AtlasHoverHud';

interface CodeAtlas3DCanvasProps {
  graph: AtlasVisibleGraph;
  reposByFullName: Map<string, AtlasRepoModel>;
  metric: AtlasSizeMetric;
  selectedKey: string | null;
  languageFilter: string | null;
  searchQuery: string;
  showLabels: boolean;
  autoRotate: boolean;
  focusRequest: { key: string; seq: number } | null;
  fitSignal: number;
  unpinSignal: number;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onPinnedCountChange: (count: number) => void;
  onNodeClick: (node: AtlasGraphNode) => void;
  onFallbackTo2D: () => void;
}

interface NodeMeshRecord {
  group: THREE.Group;
  primaryMesh: THREE.Mesh;
  edgeLines?: THREE.LineSegments;
  ringGroup?: THREE.Group;
  ringSignature: string;
  kind: AtlasGraphNode['kind'];
  colorHex: string;
}

function nodeMatchesFilters(
  node: AtlasGraphNode,
  languageFilter: string | null,
  searchQuery: string
): boolean {
  const q = searchQuery.trim().toLowerCase();
  const matchesSearch =
    !q ||
    node.name.toLowerCase().includes(q) ||
    node.path.toLowerCase().includes(q) ||
    node.repoFullName.toLowerCase().includes(q);

  if (!matchesSearch) return false;
  if (!languageFilter) return true;

  if (node.kind === 'file' && node.fileEntry) {
    return node.fileEntry.language === languageFilter;
  }
  if ((node.kind === 'repo' || node.kind === 'dir') && node.dirAgg) {
    return Boolean(node.dirAgg.languages[languageFilter]?.files);
  }
  return false;
}

function shortNodeMetric(node: AtlasGraphNode, metric: AtlasSizeMetric): string {
  if (node.touches !== undefined) {
    return node.touches === 0 && node.partialHeat ? 'Sin datos' : `${node.touches}${node.partialHeat ? '+' : ''} ${node.touches === 1 && !node.partialHeat ? 'commit' : 'commits'}`;
  }
  if (metric === 'bytes') {
    const b = node.dirAgg?.size ?? node.fileEntry?.size ?? 0;
    return formatBytes(b);
  }
  if (node.kind === 'file' && node.fileEntry) {
    if (node.fileEntry.binary) return 'bin';
    if (node.fileEntry.symlink) return 'link';
    if (!node.fileEntry.done) return '…';
  }
  const suffix = node.dirAgg && node.dirAgg.pending > 0 ? '+' : '';
  return `${formatCompactNumber(node.metricValue)}${suffix}`;
}

function buildLanguageRingGroup(node: AtlasGraphNode): THREE.Group {
  const ringGroup = new THREE.Group();
  const langs = node.languageRing;
  if (langs.length === 0) return ringGroup;

  const totalPct = langs.reduce((sum, l) => sum + l.percentage, 0) || 100;
  const gap = langs.length > 1 ? 0.055 : 0;
  const ringRadius = 1.24; // relative to unit sphere scaled by node.radius
  const tubeRadius = 0.055;

  let startAngle = 0;
  for (const lang of langs) {
    const slice = (lang.percentage / totalPct) * Math.PI * 2;
    const arc = Math.max(0.04, slice - gap);
    const geom = new THREE.TorusGeometry(ringRadius, tubeRadius, 8, Math.max(6, Math.round(arc * 10)), arc);
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(lang.color),
      emissive: new THREE.Color(lang.color),
      emissiveIntensity: 0.42,
      roughness: 0.3,
      metalness: 0.15,
      transparent: true,
      opacity: 0.94,
    });
    const seg = new THREE.Mesh(geom, mat);
    seg.rotation.z = startAngle;
    ringGroup.add(seg);
    startAngle += slice;
  }

  // Tilt planetary ring slightly so it reads beautifully in 3D space
  ringGroup.rotation.x = Math.PI * 0.38;
  ringGroup.rotation.y = Math.PI * 0.12;
  return ringGroup;
}

function disposeRingGroup(group: THREE.Group): void {
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
      else obj.material.dispose();
    }
  });
}

export default function CodeAtlas3DCanvas({
  graph,
  reposByFullName,
  metric,
  selectedKey,
  languageFilter,
  searchQuery,
  showLabels,
  autoRotate,
  focusRequest,
  fitSignal,
  unpinSignal,
  isFullscreen,
  onToggleFullscreen,
  onPinnedCountChange,
  onNodeClick,
  onFallbackTo2D,
}: CodeAtlas3DCanvasProps) {
  const panelVisible = usePanelVisible();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const labelOverlayRef = useRef<HTMLDivElement | null>(null);

  const bodiesRef = useRef<Map<string, PhysicsBody>>(new Map());
  const graphRef = useRef<AtlasVisibleGraph>(graph);
  const meshesRef = useRef<Map<string, NodeMeshRecord>>(new Map());
  const labelPoolRef = useRef<HTMLDivElement[]>([]);

  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sharedGeomsRef = useRef<{
    sphere: THREE.SphereGeometry;
    cube: THREE.BoxGeometry;
    cubeEdges: THREE.EdgesGeometry;
  } | null>(null);
  const edgeLinesRef = useRef<THREE.LineSegments | null>(null);

  const flyTargetRef = useRef<{
    active: boolean;
    camPos: THREE.Vector3;
    lookAt: THREE.Vector3;
  }>({
    active: false,
    camPos: new THREE.Vector3(),
    lookAt: new THREE.Vector3(),
  });

  const hoveredKeyRef = useRef<string | null>(null);
  const draggingNodeKeyRef = useRef<string | null>(null);
  const [hoveredNode, setHoveredNode] = useState<AtlasGraphNode | null>(null);
  const [hudRight, setHudRight] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);

  const propsRef = useRef({
    metric,
    selectedKey,
    languageFilter,
    searchQuery,
    showLabels,
    autoRotate,
    onNodeClick,
    onPinnedCountChange,
  });
  propsRef.current = {
    metric,
    selectedKey,
    languageFilter,
    searchQuery,
    showLabels,
    autoRotate,
    onNodeClick,
    onPinnedCountChange,
  };

  // Sync physics & Three.js scene meshes whenever graph changes
  const syncSceneMeshes = useCallback((currentGraph: AtlasVisibleGraph) => {
    const scene = sceneRef.current;
    const shared = sharedGeomsRef.current;
    if (!scene || !shared) return;

    const map = meshesRef.current;
    const activeKeys = new Set(currentGraph.nodes.map((n) => n.key));

    // Remove meshes for collapsed / hidden nodes and dispose materials
    for (const [key, rec] of map.entries()) {
      if (!activeKeys.has(key)) {
        scene.remove(rec.group);
        if (Array.isArray(rec.primaryMesh.material)) {
          rec.primaryMesh.material.forEach((m) => m.dispose());
        } else {
          rec.primaryMesh.material.dispose();
        }
        if (rec.edgeLines) {
          if (Array.isArray(rec.edgeLines.material)) {
            rec.edgeLines.material.forEach((m) => m.dispose());
          } else {
            rec.edgeLines.material.dispose();
          }
        }
        if (rec.ringGroup) {
          disposeRingGroup(rec.ringGroup);
        }
        map.delete(key);
      }
    }

    // Create or update active node meshes
    for (const node of currentGraph.nodes) {
      let rec = map.get(node.key);
      const ringSig = node.languageRing.map((l) => `${l.language}:${l.percentage.toFixed(1)}`).join('|');

      if (!rec) {
        const group = new THREE.Group();
        group.userData = { nodeKey: node.key };

        if (node.kind === 'file' || node.kind === 'cluster') {
          // ---- 3D LIT CUBE for files (colored strictly by programming language) ----
          const mat = new THREE.MeshStandardMaterial({
            color: new THREE.Color(node.color),
            emissive: new THREE.Color(node.color),
            emissiveIntensity: 0.24,
            roughness: 0.28,
            metalness: 0.22,
            transparent: true,
            opacity: 0.96,
          });
          const mesh = new THREE.Mesh(shared.cube, mat);
          mesh.userData = { nodeKey: node.key };

          const edgeMat = new THREE.LineBasicMaterial({
            color: new THREE.Color(node.color).lerp(new THREE.Color('#ffffff'), 0.42),
            transparent: true,
            opacity: 0.65,
          });
          const edgeLines = new THREE.LineSegments(shared.cubeEdges, edgeMat);
          mesh.add(edgeLines);
          group.add(mesh);

          rec = {
            group,
            primaryMesh: mesh,
            edgeLines,
            ringSignature: '',
            kind: node.kind,
            colorHex: node.color,
          };
        } else {
          // ---- 3D PHYSICAL GLOSSY SPHERE for repos & folders (colored by depth level) ----
          const mat = new THREE.MeshPhysicalMaterial({
            color: new THREE.Color(node.color),
            emissive: new THREE.Color(node.glowColor),
            emissiveIntensity: node.kind === 'repo' ? 0.26 : 0.2,
            roughness: 0.2,
            metalness: 0.14,
            clearcoat: 0.88,
            clearcoatRoughness: 0.12,
            transparent: true,
            opacity: 0.96,
          });
          const mesh = new THREE.Mesh(shared.sphere, mat);
          mesh.userData = { nodeKey: node.key };
          group.add(mesh);

          const ringGroup = buildLanguageRingGroup(node);
          group.add(ringGroup);

          rec = {
            group,
            primaryMesh: mesh,
            ringGroup,
            ringSignature: ringSig,
            kind: node.kind,
            colorHex: node.color,
          };
        }

        scene.add(group);
        map.set(node.key, rec);
      } else if (
        (node.kind === 'repo' || node.kind === 'dir') &&
        rec.ringSignature !== ringSig
      ) {
        // Refresh planetary language ring cleanly whenever exact line counts update % breakdown!
        if (rec.ringGroup) {
          rec.group.remove(rec.ringGroup);
          disposeRingGroup(rec.ringGroup);
        }
        const nextRing = buildLanguageRingGroup(node);
        rec.group.add(nextRing);
        rec.ringGroup = nextRing;
        rec.ringSignature = ringSig;
      }

      if (rec.colorHex !== node.color) {
        const mat = rec.primaryMesh.material as THREE.MeshStandardMaterial;
        mat.color.set(node.color);
        mat.emissive.set(node.glowColor);
        if (rec.edgeLines) {
          (rec.edgeLines.material as THREE.LineBasicMaterial).color.set(node.color).lerp(new THREE.Color('#ffffff'), 0.42);
        }
        rec.colorHex = node.color;
      }
      // Apply exact scale matching global LOC radius
      const s = node.kind === 'file' || node.kind === 'cluster' ? node.radius * 1.85 : node.radius;
      rec.group.scale.set(s, s, s);
    }
  }, []);

  // Fit 3D camera cleanly around all active bodies (snaps instantly on mount, smooth fly on demand)
  const fitCamera3D = useCallback((immediate = false) => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    const nodes = graphRef.current.nodes;
    const bodies = bodiesRef.current;
    if (!cam || !ctrl || nodes.length === 0) return;

    const box = new THREE.Box3();
    for (const node of nodes) {
      const b = bodies.get(node.key);
      if (!b) continue;
      const pad = node.radius + 42;
      box.expandByPoint(new THREE.Vector3(b.x - pad, b.y - pad, b.z - pad));
      box.expandByPoint(new THREE.Vector3(b.x + pad, b.y + pad, b.z + pad));
    }
    if (box.isEmpty()) return;

    const center = box.getCenter(new THREE.Vector3());
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const vFov = (cam.fov * Math.PI) / 180;
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * Math.max(0.5, cam.aspect));
    const minFov = Math.min(vFov, hFov);
    const dist = Math.max(280, Math.min(2400, (sphere.radius / Math.sin(minFov / 2)) * 1.24));
    const camPos = new THREE.Vector3(
      center.x + dist * 0.24,
      center.y + dist * 0.2,
      center.z + dist
    );

    if (immediate) {
      flyTargetRef.current.active = false;
      cam.position.copy(camPos);
      ctrl.target.copy(center);
      ctrl.update();
    } else {
      flyTargetRef.current = {
        active: true,
        lookAt: center,
        camPos,
      };
    }
  }, []);

  // Initialize Three.js WebGL scene once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError('Tu navegador no pudo iniciar un contexto WebGL para la vista 3D.');
      return;
    }

    const rect = container.getBoundingClientRect();
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(Math.max(1, rect.width), Math.max(1, rect.height));
    renderer.setClearColor(0x08080e, 1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    container.insertBefore(renderer.domElement, container.firstChild);
    rendererRef.current = renderer;

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x08080e, 0.00052);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(
      46,
      Math.max(1, rect.width) / Math.max(1, rect.height),
      1,
      5500
    );
    camera.position.set(120, 110, 560);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.075;
    controls.minDistance = 85;
    controls.maxDistance = 2600;
    controls.autoRotateSpeed = 0.55;
    controlsRef.current = controls;

    // Cancel camera fly-to whenever the user manually grabs orbit/pan/zoom
    const stopFly = () => {
      flyTargetRef.current.active = false;
    };
    controls.addEventListener('start', stopFly);

    // 3-point studio cosmic lighting
    const hemi = new THREE.HemisphereLight(0xc7d2fe, 0x16122c, 1.1);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.85);
    keyLight.position.set(320, 420, 380);
    scene.add(keyLight);

    const rimLight = new THREE.PointLight(0x38bdf8, 1.4, 2400);
    rimLight.position.set(-420, -240, -300);
    scene.add(rimLight);

    const accentLight = new THREE.PointLight(0x818cf8, 1.1, 2200);
    accentLight.position.set(280, -300, 260);
    scene.add(accentLight);

    // Subtle ambient starfield dust for depth perception
    const starCount = 340;
    const starPositions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i += 1) {
      const r = 700 + Math.random() * 1400;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPositions[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
      starPositions[i * 3 + 2] = r * Math.cos(phi);
    }
    const starGeom = new THREE.BufferGeometry();
    starGeom.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    const starMat = new THREE.PointsMaterial({
      color: 0x94a3b8,
      size: 2.2,
      transparent: true,
      opacity: 0.38,
      sizeAttenuation: true,
    });
    const stars = new THREE.Points(starGeom, starMat);
    scene.add(stars);

    // Shared geometries (disposed cleanly on unmount)
    const sphereGeom = new THREE.SphereGeometry(1, 32, 24);
    const cubeGeom = new THREE.BoxGeometry(1, 1, 1);
    const cubeEdgesGeom = new THREE.EdgesGeometry(cubeGeom);
    sharedGeomsRef.current = {
      sphere: sphereGeom,
      cube: cubeGeom,
      cubeEdges: cubeEdgesGeom,
    };

    // Dynamic parent -> child 3D glowing filament buffer
    const edgeGeom = new THREE.BufferGeometry();
    const edgeMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.42,
    });
    const edgeLines = new THREE.LineSegments(edgeGeom, edgeMat);
    edgeLines.frustumCulled = false;
    scene.add(edgeLines);
    edgeLinesRef.current = edgeLines;

    // Initial sync with physics warm-up so constellations open spaced & framed cleanly
    syncPhysicsBodies(graphRef.current, bodiesRef.current, true);
    for (let i = 0; i < 28; i += 1) {
      stepAtlasPhysics(graphRef.current, bodiesRef.current, { is3D: true, dt: 0.9 });
    }
    syncSceneMeshes(graphRef.current);
    fitCamera3D(true);

    // Pointer raycasting for hover, click, AND 3D node drag-and-pin (plane aligned to camera)
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const dragPlane = new THREE.Plane();
    const camForward = new THREE.Vector3();
    const hitPoint = new THREE.Vector3();
    const prevPoint = new THREE.Vector3();

    let dragState: {
      nodeKey: string;
      moved: boolean;
      downX: number;
      downY: number;
    } | null = null;
    let bgDownPos: { x: number; y: number } | null = null;

    const setRayFromClient = (clientX: number, clientY: number) => {
      const bounds = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((clientX - bounds.left) / bounds.width) * 2 - 1;
      pointerNdc.y = -((clientY - bounds.top) / bounds.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
    };

    const pickNode = (clientX: number, clientY: number): AtlasGraphNode | null => {
      setRayFromClient(clientX, clientY);
      const targets: THREE.Object3D[] = [];
      for (const rec of meshesRef.current.values()) {
        targets.push(rec.primaryMesh);
      }
      const hits = raycaster.intersectObjects(targets, false);
      if (hits.length === 0) return null;
      const key = hits[0].object.userData?.nodeKey as string | undefined;
      return key ? graphRef.current.nodeByKey.get(key) ?? null : null;
    };

    // Capture phase runs BEFORE OrbitControls' bubble-phase listener so grabbing a sphere disables orbit cleanly
    const onDownCapture = (ev: PointerEvent) => {
      if (ev.button !== 0) return;
      const hit = pickNode(ev.clientX, ev.clientY);
      if (hit) {
        const rec = meshesRef.current.get(hit.key);
        if (rec) {
          camera.getWorldDirection(camForward);
          dragPlane.setFromNormalAndCoplanarPoint(camForward, rec.group.position);
          if (raycaster.ray.intersectPlane(dragPlane, prevPoint)) {
            controls.enabled = false;
            flyTargetRef.current.active = false;
            dragState = {
              nodeKey: hit.key,
              moved: false,
              downX: ev.clientX,
              downY: ev.clientY,
            };
            renderer.domElement.style.cursor = 'grabbing';
            return;
          }
        }
      }
      controls.enabled = true;
      bgDownPos = { x: ev.clientX, y: ev.clientY };
    };

    const onMove = (ev: PointerEvent) => {
      if (dragState) {
        const movedDist = Math.hypot(ev.clientX - dragState.downX, ev.clientY - dragState.downY);
        if (!dragState.moved && movedDist > 5) {
          dragState.moved = true;
          draggingNodeKeyRef.current = dragState.nodeKey;
        }
        if (dragState.moved) {
          setRayFromClient(ev.clientX, ev.clientY);
          if (raycaster.ray.intersectPlane(dragPlane, hitPoint)) {
            const dx = hitPoint.x - prevPoint.x;
            const dy = hitPoint.y - prevPoint.y;
            const dz = hitPoint.z - prevPoint.z;
            prevPoint.copy(hitPoint);
            translateSubtree(
              graphRef.current,
              bodiesRef.current,
              dragState.nodeKey,
              dx,
              dy,
              dz
            );
            propsRef.current.onPinnedCountChange(countPinnedBodies(bodiesRef.current));
          }
        }
        return;
      }

      if (bgDownPos && Math.hypot(ev.clientX - bgDownPos.x, ev.clientY - bgDownPos.y) > 5) {
        return;
      }
      if (ev.target !== renderer.domElement) {
        if (hoveredKeyRef.current !== null) {
          hoveredKeyRef.current = null;
          setHoveredNode(null);
        }
        return;
      }
      const hit = pickNode(ev.clientX, ev.clientY);
      const nextKey = hit?.key ?? null;
      if (nextKey !== hoveredKeyRef.current) {
        hoveredKeyRef.current = nextKey;
        setHoveredNode(hit);
      }
      renderer.domElement.style.cursor = hit ? 'grab' : 'move';
      if (hit) {
        const bounds = renderer.domElement.getBoundingClientRect();
        setHudRight(ev.clientX - bounds.left < bounds.width * 0.48);
      }
    };

    const finishDrag = (ev?: PointerEvent) => {
      if (dragState) {
        const wasMoved = dragState.moved;
        const draggedKey = dragState.nodeKey;
        dragState = null;
        draggingNodeKeyRef.current = null;
        controls.enabled = true;
        renderer.domElement.style.cursor = 'grab';
        if (!wasMoved && ev) {
          const hit = graphRef.current.nodeByKey.get(draggedKey) ?? null;
          if (hit) {
            propsRef.current.onNodeClick(hit);
          }
        }
        return;
      }
      bgDownPos = null;
    };

    const onUpWindow = (ev: PointerEvent) => finishDrag(ev);
    const onCancelWindow = () => finishDrag();

    const onLeave = () => {
      if (!dragState) {
        hoveredKeyRef.current = null;
        setHoveredNode(null);
      }
    };

    renderer.domElement.addEventListener('pointerdown', onDownCapture, { capture: true });
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUpWindow);
    window.addEventListener('pointercancel', onCancelWindow);
    renderer.domElement.addEventListener('pointerleave', onLeave);

    const ro = new ResizeObserver(() => {
      const r = container.getBoundingClientRect();
      const w = Math.max(1, r.width);
      const h = Math.max(1, r.height);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      controls.removeEventListener('start', stopFly);
      renderer.domElement.removeEventListener('pointerdown', onDownCapture, { capture: true });
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUpWindow);
      window.removeEventListener('pointercancel', onCancelWindow);
      renderer.domElement.removeEventListener('pointerleave', onLeave);
      controls.dispose();

      for (const rec of meshesRef.current.values()) {
        if (Array.isArray(rec.primaryMesh.material)) {
          rec.primaryMesh.material.forEach((m) => m.dispose());
        } else {
          rec.primaryMesh.material.dispose();
        }
        if (rec.edgeLines) {
          if (Array.isArray(rec.edgeLines.material)) {
            rec.edgeLines.material.forEach((m) => m.dispose());
          } else {
            rec.edgeLines.material.dispose();
          }
        }
        if (rec.ringGroup) disposeRingGroup(rec.ringGroup);
      }
      meshesRef.current.clear();

      sphereGeom.dispose();
      cubeGeom.dispose();
      cubeEdgesGeom.dispose();
      edgeGeom.dispose();
      edgeMat.dispose();
      starGeom.dispose();
      starMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode) {
        renderer.domElement.parentNode.removeChild(renderer.domElement);
      }
      rendererRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;
      sharedGeomsRef.current = null;
      edgeLinesRef.current = null;
    };
  }, [syncSceneMeshes, fitCamera3D]);

  // Update bodies & meshes whenever visible graph updates
  useEffect(() => {
    graphRef.current = graph;
    syncPhysicsBodies(graph, bodiesRef.current, true);
    for (let i = 0; i < (graph.nodes[0]?.transition ? 0 : 6); i += 1) {
      stepAtlasPhysics(graph, bodiesRef.current, { is3D: true, dt: 0.9 });
    }
    syncSceneMeshes(graph);

    if (hoveredKeyRef.current && !graph.nodeByKey.has(hoveredKeyRef.current)) {
      hoveredKeyRef.current = null;
      setHoveredNode(null);
    } else if (hoveredKeyRef.current) {
      setHoveredNode(graph.nodeByKey.get(hoveredKeyRef.current) ?? null);
    }
    propsRef.current.onPinnedCountChange(countPinnedBodies(bodiesRef.current));
  }, [graph, syncSceneMeshes]);

  useEffect(() => {
    if (fitSignal > 0) fitCamera3D(false);
  }, [fitSignal, fitCamera3D]);

  useEffect(() => {
    if (unpinSignal > 0) {
      unpinAllBodies(bodiesRef.current);
      propsRef.current.onPinnedCountChange(0);
    }
  }, [unpinSignal]);

  // Smooth camera fly-to focused node
  useEffect(() => {
    if (!focusRequest || !cameraRef.current) return;
    const b = bodiesRef.current.get(focusRequest.key);
    const node = graphRef.current.nodeByKey.get(focusRequest.key);
    if (!b || !node) return;

    const target = new THREE.Vector3(b.x, b.y, b.z);
    const offsetDist = Math.max(150, node.radius * 5.2);
    const dir = cameraRef.current.position.clone().sub(target).normalize();
    if (dir.lengthSq() < 0.01) dir.set(0.25, 0.25, 1).normalize();

    flyTargetRef.current = {
      active: true,
      lookAt: target,
      camPos: target.clone().add(dir.multiplyScalar(offsetDist)),
    };
  }, [focusRequest]);

  // 60fps animation loop (suspended automatically when panel is inactive via usePanelVisible)
  useEffect(() => {
    if (!panelVisible || webglError) return;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let rafId = 0;
    const tempVec = new THREE.Vector3();
    const tmpColor = new THREE.Color();

    const animate = (ts: number) => {
      const renderer = rendererRef.current;
      const scene = sceneRef.current;
      const camera = cameraRef.current;
      const controls = controlsRef.current;
      const edgeLines = edgeLinesRef.current;
      if (!renderer || !scene || !camera || !controls || !edgeLines) return;

      const t = ts * 0.001;
      const currentGraph = graphRef.current;
      const bodies = bodiesRef.current;
      const meshes = meshesRef.current;
      const {
        metric: activeMetric,
        selectedKey: activeSelected,
        languageFilter: activeLang,
        searchQuery: activeSearch,
        showLabels: activeLabels,
        autoRotate: activeAutoRotate,
      } = propsRef.current;

      stepAtlasPhysics(currentGraph, bodies, {
        is3D: true,
        pinnedKey: draggingNodeKeyRef.current ?? hoveredKeyRef.current,
        reducedMotion,
      });

      // Smooth camera fly-to
      if (flyTargetRef.current.active) {
        camera.position.lerp(flyTargetRef.current.camPos, 0.09);
        controls.target.lerp(flyTargetRef.current.lookAt, 0.09);
        if (
          camera.position.distanceTo(flyTargetRef.current.camPos) < 1.5 &&
          controls.target.distanceTo(flyTargetRef.current.lookAt) < 1.5
        ) {
          flyTargetRef.current.active = false;
        }
      }

      controls.autoRotate =
        activeAutoRotate &&
        !reducedMotion &&
        !hoveredKeyRef.current &&
        !draggingNodeKeyRef.current &&
        !flyTargetRef.current.active;
      controls.update();

      const hasFilter = Boolean(activeLang || activeSearch.trim());
      const hoveredKey = hoveredKeyRef.current;

      // Update mesh transforms, subtle floating bob, cube rotation & filter dimming
      for (const node of currentGraph.nodes) {
        const b = bodies.get(node.key);
        const rec = meshes.get(node.key);
        if (!b || !rec) continue;

        const isHovered = hoveredKey === node.key;
        const isSelected = activeSelected === node.key;
        const matches = nodeMatchesFilters(node, activeLang, activeSearch);
        const dimmed = hasFilter && !matches && !isHovered && !isSelected;

        const isStatic = reducedMotion || isHovered || Boolean(b.pinned) || draggingNodeKeyRef.current === node.key;
        const bobY = isStatic ? 0 : Math.sin(t * 1.15 + b.phase) * 2.4;
        const bobX = isStatic ? 0 : Math.cos(t * 0.8 + b.phase * 1.2) * 1.4;
        rec.group.position.set(b.x + bobX, b.y + bobY, b.z);

        const radius = displayRadius(node, ts);
        const baseScale = node.kind === 'file' || node.kind === 'cluster' ? radius * 1.85 : radius;
        const boost = isHovered ? 1.14 : isSelected ? 1.07 : 1;
        rec.group.scale.setScalar(baseScale * boost);

        // Gently tumble file cubes & slowly spin planetary language rings
        if (!reducedMotion) {
          if (node.kind === 'file' || node.kind === 'cluster') {
            rec.primaryMesh.rotation.y = t * 0.45 + b.phase;
            rec.primaryMesh.rotation.x = Math.sin(t * 0.32 + b.phase) * 0.35;
          } else if (rec.ringGroup) {
            rec.ringGroup.rotation.z = t * 0.22 + b.phase;
          }
        }

        const mat = rec.primaryMesh.material as THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial;
        mat.opacity = (dimmed ? 0.14 : 0.96) * (node.transition?.exiting ? radius / node.transition.from : 1);
        mat.emissiveIntensity = isHovered
          ? 0.65
          : isSelected
            ? 0.46
            : dimmed
              ? 0.04
              : (node.touches ?? 0) >= 3 ? 0.55 : node.kind === 'repo'
                ? 0.28
                : 0.2;

        if (rec.edgeLines) {
          (rec.edgeLines.material as THREE.LineBasicMaterial).opacity = dimmed
            ? 0.08
            : isHovered || isSelected
              ? 0.98
              : 0.65;
        }
        if (rec.ringGroup) {
          rec.ringGroup.visible = !dimmed;
        }
      }

      // Update dynamic 3D parent->child edges buffer
      const edgeCount = currentGraph.edges.length;
      const positions = new Float32Array(edgeCount * 6);
      const colors = new Float32Array(edgeCount * 6);
      let writeIdx = 0;

      for (const edge of currentGraph.edges) {
        const recSrc = meshes.get(edge.sourceKey);
        const recDst = meshes.get(edge.targetKey);
        if (!recSrc || !recDst) continue;
        const p1 = recSrc.group.position;
        const p2 = recDst.group.position;

        positions[writeIdx] = p1.x;
        positions[writeIdx + 1] = p1.y;
        positions[writeIdx + 2] = p1.z;
        positions[writeIdx + 3] = p2.x;
        positions[writeIdx + 4] = p2.y;
        positions[writeIdx + 5] = p2.z;

        tmpColor.set(edge.color);
        const dstNode = currentGraph.nodeByKey.get(edge.targetKey);
        const dimEdge =
          hasFilter && dstNode && !nodeMatchesFilters(dstNode, activeLang, activeSearch);
        const intensity = dimEdge ? 0.15 : 0.85;
        colors[writeIdx] = tmpColor.r * intensity;
        colors[writeIdx + 1] = tmpColor.g * intensity;
        colors[writeIdx + 2] = tmpColor.b * intensity;
        colors[writeIdx + 3] = tmpColor.r * intensity;
        colors[writeIdx + 4] = tmpColor.g * intensity;
        colors[writeIdx + 5] = tmpColor.b * intensity;
        writeIdx += 6;
      }

      edgeLines.geometry.setAttribute('position', new THREE.BufferAttribute(positions.subarray(0, writeIdx), 3));
      edgeLines.geometry.setAttribute('color', new THREE.BufferAttribute(colors.subarray(0, writeIdx), 3));
      edgeLines.geometry.computeBoundingSphere();

      renderer.render(scene, camera);

      // Update crisp non-overlapping HTML projected labels overlay (zero React state churn per frame!)
      const overlay = labelOverlayRef.current;
      if (overlay) {
        const w = renderer.domElement.clientWidth;
        const h = renderer.domElement.clientHeight;
        const pool = labelPoolRef.current;

        interface LabelCandidate {
          node: AtlasGraphNode;
          sx: number;
          sy: number;
          zNdc: number;
          isHovered: boolean;
          isSelected: boolean;
          matches: boolean;
          text: string;
          estW: number;
          estH: number;
        }

        const candidates: LabelCandidate[] = [];

        for (const node of currentGraph.nodes) {
          if (node.transition?.exiting) continue;
          const isHovered = hoveredKey === node.key;
          const isSelected = activeSelected === node.key;
          const matches = nodeMatchesFilters(node, activeLang, activeSearch);

          const shouldLabel =
            isHovered ||
            isSelected ||
            node.kind === 'repo' ||
            node.kind === 'cluster' ||
            (hasFilter && matches && node.kind === 'dir') ||
            (activeLabels && node.kind === 'dir');

          if (!shouldLabel) continue;
          const rec = meshes.get(node.key);
          if (!rec) continue;

          tempVec.copy(rec.group.position);
          tempVec.y -= node.radius * (node.kind === 'file' ? 1.45 : 1.38);
          tempVec.project(camera);

          // Behind camera or outside safe canvas margins -> skip
          if (tempVec.z > 1 || tempVec.z < -1) continue;
          const sx = (tempVec.x * 0.5 + 0.5) * w;
          const sy = (-tempVec.y * 0.5 + 0.5) * h;
          if (!isHovered && !isSelected && (sx < 38 || sx > w - 38 || sy < 34 || sy > h - 22)) {
            continue;
          }

          const text =
            node.kind === 'repo' || node.kind === 'dir'
              ? `${node.name} · ${shortNodeMetric(node, activeMetric)}`
              : node.name;
          const isRepo = node.kind === 'repo';
          const estW = Math.max(54, text.length * (isRepo ? 7.3 : 6.4) + 14);
          const estH = isRepo ? 20 : 17;

          candidates.push({
            node,
            sx,
            sy,
            zNdc: tempVec.z,
            isHovered,
            isSelected,
            matches,
            text,
            estW,
            estH,
          });
        }

        // Priority order: hovered > selected > repo roots > shallow depth > closest to camera > largest
        candidates.sort((a, b) => {
          if (a.isHovered !== b.isHovered) return a.isHovered ? -1 : 1;
          if (a.isSelected !== b.isSelected) return a.isSelected ? -1 : 1;
          const aRepo = a.node.kind === 'repo' ? 0 : 1;
          const bRepo = b.node.kind === 'repo' ? 0 : 1;
          if (aRepo !== bRepo) return aRepo - bRepo;
          if (a.node.depth !== b.node.depth) return a.node.depth - b.node.depth;
          if (Math.abs(a.zNdc - b.zNdc) > 0.03) return a.zNdc - b.zNdc;
          return b.node.metricValue - a.node.metricValue;
        });

        const placed: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
        let used = 0;

        for (const c of candidates) {
          const padX = 6;
          const padY = 4;
          const x1 = c.sx - c.estW / 2 - padX;
          const x2 = c.sx + c.estW / 2 + padX;
          const y1 = c.sy - padY;
          const y2 = c.sy + c.estH + padY;

          if (!c.isHovered && !c.isSelected) {
            let collides = false;
            for (const box of placed) {
              if (x1 < box.x2 && x2 > box.x1 && y1 < box.y2 && y2 > box.y1) {
                collides = true;
                break;
              }
            }
            if (collides) continue;
          }
          placed.push({ x1, y1, x2, y2 });

          let el = pool[used];
          if (!el) {
            el = document.createElement('div');
            el.className =
              'pointer-events-none absolute whitespace-nowrap rounded px-1.5 py-0.5 font-mono leading-none';
            overlay.appendChild(el);
            pool.push(el);
          }

          const dimmed = hasFilter && !c.matches && !c.isHovered && !c.isSelected;
          if (el.textContent !== c.text) el.textContent = c.text;

          el.style.display = 'block';
          el.style.zIndex = c.isHovered
            ? '30'
            : c.isSelected
              ? '20'
              : c.node.kind === 'repo'
                ? '10'
                : '1';
          el.style.transform = `translate(-50%, 0) translate3d(${c.sx.toFixed(1)}px, ${c.sy.toFixed(1)}px, 0)`;
          el.style.opacity = dimmed ? '0.18' : c.isHovered || c.isSelected ? '1' : '0.92';
          el.style.fontSize = c.node.kind === 'repo' ? '11.5px' : '10px';
          el.style.fontWeight = c.node.kind === 'repo' || c.isHovered ? '700' : '500';
          el.style.color = c.isHovered || c.isSelected ? '#ffffff' : '#e4e4e7';
          el.style.backgroundColor =
            c.isHovered || c.isSelected ? 'rgba(17,17,26,0.94)' : 'rgba(9,9,14,0.78)';
          el.style.border =
            c.isHovered || c.isSelected
              ? `1px solid ${c.node.color}`
              : '1px solid rgba(255,255,255,0.1)';
          used += 1;
        }

        for (let i = used; i < pool.length; i += 1) {
          pool[i].style.display = 'none';
        }
      }

      rafId = requestAnimationFrame(animate);
    };

    rafId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(rafId);
  }, [panelVisible, webglError]);

  const zoomStep = (multiplier: number) => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    flyTargetRef.current.active = false;
    const offset = cam.position.clone().sub(ctrl.target);
    const nextLen = Math.min(2400, Math.max(95, offset.length() * multiplier));
    offset.setLength(nextLen);
    cam.position.copy(ctrl.target).add(offset);
  };

  if (webglError) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-[#0d0d13] p-6 text-center">
        <AlertTriangle className="h-7 w-7 text-amber-400" />
        <p className="max-w-md text-sm text-zinc-200">{webglError}</p>
        <button
          type="button"
          onClick={onFallbackTo2D}
          className="rounded-lg bg-indigo-500 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-400"
        >
          Cambiar a vista 2D
        </button>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full overflow-hidden bg-[#08080e]"
      aria-label="Mapa flotante 3D WebGL de repositorios, carpetas y archivos"
    >
      {/* Crisp projected Retina HTML labels layer */}
      <div ref={labelOverlayRef} className="pointer-events-none absolute inset-0 z-10 overflow-hidden" />

      {/* Top-left 3D interaction hint */}
      <div className="rp-atlas-hint pointer-events-none absolute left-3 top-3 z-20 rounded-lg border border-zinc-800/80 bg-zinc-950/75 px-2.5 py-1 text-[10px] text-zinc-400 backdrop-blur-sm">
        3D WebGL · Clic en bola: desplegar · Arrastrar bola: mover y fijar · Arrastrar fondo: orbitar 360° · Rueda: zoom
      </div>

      {/* Top-right 3D zoom, frame & real fullscreen controls */}
      <div className="absolute right-3 top-3 z-20 flex items-center gap-1 rounded-xl border border-zinc-800/90 bg-zinc-950/85 p-1 backdrop-blur-sm">
        <button
          type="button"
          onClick={() => zoomStep(0.78)}
          title="Acercar"
          aria-label="Acercar cámara 3D"
          className="rounded-lg p-1.5 text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => zoomStep(1.28)}
          title="Alejar"
          aria-label="Alejar cámara 3D"
          className="rounded-lg p-1.5 text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => fitCamera3D(false)}
          title="Encuadrar todo en el lienzo"
          aria-label="Encuadrar vista 3D"
          className="rounded-lg p-1.5 text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
        >
          <Focus className="h-3.5 w-3.5" />
        </button>
        <div className="mx-0.5 h-4 w-px bg-zinc-800" />
        <button
          type="button"
          onClick={onToggleFullscreen}
          title={isFullscreen ? 'Salir de pantalla completa (Esc)' : 'Pantalla completa'}
          aria-label={isFullscreen ? 'Salir de pantalla completa' : 'Abrir en pantalla completa'}
          className={`rounded-lg p-1.5 transition-colors ${
            isFullscreen
              ? 'bg-indigo-500/20 text-indigo-300 hover:bg-indigo-500/30'
              : 'text-zinc-300 hover:bg-zinc-800 hover:text-white'
          }`}
        >
          {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
        </button>
      </div>

      <AtlasHoverHud
        node={hoveredNode}
        reposByFullName={reposByFullName}
        metric={metric}
        alignRight={hudRight}
      />
    </div>
  );
}
