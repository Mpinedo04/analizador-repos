import { tr, translateLabel } from '../../i18n';
import { AtlasInstances } from './AtlasInstances';
import { useAtlasSimulation } from './useAtlasSimulation';
import { AlertTriangle, Focus, Maximize2, Minimize2, Minus, Plus } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { AtlasRepoModel, AtlasSizeMetric } from '../../types/github';
import {
  computeAtlasGridLayout,
  fitAtlasGrid,
  type AtlasGridLayoutResult,
  type AtlasLayoutMode,
} from '../../utils/atlasGridLayout';
import { WORKER_THRESHOLD } from '../../utils/atlasSimulation';
import { formatBytes } from '../../utils/codeAtlas';
import type { AtlasGraphNode, AtlasVisibleGraph, PhysicsBody } from '../../utils/codeAtlasPhysics';
import {
  computeAdaptive3DFogDensity,
  countPinnedBodies,
  displayRadius,
  nodeMatchesAtlasFilters,
  syncPhysicsBodies,
  translateSubtree,
  unpinAllBodies,
  warmUpPhysics,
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
  depthFilter?: number | null;
  clustersOnlyFilter?: boolean;
  searchQuery: string;
  showLabels: boolean;
  autoRotate: boolean;
  focusRequest: { key: string; seq: number } | null;
  fitSignal: number;
  unpinSignal: number;
  isFullscreen: boolean;
  layoutMode?: AtlasLayoutMode;
  gravityEnabled?: boolean;
  xrayActive?: boolean;
  onUserInteract?: () => void;
  onToggleFullscreen: () => void;
  onPinnedCountChange: (count: number) => void;
  onNodeClick: (node: AtlasGraphNode) => void;
  onFileDoubleClick?: (node: AtlasGraphNode) => void;
  onFallbackTo2D: () => void;
}

function shortNodeMetric(node: AtlasGraphNode, metric: AtlasSizeMetric): string {
  if (node.touches !== undefined) {
    return node.touches === 0 && node.partialHeat ? tr('Sin datos') : `${node.touches}${node.partialHeat ? '+' : ''} ${node.touches === 1 && !node.partialHeat ? 'commit' : 'commits'}`;
  }
  if (metric === 'bytes') {
    const b = node.dirAgg?.size ?? node.fileEntry?.size ?? 0;
    return formatBytes(b);
  }
  if (metric === 'files') {
    if (node.dirAgg) return tr('{0} arch.', formatCompactNumber(node.dirAgg.files));
    if (node.fileEntry) return formatBytes(node.fileEntry.size);
  }
  if (node.kind === 'file' && node.fileEntry) {
    if (node.fileEntry.symlink) return 'link';
    if (node.fileEntry.binary) return formatBytes(node.fileEntry.size);
    if (!node.fileEntry.done) return '…';
  }
  const suffix = node.dirAgg && node.dirAgg.pending > 0 ? '+' : '';
  return `${formatCompactNumber(node.metricValue)}${suffix}`;
}

interface LabelPoolSlot {
  el: HTMLDivElement;
  visible: boolean;
  text: string;
  zIndex: string;
  opacity: string;
  fontSize: string;
  fontWeight: string;
  color: string;
  bg: string;
  border: string;
}

