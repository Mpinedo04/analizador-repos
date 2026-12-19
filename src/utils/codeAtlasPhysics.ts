import { tr } from '../i18n';
import { heatColor, type HeatReport } from './atlasHistory';
import type {
  AtlasDirAgg,
  AtlasFileEntry,
  AtlasLanguageStat,
  AtlasRepoModel,
  AtlasSizeMetric,
} from '../types/github';
import {
  ancestors,
  computeFileSquareSize,
  computeSphereRadius,
  getDepthPalette,
  getDirMetricValue,
  getFileMetricValue,
  getLanguageBreakdown,
  makeNodeKey,
} from './codeAtlas';

export const MAX_DIRECT_FILES_PER_FOLDER = 80;
export const MAX_BRANCH_EXPAND_ALL_DIRS = 150;

export function isDirExpandable(repo: AtlasRepoModel, dirPath: string): boolean {
  const agg = repo.dirs.get(dirPath);
  if (!agg) return false;
  return (
    agg.childDirs.length > 0 ||
    agg.childFiles.length > 0 ||
    Boolean(repo.unexpandedTrees && dirPath in repo.unexpandedTrees)
  );
}

export interface BranchExpansionState {
  isExpanded: boolean;
  canExpandMore: boolean;
  /** Capped count (up to 200+) of collapsed expandable directories inside this branch (including itself if collapsed) */
  remainingDirsCount: number;
  hasMoreThanCap: boolean;
}

/**
 * Inspects how much of a selected folder's branch is currently expanded or still expandable,
 * strictly bounded so huge repositories stay instant (< 0.2ms).
 */
export function getBranchExpansionState(
  repo: AtlasRepoModel,
  dirPath: string,
  expandedKeys: ReadonlySet<string>,
  scanCap = 200
): BranchExpansionState {
  const rootAgg = repo.dirs.get(dirPath);
  if (!rootAgg) {
    return { isExpanded: false, canExpandMore: false, remainingDirsCount: 0, hasMoreThanCap: false };
  }
  const rootKey = makeNodeKey(repo.fullName, 'dir', dirPath);
  const isExpanded = expandedKeys.has(rootKey);

  let remainingDirsCount = 0;
  let hasMoreThanCap = false;
  const queue: string[] = [dirPath];
  let idx = 0;

  while (idx < queue.length) {
    const currPath = queue[idx++];
    const agg = repo.dirs.get(currPath);
    if (!agg) continue;
    const key = makeNodeKey(repo.fullName, 'dir', currPath);
    if (!expandedKeys.has(key) && isDirExpandable(repo, currPath)) {
      remainingDirsCount += 1;
      if (remainingDirsCount > scanCap) {
        remainingDirsCount = scanCap;
        hasMoreThanCap = true;
        break;
      }
    }
    for (const childPath of agg.childDirs) {
      queue.push(childPath);
      if (queue.length > scanCap * 4 && remainingDirsCount >= scanCap) break;
    }
  }

  return {
    isExpanded,
    canExpandMore: remainingDirsCount > 0,
    remainingDirsCount,
    hasMoreThanCap,
  };
}

/**
 * Expands strictly +1 frontier level inside `dirPath` without touching any sibling folder
 * outside this branch:
 * - If `dirPath` itself is collapsed, expands `dirPath` (and ensures its ancestors are open).
 * - If `dirPath` is already expanded, expands every currently visible collapsed child/descendant
 *   folder along the open frontier inside `dirPath`.
 */
