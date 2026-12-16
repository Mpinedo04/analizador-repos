import { describe, expect, it } from 'vitest';
import { buildDemoAtlasFamily } from '../data/demoAtlasData';
import type { CachedGitTree, GitTreeApiEntry } from '../types/github';
import { buildAtlasRepoModel, makeNodeKey } from './codeAtlas';
import {
  MAX_DIRECT_FILES_PER_FOLDER,
  type PhysicsBody,
  buildVisibleAtlasGraph,
  computeAdaptive3DFogDensity,
  computeBranchCollapse,
  computeBranchExpandAll,
  computeBranchExpandOneLevel,
  countPinnedBodies,
  getBranchExpansionState,
  nodeMatchesAtlasFilters,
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

  it('filters repo and folder spheres cleanly by depth level (Repo, N1..N5, N6+) and composes with language filter', () => {
    const repos = buildDemoAtlasFamily();
    const repo = repos[0]; // storytold/photocraft
    const expanded = new Set<string>();
    for (const dir of repo.dirs.values()) {
      expanded.add(makeNodeKey(repo.fullName, 'dir', dir.path));
    }
    const graph = buildVisibleAtlasGraph({
      repos: [repo],
      visibleRepoKeys: new Set([repo.fullName.toLowerCase()]),
      expandedKeys: expanded,
      expandedClusterKeys: new Set(),
      metric: 'lines',
    });

    const repoNode = graph.nodes.find((n) => n.kind === 'repo')!;
    const n1Src = graph.nodes.find((n) => n.kind === 'dir' && n.depth === 1 && n.name === 'src')!;
    const n2Dir = graph.nodes.find((n) => n.kind === 'dir' && n.depth === 2)!;
    const rootFile = graph.nodes.find((n) => n.kind === 'file' && n.name === 'package.json')!;

    // Depth 1 (N1) matches ONLY depth-1 folder spheres, NOT Repo, NOT N2, and NOT depth-1 root files
    expect(nodeMatchesAtlasFilters(n1Src, null, 1, '')).toBe(true);
    expect(nodeMatchesAtlasFilters(repoNode, null, 1, '')).toBe(false);
    expect(nodeMatchesAtlasFilters(n2Dir, null, 1, '')).toBe(false);
    expect(nodeMatchesAtlasFilters(rootFile, null, 1, '')).toBe(false);

    // Depth 0 (Repo) matches ONLY root repo sphere
    expect(nodeMatchesAtlasFilters(repoNode, null, 0, '')).toBe(true);
    expect(nodeMatchesAtlasFilters(n1Src, null, 0, '')).toBe(false);

    // Composes with languageFilter (AND): src has TypeScript, assets does not
    const n1Assets = graph.nodes.find((n) => n.kind === 'dir' && n.depth === 1 && n.name === 'assets')!;
    expect(nodeMatchesAtlasFilters(n1Src, 'TypeScript', 1, '')).toBe(true);
    expect(nodeMatchesAtlasFilters(n1Assets, 'TypeScript', 1, '')).toBe(false);
  });

  it('isolates exclusively collapsed (+N files) cluster boxes when onlyClusters is active', () => {
    const entries = Array.from({ length: 105 }, (_, i) => ({
      path: `renders/frame_${i}.jpg`,
      mode: '100644',
      type: 'blob' as const,
      sha: `f${i}`,
      size: 64_000,
    }));
    const repo = buildAtlasRepoModel(
      {
        fullName: 'studio/renders',
        owner: 'studio',
        name: 'renders',
        ref: 'main',
        fetchedAt: Date.now(),
        truncated: false,
        entries,
      },
      () => undefined
    );
    const graph = buildVisibleAtlasGraph({
      repos: [repo],
      visibleRepoKeys: new Set([repo.fullName.toLowerCase()]),
      expandedKeys: new Set([
        makeNodeKey(repo.fullName, 'dir', ''),
        makeNodeKey(repo.fullName, 'dir', 'renders'),
      ]),
      expandedClusterKeys: new Set(),
      metric: 'bytes',
    });

    const repoNode = graph.nodes.find((n) => n.kind === 'repo')!;
    const dirNode = graph.nodes.find((n) => n.kind === 'dir')!;
    const fileNode = graph.nodes.find((n) => n.kind === 'file')!;
    const clusterNode = graph.nodes.find((n) => n.kind === 'cluster')!;
    expect(clusterNode.name).toBe('+25 archivos');

    expect(nodeMatchesAtlasFilters(clusterNode, null, null, '', true)).toBe(true);
    expect(nodeMatchesAtlasFilters(repoNode, null, null, '', true)).toBe(false);
    expect(nodeMatchesAtlasFilters(dirNode, null, null, '', true)).toBe(false);
    expect(nodeMatchesAtlasFilters(fileNode, null, null, '', true)).toBe(false);
    // Respects search query too
    expect(nodeMatchesAtlasFilters(clusterNode, null, null, 'renders', true)).toBe(true);
    expect(nodeMatchesAtlasFilters(clusterNode, null, null, 'other', true)).toBe(false);
  });

  it('expands level-by-level, expands full subtree with cap, and collapses strictly within the selected folder branch without touching siblings', () => {
    const repo = buildAtlasRepoModel(
      {
        fullName: 'openai/math-branch-test',
        owner: 'openai',
        name: 'math-branch-test',
        ref: 'main',
        fetchedAt: Date.now(),
        truncated: false,
        entries: [
          { path: 'preprints/p1/figs/fig1.png', mode: '100644', type: 'blob', sha: 's1', size: 1000 },
          { path: 'preprints/p2/main.tex', mode: '100644', type: 'blob', sha: 's2', size: 800 },
          { path: 'lean/OAI/Analysis/deep.lean', mode: '100644', type: 'blob', sha: 's3', size: 5000 },
        ],
      },
      () => undefined
    );

    const k = (p: string) => makeNodeKey(repo.fullName, 'dir', p);
    let expanded = new Set<string>([k('')]);

    // Before opening preprints: 4 dirs inside preprints branch (preprints, p1, p1/figs, p2)
    expect(getBranchExpansionState(repo, 'preprints', expanded)).toMatchObject({
      isExpanded: false,
      canExpandMore: true,
      remainingDirsCount: 4,
    });

    // Click 1 ("Desplegar" on preprints): opens preprints only, lean untouched!
    const step1 = computeBranchExpandOneLevel(repo, 'preprints', expanded);
    expanded = step1.nextExpandedKeys;
    expect(step1.newlyOpenedDirPaths).toEqual(['preprints']);
    expect(expanded.has(k('preprints'))).toBe(true);
    expect(expanded.has(k('lean'))).toBe(false);
    // Still has collapsed subfolders inside preprints -> canExpandMore stays true!
    expect(getBranchExpansionState(repo, 'preprints', expanded)).toMatchObject({
      isExpanded: true,
      canExpandMore: true,
      remainingDirsCount: 3,
    });

    // Click 2 ("Desplegar +1" on preprints): opens preprints/p1 and preprints/p2, NOT lean!
    const step2 = computeBranchExpandOneLevel(repo, 'preprints', expanded);
    expanded = step2.nextExpandedKeys;
    expect(step2.newlyOpenedDirPaths.sort()).toEqual(['preprints/p1', 'preprints/p2']);
    expect(expanded.has(k('preprints/p1/figs'))).toBe(false);
    expect(expanded.has(k('lean'))).toBe(false);

    // Click 3 ("Desplegar +1" on preprints): opens preprints/p1/figs; branch now fully open!
    const step3 = computeBranchExpandOneLevel(repo, 'preprints', expanded);
    expanded = step3.nextExpandedKeys;
    expect(step3.newlyOpenedDirPaths).toEqual(['preprints/p1/figs']);
    expect(getBranchExpansionState(repo, 'preprints', expanded)).toMatchObject({
      isExpanded: true,
      canExpandMore: false,
      remainingDirsCount: 0,
    });

    // Open lean independently, then collapse ONLY preprints -> lean stays open!
    expanded.add(k('lean'));
    const clusters = new Set<string>([
      makeNodeKey(repo.fullName, 'cluster', 'preprints/p1'),
      makeNodeKey(repo.fullName, 'cluster', 'lean'),
    ]);
    const collapsed = computeBranchCollapse(repo.fullName, 'preprints', expanded, clusters);
    expect(collapsed.nextExpandedKeys.has(k(''))).toBe(true);
    expect(collapsed.nextExpandedKeys.has(k('lean'))).toBe(true);
    expect(collapsed.nextExpandedKeys.has(k('preprints'))).toBe(false);
    expect(collapsed.nextExpandedKeys.has(k('preprints/p1'))).toBe(false);
    expect(collapsed.nextExpandedKeys.has(k('preprints/p1/figs'))).toBe(false);
    expect(collapsed.nextExpandedClusterKeys.has(makeNodeKey(repo.fullName, 'cluster', 'preprints/p1'))).toBe(false);
    expect(collapsed.nextExpandedClusterKeys.has(makeNodeKey(repo.fullName, 'cluster', 'lean'))).toBe(true);

    // Expand ALL inside preprints with cap=2 -> opens shallowest 2 dirs and reports hitSafetyCap=true
    const capped = computeBranchExpandAll(repo, 'preprints', new Set([k('')]), 2);
    expect(capped.hitSafetyCap).toBe(true);
    expect(capped.newlyOpenedDirPaths).toHaveLength(2);
    expect(capped.nextExpandedKeys.has(k('lean'))).toBe(false);

    // Expand ALL inside preprints with normal cap -> opens all 4 dirs inside preprints, lean still closed!
    const full = computeBranchExpandAll(repo, 'preprints', new Set([k('')]), 50);
    expect(full.hitSafetyCap).toBe(false);
    expect(full.newlyOpenedDirPaths).toHaveLength(4);
    expect(full.nextExpandedKeys.has(k('preprints/p1/figs'))).toBe(true);
    expect(full.nextExpandedKeys.has(k('lean'))).toBe(false);
  });
});