export default function CodeAtlas3DCanvas({
  graph,
  reposByFullName,
  metric,
  selectedKey,
  languageFilter,
  depthFilter = null,
  clustersOnlyFilter = false,
  searchQuery,
  showLabels,
  autoRotate,
  focusRequest,
  fitSignal,
  unpinSignal,
  isFullscreen,
  layoutMode = 'graph',
  gravityEnabled = true,
  xrayActive = false,
  onUserInteract,
  onToggleFullscreen,
  onPinnedCountChange,
  onNodeClick,
  onFileDoubleClick,
  onFallbackTo2D,
}: CodeAtlas3DCanvasProps) {
  const panelVisible = usePanelVisible();
  const simulation = useAtlasSimulation(true, panelVisible);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const labelOverlayRef = useRef<HTMLDivElement | null>(null);
  const foldersHeaderRef = useRef<HTMLDivElement | null>(null);
  const filesHeaderRef = useRef<HTMLDivElement | null>(null);
  const gridLayoutRef = useRef<AtlasGridLayoutResult | null>(null);
  const lastClickRef = useRef<{ key: string; time: number }>({ key: '', time: 0 });

  const bodiesRef = useRef<Map<string, PhysicsBody>>(new Map());
  const graphRef = useRef<AtlasVisibleGraph>(graph);
  const instancesRef = useRef<AtlasInstances | null>(null);
  const labelPoolRef = useRef<LabelPoolSlot[]>([]);

  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  // Reframe once after the initial layout spreads out, unless the user took control.
  const initialFitFrames = useRef(28);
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
  const hoverDirtyRef = useRef(false);
  const hudRightRef = useRef(false);
  const [hoveredNode, setHoveredNode] = useState<AtlasGraphNode | null>(null);
  const [hudRight, setHudRight] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [focusPulseSeq, setFocusPulseSeq] = useState<number | null>(null);

  const propsRef = useRef({
    metric,
    selectedKey,
    languageFilter,
    depthFilter,
    clustersOnlyFilter,
    searchQuery,
    showLabels,
    autoRotate,
    layoutMode,
    gravityEnabled,
    xrayActive,
    onUserInteract,
    onNodeClick,
    onFileDoubleClick,
    onPinnedCountChange,
  });
  propsRef.current = {
    metric,
    selectedKey,
    languageFilter,
    depthFilter,
    clustersOnlyFilter,
    searchQuery,
    showLabels,
    autoRotate,
    layoutMode,
    gravityEnabled,
    xrayActive,
    onUserInteract,
    onNodeClick,
    onFileDoubleClick,
    onPinnedCountChange,
  };

  const syncSceneMeshes = useCallback((current: AtlasVisibleGraph) => {
    const scene = sceneRef.current;
    if (!scene) return;
    const count = current.nodes.length;
    const arcs = current.nodes.reduce((total, node) => total + node.languageRing.length, 0);
    const previous = instancesRef.current;
    // Grow geometrically, keeping GPU buffers across layout and count updates.
    if (!previous || previous.capacity < count || previous.ringCapacity < arcs) {
      previous?.dispose();
      instancesRef.current = new AtlasInstances(
        scene,
        Math.max(previous?.capacity ?? 64, THREE.MathUtils.ceilPowerOfTwo(Math.max(64, count))),
        Math.max(previous?.ringCapacity ?? 64, THREE.MathUtils.ceilPowerOfTwo(Math.max(64, arcs)))
      );
    }
    instancesRef.current!.sync(current);
  }, []);

  // Fit 3D camera cleanly around all active bodies (snaps instantly on mount, smooth fly on demand)
  const fitCamera3D = useCallback((immediate = false) => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    const nodes = graphRef.current.nodes;
    const bodies = bodiesRef.current;
    if (!cam || !ctrl || nodes.length === 0) return;

    ctrl.maxDistance = 8500;
    if (propsRef.current.layoutMode === 'grid' && gridLayoutRef.current) {
      const canvas = rendererRef.current?.domElement;
      if (!canvas || !canvas.clientWidth || !canvas.clientHeight) return;
      const { zoom, centerY } = fitAtlasGrid(gridLayoutRef.current, canvas.clientWidth, canvas.clientHeight);
      const cx = 0;
      const cy = -centerY;
      const vFov = (cam.fov * Math.PI) / 180;
      const dist = Math.max(260, canvas.clientHeight / (2 * Math.tan(vFov / 2) * zoom));
      ctrl.maxDistance = Math.max(ctrl.maxDistance, dist * 1.1);
      if (cam.far < ctrl.maxDistance * 2) {
        cam.far = ctrl.maxDistance * 2;
        cam.updateProjectionMatrix();
      }
      const center = new THREE.Vector3(cx, cy, 0);
      const camPos = new THREE.Vector3(cx, cy, dist);
      if (immediate) {
        flyTargetRef.current.active = false;
        cam.position.copy(camPos);
        ctrl.target.copy(center);
        ctrl.update();
      } else {
        flyTargetRef.current = { active: true, lookAt: center, camPos };
      }
      return;
    }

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
    const dist = Math.max(280, Math.min(6800, (sphere.radius / Math.sin(minFov / 2)) * 1.24));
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
      setWebglError(tr('Tu navegador no pudo iniciar un contexto WebGL para la vista 3D.'));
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
    scene.fog = new THREE.FogExp2(0x08080e, computeAdaptive3DFogDensity(560, false));
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(
      46,
      Math.max(1, rect.width) / Math.max(1, rect.height),
      1,
      18000
    );
    camera.position.set(120, 110, 560);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.075;
    controls.minDistance = 85;
    controls.maxDistance = 8500;
    controls.autoRotateSpeed = 0.55;
    controlsRef.current = controls;

    // Cancel camera fly-to whenever the user manually grabs orbit/pan/zoom
    const stopFly = () => {
      initialFitFrames.current = 0;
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

    // Seed positions immediately with a short time-budgeted settle burst on small graphs;
    // large graphs (>= WORKER_THRESHOLD) run their initial warm-up off-thread in the Worker.
    const spawned = syncPhysicsBodies(graphRef.current, bodiesRef.current, true);
    if (spawned > 0 && graphRef.current.nodes.length < WORKER_THRESHOLD) {
      warmUpPhysics(graphRef.current, bodiesRef.current, { is3D: true, maxSteps: 14, budgetMs: 4 });
    }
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
      const key = instancesRef.current?.pick(raycaster);
      return key ? graphRef.current.nodeByKey.get(key) ?? null : null;
    };

    // Capture phase runs BEFORE OrbitControls' bubble-phase listener so grabbing a sphere disables orbit cleanly
    const onDownCapture = (ev: PointerEvent) => {
      initialFitFrames.current = 0;
      propsRef.current.onUserInteract?.();
      if (ev.button !== 0) return;
      const hit = pickNode(ev.clientX, ev.clientY);
      if (hit && propsRef.current.layoutMode !== 'grid') {
        const rec = instancesRef.current?.records.get(hit.key);
        if (rec) {
          camera.getWorldDirection(camForward);
          dragPlane.setFromNormalAndCoplanarPoint(camForward, rec.position);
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
            const movedKeys = translateSubtree(
              graphRef.current,
              bodiesRef.current,
              dragState.nodeKey,
              dx,
              dy,
              dz
            );
            simulation.markManualMove(movedKeys);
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
          hoverDirtyRef.current = true;
        }
        return;
      }
      const hit = pickNode(ev.clientX, ev.clientY);
      const nextKey = hit?.key ?? null;
      if (nextKey !== hoveredKeyRef.current) {
        hoveredKeyRef.current = nextKey;
        hoverDirtyRef.current = true;
      }
      renderer.domElement.style.cursor = hit
        ? propsRef.current.layoutMode === 'grid'
          ? 'pointer'
          : 'grab'
        : 'move';
      if (hit) {
        const bounds = renderer.domElement.getBoundingClientRect();
        const nextRight = ev.clientX - bounds.left < bounds.width * 0.48;
        if (nextRight !== hudRightRef.current) {
          hudRightRef.current = nextRight;
          hoverDirtyRef.current = true;
        }
      }
    };

    const handleCleanNodeClick = (hit: AtlasGraphNode) => {
      propsRef.current.onNodeClick(hit);
      if (hit.kind === 'file') {
        const now = performance.now();
        if (lastClickRef.current.key === hit.key && now - lastClickRef.current.time <= 380) {
          lastClickRef.current = { key: '', time: 0 };
          propsRef.current.onFileDoubleClick?.(hit);
        } else {
          lastClickRef.current = { key: hit.key, time: now };
        }
      } else {
        lastClickRef.current = { key: '', time: 0 };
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
          if (hit) handleCleanNodeClick(hit);
        }
        return;
      }
      if (bgDownPos && ev && Math.hypot(ev.clientX - bgDownPos.x, ev.clientY - bgDownPos.y) <= 5) {
        const hit = pickNode(ev.clientX, ev.clientY);
        if (hit) handleCleanNodeClick(hit);
      }
      bgDownPos = null;
    };

    const onUpWindow = (ev: PointerEvent) => finishDrag(ev);
    const onCancelWindow = () => finishDrag();

    const onLeave = () => {
      if (!dragState && hoveredKeyRef.current !== null) {
        hoveredKeyRef.current = null;
        hoverDirtyRef.current = true;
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
      if (gridLayoutRef.current && r.width && r.height) fitCamera3D(false);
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

      instancesRef.current?.dispose();
      instancesRef.current = null;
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
    };
  }, [syncSceneMeshes, fitCamera3D]);

  // Update bodies & meshes whenever visible graph updates
  useEffect(() => {
    graphRef.current = graph;
    const spawned = syncPhysicsBodies(graph, bodiesRef.current, true);
    if (layoutMode === 'grid') {
      const gridLang = !clustersOnlyFilter && depthFilter === null ? languageFilter : null;
      gridLayoutRef.current = computeAtlasGridLayout(graph, true, gridLang, clustersOnlyFilter);
      if (spawned > 0) {
        for (const [k, pt] of gridLayoutRef.current.positions) {
          const b = bodiesRef.current.get(k);
          if (b && Math.hypot(b.x, b.y, b.z) < 1) {
            b.x = pt.x;
            b.y = pt.y;
            b.z = pt.z;
          }
        }
      }
    } else {
      gridLayoutRef.current = null;
      if (spawned > 0 && graph.nodes.length < WORKER_THRESHOLD) {
        warmUpPhysics(graph, bodiesRef.current, {
          is3D: true,
          maxSteps: 6,
          budgetMs: 4,
          gravityEnabled,
        });
      }
      if (spawned > 0) simulation.wake();
    }
    syncSceneMeshes(graph);

    if (
      hoveredKeyRef.current &&
      (!graph.nodeByKey.has(hoveredKeyRef.current) ||
        (layoutMode === 'grid' &&
          (gridLayoutRef.current?.filteredLanguage || gridLayoutRef.current?.clustersOnly) &&
          !gridLayoutRef.current.positions.has(hoveredKeyRef.current)))
    ) {
      hoveredKeyRef.current = null;
      setHoveredNode(null);
    } else if (hoveredKeyRef.current) {
      setHoveredNode(graph.nodeByKey.get(hoveredKeyRef.current) ?? null);
    }
    propsRef.current.onPinnedCountChange(countPinnedBodies(bodiesRef.current));
  }, [graph, layoutMode, languageFilter, depthFilter, clustersOnlyFilter, gravityEnabled, syncSceneMeshes, simulation]);

  // Smoothly frame frontal 3D gallery wall when entering Grid mode or toggling filters in Grid
  useEffect(() => {
    if (layoutMode === 'grid') {
      const gridLang = !clustersOnlyFilter && depthFilter === null ? languageFilter : null;
      gridLayoutRef.current = computeAtlasGridLayout(graphRef.current, true, gridLang, clustersOnlyFilter);
      if (
        hoveredKeyRef.current &&
        (gridLayoutRef.current.filteredLanguage || gridLayoutRef.current.clustersOnly) &&
        !gridLayoutRef.current.positions.has(hoveredKeyRef.current)
      ) {
        hoveredKeyRef.current = null;
        setHoveredNode(null);
      }
      initialFitFrames.current = 0;
      fitCamera3D(false);
    } else {
      gridLayoutRef.current = null;
      simulation.wake();
      const timer = setTimeout(() => fitCamera3D(false), 180);
      return () => clearTimeout(timer);
    }
  }, [layoutMode, languageFilter, depthFilter, clustersOnlyFilter, fitCamera3D, simulation]);

  useEffect(() => {
    if (fitSignal > 0) fitCamera3D(false);
  }, [fitSignal, fitCamera3D]);

  useEffect(() => {
    if (unpinSignal > 0) {
      unpinAllBodies(bodiesRef.current);
      simulation.invalidate();
      propsRef.current.onPinnedCountChange(0);
    }
  }, [unpinSignal]);

  // Smooth camera fly-to focused node
  useEffect(() => {
    if (!focusRequest || !cameraRef.current) return;
    const b = bodiesRef.current.get(focusRequest.key);
    const node = graphRef.current.nodeByKey.get(focusRequest.key);
    if (!b || !node) return;

    initialFitFrames.current = 0;
    const target = new THREE.Vector3(b.x, b.y, b.z);
    const offsetDist = Math.max(150, node.radius * 5.2);
    const dir = cameraRef.current.position.clone().sub(target).normalize();
    if (dir.lengthSq() < 0.01) dir.set(0.25, 0.25, 1).normalize();

    flyTargetRef.current = {
      active: true,
      lookAt: target,
      camPos: target.clone().add(dir.multiplyScalar(offsetDist)),
    };
    setFocusPulseSeq(focusRequest.seq);
    const timer = setTimeout(
      () => setFocusPulseSeq((prev) => (prev === focusRequest.seq ? null : prev)),
      760
    );
    return () => clearTimeout(timer);
  }, [focusRequest]);

  // 60fps animation loop (suspended automatically when panel is inactive via usePanelVisible)
  useEffect(() => {
    if (!panelVisible || webglError) return;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let rafId = 0;
    const tempVec = new THREE.Vector3();

    const animate = (ts: number) => {
      const renderer = rendererRef.current;
      const scene = sceneRef.current;
      const camera = cameraRef.current;
      const controls = controlsRef.current;
      const instances = instancesRef.current;
      if (!renderer || !scene || !camera || !controls || !instances) return;

      // Coalesce React hover HUD updates to at most once per animation frame (zero pointermove churn)
      if (hoverDirtyRef.current) {
        hoverDirtyRef.current = false;
        const hk = hoveredKeyRef.current;
        setHoveredNode(hk ? graphRef.current.nodeByKey.get(hk) ?? null : null);
        setHudRight(hudRightRef.current);
      }

      const t = ts * 0.001;
      const currentGraph = graphRef.current;
      const bodies = bodiesRef.current;
      const meshes = instances.records;
      const {
        metric: activeMetric,
        selectedKey: activeSelected,
        languageFilter: activeLang,
        depthFilter: activeDepth,
        clustersOnlyFilter: activeClustersOnly,
        searchQuery: activeSearch,
        showLabels: activeLabels,
        autoRotate: activeAutoRotate,
        layoutMode: activeLayout,
        gravityEnabled: activeGravity,
        xrayActive: activeXray,
      } = propsRef.current;

      const isGrid = activeLayout === 'grid' && gridLayoutRef.current !== null;
      if (isGrid && gridLayoutRef.current) {
        const lerp = reducedMotion ? 1 : 0.16;
        for (const [key, pt] of gridLayoutRef.current.positions) {
          const b = bodies.get(key);
          if (!b) continue;
          b.x += (pt.x - b.x) * lerp;
          b.y += (pt.y - b.y) * lerp;
          b.z += (pt.z - b.z) * lerp;
          b.vx = 0;
          b.vy = 0;
          b.vz = 0;
        }
      } else {
        simulation.tick(
          currentGraph,
          bodies,
          draggingNodeKeyRef.current ?? hoveredKeyRef.current,
          reducedMotion,
          ts,
          activeGravity
        );
      }

      // Smooth camera fly-to
      if (initialFitFrames.current > 0 && --initialFitFrames.current === 0) fitCamera3D(reducedMotion);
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
        !isGrid &&
        activeAutoRotate &&
        !reducedMotion &&
        !hoveredKeyRef.current &&
        !draggingNodeKeyRef.current &&
        !flyTargetRef.current.active;
      controls.update();

      // Zoom-adaptive fog: subtle depth up close, fades smoothly to 0 as user pulls back
      if (scene.fog instanceof THREE.FogExp2) {
        const camDist = camera.position.distanceTo(controls.target);
        scene.fog.density = computeAdaptive3DFogDensity(camDist, isGrid);
      }

      const hasFilter = Boolean(
        activeLang || activeDepth !== null || activeClustersOnly || activeSearch.trim()
      );
      const hoveredKey = hoveredKeyRef.current;

      const gl3d = gridLayoutRef.current;
      const isFilteredGrid = Boolean(isGrid && (gl3d?.filteredLanguage || gl3d?.clustersOnly));

      // Update mesh transforms, subtle floating bob, cube rotation & filter dimming
      for (const node of currentGraph.nodes) {
        const b = bodies.get(node.key);
        const rec = meshes.get(node.key);
        if (!b || !rec) continue;

        if (isFilteredGrid && !gl3d!.positions.has(node.key)) {
          instances.update(rec, 0, 0, 0, 0, 0, 0, false);
          continue;
        }

        const isHovered = hoveredKey === node.key;
        const isSelected = activeSelected === node.key;
        const matches =
          !hasFilter ||
          nodeMatchesAtlasFilters(node, activeLang, activeDepth, activeSearch, activeClustersOnly);
        const dimmed =
          hasFilter && !matches && !isHovered && (activeDepth !== null || activeClustersOnly || !isSelected);

        const isStatic = isGrid || reducedMotion || isHovered || Boolean(b.pinned) || draggingNodeKeyRef.current === node.key;
        const bobY = isStatic ? 0 : Math.sin(t * 1.15 + b.phase) * 2.4;
        const bobX = isStatic ? 0 : Math.cos(t * 0.8 + b.phase * 1.2) * 1.4;
        rec.position.set(b.x + bobX, b.y + bobY, b.z);

        const radius = displayRadius(node, ts);
        const baseScale = node.kind === 'file' || node.kind === 'cluster' ? radius * 1.85 : radius;
        const boost = isHovered ? 1.14 : isSelected && !dimmed ? 1.07 : 1;
        const isBox = node.kind === 'file' || node.kind === 'cluster';
        const spin = reducedMotion ? 0 : t * (isBox ? (isGrid ? 0.25 : 0.45) : 0.22) + b.phase;
        const tilt = reducedMotion || !isBox ? 0 : Math.sin(t * 0.32 + b.phase) * (isGrid ? 0.18 : 0.35);
        const fade = node.transition?.exiting ? radius / node.transition.from : 1;
        const isHot = (node.touches ?? 0) >= 3;
        const heatBeat = isHot && !reducedMotion ? 0.5 + 0.5 * Math.sin(t * 3.1 + b.phase) : 0.5;
        const baseLight = isHot
          ? 0.44 + heatBeat * 0.3
          : node.kind === 'repo'
            ? 0.28
            : 0.2;
        const light = isHovered ? 0.68 : dimmed ? 0.03 : isSelected ? 0.48 : baseLight;
        const outline = dimmed ? (activeXray ? 0.04 : 0.08) : isHovered || isSelected ? 0.98 : 0.65;
        const opacity = (dimmed ? (activeXray ? 0.06 : 0.14) : 0.96) * fade;
        instances.update(rec, baseScale * boost, spin, tilt, light, opacity, outline * fade, !dimmed);
      }
      instances.flush(
        (node) =>
          !hasFilter ||
          nodeMatchesAtlasFilters(node, activeLang, activeDepth, activeSearch, activeClustersOnly),
        isGrid
      );
      renderer.render(scene, camera);

      // Project 3D Grid section headers cleanly onto viewport
      const wView = renderer.domElement.clientWidth;
      const hView = renderer.domElement.clientHeight;
      const updateSection3D = (
        el: HTMLDivElement | null,
        sec: NonNullable<AtlasGridLayoutResult['folders']> | null,
        prefix: string
      ) => {
        if (!el) return;
        if (!isGrid || !sec) {
          el.style.display = 'none';
          return;
        }
        tempVec.set(sec.headerX, sec.headerY, 0).project(camera);
        if (tempVec.z > 1 || tempVec.z < -1) {
          el.style.display = 'none';
          return;
        }
        const sx = (tempVec.x * 0.5 + 0.5) * wView;
        const sy = (-tempVec.y * 0.5 + 0.5) * hView - 3;
        if (sy < 18 || sy > hView + 20) {
          el.style.display = 'none';
          return;
        }
        el.style.display = 'inline-flex';
        el.style.transform = `translate3d(${Math.max(0, Math.min(wView, sx)).toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
        const nextText = tr('{0} · {1} (mayor → menor)', prefix, sec.count);
        if (el.textContent !== nextText) el.textContent = nextText;
      };
      updateSection3D(foldersHeaderRef.current, gl3d?.folders ?? null, tr('● CARPETAS Y REPOS'));
      updateSection3D(
        filesHeaderRef.current,
        gl3d?.files ?? null,
        gl3d?.clustersOnly
          ? tr('■ PACKS SIN DESPLEGAR (+N)')
          : gl3d?.filteredLanguage
            ? tr('■ ARCHIVOS · {0}', gl3d.filteredLanguage)
            : tr('■ ARCHIVOS')
      );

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
        const denseGrid = isGrid && hView / (2 * Math.tan(camera.fov * Math.PI / 360) * camera.position.distanceTo(controls.target)) < 0.4;

        for (const node of currentGraph.nodes) {
          if (node.transition?.exiting) continue;
          if (isFilteredGrid && !gl3d!.positions.has(node.key)) continue;
          const isHovered = hoveredKey === node.key;
          const isSelected = activeSelected === node.key;
          const matches =
            !hasFilter ||
            nodeMatchesAtlasFilters(node, activeLang, activeDepth, activeSearch, activeClustersOnly);

          const shouldLabel =
            isHovered ||
            isSelected ||
            node.kind === 'repo' ||
            node.kind === 'cluster' ||
            (hasFilter && matches && node.kind === 'dir') ||
            (activeLabels && (node.kind === 'dir' || (isGrid && node.kind === 'file')));

          if (!shouldLabel || (denseGrid && !isHovered)) continue;
          const rec = meshes.get(node.key);
          if (!rec) continue;

          tempVec.copy(rec.position);
          tempVec.y -= node.radius * (node.kind === 'file' ? 1.45 : 1.38);
          tempVec.project(camera);

          // Behind camera or outside safe canvas margins -> skip
          if (tempVec.z > 1 || tempVec.z < -1) continue;
          const sx = (tempVec.x * 0.5 + 0.5) * w;
          const sy = (-tempVec.y * 0.5 + 0.5) * h;
          if (!isHovered && !isSelected && (sx < 38 || sx > w - 38 || sy < 34 || sy > h - 22)) {
            continue;
          }

          const clusterFolder =
            node.kind === 'cluster' && activeClustersOnly
              ? node.clusterFolderPath?.split('/').pop() || node.repoFullName.split('/').pop()
              : null;
          const text = clusterFolder
            ? `${node.name} · ${clusterFolder}`
            : node.kind === 'repo' || node.kind === 'dir'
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

        // Priority order: hovered > matched filter > selected > repo roots > shallow depth > closest to camera > largest
        candidates.sort((a, b) => {
          if (a.isHovered !== b.isHovered) return a.isHovered ? -1 : 1;
          if (hasFilter && a.matches !== b.matches) return a.matches ? -1 : 1;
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
          const isActiveSelected =
            c.isSelected && !(hasFilter && !c.matches && (activeDepth !== null || activeClustersOnly));
          if (used >= 96 && !c.isHovered && !isActiveSelected) break;
          const padX = 6;
          const padY = 4;
          const x1 = c.sx - c.estW / 2 - padX;
          const x2 = c.sx + c.estW / 2 + padX;
          const y1 = c.sy - padY;
          const y2 = c.sy + c.estH + padY;

          if (!c.isHovered && !isActiveSelected) {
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

          let slot = pool[used];
          if (!slot) {
            const el = document.createElement('div');
            el.className =
              'pointer-events-none absolute whitespace-nowrap rounded px-1.5 py-0.5 font-mono leading-none';
            overlay.appendChild(el);
            slot = {
              el,
              visible: false,
              text: '',
              zIndex: '',
              opacity: '',
              fontSize: '',
              fontWeight: '',
              color: '',
              bg: '',
              border: '',
            };
            pool.push(slot);
          }

          const { el } = slot;
          const dimmed =
            hasFilter && !c.matches && !c.isHovered && (activeDepth !== null || activeClustersOnly || !c.isSelected);
          const nextZ = c.isHovered ? '30' : c.isSelected && !dimmed ? '20' : c.matches && hasFilter ? '12' : c.node.kind === 'repo' ? '10' : '1';
          const nextOpacity = dimmed ? '0.18' : c.isHovered || c.isSelected ? '1' : '0.92';
          const nextFontSize = c.node.kind === 'repo' ? '11.5px' : '10px';
          const nextFontWeight = c.node.kind === 'repo' || c.isHovered ? '700' : '500';
          const nextColor = c.isHovered || (c.isSelected && !dimmed) ? '#ffffff' : '#e4e4e7';
          const nextBg = c.isHovered || (c.isSelected && !dimmed) ? 'rgba(17,17,26,0.94)' : 'rgba(9,9,14,0.78)';
          const nextBorder =
            c.isHovered || (c.isSelected && !dimmed)
              ? `1px solid ${c.node.color}`
              : '1px solid rgba(255,255,255,0.1)';

          if (slot.text !== c.text) {
            el.textContent = c.text;
            slot.text = c.text;
          }
          if (!slot.visible) {
            el.style.display = 'block';
            slot.visible = true;
          }
          if (slot.zIndex !== nextZ) {
            el.style.zIndex = nextZ;
            slot.zIndex = nextZ;
          }
          el.style.transform = `translate(-50%, 0) translate3d(${c.sx.toFixed(1)}px, ${c.sy.toFixed(1)}px, 0)`;
          if (slot.opacity !== nextOpacity) {
            el.style.opacity = nextOpacity;
            slot.opacity = nextOpacity;
          }
          if (slot.fontSize !== nextFontSize) {
            el.style.fontSize = nextFontSize;
            slot.fontSize = nextFontSize;
          }
          if (slot.fontWeight !== nextFontWeight) {
            el.style.fontWeight = nextFontWeight;
            slot.fontWeight = nextFontWeight;
          }
          if (slot.color !== nextColor) {
            el.style.color = nextColor;
            slot.color = nextColor;
          }
          if (slot.bg !== nextBg) {
            el.style.backgroundColor = nextBg;
            slot.bg = nextBg;
          }
          if (slot.border !== nextBorder) {
            el.style.border = nextBorder;
            slot.border = nextBorder;
          }
          used += 1;
        }

        for (let i = used; i < pool.length; i += 1) {
          if (pool[i].visible) {
            pool[i].el.style.display = 'none';
            pool[i].visible = false;
          }
        }
      }

      rafId = requestAnimationFrame(animate);
    };

    rafId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(rafId);
  }, [panelVisible, webglError, fitCamera3D]);

  const zoomStep = (multiplier: number) => {
    initialFitFrames.current = 0;
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    flyTargetRef.current.active = false;
    const offset = cam.position.clone().sub(ctrl.target);
    const nextLen = Math.min(8200, Math.max(95, offset.length() * multiplier));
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
          {tr('Cambiar a vista 2D')}
        </button>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full overflow-hidden bg-[#08080e]"
      aria-label={tr('Mapa flotante 3D WebGL de repositorios, carpetas y archivos')}
    >
      {/* Crisp projected Retina HTML labels layer */}
      <div ref={labelOverlayRef} className="pointer-events-none absolute inset-0 z-10 overflow-hidden" />
      <div
        ref={foldersHeaderRef}
        style={{ display: 'none' }}
        className="pointer-events-none absolute left-0 top-0 z-10 max-w-full items-center truncate rounded-md border border-indigo-400/35 bg-[#12121f]/90 px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-indigo-200 backdrop-blur-sm"
      />
      <div
        ref={filesHeaderRef}
        style={{ display: 'none' }}
        className="pointer-events-none absolute left-0 top-0 z-10 max-w-full items-center truncate rounded-md border border-sky-400/35 bg-[#12121f]/90 px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-sky-200 backdrop-blur-sm"
      />
      {focusPulseSeq !== null && (
        <span
          key={`focus-3d-${focusPulseSeq}`}
          aria-hidden="true"
          className="rp-focus-ripple left-1/2 top-1/2 z-10"
        />
      )}

      {layoutMode === 'grid' &&
        languageFilter &&
        depthFilter === null &&
        !graph.nodes.some((n) => n.kind === 'file' && n.fileEntry?.language === languageFilter) && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6">
            <div className="rounded-xl border border-zinc-800/90 bg-[#101019]/92 px-4 py-3 text-center text-xs text-zinc-300 shadow-xl backdrop-blur-md">
              {tr('No hay archivos de')} <strong className="text-white">{translateLabel(languageFilter)}</strong> {tr('en los nodos desplegados actualmente.')}
              <div className="mt-1 text-[11px] text-zinc-400">
                {tr('Pulsa')} <strong>{tr('Desplegar')}</strong> {tr('para abrir más carpetas o quita el filtro para ver la cuadrícula completa.')}
              </div>
            </div>
          </div>
        )}

      {/* Top-left 3D interaction hint */}
      <div className="rp-atlas-hint pointer-events-none absolute left-3 top-3 z-20 max-w-[calc(100%-175px)] truncate rounded-lg border border-zinc-800/80 bg-zinc-950/75 px-2.5 py-1 text-[10px] text-zinc-400 backdrop-blur-sm">
        {layoutMode === 'grid'
          ? tr('3D WebGL · Cuadrícula mayor → menor · Hover archivo: vista previa · Doble clic: abrir · Arrastrar: orbitar 3D')
          : tr('3D WebGL · Clic bola: desplegar · Doble clic archivo: código / imagen · Arrastrar fondo: orbitar 360° · Rueda: zoom')}
      </div>

      {/* Top-right 3D zoom, frame & real fullscreen controls */}
      <div className="absolute right-3 top-3 z-20 flex items-center gap-1 rounded-xl border border-zinc-800/90 bg-zinc-950/85 p-1 backdrop-blur-sm">
        <button
          type="button"
          onClick={() => zoomStep(0.78)}
          title={tr('Acercar')}
          aria-label={tr('Acercar cámara 3D')}
          className="rounded-lg p-1.5 text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => zoomStep(1.28)}
          title={tr('Alejar')}
          aria-label={tr('Alejar cámara 3D')}
          className="rounded-lg p-1.5 text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => fitCamera3D(false)}
          title={tr('Encuadrar todo en el lienzo')}
          aria-label={tr('Encuadrar vista 3D')}
          className="rounded-lg p-1.5 text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
        >
          <Focus className="h-3.5 w-3.5" />
        </button>
        <div className="mx-0.5 h-4 w-px bg-zinc-800" />
        <button
          type="button"
          onClick={onToggleFullscreen}
          title={isFullscreen ? tr('Salir de pantalla completa (Esc)') : tr('Pantalla completa')}
          aria-label={isFullscreen ? tr('Salir de pantalla completa') : tr('Abrir en pantalla completa')}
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
