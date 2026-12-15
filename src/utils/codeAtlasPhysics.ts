import { heatColor, type HeatReport } from './atlasHistory';
import type {
  AtlasDirAgg,
  AtlasFileEntry,
  AtlasLanguageStat,
  AtlasRepoModel,
  AtlasSizeMetric,
} from '../types/github';
import {
  computeFileSquareSize,
  computeSphereRadius,
  getDepthPalette,
  getDirMetricValue,
  getFileMetricValue,
  getLanguageBreakdown,
  makeNodeKey,
} from './codeAtlas';

export const MAX_DIRECT_FILES_PER_FOLDER = 80;

export type AtlasNodeKind = 'repo' | 'dir' | 'file' | 'cluster';

export interface AtlasGraphNode {
  key: string;
  repoFullName: string;
  kind: AtlasNodeKind;
  path: string;
  name: string;
  parentKey: string | null;
  depth: number;
  /** Primary metric value (exact lines, nonBlank, or bytes) */
  metricValue: number;
  /** Visual radius (spheres) or half-size (squares/cubes) in world units */
  radius: number;
  /** Sphere depth color (repos & dirs) or programming language color (files) */
  color: string;
  glowColor: string;
  /** Language percentage breakdown for outer ring on repo/folder spheres */
  languageRing: AtlasLanguageStat[];
  /** True when repo/dir is currently expanded in the view */
  expanded: boolean;
  /** True when repo/dir has at least one child dir or file */
  expandable: boolean;
  /** Direct file/folder reference */
  dirAgg?: AtlasDirAgg;
  fileEntry?: AtlasFileEntry;
  touches?: number;
  partialHeat?: boolean;
  transition?: { from: number; start: number; exiting?: boolean };
  /** Cluster metadata when a huge flat folder is grouped */
  clusterCount?: number;
  clusterTotalLines?: number;
  clusterFolderPath?: string;
}

export interface AtlasGraphEdge {
  id: string;
  sourceKey: string;
  targetKey: string;
  color: string;
  depth: number;
}

export interface AtlasVisibleGraph {
  nodes: AtlasGraphNode[];
  edges: AtlasGraphEdge[];
  nodeByKey: Map<string, AtlasGraphNode>;
  globalMaxRepoValue: number;
  globalMaxFileValue: number;
}

export interface PhysicsBody {
  key: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Deterministic phase for gentle idle floating drift */
  phase: number;
  /** True when the user dragged this node to a custom position so physics keeps it anchored */
  pinned?: boolean;
}

// Pointer moves during one drag share the same immutable graph and branch.
const lastDrag = new WeakMap<AtlasVisibleGraph, { rootKey: string; keys: string[] }>();

/**
 * Collects `rootKey` and every currently visible descendant key underneath it.
 * Used when dragging a repo or folder sphere so its open branch moves smoothly with it.
 */
export function collectSubtreeKeys(graph: AtlasVisibleGraph, rootKey: string): string[] {
  const childrenByParent = new Map<string, string[]>();
  for (const node of graph.nodes) {
    if (!node.parentKey) continue;
    const list = childrenByParent.get(node.parentKey);
    if (list) list.push(node.key);
    else childrenByParent.set(node.parentKey, [node.key]);
  }

  const out: string[] = [];
  const stack: string[] = [rootKey];
  const visited = new Set<string>();
  while (stack.length > 0) {
    const curr = stack.pop()!;
    if (visited.has(curr)) continue;
    visited.add(curr);
    out.push(curr);
    const kids = childrenByParent.get(curr);
    if (kids) {
      for (const kid of kids) stack.push(kid);
    }
  }
  return out;
}

/**
 * Moves a node (and its currently visible descendants) by `(dx, dy, dz)` and pins the dragged root
 * so gravity and repulsion won't pull it back into crowded clusters.
 */