export function computeBranchExpandOneLevel(
  repo: AtlasRepoModel,
  dirPath: string,
  expandedKeys: ReadonlySet<string>
): { nextExpandedKeys: Set<string>; newlyOpenedDirPaths: string[] } {
  const next = new Set(expandedKeys);
  const newlyOpenedDirPaths: string[] = [];
  if (!repo.dirs.has(dirPath)) {
    return { nextExpandedKeys: next, newlyOpenedDirPaths };
  }

  // Ensure ancestor chain above dirPath is visible
  for (const anc of ancestors(dirPath)) {
    next.add(makeNodeKey(repo.fullName, 'dir', anc));
  }

  const rootKey = makeNodeKey(repo.fullName, 'dir', dirPath);
  if (!expandedKeys.has(rootKey)) {
    if (isDirExpandable(repo, dirPath)) {
      next.add(rootKey);
      newlyOpenedDirPaths.push(dirPath);
    }
    return { nextExpandedKeys: next, newlyOpenedDirPaths };
  }

  // Walk already-expanded directories strictly inside `dirPath` and open their collapsed direct childDirs
  const stack: string[] = [dirPath];
  while (stack.length > 0) {
    const curr = stack.pop()!;
    const agg = repo.dirs.get(curr);
    if (!agg) continue;
    for (const childPath of agg.childDirs) {
      const childKey = makeNodeKey(repo.fullName, 'dir', childPath);
      if (expandedKeys.has(childKey)) {
        stack.push(childPath);
      } else if (isDirExpandable(repo, childPath)) {
        next.add(childKey);
        newlyOpenedDirPaths.push(childPath);
      }
    }
  }

  return { nextExpandedKeys: next, newlyOpenedDirPaths };
}

/**
 * Expands the entire subtree strictly underneath `dirPath` breadth-first (shallowest first),
 * capped at `maxDirsToOpen` newly opened directories per invocation so gigantic branches
 * never freeze the canvas.
 */
export function computeBranchExpandAll(
  repo: AtlasRepoModel,
  dirPath: string,
  expandedKeys: ReadonlySet<string>,
  maxDirsToOpen = MAX_BRANCH_EXPAND_ALL_DIRS
): { nextExpandedKeys: Set<string>; newlyOpenedDirPaths: string[]; hitSafetyCap: boolean } {
  const next = new Set(expandedKeys);
  const newlyOpenedDirPaths: string[] = [];
  let hitSafetyCap = false;

  if (!repo.dirs.has(dirPath)) {
    return { nextExpandedKeys: next, newlyOpenedDirPaths, hitSafetyCap };
  }

  for (const anc of ancestors(dirPath)) {
    next.add(makeNodeKey(repo.fullName, 'dir', anc));
  }

  const queue: string[] = [dirPath];
  let idx = 0;

  while (idx < queue.length) {
    const curr = queue[idx++];
    const agg = repo.dirs.get(curr);
    if (!agg) continue;

    const key = makeNodeKey(repo.fullName, 'dir', curr);
    const alreadyOpen = next.has(key);
    if (!alreadyOpen && isDirExpandable(repo, curr)) {
      if (newlyOpenedDirPaths.length >= maxDirsToOpen) {
        hitSafetyCap = true;
        break;
      }
      next.add(key);
      newlyOpenedDirPaths.push(curr);
    }

    // Traverse children of directories that are now open (shallowest first)
    if (next.has(key)) {
      for (const childPath of agg.childDirs) {
        queue.push(childPath);
      }
    }
  }

  return { nextExpandedKeys: next, newlyOpenedDirPaths, hitSafetyCap };
}

/**
 * Collapses `dirPath` and every nested descendant directory & expanded cluster strictly
 * inside `dirPath`, leaving all sibling folders and other repositories untouched.
 */
export function computeBranchCollapse(
  repoFullName: string,
  dirPath: string,
  expandedKeys: ReadonlySet<string>,
  expandedClusterKeys: ReadonlySet<string>
): { nextExpandedKeys: Set<string>; nextExpandedClusterKeys: Set<string> } {
  const repoKey = repoFullName.toLowerCase();
  const exactDirKey = makeNodeKey(repoFullName, 'dir', dirPath);
  const dirDescPrefix = dirPath ? `${exactDirKey}/` : `${repoKey}::dir::`;

  const exactClusterKey = makeNodeKey(repoFullName, 'cluster', dirPath);
  const clusterDescPrefix = dirPath ? `${exactClusterKey}/` : `${repoKey}::cluster::`;

  const nextExpandedKeys = new Set<string>();
  for (const k of expandedKeys) {
    if (k === exactDirKey || k.startsWith(dirDescPrefix)) continue;
    nextExpandedKeys.add(k);
  }

  const nextExpandedClusterKeys = new Set<string>();
  for (const k of expandedClusterKeys) {
    if (k === exactClusterKey || k.startsWith(clusterDescPrefix)) continue;
    nextExpandedClusterKeys.add(k);
  }

  return { nextExpandedKeys, nextExpandedClusterKeys };
}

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

