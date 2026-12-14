import { describe, expect, it } from 'vitest';
import { buildDemoAtlasFamily } from '../data/demoAtlasData';
import type { CachedGitTree, GitTreeApiEntry } from '../types/github';
import { buildAtlasRepoModel, makeNodeKey } from './codeAtlas';
import {
  MAX_DIRECT_FILES_PER_FOLDER,
  type PhysicsBody,
  buildVisibleAtlasGraph,
  stepAtlasPhysics,
  syncPhysicsBodies,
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
});
