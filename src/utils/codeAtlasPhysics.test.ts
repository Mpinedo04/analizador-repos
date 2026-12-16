import { describe, expect, it } from 'vitest';
import { buildDemoAtlasFamily } from '../data/demoAtlasData';
import type { CachedGitTree, GitTreeApiEntry } from '../types/github';
import { buildAtlasRepoModel, makeNodeKey } from './codeAtlas';
import {
  MAX_DIRECT_FILES_PER_FOLDER,
  type PhysicsBody,
  buildVisibleAtlasGraph,
  computeAdaptive3DFogDensity,
  countPinnedBodies,
  stepAtlasPhysics,
  syncPhysicsBodies,
  translateSubtree,
  unpinAllBodies,
} from './codeAtlasPhysics';

describe('codeAtlasPhysics', () => {
  it('supports simultaneous multi-repo expansion and keeps 2D/3D physics coordinates finite and separated', () => {
    const repos = buildDemoAtlasFamily();
    const visible = new Set(repos.map((r) => r.fullName.toLowerCase()));
    const photoRoot = makeNodeKey('storytold/photocraft', 'dir', '');
    const photoSrc = makeNodeKey('storytold/photocraft', 'dir', 'src');
    const engineRoot = makeNodeKey('storytold/canvas-engine', 'dir', '');

    const expanded = new Set([photoRoot, photoSrc, engineRoot]);
    const graph = buildVisibleAtlasGraph({
      repos,
      visibleRepoKeys: visible,
      expandedKeys: expanded,
      expandedClusterKeys: new Set(),
      metric: 'lines',
    });

    // All 5 repo roots + children of photocraft, photocraft/src, and canvas-engine
    expect(graph.nodes.filter((n) => n.kind === 'repo')).toHaveLength(5);
    expect(graph.nodes.some((n) => n.repoFullName === 'storytold/photocraft' && n.depth === 2)).toBe(true);
    expect(graph.nodes.some((n) => n.repoFullName === 'storytold/canvas-engine' && n.depth === 1)).toBe(true);
    expect(graph.edges.length).toBeGreaterThan(10);

    // Run 30 frames of 3D physics and confirm finite non-NaN positions
    const bodies = new Map<string, PhysicsBody>();
    syncPhysicsBodies(graph, bodies, true);
    for (let i = 0; i < 30; i += 1) {
      stepAtlasPhysics(graph, bodies, { is3D: true });
    }

    for (const node of graph.nodes) {
      const b = bodies.get(node.key);
      expect(b).toBeDefined();
      expect(Number.isFinite(b!.x)).toBe(true);
      expect(Number.isFinite(b!.y)).toBe(true);
      expect(Number.isFinite(b!.z)).toBe(true);
    }
  });

  it('groups flat folders exceeding MAX_DIRECT_FILES_PER_FOLDER into an expandable cluster node', () => {
    const totalFiles = MAX_DIRECT_FILES_PER_FOLDER + 15;
    const entries: GitTreeApiEntry[] = Array.from({ length: totalFiles }, (_, i) => ({
      path: `file_${i}.ts`,
      mode: '100644',
      type: 'blob',
      sha: `sha${i}`,
      size: 400 + i * 10,
    }));
    const tree: CachedGitTree = {
      fullName: 'acme/flat',
      owner: 'acme',
      name: 'flat',
      ref: 'main',
      fetchedAt: Date.now(),
      truncated: false,
      entries,
    };
    const repo = buildAtlasRepoModel(tree, () => ({ lines: 20, nonBlank: 16 }));
    const rootKey = makeNodeKey('acme/flat', 'dir', '');
    const clusterKey = makeNodeKey('acme/flat', 'cluster', '');

    const collapsedCluster = buildVisibleAtlasGraph({
      repos: [repo],
      visibleRepoKeys: new Set(['acme/flat']),
      expandedKeys: new Set([rootKey]),
      expandedClusterKeys: new Set(),
      metric: 'lines',
    });
    const clusterNode = collapsedCluster.nodes.find((n) => n.kind === 'cluster');
    expect(clusterNode).toBeDefined();
    expect(clusterNode!.clusterCount).toBe(15);
    expect(collapsedCluster.nodes.filter((n) => n.kind === 'file')).toHaveLength(
      MAX_DIRECT_FILES_PER_FOLDER
    );

    const expandedCluster = buildVisibleAtlasGraph({
      repos: [repo],
      visibleRepoKeys: new Set(['acme/flat']),
      expandedKeys: new Set([rootKey]),
      expandedClusterKeys: new Set([clusterKey]),
      metric: 'lines',
    });
    expect(expandedCluster.nodes.filter((n) => n.kind === 'file')).toHaveLength(totalFiles);
  });

  it('drags a node with its expanded subtree and keeps it pinned across physics steps until unpinned', () => {
    const repos = buildDemoAtlasFamily();
    const visible = new Set(repos.map((r) => r.fullName.toLowerCase()));
    const photoRoot = makeNodeKey('storytold/photocraft', 'dir', '');
    const photoSrc = makeNodeKey('storytold/photocraft', 'dir', 'src');

    const graph = buildVisibleAtlasGraph({
      repos,
      visibleRepoKeys: visible,
      expandedKeys: new Set([photoRoot, photoSrc]),
      expandedClusterKeys: new Set(),
      metric: 'lines',
    });

    const bodies = new Map<string, PhysicsBody>();
    syncPhysicsBodies(graph, bodies, true);

    const beforeRoot = { ...bodies.get(photoRoot)! };
    const beforeSrc = { ...bodies.get(photoSrc)! };

    translateSubtree(graph, bodies, photoRoot, 250, -120, 80);

    expect(bodies.get(photoRoot)!.x).toBeCloseTo(beforeRoot.x + 250, 5);
    expect(bodies.get(photoRoot)!.y).toBeCloseTo(beforeRoot.y - 120, 5);
    expect(bodies.get(photoRoot)!.z).toBeCloseTo(beforeRoot.z + 80, 5);
    expect(bodies.get(photoSrc)!.x).toBeCloseTo(beforeSrc.x + 250, 5);
    expect(bodies.get(photoRoot)!.pinned).toBe(true);
    expect(countPinnedBodies(bodies)).toBe(1);

    // Physics steps should preserve the pinned root at the exact user-dragged position
    const pinnedPos = { ...bodies.get(photoRoot)! };
    for (let i = 0; i < 15; i += 1) {
      stepAtlasPhysics(graph, bodies, { is3D: true });
    }
    expect(bodies.get(photoRoot)!.x).toBeCloseTo(pinnedPos.x, 5);
    expect(bodies.get(photoRoot)!.y).toBeCloseTo(pinnedPos.y, 5);
    expect(bodies.get(photoRoot)!.z).toBeCloseTo(pinnedPos.z, 5);

    expect(unpinAllBodies(bodies)).toBe(true);
    expect(countPinnedBodies(bodies)).toBe(0);
    expect(unpinAllBodies(bodies)).toBe(false);
  });

  it('respects gravityEnabled toggle and computes monotonically decreasing adaptive 3D fog density', () => {
    const repos = buildDemoAtlasFamily();
    const repo = repos[0];
    const rootKey = makeNodeKey(repo.fullName, 'dir', '');
    const graph = buildVisibleAtlasGraph({
      repos: [repo],
      visibleRepoKeys: new Set([repo.fullName.toLowerCase()]),
      expandedKeys: new Set(),
      expandedClusterKeys: new Set(),
      metric: 'lines',
    });

    const bodiesNoGravity = new Map<string, PhysicsBody>();
    syncPhysicsBodies(graph, bodiesNoGravity, false);
    bodiesNoGravity.get(rootKey)!.x = 600;
    for (let i = 0; i < 20; i += 1) {
      stepAtlasPhysics(graph, bodiesNoGravity, { is3D: false, gravityEnabled: false });
    }
    // Zero central pull when gravity is OFF
    expect(bodiesNoGravity.get(rootKey)!.x).toBeCloseTo(600, 4);

    // Turning gravity ON pulls the unpinned repo root smoothly back toward origin
    for (let i = 0; i < 20; i += 1) {
      stepAtlasPhysics(graph, bodiesNoGravity, { is3D: false, gravityEnabled: true });
    }
    expect(bodiesNoGravity.get(rootKey)!.x).toBeLessThan(540);

    // Zoom-adaptive 3D fog: gentle depth up close, fades monotonically to 0 on wide overview & Grid
    const near = computeAdaptive3DFogDensity(450, false);
    const mid = computeAdaptive3DFogDensity(1100, false);
    const far = computeAdaptive3DFogDensity(2400, false);
    expect(near).toBeGreaterThan(0.0003);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(near);
    expect(far).toBe(0);
    expect(computeAdaptive3DFogDensity(450, true)).toBe(0);
  });
});
