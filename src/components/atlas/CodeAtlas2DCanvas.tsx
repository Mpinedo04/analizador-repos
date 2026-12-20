import { tr } from '../../i18n';
import { AtlasFileSprites, AtlasSphereSprites, paintFile } from './atlasFileSprites';
import { useAtlasSimulation } from './useAtlasSimulation';
import { Focus, Maximize2, Minimize2, Minus, Plus } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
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

interface CodeAtlas2DCanvasProps {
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

export function CodeAtlas2DCanvas({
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
}: CodeAtlas2DCanvasProps) {
  const panelVisible = usePanelVisible();
  const simulation = useAtlasSimulation(false, panelVisible);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const gridLayoutRef = useRef<AtlasGridLayoutResult | null>(null);
  const lastClickRef = useRef<{ key: string; time: number }>({ key: '', time: 0 });

  const bodiesRef = useRef<Map<string, PhysicsBody>>(new Map());
  const graphRef = useRef<AtlasVisibleGraph>(graph);
  const cameraRef = useRef({
    x: 0,
    y: 0,
    zoom: 1,
    targetX: 0,
    targetY: 0,
    targetZoom: 1,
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
  };

  // Sync physics bodies whenever visible graph changes
  useEffect(() => {
    graphRef.current = graph;
    const spawned = syncPhysicsBodies(graph, bodiesRef.current, false);
    if (layoutMode === 'grid') {
      const gridLang = !clustersOnlyFilter && depthFilter === null ? languageFilter : null;
      gridLayoutRef.current = computeAtlasGridLayout(graph, false, gridLang, clustersOnlyFilter);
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
  }, [graph, layoutMode, languageFilter, depthFilter, clustersOnlyFilter, gravityEnabled, simulation]);

  // Attach native non-passive wheel listener to avoid browser passive-event console errors
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.16 : 0.86;
      const cam = cameraRef.current;
      cam.targetZoom = Math.min(3.5, Math.max(gridLayoutRef.current ? MIN_GRID_ZOOM : 0.14, cam.targetZoom * factor));
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, []);

  useEffect(() => {
    if (unpinSignal > 0) {
      unpinAllBodies(bodiesRef.current);
      simulation.invalidate();
      propsRef.current.onPinnedCountChange(0);
    }
  }, [unpinSignal]);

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
      cameraRef.current.targetX = 0;
      cameraRef.current.targetY = centerY;
      cameraRef.current.targetZoom = zoom;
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
    const nextZoom = Math.min(1.65, Math.max(0.22, fitZoom));

    cameraRef.current.targetX = (minX + maxX) / 2;
    cameraRef.current.targetY = (minY + maxY) / 2;
    cameraRef.current.targetZoom = nextZoom;
  }, []);

  useEffect(() => {
    if (fitSignal > 0) {
      fitView();
    }
  }, [fitSignal, fitView]);

  useEffect(() => {
    if (layoutMode === 'grid') {
      const gridLang = !clustersOnlyFilter && depthFilter === null ? languageFilter : null;
      gridLayoutRef.current = computeAtlasGridLayout(graphRef.current, false, gridLang, clustersOnlyFilter);
      fitView();
    } else {
      gridLayoutRef.current = null;
      simulation.wake();
      const timer = setTimeout(fitView, 160);
      return () => clearTimeout(timer);
    }
  }, [layoutMode, languageFilter, depthFilter, clustersOnlyFilter, fitView, simulation]);

  // A metric or color change should not cancel the initial fit.
  const hasNodes = graph.nodes.length > 0;
  useEffect(() => {
    if (!hasNodes) return;
    const timer = setTimeout(fitView, 150);
    return () => clearTimeout(timer);
  }, [hasNodes, fitView]);

  // Smooth fly-to when Inspector or Search requests focusing a node
  useEffect(() => {
    if (!focusRequest) return;
    const b = bodiesRef.current.get(focusRequest.key);
    if (!b) return;
    cameraRef.current.targetX = b.x;
    cameraRef.current.targetY = b.y;
    cameraRef.current.targetZoom = Math.max(cameraRef.current.targetZoom, 1.15);
  }, [focusRequest]);