/**
 * Checks whether two graphs share the exact same ordered node keys and edge endpoints
 * (i.e. only live line counts / radii / colors changed, not tree topology).
 */
export function isSameGraphTopology(
  a: Pick<ForceGraph, 'nodes' | 'edges'> | null | undefined,
  b: Pick<ForceGraph, 'nodes' | 'edges'> | null | undefined
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.nodes.length !== b.nodes.length || a.edges.length !== b.edges.length) return false;
  for (let i = 0; i < a.nodes.length; i += 1) {
    if (a.nodes[i].key !== b.nodes[i].key) return false;
  }
  for (let i = 0; i < a.edges.length; i += 1) {
    if (a.edges[i].sourceKey !== b.edges[i].sourceKey || a.edges[i].targetKey !== b.edges[i].targetKey) {
      return false;
    }
  }
  return true;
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
 * Returns the moved node keys so an async simulation can preserve their live positions.
 */
export function translateSubtree(
  graph: AtlasVisibleGraph,
  bodies: Map<string, PhysicsBody>,
  rootKey: string,
  dx: number,
  dy: number,
  dz: number
): readonly string[] {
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
  return branch.keys;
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
      const hasUnexpandedSubtree = Boolean(repo.unexpandedTrees && agg.path in repo.unexpandedTrees);
      const expandable = agg.childDirs.length > 0 || agg.childFiles.length > 0 || hasUnexpandedSubtree;
      const ringStats = stats.filter((s) => s.percentage > 0).slice(0, 6);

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
        languageRing: ringStats.length > 0 ? ringStats : stats.slice(0, 6),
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
        const sqSize =
          metric === 'files'
            ? 14
            : computeFileSquareSize(fSizing, globalMaxFileValue);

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
          name: tr('+{0} archivos', hiddenFiles.length),
          parentKey: nodeKey,
          depth: agg.depth + 1,
          metricValue: hiddenSum,
          radius: 11,
          color: '#94a3b8',
          glowColor: '#cbd5e1',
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
          color: '#94a3b8',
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
): number {
  let spawned = 0;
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
    spawned += 1;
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
    const siblingSpread = totalSiblings > 8 ? (is3D ? 16 : 14) : 11;
    const baseDist =
      (parentNode?.radius ?? 28) +
      node.radius +
      (node.kind === 'dir' ? 60 : 44) +
      Math.sqrt(totalSiblings) * siblingSpread;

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
      vx: dx * 0.025,
      vy: dy * 0.025,
      vz: dz * 0.025,
      phase: (h % 628) / 100,
    });
    spawned += 1;
  }
  return spawned;
}

type ForceNode = Pick<AtlasGraphNode, 'key' | 'radius' | 'expanded' | 'repoFullName' | 'kind'>;
export interface ForceGraph {
  nodes: ForceNode[];
  edges: Pick<AtlasGraphEdge, 'sourceKey' | 'targetKey'>[];
  nodeByKey: ReadonlyMap<string, ForceNode>;
}

const REACH = 2.2;
const OPEN_PAD = 18;
const LARGE_EXTENT = 18;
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

function hashCell(x: number, y: number, z: number): number | string {
  return Math.abs(x) < 8192 && Math.abs(y) < 8192 && Math.abs(z) < 8192
    ? x + 16384 * y + 268435456 * z
    : x + ',' + y + ',' + z;
}