export function translateSubtree(
  graph: AtlasVisibleGraph,
  bodies: Map<string, PhysicsBody>,
  rootKey: string,
  dx: number,
  dy: number,
  dz: number
): void {
  let branch = lastDrag.get(graph);
  if (branch?.rootKey !== rootKey) {
    branch = { rootKey, keys: collectSubtreeKeys(graph, rootKey) };
    lastDrag.set(graph, branch);
  }
  for (const key of branch.keys) {
    const b = bodies.get(key);
    if (!b) continue;
    b.x += dx;
    b.y += dy;
    b.z += dz;
    b.vx = 0;
    b.vy = 0;
    b.vz = 0;
  }
  const rootBody = bodies.get(rootKey);
  if (rootBody) {
    rootBody.pinned = true;
  }
}

export function countPinnedBodies(bodies: Map<string, PhysicsBody>): number {
  let count = 0;
  for (const b of bodies.values()) {
    if (b.pinned) count += 1;
  }
  return count;
}

export function unpinAllBodies(bodies: Map<string, PhysicsBody>): boolean {
  let changed = false;
  for (const b of bodies.values()) {
    if (b.pinned) {
      b.pinned = false;
      changed = true;
    }
  }
  return changed;
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * Builds the exact visible hierarchy graph from all loaded visible repos and the set of
 * currently expanded directory/repo keys. Scales all spheres & file squares on a SHARED
 * global scale across all loaded repos so multiple repos can be visually compared side-by-side!
 */
export function buildVisibleAtlasGraph(params: {
  repos: AtlasRepoModel[];
  visibleRepoKeys: Set<string>;
  expandedKeys: Set<string>;
  expandedClusterKeys: Set<string>;
  metric: AtlasSizeMetric;
  heat?: Map<string, HeatReport>;
  scale?: { repoMax: number; fileMax: number };
}): AtlasVisibleGraph {
  const { repos, visibleRepoKeys, expandedKeys, expandedClusterKeys, metric } = params;

  const activeRepos = repos.filter((r) => visibleRepoKeys.has(r.fullName.toLowerCase()));

  // Compute global maxima across all visible repos so sphere sizes stay strictly proportional
  let globalMaxRepoValue = params.scale?.repoMax ?? 1;
  let globalMaxFileValue = params.scale?.fileMax ?? 1;

  for (const repo of activeRepos) {
    const root = repo.dirs.get('');
    if (root) {
      globalMaxRepoValue = Math.max(
        globalMaxRepoValue,
        getDirMetricValue(root, metric, true)
      );
    }
    for (const f of repo.files.values()) {
      globalMaxFileValue = Math.max(
        globalMaxFileValue,
        getFileMetricValue(f, metric, true)
      );
    }
  }

  const nodes: AtlasGraphNode[] = [];
  const edges: AtlasGraphEdge[] = [];
  const nodeByKey = new Map<string, AtlasGraphNode>();

  const pushNode = (node: AtlasGraphNode) => {
    const report = params.heat?.get(node.repoFullName);
    if (report && node.kind !== 'cluster') {
      node.touches = report.counts.get(node.path) ?? 0;
      node.partialHeat = report.incomplete || report.more;
      node.color = node.glowColor = heatColor(node.touches, node.partialHeat);
    }
    nodes.push(node);
    nodeByKey.set(node.key, node);
  };

  for (const repo of activeRepos) {
    const root = repo.dirs.get('');
    if (!root) continue;

    const addDirRecursive = (agg: AtlasDirAgg, parentKey: string | null) => {
      const nodeKey = makeNodeKey(repo.fullName, 'dir', agg.path);
      const isExpanded = expandedKeys.has(nodeKey);
      const isRoot = agg.depth === 0;
      const palette = getDepthPalette(agg.depth);
      const metricVal = getDirMetricValue(agg, metric, false);
      const sizingVal = getDirMetricValue(agg, metric, true);
      const { stats } = getLanguageBreakdown(agg, metric);
      const expandable = agg.childDirs.length > 0 || agg.childFiles.length > 0;

      pushNode({
        key: nodeKey,
        repoFullName: repo.fullName,
        kind: isRoot ? 'repo' : 'dir',
        path: agg.path,
        name: isRoot ? repo.name : agg.name,
        parentKey,
        depth: agg.depth,
        metricValue: metricVal,
        radius: computeSphereRadius(sizingVal, globalMaxRepoValue, agg.depth),
        color: palette.color,
        glowColor: palette.glow,
        languageRing: stats.slice(0, 6),
        expanded: isExpanded,
        expandable,
        dirAgg: agg,
      });

      if (parentKey) {
        edges.push({
          id: `${parentKey}->${nodeKey}`,
          sourceKey: parentKey,
          targetKey: nodeKey,
          color: palette.color,
          depth: agg.depth,
        });
      }

      if (!isExpanded) return;

      // Sort child directories largest-first for clean radial layout
      const childDirAggs = agg.childDirs
        .map((p) => repo.dirs.get(p))
        .filter((d): d is AtlasDirAgg => Boolean(d))
        .sort((a, b) => getDirMetricValue(b, metric, true) - getDirMetricValue(a, metric, true));

      for (const childDir of childDirAggs) {
        addDirRecursive(childDir, nodeKey);
      }

      // Sort direct files largest-first
      const directFiles = agg.childFiles
        .map((p) => repo.files.get(p))
        .filter((f): f is AtlasFileEntry => Boolean(f))
        .sort((a, b) => getFileMetricValue(b, metric, true) - getFileMetricValue(a, metric, true));

      const clusterKey = makeNodeKey(repo.fullName, 'cluster', agg.path);
      const showAllFiles =
        directFiles.length <= MAX_DIRECT_FILES_PER_FOLDER ||
        expandedClusterKeys.has(clusterKey);

      const visibleFiles = showAllFiles
        ? directFiles
        : directFiles.slice(0, MAX_DIRECT_FILES_PER_FOLDER);

      for (const file of visibleFiles) {
        const fileKey = makeNodeKey(repo.fullName, 'file', file.path);
        const fMetric = getFileMetricValue(file, metric, false);
        const fSizing = getFileMetricValue(file, metric, true);
        const sqSize = computeFileSquareSize(fSizing, globalMaxFileValue);

        pushNode({
          key: fileKey,
          repoFullName: repo.fullName,
          kind: 'file',
          path: file.path,
          name: file.name,
          parentKey: nodeKey,
          depth: file.depth,
          metricValue: fMetric,
          radius: sqSize / 2,
          color: file.languageColor,
          glowColor: file.languageColor,
          languageRing: [],
          expanded: false,
          expandable: false,
          fileEntry: file,
        });

        edges.push({
          id: `${nodeKey}->${fileKey}`,
          sourceKey: nodeKey,
          targetKey: fileKey,
          color: file.languageColor,
          depth: file.depth,
        });
      }

      if (!showAllFiles) {
        const hiddenFiles = directFiles.slice(MAX_DIRECT_FILES_PER_FOLDER);
        const hiddenSum = hiddenFiles.reduce(
          (sum, f) => sum + getFileMetricValue(f, metric, false),
          0
        );
        pushNode({
          key: clusterKey,
          repoFullName: repo.fullName,
          kind: 'cluster',
          path: agg.path,
          name: `+${hiddenFiles.length} archivos`,
          parentKey: nodeKey,
          depth: agg.depth + 1,
          metricValue: hiddenSum,
          radius: 11,
          color: '#71717a',
          glowColor: '#a1a1aa',
          languageRing: [],
          expanded: false,
          expandable: true,
          clusterCount: hiddenFiles.length,
          clusterTotalLines: hiddenSum,
          clusterFolderPath: agg.path,
        });
        edges.push({
          id: `${nodeKey}->${clusterKey}`,
          sourceKey: nodeKey,
          targetKey: clusterKey,
          color: '#71717a',
          depth: agg.depth + 1,
        });
      }
    };

    addDirRecursive(root, null);
  }

  if (params.heat) {
    for (const edge of edges) edge.color = nodeByKey.get(edge.targetKey)!.color;
  }
  return {
    nodes,
    edges,
    nodeByKey,
    globalMaxRepoValue,
    globalMaxFileValue,
  };
}

/**
 * Synchronizes physics bodies with the current visible graph:
 * - Preserves positions of existing nodes (zero teleporting!)
 * - Places top-level repo spheres evenly around the origin with generous multi-repo spacing
 * - Spawns newly expanded children around their parent (golden-angle spiral in 2D, Fibonacci sphere in 3D)
 */
export function syncPhysicsBodies(
  graph: AtlasVisibleGraph,
  bodies: Map<string, PhysicsBody>,
  is3D: boolean
): void {
  const activeKeys = new Set(graph.nodes.map((n) => n.key));
  for (const key of bodies.keys()) {
    if (!activeKeys.has(key)) {
      bodies.delete(key);
    }
  }

  const repoNodes = graph.nodes.filter((n) => n.kind === 'repo');
  const repoCount = repoNodes.length;

  // 1. Ensure repo root bodies exist first
  repoNodes.forEach((repo, idx) => {
    if (bodies.has(repo.key)) return;
    const h = hashString(repo.key);
    let x = 0;
    let y = 0;
    let z = 0;

    if (repoCount > 1) {
      const ringRadius = is3D
        ? Math.max(210, repoCount * 72)
        : Math.max(175, repoCount * 62);
      const angle = (idx / repoCount) * Math.PI * 2 - Math.PI / 2;
      x = Math.cos(angle) * ringRadius;
      y = Math.sin(angle) * ringRadius * (is3D ? 0.78 : 0.88);
      z = is3D ? Math.sin(angle * 2) * (ringRadius * 0.52) : 0;
    }

    bodies.set(repo.key, {
      key: repo.key,
      x,
      y,
      z,
      vx: 0,
      vy: 0,
      vz: 0,
      phase: (h % 628) / 100,
    });
  });

  // 2. Spawn newly revealed children radially around their parent body
  const siblingIndexByParent = new Map<string, number>();
  const siblingCountByParent = new Map<string, number>();
  for (const node of graph.nodes) {
    if (node.parentKey && !bodies.has(node.key)) {
      siblingCountByParent.set(
        node.parentKey,
        (siblingCountByParent.get(node.parentKey) ?? 0) + 1
      );
    }
  }

  const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

  for (const node of graph.nodes) {
    if (bodies.has(node.key)) continue;
    const parentBody = node.parentKey ? bodies.get(node.parentKey) : undefined;
    const parentNode = node.parentKey ? graph.nodeByKey.get(node.parentKey) : undefined;
    const px = parentBody?.x ?? 0;
    const py = parentBody?.y ?? 0;
    const pz = parentBody?.z ?? 0;

    const totalSiblings = Math.max(1, siblingCountByParent.get(node.parentKey ?? '') ?? 1);
    const idx = siblingIndexByParent.get(node.parentKey ?? '') ?? 0;
    siblingIndexByParent.set(node.parentKey ?? '', idx + 1);

    const h = hashString(node.key);
    const baseDist =
      (parentNode?.radius ?? 28) +
      node.radius +
      (node.kind === 'dir' ? 58 : 42) +
      Math.sqrt(totalSiblings) * 11;

    let dx = 0;
    let dy = 0;
    let dz = 0;

    if (is3D) {
      // Fibonacci sphere shell around parent for crisp 3D spatial distribution
      const yNorm = 1 - ((idx + 0.5) / totalSiblings) * 2;
      const rSlice = Math.sqrt(Math.max(0, 1 - yNorm * yNorm));
      const theta = GOLDEN_ANGLE * idx + ((h % 100) / 100) * 0.4;
      dx = Math.cos(theta) * rSlice * baseDist;
      dy = yNorm * baseDist;
      dz = Math.sin(theta) * rSlice * baseDist;
    } else {
      // Golden-angle spiral ring biased slightly outward from repo center
      const parentAngle = Math.atan2(py, px);
      const spread =
        totalSiblings <= 6
          ? parentAngle + ((idx - (totalSiblings - 1) / 2) * (Math.PI * 1.45)) / Math.max(1, totalSiblings)
          : idx * GOLDEN_ANGLE + ((h % 100) / 100) * 0.25;
      const ringMult = 1 + Math.floor(idx / 12) * 0.34;
      dx = Math.cos(spread) * baseDist * ringMult;
      dy = Math.sin(spread) * baseDist * ringMult;
      dz = 0;
    }

    bodies.set(node.key, {
      key: node.key,
      x: px + dx,
      y: py + dy,
      z: pz + dz,
      vx: dx * 0.04,
      vy: dy * 0.04,
      vz: dz * 0.04,
      phase: (h % 628) / 100,
    });
  }
}

type ForceNode = Pick<AtlasGraphNode, 'key' | 'radius' | 'expanded' | 'repoFullName' | 'kind'>;
export interface ForceGraph {
  nodes: ForceNode[];
  edges: Pick<AtlasGraphEdge, 'sourceKey' | 'targetKey'>[];
  nodeByKey: ReadonlyMap<string, ForceNode>;
}

const REACH = 2.2;
const OPEN_PAD = 18;
const GAPS_2D = { roots: 135, crossRepo: 66, files: 17, normal: 32 };
const GAPS_3D = { roots: 175, crossRepo: 88, files: 22, normal: 42 };

// An occupied cell carries the maximum radius (including expansion padding)
// and the actual bounds of its centers. These are conservative bounds only.
// The narrow phase below always uses the original pair-specific distances.
interface Cell {
  x: number;
  y: number;
  z: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  extent: number;
  repo: string | null;
  files: boolean;
  ids: number[];
}

function visitNeighbors(
  nodes: ForceNode[],
  particles: (PhysicsBody | undefined)[],
  is3D: boolean,
  pair: (i: number, j: number) => void
) {
  const size = is3D ? 112 : 80;
  // Exact numeric hash while the cell coordinates fit. Preserve arbitrary
  // pan / drag distances with a separate key space for outliers.
  const hash = (x: number, y: number, z: number) =>
    Math.abs(x) < 8192 && Math.abs(y) < 8192 && Math.abs(z) < 8192
      ? x + 16384 * y + 268435456 * z
      : x + ',' + y + ',' + z;
  const cells = new Map<number | string, Cell>();
  const roots: number[] = [];
  let maxExtent = 0;
  for (let i = 0; i < particles.length; i++) {
    const b = particles[i];
    if (!b) continue;
    const node = nodes[i];
    // Up to 12 roots, with much longer reach than the rest of the graph.
    if (node.kind === 'repo') {
      roots.push(i);
      continue;
    }
    const bx = b.x,
      by = b.y,
      bz = is3D ? b.z : 0;
    const x = Math.floor(bx / size),
      y = Math.floor(by / size),
      z = Math.floor(bz / size);
    // A coordinate too large to increment safely cannot be traversed as a grid.
    if (Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) > Number.MAX_SAFE_INTEGER / 2) {
      for (let a = 0; a < nodes.length; a++) {
        for (let b = a + 1; b < nodes.length; b++) pair(a, b);
      }
      return;
    }
    const key = hash(x, y, z);
    let cell = cells.get(key);
    if (!cell) {
      cell = {
        x,
        y,
        z,
        minX: bx,
        maxX: bx,
        minY: by,
        maxY: by,
        minZ: bz,
        maxZ: bz,
        extent: 0,
        repo: node.repoFullName,
        files: true,
        ids: [],
      };
      cells.set(key, cell);
    }
    cell.ids.push(i);
    if (cell.repo !== node.repoFullName) cell.repo = null;
    if (node.kind !== 'file') cell.files = false;
    cell.extent = Math.max(cell.extent, node.radius + (node.expanded ? OPEN_PAD : 0));
    maxExtent = Math.max(maxExtent, cell.extent);
    cell.minX = Math.min(cell.minX, bx);
    cell.maxX = Math.max(cell.maxX, bx);
    cell.minY = Math.min(cell.minY, by);
    cell.maxY = Math.max(cell.maxY, by);
    cell.minZ = Math.min(cell.minZ, bz);
    cell.maxZ = Math.max(cell.maxZ, bz);
  }
  for (const i of roots) {
    for (let j = 0; j < nodes.length; j++) {
      if (j > i) pair(i, j);
      else if (j < i && nodes[j].kind !== 'repo') pair(j, i);
    }
  }

  const gaps = is3D ? GAPS_3D : GAPS_2D;
  const crossGap = gaps.crossRepo;
  for (const a of cells.values()) {
    const range = Math.ceil(((a.extent + maxExtent + crossGap) * REACH) / size);
    // Only the forward half of the grid. Every unordered pair is visited once.
    for (let x = a.x; x <= a.x + range; x++) {
      for (let y = x === a.x ? a.y : a.y - range; y <= a.y + range; y++) {
        const firstZ = !is3D || (x === a.x && y === a.y) ? a.z : a.z - range;
        for (let z = firstZ; z <= (is3D ? a.z + range : 0); z++) {
          const b = cells.get(hash(x, y, z));
          if (!b) continue;
          const gap =
            a.repo === null || a.repo !== b.repo ? crossGap : a.files && b.files ? gaps.files : gaps.normal;
          const reach = (a.extent + b.extent + gap) * REACH;
          const dx = Math.max(0, b.minX - a.maxX, a.minX - b.maxX);
          const dy = Math.max(0, b.minY - a.maxY, a.minY - b.maxY);
          const dz = Math.max(0, b.minZ - a.maxZ, a.minZ - b.maxZ);
          if (dx * dx + dy * dy + dz * dz > reach * reach) continue;
          for (let k = 0; k < a.ids.length; k++) {
            const i = a.ids[k];
            const p = particles[i]!;
            const innerGap =
              b.repo === nodes[i].repoFullName
                ? b.files && nodes[i].kind === 'file'
                  ? gaps.files
                  : gaps.normal
                : crossGap;
            const maxDist =
              (nodes[i].radius + (nodes[i].expanded ? OPEN_PAD : 0) + b.extent + innerGap) * REACH;
            const cutoff = maxDist * maxDist;
            for (let l = a === b ? k + 1 : 0; l < b.ids.length; l++) {
              const j = b.ids[l];
              const q = particles[j]!;
              const dx = p.x - q.x,
                dy = p.y - q.y,
                dz = is3D ? p.z - q.z : 0;
              if (dx * dx + dy * dy + dz * dz > cutoff) continue;
              if (i < j) pair(i, j);
              else pair(j, i);
            }
          }
        }
      }
    }
  }
}

