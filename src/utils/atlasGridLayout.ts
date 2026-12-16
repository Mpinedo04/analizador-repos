import type { AtlasGraphNode, AtlasVisibleGraph } from './codeAtlasPhysics';

export type AtlasLayoutMode = 'graph' | 'grid';

export interface GridPoint {
  x: number;
  y: number;
  z: number;
}

export interface GridSectionBounds {
  count: number;
  cols: number;
  rows: number;
  headerX: number;
  headerY: number;
  minX: number;
  maxX: number;
  topY: number;
  bottomY: number;
}

export interface AtlasGridLayoutResult {
  positions: Map<string, GridPoint>;
  folders: GridSectionBounds | null;
  files: GridSectionBounds | null;
  /** Non-null when the grid is compacted to files of a single filtered language */
  filteredLanguage: string | null;
  /** True when the grid is compacted exclusively to unexpanded (+N files) cluster packs */
  clustersOnly: boolean;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function compareNodesDescending(a: AtlasGraphNode, b: AtlasGraphNode): number {
  if (b.metricValue !== a.metricValue) return b.metricValue - a.metricValue;
  const aBytes = a.dirAgg?.size ?? a.fileEntry?.size ?? 0;
  const bBytes = b.dirAgg?.size ?? b.fileEntry?.size ?? 0;
  if (bBytes !== aBytes) return bBytes - aBytes;
  return a.name.localeCompare(b.name);
}

/**
 * Picks an optimal column count for each section:
 * - Up to 36 folders or 48 files: clean rows of 6 (easy to scan left-to-right, top-to-bottom).
 * - Larger unfolded repos: widens gracefully up to 10 (folders) / 12 (files) so the grid stays
 *   balanced in widescreen viewports without becoming a narrow vertical strip.
 */
export function chooseGridColumns(count: number, kind: 'folders' | 'files'): number {
  if (count <= 0) return 1;
  if (count <= 6) return count;
  if (kind === 'folders') {
    if (count <= 36) return 6;
    return Math.min(10, Math.max(6, Math.ceil(Math.sqrt(count * 1.45))));
  }
  if (count <= 48) return 6;
  return Math.min(12, Math.max(6, Math.ceil(Math.sqrt(count * 1.65))));
}

interface PlacedSection {
  items: Array<{ node: AtlasGraphNode; x: number; y: number }>;
  cols: number;
  rows: number;
  minX: number;
  maxX: number;
  topY: number;
  bottomY: number;
  headerY: number;
}

function layoutSection(
  nodes: AtlasGraphNode[],
  cols: number,
  startTopY: number,
  kind: 'folders' | 'files'
): PlacedSection {
  const rows = Math.ceil(nodes.length / cols);
  const hGap = kind === 'folders' ? 42 : 30;
  const vGap = kind === 'folders' ? 54 : 40;
  const minCellW = kind === 'folders' ? 76 : 58;
  const minCellH = kind === 'folders' ? 72 : 52;
  const ringExtra = kind === 'folders' ? 12 : 4;

  // Per-column max diameter and per-row max diameter guarantee crisp alignment with zero overlap
  const colWidths = new Array<number>(cols).fill(minCellW);
  const rowHeights = new Array<number>(rows).fill(minCellH);

  for (let i = 0; i < nodes.length; i += 1) {
    const c = i % cols;
    const r = Math.floor(i / cols);
    const visualDia = (nodes[i].radius + ringExtra) * 2;
    if (visualDia + hGap > colWidths[c]) colWidths[c] = visualDia + hGap;
    if (visualDia + vGap > rowHeights[r]) rowHeights[r] = visualDia + vGap;
  }

  const colCenters = new Array<number>(cols);
  let cursorX = 0;
  for (let c = 0; c < cols; c += 1) {
    colCenters[c] = cursorX + colWidths[c] * 0.5;
    cursorX += colWidths[c];
  }
  const totalWidth = cursorX;

  const headerY = startTopY;
  const itemsStartY = startTopY + 14;

  const rowCenters = new Array<number>(rows);
  let cursorY = itemsStartY;
  for (let r = 0; r < rows; r += 1) {
    rowCenters[r] = cursorY + rowHeights[r] * 0.5;
    cursorY += rowHeights[r];
  }

  return {
    items: nodes.map((node, i) => ({
      node,
      x: colCenters[i % cols],
      y: rowCenters[Math.floor(i / cols)],
    })),
    cols,
    rows,
    minX: 0,
    maxX: totalWidth,
    topY: headerY,
    bottomY: cursorY,
    headerY,
  };
}

/**
 * Computes a deterministic, collision-free grid layout sorted largest → smallest
 * (top-left → right → next row down):
 * - Default (no `languageFilter`): two separate sections — Folders & Repos (spheres) above,
 *   Files & Clusters (squares/cubes) below.
 * - With `languageFilter` (e.g. `'CSS'`): hides folders and non-matching files, compacting ONLY
 *   the matching files into a single clean largest → smallest grid.
 *
 * Works identically in 2D (`+Y` downward) and 3D Three.js (`+Y` upward) by flipping the Y axis
 * around the centered grid midpoint when `is3D` is true.
 */
export function computeAtlasGridLayout(
  graph: AtlasVisibleGraph,
  is3D: boolean,
  languageFilter?: string | null,
  clustersOnly = false
): AtlasGridLayoutResult {
  const activeLang = clustersOnly ? null : languageFilter?.trim() || null;
  const folderNodes: AtlasGraphNode[] = [];
  const fileNodes: AtlasGraphNode[] = [];

  for (const node of graph.nodes) {
    if (node.transition?.exiting) continue;
    if (clustersOnly) {
      if (node.kind === 'cluster') {
        fileNodes.push(node);
      }
      continue;
    }
    if (activeLang) {
      if (node.kind === 'file' && node.fileEntry?.language === activeLang) {
        fileNodes.push(node);
      }
      continue;
    }
    if (node.kind === 'repo' || node.kind === 'dir') {
      folderNodes.push(node);
    } else {
      fileNodes.push(node);
    }
  }

  folderNodes.sort(compareNodesDescending);
  if (clustersOnly) {
    fileNodes.sort((a, b) => {
      const diff = (b.clusterCount ?? 0) - (a.clusterCount ?? 0);
      if (diff !== 0) return diff;
      return compareNodesDescending(a, b);
    });
  } else {
    fileNodes.sort(compareNodesDescending);
  }

  const positions = new Map<string, GridPoint>();
  if (folderNodes.length === 0 && fileNodes.length === 0) {
    return {
      positions,
      folders: null,
      files: null,
      filteredLanguage: activeLang,
      clustersOnly,
      minX: -100,
      maxX: 100,
      minY: -100,
      maxY: 100,
    };
  }

  let cursorY = 0;
  let folderPlaced: PlacedSection | null = null;
  let filePlaced: PlacedSection | null = null;

  if (folderNodes.length > 0) {
    const cols = chooseGridColumns(folderNodes.length, 'folders');
    folderPlaced = layoutSection(folderNodes, cols, cursorY, 'folders');
    cursorY = folderPlaced.bottomY + (fileNodes.length > 0 ? 112 : 0);
  }

  if (fileNodes.length > 0) {
    const cols = chooseGridColumns(fileNodes.length, 'files');
    filePlaced = layoutSection(fileNodes, cols, cursorY, 'files');
    cursorY = filePlaced.bottomY;
  }

  // Align both sections to the same left edge and center the entire composition around (0, 0)
  const overallWidth = Math.max(folderPlaced?.maxX ?? 0, filePlaced?.maxX ?? 0);
  const overallHeight = cursorY;
  const offsetX = -overallWidth * 0.5;
  const offsetY = -overallHeight * 0.5;
  const ySign = is3D ? -1 : 1;

  const transformY = (rawY: number) => (rawY + offsetY) * ySign;

  let foldersBounds: GridSectionBounds | null = null;
  if (folderPlaced) {
    for (const item of folderPlaced.items) {
      positions.set(item.node.key, {
        x: item.x + offsetX,
        y: transformY(item.y),
        z: 0,
      });
    }
    foldersBounds = {
      count: folderNodes.length,
      cols: folderPlaced.cols,
      rows: folderPlaced.rows,
      headerX: offsetX + 8,
      headerY: transformY(folderPlaced.headerY),
      minX: offsetX,
      maxX: offsetX + folderPlaced.maxX,
      topY: transformY(folderPlaced.topY),
      bottomY: transformY(folderPlaced.bottomY),
    };
  }

  let filesBounds: GridSectionBounds | null = null;
  if (filePlaced) {
    for (const item of filePlaced.items) {
      positions.set(item.node.key, {
        x: item.x + offsetX,
        y: transformY(item.y),
        z: 0,
      });
    }
    filesBounds = {
      count: fileNodes.length,
      cols: filePlaced.cols,
      rows: filePlaced.rows,
      headerX: offsetX + 8,
      headerY: transformY(filePlaced.headerY),
      minX: offsetX,
      maxX: offsetX + filePlaced.maxX,
      topY: transformY(filePlaced.topY),
      bottomY: transformY(filePlaced.bottomY),
    };
  }

  const rawTop = offsetY;
  const rawBottom = overallHeight + offsetY;
  const yA = rawTop * ySign;
  const yB = rawBottom * ySign;

  return {
    positions,
    folders: foldersBounds,
    files: filesBounds,
    filteredLanguage: activeLang,
    clustersOnly,
    minX: offsetX,
    maxX: offsetX + overallWidth,
    minY: Math.min(yA, yB),
    maxY: Math.max(yA, yB),
  };
}