function insertIntoGrid(
  cells: Map<number | string, Cell>,
  index: number,
  node: ForceNode,
  bx: number,
  by: number,
  bz: number,
  extent: number,
  cellSize: number
): boolean {
  const x = Math.floor(bx / cellSize);
  const y = Math.floor(by / cellSize);
  const z = Math.floor(bz / cellSize);
  if (Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) > Number.MAX_SAFE_INTEGER / 2) {
    return false;
  }
  const key = hashCell(x, y, z);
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
  cell.ids.push(index);
  if (cell.repo !== node.repoFullName) cell.repo = null;
  if (node.kind !== 'file') cell.files = false;
  if (extent > cell.extent) cell.extent = extent;
  if (bx < cell.minX) cell.minX = bx;
  if (bx > cell.maxX) cell.maxX = bx;
  if (by < cell.minY) cell.minY = by;
  if (by > cell.maxY) cell.maxY = by;
  if (bz < cell.minZ) cell.minZ = bz;
  if (bz > cell.maxZ) cell.maxZ = bz;
  return true;
}

function scanGridForward(
  cells: Map<number | string, Cell>,
  nodes: ForceNode[],
  particles: (PhysicsBody | undefined)[],
  is3D: boolean,
  cellSize: number,
  maxExtent: number,
  maxGap: number,
  gaps: { crossRepo: number; files: number; normal: number },
  pair: (i: number, j: number) => void
) {
  const crossGap = gaps.crossRepo;
  for (const a of cells.values()) {
    const range = Math.ceil(((a.extent + maxExtent + maxGap) * REACH) / cellSize);
    for (let x = a.x; x <= a.x + range; x++) {
      for (let y = x === a.x ? a.y : a.y - range; y <= a.y + range; y++) {
        const firstZ = !is3D || (x === a.x && y === a.y) ? a.z : a.z - range;
        for (let z = firstZ; z <= (is3D ? a.z + range : 0); z++) {
          const b = cells.get(hashCell(x, y, z));
          if (!b) continue;
          const gap =
            a.repo === null || a.repo !== b.repo
              ? crossGap
              : a.files && b.files
                ? gaps.files
                : gaps.normal;
          const reach = (a.extent + b.extent + gap) * REACH;
          const dx = Math.max(0, b.minX - a.maxX, a.minX - b.maxX);
          const dy = Math.max(0, b.minY - a.maxY, a.minY - b.maxY);
          const dz = Math.max(0, b.minZ - a.maxZ, a.minZ - b.maxZ);
          if (dx * dx + dy * dy + dz * dz >= reach * reach) continue;
          for (let k = 0; k < a.ids.length; k++) {
            const i = a.ids[k];
            const p = particles[i]!;
            const ni = nodes[i];
            const innerGap =
              b.repo === ni.repoFullName
                ? b.files && ni.kind === 'file'
                  ? gaps.files
                  : gaps.normal
                : crossGap;
            const maxDist = (ni.radius + (ni.expanded ? OPEN_PAD : 0) + b.extent + innerGap) * REACH;
            const cutoff = maxDist * maxDist;
            for (let l = a === b ? k + 1 : 0; l < b.ids.length; l++) {
              const j = b.ids[l];
              const q = particles[j]!;
              const ddx = p.x - q.x;
              const ddy = p.y - q.y;
              const ddz = is3D ? p.z - q.z : 0;
              if (ddx * ddx + ddy * ddy + ddz * ddz >= cutoff) continue;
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
 * Exact 2-tier spatial neighbor search:
 * - Separates roots (<=12), large/expanded folders (`extent > 18`), and compact nodes (`extent <= 18`,
 *   typically 85–95% of nodes in deep repos).
 * - Uses single-repo exact `maxGap` when all nodes belong to 1 repo, collapsing 3D small-grid
 *   neighbor lookups from ~405 cells down to 14 (`range = 1`) with 100% bit-identical pair coverage.
 */
function visitNeighbors(
  nodes: ForceNode[],
  particles: (PhysicsBody | undefined)[],
  is3D: boolean,
  pair: (i: number, j: number) => void
) {
  let firstRepo: string | null = null;
  let singleRepo = true;
  for (let i = 0; i < nodes.length; i++) {
    const r = nodes[i].repoFullName;
    if (firstRepo === null) firstRepo = r;
    else if (r !== firstRepo) {
      singleRepo = false;
      break;
    }
  }

  const gaps = is3D ? GAPS_3D : GAPS_2D;
  const maxNonRootGap = singleRepo ? gaps.normal : gaps.crossRepo;
  const smallSize = is3D ? (singleRepo ? 176 : 144) : singleRepo ? 152 : 112;
  const largeSize = is3D ? 240 : 180;

  const smallCells = new Map<number | string, Cell>();
  const roots: number[] = [];
  const large: number[] = [];
  let maxSmallExtent = 0;
  let maxLargeExtent = 0;

  for (let i = 0; i < particles.length; i++) {
    const b = particles[i];
    if (!b) continue;
    const node = nodes[i];
    if (node.kind === 'repo') {
      roots.push(i);
      continue;
    }
    const extent = node.radius + (node.expanded ? OPEN_PAD : 0);
    if (extent > LARGE_EXTENT) {
      large.push(i);
      if (extent > maxLargeExtent) maxLargeExtent = extent;
      continue;
    }
    const bx = b.x;
    const by = b.y;
    const bz = is3D ? b.z : 0;
    if (!insertIntoGrid(smallCells, i, node, bx, by, bz, extent, smallSize)) {
      for (let a = 0; a < nodes.length; a++) {
        for (let c = a + 1; c < nodes.length; c++) pair(a, c);
      }
      return;
    }
    if (extent > maxSmallExtent) maxSmallExtent = extent;
  }

  // 1. Roots vs every other node (at most 12 roots)
  for (const i of roots) {
    for (let j = 0; j < nodes.length; j++) {
      if (j > i) pair(i, j);
      else if (j < i && nodes[j].kind !== 'repo') pair(j, i);
    }
  }

  // 2. Small vs Small (range = 1 in single-repo 2D & 3D!)
  if (smallCells.size > 0) {
    scanGridForward(
      smallCells,
      nodes,
      particles,
      is3D,
      smallSize,
      maxSmallExtent,
      maxNonRootGap,
      gaps,
      pair
    );
  }

  // 3. Large vs Small (each large node queries only its exact bounding cells in smallCells)
  if (large.length > 0 && smallCells.size > 0) {
    for (let li = 0; li < large.length; li++) {
      const i = large[li];
      const p = particles[i]!;
      const ni = nodes[i];
      const extentI = ni.radius + (ni.expanded ? OPEN_PAD : 0);
      const maxReach = (extentI + maxSmallExtent + maxNonRootGap) * REACH;
      const pz = is3D ? p.z : 0;
      if (
        Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(pz)) + maxReach >
        (Number.MAX_SAFE_INTEGER / 2) * smallSize
      ) {
        for (const cell of smallCells.values()) {
          for (let l = 0; l < cell.ids.length; l++) {
            const j = cell.ids[l];
            if (i < j) pair(i, j);
            else pair(j, i);
          }
        }
        continue;
      }
      const minCX = Math.floor((p.x - maxReach) / smallSize);
      const maxCX = Math.floor((p.x + maxReach) / smallSize);
      const minCY = Math.floor((p.y - maxReach) / smallSize);
      const maxCY = Math.floor((p.y + maxReach) / smallSize);
      const minCZ = is3D ? Math.floor((pz - maxReach) / smallSize) : 0;
      const maxCZ = is3D ? Math.floor((pz + maxReach) / smallSize) : 0;

      for (let cx = minCX; cx <= maxCX; cx++) {
        for (let cy = minCY; cy <= maxCY; cy++) {
          for (let cz = minCZ; cz <= maxCZ; cz++) {
            const b = smallCells.get(hashCell(cx, cy, cz));
            if (!b) continue;
            const gap = b.repo === ni.repoFullName ? gaps.normal : gaps.crossRepo;
            const reach = (extentI + b.extent + gap) * REACH;
            const dx = Math.max(0, b.minX - p.x, p.x - b.maxX);
            const dy = Math.max(0, b.minY - p.y, p.y - b.maxY);
            const dz = is3D ? Math.max(0, b.minZ - pz, pz - b.maxZ) : 0;
            const cutoff = reach * reach;
            if (dx * dx + dy * dy + dz * dz >= cutoff) continue;
            for (let l = 0; l < b.ids.length; l++) {
              const j = b.ids[l];
              const q = particles[j]!;
              const ddx = p.x - q.x;
              const ddy = p.y - q.y;
              const ddz = is3D ? pz - q.z : 0;
              if (ddx * ddx + ddy * ddy + ddz * ddz >= cutoff) continue;
              if (i < j) pair(i, j);
              else pair(j, i);
            }
          }
        }
      }
    }
  }

  // 4. Large vs Large
  if (large.length > 1) {
    if (large.length <= 64) {
      for (let a = 0; a < large.length; a++) {
        const i = large[a];
        for (let b = a + 1; b < large.length; b++) {
          const j = large[b];
          if (i < j) pair(i, j);
          else pair(j, i);
        }
      }
    } else {
      const largeCells = new Map<number | string, Cell>();
      for (let a = 0; a < large.length; a++) {
        const i = large[a];
        const p = particles[i]!;
        const ni = nodes[i];
        const extent = ni.radius + (ni.expanded ? OPEN_PAD : 0);
        if (!insertIntoGrid(largeCells, i, ni, p.x, p.y, is3D ? p.z : 0, extent, largeSize)) {
          for (let x = 0; x < large.length; x++) {
            for (let y = x + 1; y < large.length; y++) {
              const ii = large[x];
              const jj = large[y];
              if (ii < jj) pair(ii, jj);
              else pair(jj, ii);
            }
          }
          return;
        }
      }
      scanGridForward(
        largeCells,
        nodes,
        particles,
        is3D,
        largeSize,
        maxLargeExtent,
        maxNonRootGap,
        gaps,
        pair
      );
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
    /** When false, disables central pull toward origin (0,0,0) so nodes float freely where placed */
    gravityEnabled?: boolean;
    /** Optional pre-resolved body array & edge index pairs (zero Map.get in Worker hot loop) */
    particles?: (PhysicsBody | undefined)[];
    edgeIndices?: Int32Array;
  }
): number {
  const {
    is3D,
    pinnedKey = null,
    reducedMotion = false,
    dt = 1,
    gravityEnabled = true,
  } = options;
  const nodes = graph.nodes;
  const count = nodes.length;
  const stepScale = Math.min(1.5, Math.max(0.4, dt));
  const particles = options.particles ?? nodes.map((node) => bodies.get(node.key));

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

  // 2. Parent -> child spring tethers (uses pre-indexed Int32Array when provided to avoid Map.get)
  const applySpring = (nSrc: ForceNode, nDst: ForceNode, bSrc: PhysicsBody, bDst: PhysicsBody) => {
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
  };

  const edgeIndices = options.edgeIndices;
  if (edgeIndices) {
    for (let e = 0; e < edgeIndices.length; e += 2) {
      const si = edgeIndices[e];
      const di = edgeIndices[e + 1];
      const bSrc = particles[si];
      const bDst = particles[di];
      if (!bSrc || !bDst) continue;
      applySpring(nodes[si], nodes[di], bSrc, bDst);
    }
  } else {
    for (const edge of graph.edges) {
      const nSrc = graph.nodeByKey.get(edge.sourceKey);
      const nDst = graph.nodeByKey.get(edge.targetKey);
      const bSrc = bodies.get(edge.sourceKey);
      const bDst = bodies.get(edge.targetKey);
      if (!nSrc || !nDst || !bSrc || !bDst) continue;
      applySpring(nSrc, nDst, bSrc, bDst);
    }
  }

  // 3. Gentle centering gravity + frame-rate-compensated velocity damping + clamp
  let peakSpeedSq = 0;
  const baseDamping = reducedMotion ? 0.72 : 0.84;
  const damping = stepScale === 1 ? baseDamping : Math.pow(baseDamping, stepScale);
  for (let i = 0; i < count; i++) {
    const node = nodes[i];
    const b = particles[i];
    if (!b) continue;

    if (b.pinned || pinnedKey === node.key) {
      b.vx = 0;
      b.vy = 0;
      b.vz = 0;
      continue;
    }

    if (gravityEnabled) {
      const gravity = node.kind === 'repo' ? 0.0045 : 0.0009;
      b.vx -= b.x * gravity * stepScale;
      b.vy -= b.y * gravity * stepScale;
      if (is3D) {
        b.vz -= b.z * gravity * stepScale;
      }
    }
    if (!is3D) {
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

    b.x += b.vx * stepScale;
    b.y += b.vy * stepScale;
    if (is3D) b.z += b.vz * stepScale;
  }
  return peakSpeedSq;
}

/**
 * Runs a small time-budgeted settle burst when new nodes spawn so newly expanded folders
 * unfold elastically without overlapping bursts or blocking the main thread on huge graphs.
 */
export function warmUpPhysics(
  graph: ForceGraph,
  bodies: Map<string, PhysicsBody>,
  options: { is3D: boolean; maxSteps?: number; budgetMs?: number; dt?: number; gravityEnabled?: boolean }
): number {
  const { is3D, maxSteps = 6, budgetMs = 4, dt = 0.9, gravityEnabled = true } = options;
  if (graph.nodes.length === 0 || maxSteps <= 0) return 0;
  const now = typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();
  const start = now();
  let steps = 0;
  for (let i = 0; i < maxSteps; i += 1) {
    const peak = stepAtlasPhysics(graph, bodies, { is3D, dt, gravityEnabled });
    steps += 1;
    if (peak < 0.0001 || now() - start >= budgetMs) break;
  }
  return steps;
}

/**
 * Computes zoom-adaptive exponential fog density for the 3D WebGL universe:
 * - Grid mode or wide overview (`camDist >= 2200`): returns `0` so distant spheres never darken.
 * - Close-up (`camDist <= 450`): subtle atmospheric depth (~0.000467).
 * - Intermediate zoom (`450..2200`): smoothly scales down inversely with distance.
 */
export function computeAdaptive3DFogDensity(camDist: number, isGrid = false): number {
  if (isGrid || !Number.isFinite(camDist) || camDist >= 2200) return 0;
  const clamped = Math.max(450, camDist);
  const fade = Math.max(0, 1 - (clamped - 450) / 1750);
  return (0.21 * fade * fade) / clamped;
}

/**
 * Shared Atlas filter matcher used across 2D WebGL, 2D Canvas and 3D WebGL.
 * - `depthFilter`: matches repo/folder spheres at the chosen depth (`0` = Repo, `1..5` = N1..N5, `6` = N6+).
 * - `languageFilter`: matches files of that language or repo/folder spheres containing it.
 * - `searchQuery`: case-insensitive match on name, path or repo full name.
 */
export function nodeMatchesAtlasFilters(
  node: AtlasGraphNode,
  languageFilter: string | null,
  depthFilter: number | null,
  searchQuery: string,
  onlyClusters = false
): boolean {
  const q = searchQuery.trim().toLowerCase();
  if (
    q &&
    !node.name.toLowerCase().includes(q) &&
    !node.path.toLowerCase().includes(q) &&
    !node.repoFullName.toLowerCase().includes(q)
  ) {
    return false;
  }

  if (onlyClusters) {
    return node.kind === 'cluster';
  }

  if (depthFilter !== null) {
    if (node.kind !== 'repo' && node.kind !== 'dir') return false;
    const matchesDepth = depthFilter >= 6 ? node.depth >= 6 : node.depth === depthFilter;
    if (!matchesDepth) return false;
  }

  if (!languageFilter) return true;

  if (node.kind === 'file' && node.fileEntry) {
    return node.fileEntry.language === languageFilter;
  }
  if ((node.kind === 'repo' || node.kind === 'dir') && node.dirAgg) {
    return Boolean(node.dirAgg.languages[languageFilter]?.files);
  }
  return false;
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
