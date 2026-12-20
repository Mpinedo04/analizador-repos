import { tr, translateLabel } from '../../i18n';
import { Focus, Maximize2, Minimize2, Minus, Plus } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import type { AtlasRepoModel, AtlasSizeMetric } from '../../types/github';
import {
  computeAtlasGridLayout,
  fitAtlasGrid,
  MIN_GRID_ZOOM,
  type AtlasGridLayoutResult,
  type AtlasLayoutMode,
} from '../../utils/atlasGridLayout';
import { WORKER_THRESHOLD } from '../../utils/atlasSimulation';
import { formatBytes } from '../../utils/codeAtlas';
import type { AtlasGraphNode, AtlasVisibleGraph, PhysicsBody } from '../../utils/codeAtlasPhysics';
import {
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
import { AtlasInstances2D, hitTest2DWorld } from './AtlasInstances2D';
import { useAtlasSimulation } from './useAtlasSimulation';

interface CodeAtlas2DWebGLCanvasProps {
  graph: AtlasVisibleGraph;
  reposByFullName: Map<string, AtlasRepoModel>;
  metric: AtlasSizeMetric;
  selectedKey: string | null;
  languageFilter: string | null;
  depthFilter?: number | null;
  clustersOnlyFilter?: boolean;
  searchQuery: string;
  showLabels: boolean;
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
  onFallbackToCanvas: () => void;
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

const MAX_LABELS = 96;

function shortNodeMetric(node: AtlasGraphNode, metric: AtlasSizeMetric): string {
  if (node.touches !== undefined) {
    return node.touches === 0 && node.partialHeat
      ? tr('Sin datos')
      : `${node.touches}${node.partialHeat ? '+' : ''} ${node.touches === 1 && !node.partialHeat ? 'commit' : 'commits'}`;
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

export default function CodeAtlas2DWebGLCanvas({
  graph,
  reposByFullName,
  metric,
  selectedKey,
  languageFilter,
  depthFilter = null,
  clustersOnlyFilter = false,
  searchQuery,
  showLabels,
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
  onFallbackToCanvas,
}: CodeAtlas2DWebGLCanvasProps) {
  const panelVisible = usePanelVisible();
  const simulation = useAtlasSimulation(false, panelVisible);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const labelOverlayRef = useRef<HTMLDivElement | null>(null);
  const foldersHeaderRef = useRef<HTMLDivElement | null>(null);
  const filesHeaderRef = useRef<HTMLDivElement | null>(null);
  const labelPoolRef = useRef<LabelPoolSlot[]>([]);
  const gridLayoutRef = useRef<AtlasGridLayoutResult | null>(null);
  const lastClickRef = useRef<{ key: string; time: number }>({ key: '', time: 0 });

  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.OrthographicCamera | null>(null);
  const instancesRef = useRef<AtlasInstances2D | null>(null);

  const bodiesRef = useRef<Map<string, PhysicsBody>>(new Map());
  const graphRef = useRef<AtlasVisibleGraph>(graph);
  const camStateRef = useRef({
    x: 0,
    y: 0,
    zoom: 1,
    targetX: 0,
    targetY: 0,
    targetZoom: 1,
    width: 1,
    height: 1,
  });

  const dragRef = useRef<{
    active: boolean;
    mode: 'pan' | 'node';
    nodeKey: string | null;
    moved: boolean;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    camStartX: number;
    camStartY: number;
  }>({
    active: false,
    mode: 'pan',
    nodeKey: null,
    moved: false,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    camStartX: 0,
    camStartY: 0,
  });

  const hoveredKeyRef = useRef<string | null>(null);
  const draggingNodeKeyRef = useRef<string | null>(null);
  const hoverDirtyRef = useRef(false);
  const hudRightRef = useRef(false);
  const [hoveredNode, setHoveredNode] = useState<AtlasGraphNode | null>(null);
  const [isDraggingNode, setIsDraggingNode] = useState(false);
  const [hudRight, setHudRight] = useState(false);
  const [focusPulse, setFocusPulse] = useState<{ key: string; seq: number; x: number; y: number } | null>(null);

  const propsRef = useRef({
    metric,
    selectedKey,
    languageFilter,
    depthFilter,
    clustersOnlyFilter,
    searchQuery,
    showLabels,
    layoutMode,
    gravityEnabled,
    xrayActive,
    onUserInteract,
    onNodeClick,
    onFileDoubleClick,
    onPinnedCountChange,
    onFallbackToCanvas,
  });
  propsRef.current = {
    metric,
    selectedKey,
    languageFilter,
    depthFilter,
    clustersOnlyFilter,
    searchQuery,
    showLabels,
    layoutMode,
    gravityEnabled,
    xrayActive,
    onUserInteract,
    onNodeClick,
    onFileDoubleClick,
    onPinnedCountChange,
    onFallbackToCanvas,
  };

  const syncInstances = useCallback((current: AtlasVisibleGraph) => {
    const scene = sceneRef.current;
    if (!scene) return;
    const count = Math.max(64, current.nodes.length);
    const arcs = Math.max(64, current.nodes.reduce((sum, n) => sum + (n.kind === 'file' || n.kind === 'cluster' ? 0 : n.languageRing.length), 0));
    const edges = Math.max(64, current.edges.length);
    const prev = instancesRef.current;

    if (!prev || prev.capacity < count || prev.ringCapacity < arcs || prev.edgeCapacity < edges) {
      prev?.dispose();
      instancesRef.current = new AtlasInstances2D(
        scene,
        Math.max(prev?.capacity ?? 64, THREE.MathUtils.ceilPowerOfTwo(count)),
        Math.max(prev?.ringCapacity ?? 64, THREE.MathUtils.ceilPowerOfTwo(arcs)),
        Math.max(prev?.edgeCapacity ?? 64, THREE.MathUtils.ceilPowerOfTwo(edges))
      );
    }
    instancesRef.current!.sync(current);
  }, []);

  const fitView = useCallback(() => {
    const container = containerRef.current;
    const bodies = bodiesRef.current;
    const nodes = graphRef.current.nodes;
    if (!container || nodes.length === 0) return;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    if (propsRef.current.layoutMode === 'grid' && gridLayoutRef.current) {
      const { zoom, centerY } = fitAtlasGrid(gridLayoutRef.current, container.clientWidth, container.clientHeight);
      camStateRef.current.targetX = 0;
      camStateRef.current.targetY = centerY;
      camStateRef.current.targetZoom = zoom;
      return;
    }
    for (const node of nodes) {
      const b = bodies.get(node.key);
      if (!b) continue;
      const pad = node.radius + 38;
      minX = Math.min(minX, b.x - pad);
      maxX = Math.max(maxX, b.x + pad);
      minY = Math.min(minY, b.y - pad);
      maxY = Math.max(maxY, b.y + pad);
    }

    if (!Number.isFinite(minX)) return;
    const rect = container.getBoundingClientRect();
    const spanX = Math.max(180, maxX - minX);
    const spanY = Math.max(180, maxY - minY);
    const fitZoom = Math.min((rect.width - 70) / spanX, (rect.height - (rect.width < 600 ? 94 : 144)) / spanY);
    const nextZoom = Math.min(1.65, Math.max(0.16, fitZoom));

    camStateRef.current.targetX = (minX + maxX) / 2;
    camStateRef.current.targetY = (minY + maxY) / 2;
    camStateRef.current.targetZoom = nextZoom;
  }, []);

  // Initialize Three.js Orthographic WebGL context once (falls back seamlessly to Canvas 2D on error)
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
      propsRef.current.onFallbackToCanvas();
      return;
    }

    const rect = container.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    camStateRef.current.width = w;
    camStateRef.current.height = h;

    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(w, h);
    renderer.setClearColor(0x08080c, 1);
    renderer.domElement.className = 'block h-full w-full touch-none';
    renderer.domElement.setAttribute('aria-label', tr('Mapa flotante 2D WebGL de repositorios, carpetas y archivos'));
    container.insertBefore(renderer.domElement, container.firstChild);
    rendererRef.current = renderer;

    const scene = new THREE.Scene();
    sceneRef.current = scene;

    const camera = new THREE.OrthographicCamera(-w / 2, w / 2, h / 2, -h / 2, -100, 100);
    camera.position.set(0, 0, 10);
    cameraRef.current = camera;

    // Initial sync & warm-up (only synchronous on small graphs; large graphs warm up inside Worker)
    syncPhysicsBodies(graphRef.current, bodiesRef.current, false);
    if (graphRef.current.nodes.length < WORKER_THRESHOLD) {
      warmUpPhysics(graphRef.current, bodiesRef.current, { is3D: false, maxSteps: 10, budgetMs: 4 });
    }
    syncInstances(graphRef.current);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      propsRef.current.onFallbackToCanvas();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    const hitTestClient = (clientX: number, clientY: number): AtlasGraphNode | null => {
      const bounds = renderer.domElement.getBoundingClientRect();
      const sx = clientX - bounds.left;
      const sy = clientY - bounds.top;
      const cam = camStateRef.current;
      const wx = (sx - bounds.width / 2) / cam.zoom + cam.x;
      const wy = (sy - bounds.height / 2) / cam.zoom + cam.y;
      const visibleKeys =
        propsRef.current.layoutMode === 'grid' &&
        (gridLayoutRef.current?.filteredLanguage || gridLayoutRef.current?.clustersOnly)
          ? gridLayoutRef.current.positions
          : null;
      return hitTest2DWorld(graphRef.current, bodiesRef.current, wx, wy, cam.zoom, visibleKeys);
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      propsRef.current.onUserInteract?.();
      renderer.domElement.setPointerCapture(e.pointerId);
      const hit = hitTestClient(e.clientX, e.clientY);
      if (hit && propsRef.current.layoutMode !== 'grid') {
        dragRef.current = {
          active: true,
          mode: 'node',
          nodeKey: hit.key,
          moved: false,
          startX: e.clientX,
          startY: e.clientY,
          lastX: e.clientX,
          lastY: e.clientY,
          camStartX: camStateRef.current.targetX,
          camStartY: camStateRef.current.targetY,
        };
      } else {
        dragRef.current = {
          active: true,
          mode: 'pan',
          nodeKey: hit?.key ?? null,
          moved: false,
          startX: e.clientX,
          startY: e.clientY,
          lastX: e.clientX,
          lastY: e.clientY,
          camStartX: camStateRef.current.targetX,
          camStartY: camStateRef.current.targetY,
        };
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (drag.active) {
        const totalDist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
        if (totalDist > 4) {
          if (!drag.moved && drag.mode === 'node' && drag.nodeKey) {
            draggingNodeKeyRef.current = drag.nodeKey;
            setIsDraggingNode(true);
            renderer.domElement.style.cursor = 'grabbing';
          }
          drag.moved = true;
        }
        if (drag.moved) {
          if (drag.mode === 'node' && drag.nodeKey) {
            const dxWorld = (e.clientX - drag.lastX) / camStateRef.current.zoom;
            const dyWorld = (e.clientY - drag.lastY) / camStateRef.current.zoom;
            drag.lastX = e.clientX;
            drag.lastY = e.clientY;
            const movedKeys = translateSubtree(
              graphRef.current,
              bodiesRef.current,
              drag.nodeKey,
              dxWorld,
              dyWorld,
              0
            );
            simulation.markManualMove(movedKeys);
            propsRef.current.onPinnedCountChange(countPinnedBodies(bodiesRef.current));
          } else {
            const dx = (e.clientX - drag.startX) / camStateRef.current.zoom;
            const dy = (e.clientY - drag.startY) / camStateRef.current.zoom;
            camStateRef.current.targetX = drag.camStartX - dx;
            camStateRef.current.targetY = drag.camStartY - dy;
          }
        }
        return;
      }

      const hit = hitTestClient(e.clientX, e.clientY);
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
        const nextRight = e.clientX - bounds.left < bounds.width * 0.48;
        if (nextRight !== hudRightRef.current) {
          hudRightRef.current = nextRight;
          hoverDirtyRef.current = true;
        }
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const wasMoved = dragRef.current.moved;
      const draggedKey = dragRef.current.nodeKey;
      dragRef.current.active = false;
      dragRef.current.nodeKey = null;
      draggingNodeKeyRef.current = null;
      setIsDraggingNode(false);
      renderer.domElement.style.cursor = hoveredKeyRef.current
        ? propsRef.current.layoutMode === 'grid'
          ? 'pointer'
          : 'grab'
        : 'move';
      try {
        renderer.domElement.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      if (!wasMoved) {
        const hit =
          draggedKey
            ? graphRef.current.nodeByKey.get(draggedKey) ?? null
            : hitTestClient(e.clientX, e.clientY);
        if (hit) {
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
        }
      }
    };

    const onPointerLeave = () => {
      if (!dragRef.current.active) {
        if (hoveredKeyRef.current !== null) {
          hoveredKeyRef.current = null;
          hoverDirtyRef.current = true;
        }
      }
    };

    // Native non-passive wheel listener: smooth zoom toward pointer with ZERO console warnings!
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      propsRef.current.onUserInteract?.();
      const bounds = renderer.domElement.getBoundingClientRect();
      const cam = camStateRef.current;
      const factor = e.deltaY < 0 ? 1.16 : 0.86;
      const nextZoom = Math.min(3.5, Math.max(gridLayoutRef.current ? MIN_GRID_ZOOM : 0.14, cam.targetZoom * factor));
      if (nextZoom === cam.targetZoom) return;

      // Zoom subtly toward cursor position for effortless deep-tree inspection
      const mx = e.clientX - bounds.left - bounds.width / 2;
      const my = e.clientY - bounds.top - bounds.height / 2;
      const worldBeforeX = mx / cam.targetZoom + cam.targetX;
      const worldBeforeY = my / cam.targetZoom + cam.targetY;
      cam.targetZoom = nextZoom;
      cam.targetX = worldBeforeX - mx / nextZoom;
      cam.targetY = worldBeforeY - my / nextZoom;
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointercancel', onPointerUp);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });

    const ro = new ResizeObserver(() => {
      const r = container.getBoundingClientRect();
      const nw = Math.max(1, r.width);
      const nh = Math.max(1, r.height);
      camStateRef.current.width = nw;
      camStateRef.current.height = nh;
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      renderer.setSize(nw, nh);
      if (gridLayoutRef.current && r.width && r.height) fitView();
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointercancel', onPointerUp);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      renderer.domElement.removeEventListener('wheel', onWheel);

      instancesRef.current?.dispose();
      instancesRef.current = null;
      renderer.dispose();
      if (renderer.domElement.parentNode) {
        renderer.domElement.parentNode.removeChild(renderer.domElement);
      }
      rendererRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
    };
  }, [syncInstances, simulation]);

  // Sync physics bodies & GPU instances whenever visible graph updates
  useEffect(() => {
    graphRef.current = graph;
    const spawned = syncPhysicsBodies(graph, bodiesRef.current, false);
    if (layoutMode === 'grid') {
      const gridLang = !clustersOnlyFilter && depthFilter === null ? languageFilter : null;
      gridLayoutRef.current = computeAtlasGridLayout(graph, false, gridLang, clustersOnlyFilter);
      if (spawned > 0) {
        // Place newly revealed nodes near their grid target so expansion feels immediate
        for (const [k, pt] of gridLayoutRef.current.positions) {
          const b = bodiesRef.current.get(k);
          if (b && Math.hypot(b.x, b.y) < 1) {
            b.x = pt.x;
            b.y = pt.y;
          }
        }
      }
    } else {
      gridLayoutRef.current = null;
      if (spawned > 0 && graph.nodes.length < WORKER_THRESHOLD) {
        warmUpPhysics(graph, bodiesRef.current, {
          is3D: false,
          maxSteps: 6,
          budgetMs: 4,
          gravityEnabled,
        });
      }
      if (spawned > 0) simulation.wake();
    }
    syncInstances(graph);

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
  }, [graph, layoutMode, languageFilter, depthFilter, clustersOnlyFilter, gravityEnabled, syncInstances, simulation]);

  // Reframe smoothly whenever switching between Graph and Grid layout or toggling filters in Grid
  useEffect(() => {
    if (layoutMode === 'grid') {
      const gridLang = !clustersOnlyFilter && depthFilter === null ? languageFilter : null;
      gridLayoutRef.current = computeAtlasGridLayout(graphRef.current, false, gridLang, clustersOnlyFilter);
      if (
        hoveredKeyRef.current &&
        (gridLayoutRef.current.filteredLanguage || gridLayoutRef.current.clustersOnly) &&
        !gridLayoutRef.current.positions.has(hoveredKeyRef.current)
      ) {
        hoveredKeyRef.current = null;
        setHoveredNode(null);
      }
      fitView();
    } else {
      gridLayoutRef.current = null;
      simulation.wake();
      const timer = setTimeout(fitView, 160);
      return () => clearTimeout(timer);
    }
  }, [layoutMode, languageFilter, depthFilter, clustersOnlyFilter, fitView, simulation]);

  useEffect(() => {
    if (unpinSignal > 0) {
      unpinAllBodies(bodiesRef.current);
      simulation.invalidate();
      propsRef.current.onPinnedCountChange(0);
    }
  }, [unpinSignal, simulation]);

  useEffect(() => {
    if (fitSignal > 0) fitView();
  }, [fitSignal, fitView]);

  const hasNodes = graph.nodes.length > 0;
  useEffect(() => {
    if (!hasNodes) return;
    const timer = setTimeout(fitView, 150);
    return () => clearTimeout(timer);
  }, [hasNodes, fitView]);

  useEffect(() => {
    if (!focusRequest) return;
    const b = bodiesRef.current.get(focusRequest.key);
    if (!b) return;
    const cam = camStateRef.current;
    cam.targetX = b.x;
    cam.targetY = b.y;
    cam.targetZoom = Math.max(cam.targetZoom, 1.15);
    setFocusPulse({
      key: focusRequest.key,
      seq: focusRequest.seq,
      x: cam.width / 2,
      y: cam.height / 2,
    });
    const timer = setTimeout(() => setFocusPulse((prev) => (prev?.seq === focusRequest.seq ? null : prev)), 760);
    return () => clearTimeout(timer);
  }, [focusRequest]);

  // 60fps WebGL orthographic animation loop (suspended automatically when tab is hidden)
  useEffect(() => {
    if (!panelVisible) return;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let rafId = 0;

    const animate = (ts: number) => {
      const renderer = rendererRef.current;
      const scene = sceneRef.current;
      const camera = cameraRef.current;
      const instances = instancesRef.current;
      if (!renderer || !scene || !camera || !instances) {
        rafId = requestAnimationFrame(animate);
        return;
      }

      // Coalesce React hover HUD updates to at most once per animation frame (0 pointermove churn)
      if (hoverDirtyRef.current) {
        hoverDirtyRef.current = false;
        const hk = hoveredKeyRef.current;
        setHoveredNode(hk ? graphRef.current.nodeByKey.get(hk) ?? null : null);
        setHudRight(hudRightRef.current);
      }

      const frameTime = ts * 0.001;
      const currentGraph = graphRef.current;
      const bodies = bodiesRef.current;
      const records = instances.records;
      const cam = camStateRef.current;
      const {
        metric: activeMetric,
        selectedKey: activeSelected,
        languageFilter: activeLang,
        depthFilter: activeDepth,
        clustersOnlyFilter: activeClustersOnly,
        searchQuery: activeSearch,
        showLabels: activeLabels,
        layoutMode: activeLayout,
        gravityEnabled: activeGravity,
        xrayActive: activeXray,
      } = propsRef.current;

      const isGrid = activeLayout === 'grid' && gridLayoutRef.current !== null;
      if (isGrid && gridLayoutRef.current) {
        const lerp = reducedMotion ? 1 : 0.18;
        for (const [key, pt] of gridLayoutRef.current.positions) {
          const b = bodies.get(key);
          if (!b) continue;
          b.x += (pt.x - b.x) * lerp;
          b.y += (pt.y - b.y) * lerp;
          b.vx = 0;
          b.vy = 0;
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

      // Smooth camera interpolation
      cam.x += (cam.targetX - cam.x) * 0.14;
      cam.y += (cam.targetY - cam.y) * 0.14;
      cam.zoom += (cam.targetZoom - cam.zoom) * 0.14;

      const width = cam.width;
      const height = cam.height;
      const dpr = renderer.getPixelRatio();
      const halfW = width / (2 * cam.zoom);
      const halfH = height / (2 * cam.zoom);

      camera.left = cam.x - halfW;
      camera.right = cam.x + halfW;
      camera.top = -cam.y + halfH;
      camera.bottom = -cam.y - halfH;
      camera.updateProjectionMatrix();

      instances.updateBackdrop(
        width,
        height,
        cam.x,
        cam.y,
        cam.zoom,
        dpr,
        reducedMotion ? 0 : frameTime
      );

      const hasFilter = Boolean(
        activeLang || activeDepth !== null || activeClustersOnly || activeSearch.trim()
      );
      const hoveredKey = hoveredKeyRef.current;
      const draggingKey = draggingNodeKeyRef.current;

      // Ancestor highlight chain for hovered or selected node
      const focusPathSet = new Set<string>();
      const traceKey = hoveredKey ?? activeSelected;
      if (traceKey) {
        let cursor: string | null = traceKey;
        while (cursor) {
          focusPathSet.add(cursor);
          cursor = currentGraph.nodeByKey.get(cursor)?.parentKey ?? null;
        }
      }

      const gl = gridLayoutRef.current;
      const isFilteredGrid = Boolean(isGrid && (gl?.filteredLanguage || gl?.clustersOnly));

      for (let i = 0; i < currentGraph.nodes.length; i += 1) {
        const node = currentGraph.nodes[i];
        const b = bodies.get(node.key);
        const rec = records.get(node.key);
        if (!b || !rec) continue;

        if (isFilteredGrid && !gl!.positions.has(node.key)) {
          instances.updateNode(rec, node, b.x, b.y, 0, 0, false, false, false, cam.zoom);
          continue;
        }

        const isHovered = hoveredKey === node.key;
        const isSelected = activeSelected === node.key;
        const fixed = isGrid || reducedMotion || Boolean(b.pinned) || draggingKey === node.key || isHovered;
        const px = b.x + (fixed ? 0 : Math.cos(frameTime * 0.85 + b.phase) * 1.8);
        const py = b.y + (fixed ? 0 : Math.sin(frameTime * 1.15 + b.phase * 1.3) * 2.1);

        const matches =
          !hasFilter ||
          nodeMatchesAtlasFilters(node, activeLang, activeDepth, activeSearch, activeClustersOnly);
        const radius = displayRadius(node, ts);
        const fade = node.transition?.exiting ? radius / node.transition.from : 1;
        const dimAlpha = activeXray ? 0.06 : 0.16;
        const dimmed =
          hasFilter && !matches && !isHovered && (activeDepth !== null || activeClustersOnly || !isSelected);
        const alpha = (dimmed ? dimAlpha : 1) * fade;

        instances.updateNode(
          rec,
          node,
          px,
          py,
          radius,
          alpha,
          isHovered,
          isSelected && !dimmed,
          !isGrid && Boolean(b.pinned),
          cam.zoom
        );
      }

      instances.flush(
        focusPathSet,
        hasFilter,
        (node) =>
          !hasFilter ||
          nodeMatchesAtlasFilters(node, activeLang, activeDepth, activeSearch, activeClustersOnly),
        isGrid
      );
      renderer.render(scene, camera);

      // Position floating Grid section headers (zero React re-renders)
      const updateSectionEl = (
        el: HTMLDivElement | null,
        sec: NonNullable<AtlasGridLayoutResult['folders']> | null,
        labelPrefix: string
      ) => {
        if (!el) return;
        if (!isGrid || !sec) {
          el.style.display = 'none';
          return;
        }
        const sx = (sec.headerX - cam.x) * cam.zoom + width / 2;
        const sy = (sec.headerY - cam.y) * cam.zoom + height / 2 - 3;
        if (sy < 18 || sy > height + 20) {
          el.style.display = 'none';
          return;
        }
        el.style.display = 'inline-flex';
        el.style.transform = `translate3d(${Math.max(0, Math.min(width, sx)).toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
        const nextText = tr('{0} · {1} (mayor → menor)', labelPrefix, sec.count);
        if (el.textContent !== nextText) el.textContent = nextText;
      };
      updateSectionEl(foldersHeaderRef.current, gl?.folders ?? null, tr('● CARPETAS Y REPOS'));
      updateSectionEl(
        filesHeaderRef.current,
        gl?.files ?? null,
        gl?.clustersOnly
          ? tr('■ PACKS SIN DESPLEGAR (+N)')
          : gl?.filteredLanguage
            ? tr('■ ARCHIVOS · {0}', gl.filteredLanguage)
            : tr('■ ARCHIVOS')
      );

      // Crisp screen-space HTML label overlay with style diffing & MAX_LABELS cap
      const overlay = labelOverlayRef.current;
      if (overlay) {
        const pool = labelPoolRef.current;
        interface LabelCandidate2D {
          node: AtlasGraphNode;
          sx: number;
          sy: number;
          isHovered: boolean;
          isSelected: boolean;
          matches: boolean;
          text: string;
          estW: number;
          estH: number;
        }

        const candidates: LabelCandidate2D[] = [];
        const allowFileLabels = activeLabels && (isGrid ? cam.zoom >= 0.35 : cam.zoom >= 1.1);

        for (let i = 0; i < currentGraph.nodes.length; i += 1) {
          const node = currentGraph.nodes[i];
          if (node.transition?.exiting) continue;
          if (isFilteredGrid && !gl!.positions.has(node.key)) continue;
          const isHovered = hoveredKey === node.key;
          const isSelected = activeSelected === node.key;
          const isShape = node.kind === 'file' || node.kind === 'cluster';

          let matches = true;
          if (hasFilter) {
            matches = nodeMatchesAtlasFilters(
              node,
              activeLang,
              activeDepth,
              activeSearch,
              activeClustersOnly
            );
          }

          const wantsLabel = isShape
            ? node.kind === 'cluster' ||
              isHovered ||
              isSelected ||
              (hasFilter && matches) ||
              (allowFileLabels && (isGrid || node.radius >= 8))
            : activeLabels || node.kind === 'repo' || isHovered || isSelected;

          if (!wantsLabel || (isGrid && cam.zoom < 0.4 && !isHovered)) continue;
          const rec = records.get(node.key);
          if (!rec) continue;

          const rScreen = node.radius * cam.zoom;
          if (!isHovered && !isSelected && !isShape && node.kind !== 'repo' && rScreen < 4.5) {
            continue;
          }

          const sx = (rec.x - cam.x) * cam.zoom + width / 2;
          const sy =
            (rec.y - cam.y) * cam.zoom +
            height / 2 +
            rScreen +
            (isShape ? 6 : node.languageRing.length > 0 ? Math.max(8, 10 * Math.min(1.2, cam.zoom)) : 7);

          if (!isHovered && !isSelected && (sx < 34 || sx > width - 34 || sy < 26 || sy > height - 24)) {
            continue;
          }

          const secondary = isShape ? null : shortNodeMetric(node, activeMetric);
          const clusterFolder =
            node.kind === 'cluster' && activeClustersOnly
              ? node.clusterFolderPath?.split('/').pop() || node.repoFullName.split('/').pop()
              : null;
          const text = clusterFolder
            ? `${node.name} · ${clusterFolder}`
            : secondary && (width >= 520 || isHovered)
              ? `${node.name} · ${secondary}`
              : node.name;
          const isRepo = node.kind === 'repo';
          const estW = Math.max(48, text.length * (isRepo ? 7.3 : isShape ? 6.1 : 6.4) + 12);
          const estH = isRepo ? 19 : 17;

          candidates.push({
            node,
            sx: Math.max(estW / 2 + 4, Math.min(width - estW / 2 - 4, sx)),
            sy,
            isHovered,
            isSelected,
            matches,
            text,
            estW,
            estH,
          });
        }

        candidates.sort((a, b) => {
          if (a.isHovered !== b.isHovered) return a.isHovered ? -1 : 1;
          if (hasFilter && a.matches !== b.matches) return a.matches ? -1 : 1;
          if (a.isSelected !== b.isSelected) return a.isSelected ? -1 : 1;
          const aKind = a.node.kind === 'repo' ? 0 : a.node.kind === 'dir' ? 1 : 2;
          const bKind = b.node.kind === 'repo' ? 0 : b.node.kind === 'dir' ? 1 : 2;
          if (aKind !== bKind) return aKind - bKind;
          if (a.node.depth !== b.node.depth) return a.node.depth - b.node.depth;
          return b.node.metricValue - a.node.metricValue;
        });

        const placed: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
        let used = 0;

        for (let i = 0; i < candidates.length; i += 1) {
          const c = candidates[i];
          const isActiveSelected =
            c.isSelected && !(hasFilter && !c.matches && (activeDepth !== null || activeClustersOnly));
          if (used >= MAX_LABELS && !c.isHovered && !isActiveSelected) break;

          const x1 = c.sx - c.estW / 2 - 5;
          const x2 = c.sx + c.estW / 2 + 5;
          const y1 = c.sy - 4;
          const y2 = c.sy + c.estH + 4;

          if (!c.isHovered && !isActiveSelected) {
            let overlaps = false;
            for (let j = 0; j < placed.length; j += 1) {
              const box = placed[j];
              if (x1 < box.x2 && x2 > box.x1 && y1 < box.y2 && y2 > box.y1) {
                overlaps = true;
                break;
              }
            }
            if (overlaps) continue;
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
          const isRepo = c.node.kind === 'repo';
          const isShape = c.node.kind === 'file' || c.node.kind === 'cluster';
          const dimmed =
            hasFilter && !c.matches && !c.isHovered && (activeDepth !== null || activeClustersOnly || !c.isSelected);
          const zIndex = c.isHovered ? '20' : c.isSelected && !dimmed ? '15' : c.matches && hasFilter ? '12' : isRepo ? '10' : '5';
          const opacity = dimmed ? '0.2' : '1';
          const fontSize = isRepo ? '11.5px' : isShape ? '10px' : '10.5px';
          const fontWeight = isRepo || c.isHovered ? '700' : '500';
          const color = c.isHovered || isRepo ? '#f4f4f5' : '#d4d4d8';
          const bg = c.isHovered
            ? 'rgba(18, 18, 28, 0.94)'
            : c.isSelected && !dimmed
              ? 'rgba(30, 27, 75, 0.9)'
              : 'rgba(10, 10, 16, 0.78)';
          const border =
            c.isHovered || (c.isSelected && !dimmed)
              ? `1px solid ${c.node.color}`
              : '1px solid rgba(63, 63, 70, 0.5)';

          if (slot.text !== c.text) {
            el.textContent = c.text;
            slot.text = c.text;
          }
          if (!slot.visible) {
            el.style.display = 'block';
            slot.visible = true;
          }
          el.style.transform = `translate3d(${c.sx.toFixed(1)}px, ${c.sy.toFixed(1)}px, 0) translate(-50%, 0)`;
          if (slot.zIndex !== zIndex) {
            el.style.zIndex = zIndex;
            slot.zIndex = zIndex;
          }
          if (slot.opacity !== opacity) {
            el.style.opacity = opacity;
            slot.opacity = opacity;
          }
          if (slot.fontSize !== fontSize) {
            el.style.fontSize = fontSize;
            slot.fontSize = fontSize;
          }
          if (slot.fontWeight !== fontWeight) {
            el.style.fontWeight = fontWeight;
            slot.fontWeight = fontWeight;
          }
          if (slot.color !== color) {
            el.style.color = color;
            slot.color = color;
          }
          if (slot.bg !== bg) {
            el.style.backgroundColor = bg;
            slot.bg = bg;
          }
          if (slot.border !== border) {
            el.style.border = border;
            slot.border = border;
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
  }, [panelVisible, simulation]);

  return (
    <div
      ref={containerRef}
      className={`relative h-full w-full overflow-hidden bg-[#08080c] ${
        isDraggingNode ? 'cursor-grabbing' : ''
      }`}
    >
      {/* Projected crisp HTML labels layer (imperatively updated with style diffing) */}
      <div
        ref={labelOverlayRef}
        className="pointer-events-none absolute inset-0 z-10 overflow-hidden"
      />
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
      {focusPulse && (
        <span
          key={`focus-2d-${focusPulse.seq}`}
          aria-hidden="true"
          className="rp-focus-ripple z-10"
          style={{ left: `${focusPulse.x}px`, top: `${focusPulse.y}px` }}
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

      {/* Top-left subtle interaction hint */}
      <div className="rp-atlas-hint pointer-events-none absolute left-3 top-3 z-20 max-w-[calc(100%-175px)] truncate rounded-lg border border-zinc-800/80 bg-zinc-950/75 px-2.5 py-1 text-[10px] text-zinc-400 backdrop-blur-sm">
        {layoutMode === 'grid'
          ? tr('2D WebGL · Cuadrícula mayor → menor · Hover archivo: vista previa · Doble clic: abrir completo')
          : tr('2D WebGL · Clic bola: desplegar · Doble clic archivo: código / imagen · Arrastrar: mover · Rueda: zoom')}
      </div>

      {/* Top-right zoom, frame & real fullscreen buttons */}
      <div className="absolute right-3 top-3 z-20 flex items-center gap-1 rounded-xl border border-zinc-800/90 bg-zinc-950/85 p-1 backdrop-blur-sm">
        <button
          type="button"
          onClick={() => {
            camStateRef.current.targetZoom = Math.min(3.5, camStateRef.current.targetZoom * 1.25);
          }}
          title={tr('Acercar')}
          aria-label={tr('Acercar vista 2D')}
          className="rounded-lg p-1.5 text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => {
            camStateRef.current.targetZoom = Math.max(layoutMode === 'grid' ? MIN_GRID_ZOOM : 0.14, camStateRef.current.targetZoom * 0.8);
          }}
          title={tr('Alejar')}
          aria-label={tr('Alejar vista 2D')}
          className="rounded-lg p-1.5 text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={fitView}
          title={tr('Encuadrar todo en el lienzo')}
          aria-label={tr('Encuadrar vista 2D')}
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
              ? 'bg-indigo-500/25 text-indigo-200 hover:bg-indigo-500/35'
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
