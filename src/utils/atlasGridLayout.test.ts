import { describe, expect, it } from 'vitest';
import { buildDemoAtlasFamily } from '../data/demoAtlasData';
import { makeNodeKey } from './codeAtlas';
import { buildVisibleAtlasGraph } from './codeAtlasPhysics';
import { chooseGridColumns, computeAtlasGridLayout } from './atlasGridLayout';

describe('atlasGridLayout', () => {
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
    expect(chooseGridColumns(12, 'folders')).toBe(6);
    expect(chooseGridColumns(24, 'files')).toBe(6);
  });
});