/**
 * Advances the floating force-directed simulation by 1 stable frame.
 * Guarantees zero NaN/Infinity drift, smooth anti-overlap separation,
 * parent-child tether springs, and multi-repo constellation balance.
 */
export function stepAtlasPhysics(
  graph: ForceGraph,
  bodies: Map<string, PhysicsBody>,
  options: {
    is3D: boolean;
    pinnedKey?: string | null;
    reducedMotion?: boolean;
    dt?: number;
    spatial?: boolean;
  }
): number {
  const { is3D, pinnedKey = null, reducedMotion = false, dt = 1 } = options;
  const nodes = graph.nodes;
  const count = nodes.length;
  const stepScale = Math.min(1.5, Math.max(0.4, dt));
  const particles = nodes.map((node) => bodies.get(node.key));

  const gaps = is3D ? GAPS_3D : GAPS_2D;
  function repel(i: number, j: number) {
    const nA = nodes[i],
      nB = nodes[j];
    const bA = particles[i],
      bB = particles[j];
    if (!bA || !bB) return;
    let dx = bB.x - bA.x;
    let dy = bB.y - bA.y;
    let dz = is3D ? bB.z - bA.z : 0;

    let distSq = dx * dx + dy * dy + dz * dz;
    if (distSq < 0.01) {
      dx = (i % 2 === 0 ? 1 : -1) * 0.5 + 0.17;
      dy = (j % 2 === 0 ? 1 : -1) * 0.5 - 0.13;
      dz = is3D ? 0.23 : 0;
      distSq = dx * dx + dy * dy + dz * dz;
    }

    const bothRepos = nA.kind === 'repo' && nB.kind === 'repo';
    const differentRepos = nA.repoFullName !== nB.repoFullName;
    const expandedBoost = (nA.expanded ? OPEN_PAD : 0) + (nB.expanded ? OPEN_PAD : 0);
    const gap = bothRepos
      ? gaps.roots
      : differentRepos
        ? gaps.crossRepo
        : nA.kind === 'file' && nB.kind === 'file'
          ? gaps.files
          : gaps.normal;
    const minDist = nA.radius + nB.radius + gap + expandedBoost;

    const reach = minDist * REACH;
    if (distSq >= reach * reach) return;
    const dist = Math.sqrt(distSq);
    if (dist < minDist) {
      const push = ((minDist - dist) / minDist) * (bothRepos ? 2.5 : 1.75) * stepScale;
      const ux = dx / dist;
      const uy = dy / dist;
      const uz = dz / dist;
      const pinnedA = Boolean(bA.pinned) || pinnedKey === nA.key;
      const pinnedB = Boolean(bB.pinned) || pinnedKey === nB.key;
      const wA = pinnedA ? 0 : nA.kind === 'repo' ? 0.35 : 0.55;
      const wB = pinnedB ? 0 : nB.kind === 'repo' ? 0.35 : 0.55;

      bA.vx -= ux * push * wA;
      bA.vy -= uy * push * wA;
      if (is3D) bA.vz -= uz * push * wA;

      bB.vx += ux * push * wB;
      bB.vy += uy * push * wB;
      if (is3D) bB.vz += uz * push * wB;
    } else {
      // Subtle electrical repulsion for breathing room
      const charge = (bothRepos ? 65 : 16) / distSq;
      const capped = Math.min(0.45, charge) * stepScale;
      const ux = dx / dist;
      const uy = dy / dist;
      const uz = dz / dist;
      if (!bA.pinned && pinnedKey !== nA.key) {
        bA.vx -= ux * capped;
        bA.vy -= uy * capped;
        if (is3D) bA.vz -= uz * capped;
      }
      if (!bB.pinned && pinnedKey !== nB.key) {
        bB.vx += ux * capped;
        bB.vy += uy * capped;
        if (is3D) bB.vz += uz * capped;
      }
    }
  }

  if (options.spatial ?? count >= 128) {
    visitNeighbors(nodes, particles, is3D, repel);
  } else {
    for (let i = 0; i < count; i++) {
      for (let j = i + 1; j < count; j++) repel(i, j);
    }
  }

  // 2. Parent -> child spring tethers
  for (const edge of graph.edges) {
    const nSrc = graph.nodeByKey.get(edge.sourceKey);
    const nDst = graph.nodeByKey.get(edge.targetKey);
    const bSrc = bodies.get(edge.sourceKey);
    const bDst = bodies.get(edge.targetKey);
    if (!nSrc || !nDst || !bSrc || !bDst) continue;

    const dx = bDst.x - bSrc.x;
    const dy = bDst.y - bSrc.y;
    const dz = is3D ? bDst.z - bSrc.z : 0;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    const targetDist = nSrc.radius + nDst.radius + (nDst.kind === 'dir' ? (is3D ? 84 : 70) : is3D ? 56 : 46);
    const delta = dist - targetDist;
    const stiffness = nDst.kind === 'dir' ? 0.042 : 0.055;
    const force = delta * stiffness * stepScale;

    const ux = dx / dist;
    const uy = dy / dist;
    const uz = dz / dist;

    // Parent barely shifts so hierarchies feel anchored; child glides smoothly into orbit
    const srcPinned = Boolean(bSrc.pinned) || pinnedKey === nSrc.key;
    const dstPinned = Boolean(bDst.pinned) || pinnedKey === nDst.key;
    const srcFactor = srcPinned ? 0 : nSrc.kind === 'repo' ? 0.06 : 0.16;
    const dstFactor = dstPinned ? 0 : 0.84;

    bSrc.vx += ux * force * srcFactor;
    bSrc.vy += uy * force * srcFactor;
    if (is3D) bSrc.vz += uz * force * srcFactor;

    bDst.vx -= ux * force * dstFactor;
    bDst.vy -= uy * force * dstFactor;
    if (is3D) bDst.vz -= uz * force * dstFactor;
  }

  // 3. Gentle centering gravity + velocity damping + clamp
  let peakSpeedSq = 0;
  const damping = reducedMotion ? 0.72 : 0.84;
  for (const node of nodes) {
    const b = bodies.get(node.key);
    if (!b) continue;

    if (b.pinned || pinnedKey === node.key) {
      b.vx = 0;
      b.vy = 0;
      b.vz = 0;
      continue;
    }

    const gravity = node.kind === 'repo' ? 0.0045 : 0.0009;
    b.vx -= b.x * gravity * stepScale;
    b.vy -= b.y * gravity * stepScale;
    if (is3D) {
      b.vz -= b.z * gravity * stepScale;
    } else {
      b.z = 0;
      b.vz = 0;
    }

    b.vx *= damping;
    b.vy *= damping;
    b.vz *= damping;

    const maxSpeed = 16;
    const speedSq = b.vx * b.vx + b.vy * b.vy + b.vz * b.vz;
    peakSpeedSq = Math.max(peakSpeedSq, speedSq);
    if (speedSq > maxSpeed * maxSpeed) {
      const s = maxSpeed / Math.sqrt(speedSq);
      b.vx *= s;
      b.vy *= s;
      b.vz *= s;
    }

    b.x += b.vx;
    b.y += b.vy;
    if (is3D) b.z += b.vz;
  }
  return peakSpeedSq;
}

export const FRAME_FADE_MS = 420;

// Only the rendering radius changes between snapshots. The metrics, picking
// index, edges and inspector always refer to the current commit.
export function transitionGraph(before: AtlasVisibleGraph, after: AtlasVisibleGraph, start: number): AtlasVisibleGraph {
  const nodes = after.nodes.map((node) => ({
    ...node, transition: { from: before.nodeByKey.get(node.key)?.radius ?? 0, start, exiting: false },
  }));
  for (const node of before.nodes) {
    if (!after.nodeByKey.has(node.key)) {
      nodes.push({ ...node, radius: 0, transition: { from: node.radius, start, exiting: true } });
    }
  }
  return { ...after, nodes };
}

export function displayRadius(node: AtlasGraphNode, ts: number) {
  if (!node.transition) return node.radius;
  const { start, from } = node.transition;
  const t = Math.min(1, Math.max(0, (ts - start) / FRAME_FADE_MS));
  return from + (node.radius - from) * t * t * (3 - 2 * t);
}
