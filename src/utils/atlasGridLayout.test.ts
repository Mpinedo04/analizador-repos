import { describe, expect, it } from 'vitest';
import { buildDemoAtlasFamily } from '../data/demoAtlasData';
import { buildAtlasRepoModel, makeNodeKey } from './codeAtlas';
import { buildVisibleAtlasGraph } from './codeAtlasPhysics';
import { chooseGridColumns, computeAtlasGridLayout, fitAtlasGrid } from './atlasGridLayout';

describe('atlasGridLayout', () => {
  it.each([
    [1, 1], [10, 4], [12, 4], [24, 5], [100, 10], [1000, 32], [5000, 71], [10000, 100],
  ])('uses %i visible nodes to choose %i columns without a fixed cap', (count, columns) => {
    expect(chooseGridColumns(count)).toBe(columns);
  });

  it.each([[100, 10], [1000, 32]])('centers 16 folders above %i files in %i columns in both views', (count, side) => {
    const repo = buildAtlasRepoModel({
      fullName: 'demo/grid', owner: 'demo', name: 'grid', ref: 'main',
      fetchedAt: 0, truncated: false,
      entries: Array.from({ length: count }, (_, i) => ({
        path: `dir${i % 15}/file${i}.ts`, mode: '100644', type: 'blob' as const,
        sha: String(i), size: i + 1,
      })),
    }, () => undefined);
    const graph = buildVisibleAtlasGraph({
      repos: [repo],
      visibleRepoKeys: new Set([repo.fullName]),
      expandedKeys: new Set([...repo.dirs.keys()].map(path => makeNodeKey(repo.fullName, 'dir', path))),
      expandedClusterKeys: new Set(),
      metric: 'bytes',
    });
    const grid = computeAtlasGridLayout(graph, false);
    const three = computeAtlasGridLayout(graph, true);
    expect(grid.folders).toMatchObject({ count: 16, cols: 4, rows: 4 });
    expect(grid.files).toMatchObject({ count, cols: side, rows: side });
    expect(grid.positions.size).toBe(count + 16);
    for (const section of [grid.folders!, grid.files!]) {
      expect(section.minX).toBeCloseTo(-section.maxX);
      expect(section.maxX).toBeLessThanOrEqual(grid.maxX);
    }
    // Even in a short canvas the last row should sit above the docked legend.
    const { zoom, centerY } = fitAtlasGrid(grid, 900, 290);
    const screenY = (y: number) => 145 + (y - centerY) * zoom;
    expect(screenY(grid.folders!.topY)).toBeCloseTo(74);
    expect(screenY(grid.files!.bottomY)).toBeCloseTo(280);
    expect(screenY(grid.files!.topY) - screenY(grid.folders!.bottomY)).toBeGreaterThan(25);
    expect((grid.maxX - grid.minX) * zoom).toBeLessThan(900);

    const ratio = grid.files!.maxX / grid.folders!.maxX;
    if (count === 100) expect(ratio).toBeCloseTo(1);
    else expect(ratio).toBeGreaterThan(2);

    const files = graph.nodes.filter(n => n.kind === 'file').sort((a, b) => b.metricValue - a.metricValue);
    const points = files.map(file => grid.positions.get(file.key)!);
    expect(new Set(points.map(p => p.x)).size).toBe(side);
    expect(new Set(points.map(p => p.y)).size).toBe(side);
    for (const [i, pt] of points.entries()) {
      if (i % side !== 0) {
        expect(pt.x - points[i - 1].x).toBeGreaterThan(files[i].radius + files[i - 1].radius);
        expect(pt.y).toBe(points[i - 1].y);
      }
      if (i >= side) {
        expect(pt.y - points[i - side].y).toBeGreaterThan(files[i].radius + files[i - side].radius);
        expect(pt.x).toBe(points[i - side].x);
      }
    }
    for (const [key, pt] of grid.positions) {
      expect(three.positions.get(key)).toEqual({ x: pt.x, y: -pt.y, z: 0 });
    }
  });

  it('sorts folders and files in two separate grids largest-to-smallest (top-left -> right -> down)', () => {
    const repos = buildDemoAtlasFamily();
    const repo = repos[0]; // storytold/photocraft
    const expandedKeys = new Set<string>();
    for (const dir of repo.dirs.values()) {
      expandedKeys.add(makeNodeKey(repo.fullName, 'dir', dir.path));
    }

    const graph = buildVisibleAtlasGraph({
      repos: [repo],
      visibleRepoKeys: new Set([repo.fullName.toLowerCase()]),
      expandedKeys,
      expandedClusterKeys: new Set(),
      metric: 'lines',
    });

    const layout2D = computeAtlasGridLayout(graph, false);
    expect(layout2D.folders).not.toBeNull();
    expect(layout2D.files).not.toBeNull();
    expect(layout2D.positions.size).toBe(graph.nodes.length);

    // Folders sit above files in 2D (+Y is downward)
    expect(layout2D.folders!.bottomY).toBeLessThan(layout2D.files!.topY);

    // Check top-left -> right ordering for files
    const files = graph.nodes
      .filter((n) => n.kind === 'file')
      .sort((a, b) => b.metricValue - a.metricValue);
    expect(files.length).toBeGreaterThan(8);

    const p0 = layout2D.positions.get(files[0].key)!;
    const p1 = layout2D.positions.get(files[1].key)!;
    const pNextRow = layout2D.positions.get(files[layout2D.files!.cols].key)!;

    // Largest file is leftmost on first row, second is to its right on same row
    expect(p0.x).toBeLessThan(p1.x);
    expect(p0.y).toBe(p1.y);
    // First item of second row is directly below column 0 (+Y in 2D)
    expect(pNextRow.x).toBeCloseTo(p0.x, 3);
    expect(pNextRow.y).toBeGreaterThan(p0.y);

    // Verify ZERO pairwise overlap between any two placed nodes
    for (let i = 0; i < graph.nodes.length; i += 1) {
      const a = graph.nodes[i];
      const pa = layout2D.positions.get(a.key)!;
      for (let j = i + 1; j < graph.nodes.length; j += 1) {
        const b = graph.nodes[j];
        const pb = layout2D.positions.get(b.key)!;
        const dist = Math.hypot(pa.x - pb.x, pa.y - pb.y);
        expect(dist).toBeGreaterThan(a.radius + b.radius);
      }
    }
  });

  it('flips Y axis cleanly for 3D Three.js (+Y upward) so largest remains top-left', () => {
    const repos = buildDemoAtlasFamily();
    const repo = repos[0];
    const expandedKeys = new Set<string>([makeNodeKey(repo.fullName, 'dir', '')]);

    const graph = buildVisibleAtlasGraph({
      repos: [repo],
      visibleRepoKeys: new Set([repo.fullName.toLowerCase()]),
      expandedKeys,
      expandedClusterKeys: new Set(),
      metric: 'lines',
    });

    const layout3D = computeAtlasGridLayout(graph, true);
    expect(layout3D.folders).not.toBeNull();
    expect(layout3D.files).not.toBeNull();

    // In 3D (+Y upward), folders header is higher (larger Y) than files header
    expect(layout3D.folders!.headerY).toBeGreaterThan(layout3D.files!.headerY);
    for (const pt of layout3D.positions.values()) {
      expect(pt.z).toBe(0);
    }
  });

  it('compacts only matching language files into a single file grid and restores full grid when cleared', () => {
    const repos = buildDemoAtlasFamily();
    const expandedKeys = new Set<string>();
    for (const repo of repos) {
      for (const dir of repo.dirs.values()) {
        expandedKeys.add(makeNodeKey(repo.fullName, 'dir', dir.path));
      }
    }

    const graph = buildVisibleAtlasGraph({
      repos,
      visibleRepoKeys: new Set(repos.map((r) => r.fullName.toLowerCase())),
      expandedKeys,
      expandedClusterKeys: new Set(),
      metric: 'lines',
    });

    const cssFiles = graph.nodes
      .filter((n) => n.kind === 'file' && n.fileEntry?.language === 'CSS')
      .sort((a, b) => b.metricValue - a.metricValue);
    expect(cssFiles.length).toBeGreaterThan(1);

    const filtered = computeAtlasGridLayout(graph, false, 'CSS');
    expect(filtered.filteredLanguage).toBe('CSS');
    expect(filtered.folders).toBeNull();
    expect(filtered.files).not.toBeNull();
    expect(filtered.files!.count).toBe(cssFiles.length);
    expect(filtered.positions.size).toBe(cssFiles.length);

    // Top-left is the largest CSS file, second largest sits to its right
    const p0 = filtered.positions.get(cssFiles[0].key)!;
    const p1 = filtered.positions.get(cssFiles[1].key)!;
    expect(p0.x).toBeLessThan(p1.x);
    expect(p0.y).toBe(p1.y);

    // Clearing language filter restores both folders and all files
    const restored = computeAtlasGridLayout(graph, false, null);
    expect(restored.filteredLanguage).toBeNull();
    expect(restored.folders).not.toBeNull();
    expect(restored.positions.size).toBe(graph.nodes.length);
  });

  it('compacts exclusively to collapsed (+N files) cluster packs when clustersOnly is enabled', () => {
    const entries = [
      ...Array.from({ length: 120 }, (_, i) => ({
        path: `renders/img_${i}.jpg`,
        mode: '100644',
        type: 'blob' as const,
        sha: `r${i}`,
        size: 100_000,
      })),
      ...Array.from({ length: 95 }, (_, i) => ({
        path: `models/item_${i}.glb`,
        mode: '100644',
        type: 'blob' as const,
        sha: `m${i}`,
        size: 200_000,
      })),
    ];
    const repo = buildAtlasRepoModel(
      {
        fullName: 'studio/packs',
        owner: 'studio',
        name: 'packs',
        ref: 'main',
        fetchedAt: Date.now(),
        truncated: false,
        entries,
      },
      () => undefined
    );
    const expandedKeys = new Set([
      makeNodeKey(repo.fullName, 'dir', ''),
      makeNodeKey(repo.fullName, 'dir', 'renders'),
      makeNodeKey(repo.fullName, 'dir', 'models'),
    ]);
    const graph = buildVisibleAtlasGraph({
      repos: [repo],
      visibleRepoKeys: new Set([repo.fullName.toLowerCase()]),
      expandedKeys,
      expandedClusterKeys: new Set(),
      metric: 'bytes',
    });

    const clusters = graph.nodes.filter((n) => n.kind === 'cluster');
    expect(clusters).toHaveLength(2);

    const grid = computeAtlasGridLayout(graph, false, null, true);
    expect(grid.clustersOnly).toBe(true);
    expect(grid.folders).toBeNull();
    expect(grid.files?.count).toBe(2);
    expect(grid.positions.size).toBe(2);

    // Largest pack (+40 renders) appears to the left of smaller pack (+15 models)
    const rendersPack = clusters.find((c) => c.clusterFolderPath === 'renders')!;
    const modelsPack = clusters.find((c) => c.clusterFolderPath === 'models')!;
    expect(grid.positions.get(rendersPack.key)!.x).toBeLessThan(grid.positions.get(modelsPack.key)!.x);
  });
});