  // Hit test world coords against rendered nodes (topmost drawn wins)
  const hitTest = useCallback((clientX: number, clientY: number): AtlasGraphNode | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const cam = cameraRef.current;
    const wx = (sx - rect.width / 2) / cam.zoom + cam.x;
    const wy = (sy - rect.height / 2) / cam.zoom + cam.y;

    const nodes = graphRef.current.nodes;
    const bodies = bodiesRef.current;
    const visibleKeys =
      propsRef.current.layoutMode === 'grid' &&
      (gridLayoutRef.current?.filteredLanguage || gridLayoutRef.current?.clustersOnly)
        ? gridLayoutRef.current.positions
        : null;
    for (let i = nodes.length - 1; i >= 0; i -= 1) {
      const node = nodes[i];
      if (node.transition?.exiting) continue;
      if (visibleKeys && !visibleKeys.has(node.key)) continue;
      const b = bodies.get(node.key);
      if (!b) continue;
      if (node.kind === 'file' || node.kind === 'cluster') {
        const half = node.radius + 4 / cam.zoom;
        if (Math.abs(wx - b.x) <= half && Math.abs(wy - b.y) <= half) {
          return node;
        }
      } else {
        const dx = wx - b.x;
        const dy = wy - b.y;
        const hitR = node.radius * 1.18 + 3 / cam.zoom;
        if (dx * dx + dy * dy <= hitR * hitR) {
          return node;
        }
      }
    }
    return null;
  }, []);

  // Main 60fps canvas animation loop (suspended automatically when tab is hidden)
  useEffect(() => {
    if (!panelVisible) return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let rafId = 0;
    let frameTime = 0;
    let lastGraph: AtlasVisibleGraph | null = null;
    let sprites: AtlasFileSprites | undefined;
    const sphereSprites = new AtlasSphereSprites();
    const edgeBatches = new Map<string, number[]>();
    const dimEdges: number[] = [];
    const hiEdges: { color: string; x1: number; y1: number; x2: number; y2: number }[] = [];
    const textWidths = new Map<string, number>();
    const positions = new WeakMap<PhysicsBody, { x: number; y: number }>();
    let ordered: AtlasGraphNode[] = [];
    let lastHovered: string | null = null;
    let lastSelected: string | null = null;
    let background: CanvasGradient | undefined;

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      background = undefined;
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      if (gridLayoutRef.current && rect.width && rect.height) fitView();
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    const draw = (ts: number) => {
      frameTime = ts * 0.001;
      if (hoverDirtyRef.current) {
        hoverDirtyRef.current = false;
        const hk = hoveredKeyRef.current;
        setHoveredNode(hk ? graphRef.current.nodeByKey.get(hk) ?? null : null);
        setHudRight(hudRightRef.current);
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const width = canvas.width / dpr;
      const height = canvas.height / dpr;
      const currentGraph = graphRef.current;
      const bodies = bodiesRef.current;
      const cam = cameraRef.current;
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
        // Advance floating physics gently with real frame dt compensation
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

      ctx.save();
      ctx.scale(dpr, dpr);

      // Deep dark cosmic backdrop
      if (!background) {
        background = ctx.createRadialGradient(
          width * 0.5,
          height * 0.45,
          20,
          width * 0.5,
          height * 0.5,
          Math.max(width, height) * 0.78
        );
        background.addColorStop(0, '#121222');
        background.addColorStop(1, '#08080c');
      }
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, width, height);

      // Subtle parallax dot grid
      const gridStep = 42 * cam.zoom;
      if (gridStep >= 14) {
        ctx.fillStyle = 'rgba(148, 163, 184, 0.12)';
        const offX = ((width / 2 - cam.x * cam.zoom) % gridStep + gridStep) % gridStep;
        const offY = ((height / 2 - cam.y * cam.zoom) % gridStep + gridStep) % gridStep;
        for (let gx = offX; gx < width; gx += gridStep) {
          for (let gy = offY; gy < height; gy += gridStep) {
            ctx.fillRect(gx, gy, 1.25, 1.25);
          }
        }
      }

      // Apply world camera transform
      ctx.translate(width / 2, height / 2);
      ctx.scale(cam.zoom, cam.zoom);
      ctx.translate(-cam.x, -cam.y);

      const hasFilter = Boolean(
        activeLang || activeDepth !== null || activeClustersOnly || activeSearch.trim()
      );

      // Collect ancestor highlight set for selected or hovered node
      const focusPathSet = new Set<string>();
      const traceKey = hoveredKeyRef.current ?? activeSelected;
      if (traceKey) {
        let cursor: string | null = traceKey;
        while (cursor) {
          focusPathSet.add(cursor);
          cursor = currentGraph.nodeByKey.get(cursor)?.parentKey ?? null;
        }
      }

      const halfW = width / (2 * cam.zoom);
      const halfH = height / (2 * cam.zoom);
      const left = cam.x - halfW - 4;
      const right = cam.x + halfW + 4;
      const top = cam.y - halfH - 4;
      const bottom = cam.y + halfH + 4;

      // One bob calculation per body, shared by edges, glyphs and labels.
      for (const b of bodies.values()) {
        let p = positions.get(b);
        if (!p) {
          p = { x: 0, y: 0 };
          positions.set(b, p);
        }
        const fixed =
          isGrid || reducedMotion || b.pinned || draggingNodeKeyRef.current === b.key || hoveredKeyRef.current === b.key;
        p.x = b.x + (fixed ? 0 : Math.cos(frameTime * 0.85 + b.phase) * 1.8);
        p.y = b.y + (fixed ? 0 : Math.sin(frameTime * 1.15 + b.phase * 1.3) * 2.1);
      }

      // 1. Draw parent -> child glowing filaments (omitted in Grid mode for clean visual separation)
      for (const coords of edgeBatches.values()) coords.length = 0;
      dimEdges.length = 0;
      hiEdges.length = 0;

      if (!isGrid) for (const edge of currentGraph.edges) {
        const bSrc = bodies.get(edge.sourceKey);
        const bDst = bodies.get(edge.targetKey);
        if (!bSrc || !bDst) continue;
        const pSrc = positions.get(bSrc)!;
        const pDst = positions.get(bDst)!;
        if (
          (pSrc.x < left && pDst.x < left) ||
          (pSrc.x > right && pDst.x > right) ||
          (pSrc.y < top && pDst.y < top) ||
          (pSrc.y > bottom && pDst.y > bottom)
        ) continue;

        const isHighlightedEdge =
          focusPathSet.has(edge.targetKey) && focusPathSet.has(edge.sourceKey);
        if (isHighlightedEdge) {
          hiEdges.push({ color: edge.color, x1: pSrc.x, y1: pSrc.y, x2: pDst.x, y2: pDst.y });
          continue;
        }
        const dstNode = currentGraph.nodeByKey.get(edge.targetKey);
        const matches =
          hasFilter && dstNode
            ? nodeMatchesAtlasFilters(dstNode, activeLang, activeDepth, activeSearch, activeClustersOnly)
            : true;
        if (hasFilter && !matches) {
          dimEdges.push(pSrc.x, pSrc.y, pDst.x, pDst.y);
          continue;
        }
        let coords = edgeBatches.get(edge.color);
        if (!coords) {
          coords = [];
          edgeBatches.set(edge.color, coords);
        }
        coords.push(pSrc.x, pSrc.y, pDst.x, pDst.y);
      }

      const normalEdgeW = 1.15 / Math.sqrt(cam.zoom);
      ctx.lineWidth = normalEdgeW;
      if (dimEdges.length > 0) {
        ctx.globalAlpha = 0.06;
        ctx.strokeStyle = '#94a3b8';
        ctx.beginPath();
        for (let i = 0; i < dimEdges.length; i += 4) {
          ctx.moveTo(dimEdges[i], dimEdges[i + 1]);
          ctx.lineTo(dimEdges[i + 2], dimEdges[i + 3]);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 0.28;
      for (const [color, coords] of edgeBatches) {
        if (coords.length === 0) continue;
        ctx.strokeStyle = color;
        ctx.beginPath();
        for (let i = 0; i < coords.length; i += 4) {
          ctx.moveTo(coords[i], coords[i + 1]);
          ctx.lineTo(coords[i + 2], coords[i + 3]);
        }
        ctx.stroke();
      }
      if (hiEdges.length > 0) {
        ctx.globalAlpha = 0.82;
        ctx.lineWidth = 2.1 / Math.sqrt(cam.zoom);
        for (const e of hiEdges) {
          ctx.strokeStyle = e.color;
          ctx.beginPath();
          ctx.moveTo(e.x1, e.y1);
          ctx.lineTo(e.x2, e.y2);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;

      // 2. Draw Nodes: file squares first, then folder/repo spheres above so labels stay legible
      if (lastGraph !== currentGraph || lastSelected !== activeSelected || lastHovered !== hoveredKeyRef.current) {
        const priority = (n: AtlasGraphNode) => {
          if (n.key === hoveredKeyRef.current) return 3;
          if (n.key === activeSelected) return 2;
          return n.kind === 'file' || n.kind === 'cluster' ? 0 : 1;
        };
        ordered = [...currentGraph.nodes].sort((a, b) => priority(a) - priority(b));
        if (currentGraph !== lastGraph && currentGraph.nodes.length >= 128) {
          sprites ??= new AtlasFileSprites();
          sprites.prepare(currentGraph.nodes);
        }
        lastGraph = currentGraph;
        lastSelected = activeSelected;
        lastHovered = hoveredKeyRef.current;
      }

      const gl2d = gridLayoutRef.current;
      const isFilteredGrid = Boolean(isGrid && (gl2d?.filteredLanguage || gl2d?.clustersOnly));

      for (const node of ordered) {
        if (isFilteredGrid && !gl2d!.positions.has(node.key)) continue;
        const b = bodies.get(node.key);
        if (!b) continue;
        const pos = positions.get(b)!;
        const isHovered = hoveredKeyRef.current === node.key;
        const isSelected = activeSelected === node.key;
        const matches =
          !hasFilter ||
          nodeMatchesAtlasFilters(node, activeLang, activeDepth, activeSearch, activeClustersOnly);
        const dimmed =
          hasFilter && !matches && !isHovered && (activeDepth !== null || activeClustersOnly || !isSelected);
        const alpha =
          dimmed
            ? propsRef.current.xrayActive
              ? 0.06
              : 0.16
            : 1;

        const radius = displayRadius(node, ts);
        const pad = 2 * radius + 16 + 32 / cam.zoom;
        if (pos.x + pad < left || pos.x - pad > right || pos.y + pad < top || pos.y - pad > bottom) continue;

        if (
          sprites && !isHovered && !isSelected && !node.transition && cam.zoom * dpr <= 2 &&
          (node.kind === 'file' || node.kind === 'cluster')
        ) {
          ctx.globalAlpha = alpha;
          if (sprites.draw(ctx, node, pos.x, pos.y)) continue;
        }
        ctx.save();
        ctx.globalAlpha = alpha * (node.transition?.exiting ? radius / node.transition.from : 1);

        if (node.kind === 'file' || node.kind === 'cluster') {
          // ---- FILE: Rounded Square colored by programming language ----
          const half = radius * (isHovered ? 1.18 : isSelected ? 1.1 : 1);
          ctx.translate(pos.x, pos.y);
          paintFile(ctx, node, half, isHovered, isSelected);
        } else {
          // ---- REPO / FOLDER: Floating Glossy Sphere colored by Depth Level + Segmented Language Ring ----
          const r = radius * (isHovered ? 1.07 : isSelected ? 1.04 : 1);
          const hot = (node.touches ?? 0) >= 3;
          const useSphereSprite =
            !isHovered && !isSelected && r * cam.zoom * dpr <= 68;

          if (useSphereSprite && sphereSprites.draw(ctx, node.color, node.glowColor, hot, pos.x, pos.y, r)) {
            // Segmented outer ring sits strictly outside the sphere radius over the cached aura (LOD >= 4px)
            if (node.languageRing.length > 0 && r * cam.zoom >= 4.0) {
              const ringR = r + Math.max(3.5, Math.min(6.5, r * 0.14));
              const ringW = Math.max(2.6, Math.min(4.8, r * 0.11));
              let angle = -Math.PI / 2;
              const totalPct = node.languageRing.reduce((s, l) => s + l.percentage, 0) || 100;
              const gap = node.languageRing.length > 1 ? 0.055 : 0;

              ctx.lineWidth = ringW;
              ctx.lineCap = 'butt';
              for (const lang of node.languageRing) {
                const slice = (lang.percentage / totalPct) * (Math.PI * 2);
                const arcLen = Math.max(0.03, slice - gap);
                ctx.beginPath();
                ctx.arc(pos.x, pos.y, ringR, angle, angle + arcLen);
                ctx.strokeStyle = lang.color;
                ctx.stroke();
                angle += slice;
              }
            }
          } else {
            // Vector close-up / hovered / selected path for maximum crispness
            const aura = ctx.createRadialGradient(pos.x, pos.y, r * 0.6, pos.x, pos.y, r * 1.75);
            aura.addColorStop(0, `${node.glowColor}${hot ? '88' : isHovered || isSelected ? '55' : '2c'}`);
            aura.addColorStop(1, `${node.glowColor}00`);
            ctx.fillStyle = aura;
            ctx.beginPath();
            ctx.arc(pos.x, pos.y, r * 1.75, 0, Math.PI * 2);
            ctx.fill();

            if (node.languageRing.length > 0) {
              const ringR = r + Math.max(3.5, Math.min(6.5, r * 0.14));
              const ringW = Math.max(2.6, Math.min(4.8, r * 0.11));
              let angle = -Math.PI / 2;
              const totalPct = node.languageRing.reduce((s, l) => s + l.percentage, 0) || 100;
              const gap = node.languageRing.length > 1 ? 0.055 : 0;

              ctx.lineWidth = ringW;
              ctx.lineCap = 'butt';
              for (const lang of node.languageRing) {
                const slice = (lang.percentage / totalPct) * (Math.PI * 2);
                const arcLen = Math.max(0.03, slice - gap);
                ctx.beginPath();
                ctx.arc(pos.x, pos.y, ringR, angle, angle + arcLen);
                ctx.strokeStyle = lang.color;
                ctx.stroke();
                angle += slice;
              }
            }

            const sphereGrad = ctx.createRadialGradient(
              pos.x - r * 0.34,
              pos.y - r * 0.36,
              r * 0.08,
              pos.x,
              pos.y,
              r
            );
            sphereGrad.addColorStop(0, '#ffffff');
            sphereGrad.addColorStop(0.24, node.color);
            sphereGrad.addColorStop(0.84, node.glowColor);
            sphereGrad.addColorStop(1, '#12121c');

            ctx.beginPath();
            ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
            ctx.fillStyle = sphereGrad;
            ctx.fill();

            ctx.lineWidth = isHovered || isSelected ? 2.4 : 1.1;
            ctx.strokeStyle = isHovered || isSelected ? '#ffffff' : 'rgba(255,255,255,0.28)';
            ctx.stroke();
          }

          // Subtle dashed anchor halo when user manually dragged/pinned this sphere
          if (b.pinned) {
            ctx.save();
            ctx.setLineDash([4, 4]);
            ctx.lineWidth = 1.25;
            ctx.strokeStyle = 'rgba(255,255,255,0.45)';
            ctx.beginPath();
            ctx.arc(pos.x, pos.y, r + (node.languageRing.length > 0 ? 11 : 5), 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }

          // Subtle expand/collapse badge (+ / -) in top-right corner of sphere (LOD >= 10px)
          if (node.expandable && (r * cam.zoom >= 10 || isHovered || isSelected)) {
            const bx = pos.x + r * 0.72;
            const by = pos.y - r * 0.72;
            const br = Math.max(6, Math.min(8.5, r * 0.24));
            ctx.beginPath();
            ctx.arc(bx, by, br, 0, Math.PI * 2);
            ctx.fillStyle = '#0c0c14';
            ctx.fill();
            ctx.lineWidth = 1.2;
            ctx.strokeStyle = node.color;
            ctx.stroke();

            ctx.fillStyle = '#f4f4f5';
            ctx.font = `700 ${Math.round(br * 1.45)}px "JetBrains Mono", monospace`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(node.expanded ? '−' : '+', bx, by + 0.5);
          }
        }

        ctx.restore();
      }

      ctx.restore();

      // 3. Pass 3 — Screen-space non-overlapping crisp pill labels
      interface Label2DCandidate {
        node: AtlasGraphNode;
        sx: number;
        sy: number;
        isHovered: boolean;
        isSelected: boolean;
        matches: boolean;
        primary: string;
        secondary: string | null;
      }

      const labelCandidates: Label2DCandidate[] = [];
      for (const node of currentGraph.nodes) {
        if (node.transition?.exiting) continue;
        if (isFilteredGrid && !gl2d!.positions.has(node.key)) continue;
        const b = bodies.get(node.key);
        if (!b) continue;
        const pos = positions.get(b)!;
        const isHovered = hoveredKeyRef.current === node.key;
        const isSelected = activeSelected === node.key;
        const matches =
          !hasFilter ||
          nodeMatchesAtlasFilters(node, activeLang, activeDepth, activeSearch, activeClustersOnly);

        const isShape = node.kind === 'file' || node.kind === 'cluster';
        const wantsLabel = isShape
          ? node.kind === 'cluster' ||
            isHovered ||
            isSelected ||
            (hasFilter && matches) ||
            (activeLabels && (cam.zoom >= 1.1 || node.radius >= 11))
          : activeLabels || node.kind === 'repo' || isHovered || isSelected;

        if (!wantsLabel || (isGrid && cam.zoom < 0.4 && !isHovered)) continue;

        const rScreen = node.radius * cam.zoom;
        const sx = (pos.x - cam.x) * cam.zoom + width / 2;
        const sy =
          (pos.y - cam.y) * cam.zoom +
          height / 2 +
          rScreen +
          (isShape ? 6 : node.languageRing.length > 0 ? Math.max(8, 10 * Math.min(1.2, cam.zoom)) : 7);

        if (!isHovered && !isSelected && (sx < 34 || sx > width - 34 || sy < 30 || sy > height - 24)) {
          continue;
        }

        const clusterFolder =
          node.kind === 'cluster' && activeClustersOnly
            ? node.clusterFolderPath?.split('/').pop() || node.repoFullName.split('/').pop()
            : null;
        labelCandidates.push({
          node,
          sx,
          sy,
          isHovered,
          isSelected,
          matches,
          primary: clusterFolder ? `${node.name} · ${clusterFolder}` : node.name,
          secondary: isShape ? null : shortNodeMetric(node, activeMetric),
        });
      }

      labelCandidates.sort((a, b) => {
        if (a.isHovered !== b.isHovered) return a.isHovered ? -1 : 1;
        if (hasFilter && a.matches !== b.matches) return a.matches ? -1 : 1;
        if (a.isSelected !== b.isSelected) return a.isSelected ? -1 : 1;
        const aRepo = a.node.kind === 'repo' ? 0 : a.node.kind === 'dir' ? 1 : 2;
        const bRepo = b.node.kind === 'repo' ? 0 : b.node.kind === 'dir' ? 1 : 2;
        if (aRepo !== bRepo) return aRepo - bRepo;
        if (a.node.depth !== b.node.depth) return a.node.depth - b.node.depth;
        return b.node.metricValue - a.node.metricValue;
      });

      const placedBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';

      for (const c of labelCandidates) {
        const isActiveSelected =
          c.isSelected && !(hasFilter && !c.matches && (activeDepth !== null || activeClustersOnly));
        if (placedBoxes.length >= 96 && !c.isHovered && !isActiveSelected) break;
        const isRepo = c.node.kind === 'repo';
        const isShape = c.node.kind === 'file' || c.node.kind === 'cluster';
        const fontSize = isRepo ? 12 : isShape ? 10 : 10.5;
        const text = c.secondary && (width >= 520 || c.isHovered) ? `${c.primary} · ${c.secondary}` : c.primary;

        ctx.font = `${isRepo || c.isHovered ? 700 : 500} ${fontSize}px "JetBrains Mono", monospace`;
        const measureKey = ctx.font + text;
        let measuredW = textWidths.get(measureKey);
        if (measuredW === undefined) {
          measuredW = ctx.measureText(text).width;
          if (textWidths.size >= 8192) textWidths.clear();
          textWidths.set(measureKey, measuredW);
        }
        const pillW = measuredW + 12;
        const pillH = fontSize + 7;
        c.sx = Math.max(pillW / 2 + 4, Math.min(width - pillW / 2 - 4, c.sx));

        const padX = 5;
        const padY = 4;
        const x1 = c.sx - pillW / 2 - padX;
        const x2 = c.sx + pillW / 2 + padX;
        const y1 = c.sy - padY;
        const y2 = c.sy + pillH + padY;

        if (!c.isHovered && !isActiveSelected) {
          let overlaps = false;
          for (const box of placedBoxes) {
            if (x1 < box.x2 && x2 > box.x1 && y1 < box.y2 && y2 > box.y1) {
              overlaps = true;
              break;
            }
          }
          if (overlaps) continue;
        }
        placedBoxes.push({ x1, y1, x2, y2 });

        const dimmed =
          hasFilter && !c.matches && !c.isHovered && (activeDepth !== null || activeClustersOnly || !c.isSelected);
        ctx.globalAlpha = dimmed ? 0.18 : 1;

        ctx.beginPath();
        ctx.roundRect(c.sx - pillW / 2, c.sy, pillW, pillH, 5);
        ctx.fillStyle = c.isHovered || (c.isSelected && !dimmed) ? 'rgba(17,17,26,0.95)' : 'rgba(9,9,14,0.78)';
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle =
          c.isHovered || (c.isSelected && !dimmed) ? c.node.color : 'rgba(255,255,255,0.1)';
        ctx.stroke();

        ctx.fillStyle = c.isHovered || (c.isSelected && !dimmed) ? '#ffffff' : isRepo ? '#f4f4f5' : '#e4e4e7';
        ctx.fillText(text, c.sx, c.sy + 3.5);
      }

      ctx.restore();
      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [panelVisible]);

  // Pointer handlers (node drag-and-pin + background pan + click distinction + hover)
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    propsRef.current.onUserInteract?.();
    e.currentTarget.setPointerCapture(e.pointerId);
    const hit = hitTest(e.clientX, e.clientY);
    dragRef.current = {
      active: true,
      mode: hit && propsRef.current.layoutMode !== 'grid' ? 'node' : 'pan',
      nodeKey: hit?.key ?? null,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      camStartX: cameraRef.current.targetX,
      camStartY: cameraRef.current.targetY,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (drag.active) {
      const totalDx = e.clientX - drag.startX;
      const totalDy = e.clientY - drag.startY;
      if (!drag.moved && Math.hypot(totalDx, totalDy) > 5) {
        drag.moved = true;
        if (drag.mode === 'node' && drag.nodeKey) {
          draggingNodeKeyRef.current = drag.nodeKey;
          setIsDraggingNode(true);
        }
      }
      if (drag.moved) {
        const z = cameraRef.current.zoom;
        if (drag.mode === 'node' && drag.nodeKey) {
          const stepDx = (e.clientX - drag.lastX) / z;
          const stepDy = (e.clientY - drag.lastY) / z;
          drag.lastX = e.clientX;
          drag.lastY = e.clientY;
          const movedKeys = translateSubtree(
            graphRef.current,
            bodiesRef.current,
            drag.nodeKey,
            stepDx,
            stepDy,
            0
          );
          simulation.markManualMove(movedKeys);
          propsRef.current.onPinnedCountChange(countPinnedBodies(bodiesRef.current));
        } else {
          cameraRef.current.targetX = drag.camStartX - totalDx / z;
          cameraRef.current.targetY = drag.camStartY - totalDy / z;
          cameraRef.current.x = cameraRef.current.targetX;
          cameraRef.current.y = cameraRef.current.targetY;
        }
      }
      return;
    }

    const hit = hitTest(e.clientX, e.clientY);
    const nextKey = hit?.key ?? null;
    if (nextKey !== hoveredKeyRef.current) {
      hoveredKeyRef.current = nextKey;
      hoverDirtyRef.current = true;
    }
    if (hit && canvasRef.current) {
      const rect = canvasRef.current.getBoundingClientRect();
      const nextRight = e.clientX - rect.left < rect.width * 0.48;
      if (nextRight !== hudRightRef.current) {
        hudRightRef.current = nextRight;
        hoverDirtyRef.current = true;
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    const wasMoved = drag.moved;
    drag.active = false;
    drag.moved = false;
    drag.nodeKey = null;
    if (draggingNodeKeyRef.current) {
      draggingNodeKeyRef.current = null;
      setIsDraggingNode(false);
    }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    if (!wasMoved) {
      const hit = hitTest(e.clientX, e.clientY);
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

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full overflow-hidden bg-[#08080c]"
    >
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          dragRef.current.active = false;
          dragRef.current.nodeKey = null;
          draggingNodeKeyRef.current = null;
          setIsDraggingNode(false);
          if (hoveredKeyRef.current !== null) {
            hoveredKeyRef.current = null;
            hoverDirtyRef.current = true;
          }
        }}
        className={`block h-full w-full touch-none ${
          isDraggingNode
            ? 'cursor-grabbing'
            : hoveredNode
              ? 'cursor-grab'
              : 'cursor-move active:cursor-grabbing'
        }`}
        aria-label={tr('Mapa flotante 2D de repositorios, carpetas y archivos')}
      />

      {/* Top-left subtle interaction hint */}
      <div className="rp-atlas-hint pointer-events-none absolute left-3 top-3 z-10 rounded-lg border border-zinc-800/80 bg-zinc-950/75 px-2.5 py-1 text-[10px] text-zinc-400 backdrop-blur-sm">
        {tr('2D · Clic en bola: desplegar · Arrastrar bola: mover y fijar · Arrastrar fondo: desplazar · Rueda: zoom')}
      </div>

      {/* Top-right zoom, frame & real fullscreen buttons */}
      <div className="absolute right-3 top-3 z-10 flex items-center gap-1 rounded-xl border border-zinc-800/90 bg-zinc-950/85 p-1 backdrop-blur-sm">
        <button
          type="button"
          onClick={() => {
            cameraRef.current.targetZoom = Math.min(3.5, cameraRef.current.targetZoom * 1.25);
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
            cameraRef.current.targetZoom = Math.max(layoutMode === 'grid' ? MIN_GRID_ZOOM : 0.18, cameraRef.current.targetZoom * 0.8);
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
