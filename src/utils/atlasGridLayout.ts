import type { AtlasGraphNode, AtlasVisibleGraph } from './codeAtlasPhysics';

export type AtlasLayoutMode = 'graph' | 'grid';

// A 32-row grid can exceed 2,000 world units even before adding folders.
export const MIN_GRID_ZOOM = 0.02;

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

/** Leave room for the toolbar and centered section titles in either projection. */
export function fitAtlasGrid(layout: AtlasGridLayoutResult, width: number, height: number) {
  const top = 74;
  const bottom = 10;
  const scale = Math.min(
    (width - 32) / (layout.maxX - layout.minX),
    (height - top - bottom) / (layout.maxY - layout.minY)
  );
  const zoom = Math.max(MIN_GRID_ZOOM, Math.min(1.65, scale));
  return { zoom, centerY: (bottom - top) / (2 * zoom) };
}

function compareNodesDescending(a: AtlasGraphNode, b: AtlasGraphNode): number {
  if (b.metricValue !== a.metricValue) return b.metricValue - a.metricValue;
  const aBytes = a.dirAgg?.size ?? a.fileEntry?.size ?? 0;
  const bBytes = b.dirAgg?.size ?? b.fileEntry?.size ?? 0;
  if (bBytes !== aBytes) return bBytes - aBytes;
  return a.name.localeCompare(b.name);
}

/** Choose the shortest grid that is at least as wide as it is tall. */
export function chooseGridColumns(count: number): number {
  return count > 0 ? Math.ceil(Math.sqrt(count)) : 1;
}

interface GridSection {
  nodes: AtlasGraphNode[];
  colWidths: number[];
  rowHeights: number[];
  width: number;
  height: number;
}

function measureSection(nodes: AtlasGraphNode[], kind: 'folders' | 'files'): GridSection | null {
  if (!nodes.length) return null;
  const cols = chooseGridColumns(nodes.length);
  const rows = Math.ceil(nodes.length / cols);
  const isFolder = kind === 'folders';
  const gap = isFolder ? 54 : 40;
  const ringExtra = isFolder ? 12 : 4;
  const minCell = isFolder ? 76 : 58;
  const colWidths = new Array<number>(cols).fill(minCell);
  const rowHeights = new Array<number>(rows).fill(minCell);

  // Reserve space for rings and labels without sizing the whole grid to the largest repo.
  nodes.forEach((node, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const size = (node.radius + ringExtra) * 2 + gap;
    colWidths[col] = Math.max(colWidths[col], size);
    rowHeights[row] = Math.max(rowHeights[row], size);
  });

  // Keep the average cell square even when the largest items all occupy the first row.
  const pitch = Math.max(
    colWidths.reduce((sum, w) => sum + w, 0) / cols,
    rowHeights.reduce((sum, h) => sum + h, 0) / rows
  );
  return { nodes, colWidths, rowHeights, width: pitch * cols, height: pitch * rows };
}

function cellCenters(sizes: number[], span: number): number[] {
  if (sizes.length === 1) return [span / 2];
  const occupied = sizes.reduce((sum, size) => sum + size, 0);
  const gap = (span - occupied) / (sizes.length - 1);
  let cursor = 0;
  return sizes.map(size => {
    const center = cursor + size / 2;
    cursor += size + gap;
    return center;
  });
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

  const folders = measureSection(folderNodes, 'folders');
  const files = measureSection(fileNodes, 'files');
  const width = Math.max(folders?.width ?? 0, files?.width ?? 0);
  // Match nearby widths by increasing spacing on both axes. Keep sparse sections compact.
  for (const section of [folders, files]) {
    if (!section || section.colWidths.length === 1) continue;
    const scale = Math.min(1.3, width / section.width);
    section.width *= scale;
    if (section.rowHeights.length > 1) section.height *= scale;
  }

  const headerSpace = 14;
  // Keep the files title clear of the last folder row when fitting dense grids.
  const sectionGap = folders && files ? Math.max(112, (folders.height + files.height) * 0.18) : 0;
  const filesTop = folders ? headerSpace + folders.height + sectionGap : 0;
  const height = filesTop + (files ? headerSpace + files.height : 0);
  const transformY = (y: number) => (y - height / 2) * (is3D ? -1 : 1);

  function place(section: GridSection | null, top: number): GridSectionBounds | null {
    if (!section) return null;
    const { nodes, colWidths, rowHeights } = section;
    const cols = colWidths.length;
    const span = section.width;
    const left = -span / 2;
    const xs = cellCenters(colWidths, span);
    const ys = cellCenters(rowHeights, section.height);
    nodes.forEach((node, i) => {
      positions.set(node.key, {
        x: left + xs[i % cols],
        y: transformY(top + headerSpace + ys[Math.floor(i / cols)]),
        z: 0,
      });
    });
    return {
      count: nodes.length,
      cols,
      rows: rowHeights.length,
      headerX: 0,
      headerY: transformY(top),
      minX: left,
      maxX: span / 2,
      topY: transformY(top),
      bottomY: transformY(top + headerSpace + section.height),
    };
  }

  return {
    positions,
    folders: place(folders, 0),
    files: place(files, filesTop),
    filteredLanguage: activeLang,
    clustersOnly,
    minX: -width / 2,
    maxX: width / 2,
    minY: -height / 2,
    maxY: height / 2,
  };
}
