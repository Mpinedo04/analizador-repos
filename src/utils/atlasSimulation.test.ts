import { afterEach, describe, expect, it, vi } from 'vitest';
import { AtlasSimulation, makeSolver, type StepRequest } from './atlasSimulation';
import { stepAtlasPhysics, warmUpPhysics, type ForceGraph, type PhysicsBody } from './codeAtlasPhysics';

function scene(size: number) {
  const nodes = Array.from({ length: size }, (_, i) => ({
    key: String(i),
    kind: i % 100 === 0 ? ('repo' as const) : i % 5 === 0 ? ('dir' as const) : ('file' as const),
    radius: 5 + (i % 21),
    expanded: i % 5 === 0,
    repoFullName: 'org/repo-' + Math.floor(i / 100),
  }));
  const graph: ForceGraph = {
    nodes,
    nodeByKey: new Map(nodes.map((n) => [n.key, n])),
    edges: nodes.slice(1).map((n) => ({ sourceKey: '0', targetKey: n.key })),
  };
  const bodies = new Map<string, PhysicsBody>();
  for (const { key } of nodes) {
    const i = Number(key);
    // Negative grid coordinates, coincident bodies, close neighbors from different repos.
    bodies.set(key, {
      key,
      x: (((i * 43) % 101) - 50) * 9,
      y: (((i * 7) % 101) - 50) * 8,
      z: (((i * 61) % 101) - 50) * 5,
      vx: 1,
      vy: -2,
      vz: 0,
      phase: 0,
      pinned: i === 6,
    });
  }
  return { graph, bodies };
}

describe('Atlas simulation', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([false, true])('keeps every interaction from the all-pairs solver (3D: %s)', (is3D) => {
    const { graph, bodies } = scene(305);
    const reference = structuredClone(bodies);
    for (let i = 0; i < 5; i++) {
      const options = { is3D, pinnedKey: '8' };
      stepAtlasPhysics(graph, bodies, { ...options, spatial: true });
      stepAtlasPhysics(graph, reference, { ...options, spatial: false });
    }
    for (const [key, body] of bodies) {
      for (const field of ['x', 'y', 'z', 'vx', 'vy', 'vz'] as const) {
        expect(body[field]).toBeCloseTo(reference.get(key)![field], 9);
      }
    }
  });

  it('keeps neighbors moving smoothly during drag while preserving dragged coordinates and ignoring stale topology replies', () => {
    vi.stubGlobal('Worker', class {});
    const { graph, bodies } = scene(550);
    const worker = {
      postMessage: vi.fn((_req: StepRequest) => {}),
      terminate: vi.fn(),
      onmessage: vi.fn(),
    };
    const sim = new AtlasSimulation(true, () => worker as unknown as Worker);
    const tick = () => sim.tick(graph, bodies, null, false);
    tick();
    tick();
    expect(worker.postMessage).toHaveBeenCalledTimes(1);

    const first = worker.postMessage.mock.calls[0][0];
    const solve = makeSolver(first.layout!);
    const root = bodies.get('0')!;
    const neighbor = bodies.get('1')!;
    const neighborBefore = neighbor.x;

    // User drags node 0 while worker is computing: node 0 stays at 500 AND neighbor still moves!
    root.x = 500;
    root.pinned = true;
    sim.markManualMove(['0']);
    worker.onmessage({ data: solve(first) });
    expect(root.x).toBe(500);
    expect(neighbor.x).not.toBe(neighborBefore);

    // Hover changes must NOT discard an in-flight worker reply
    tick();
    const second = worker.postMessage.mock.calls[1][0];
    expect(second.layout).toBeUndefined();
    const expected = structuredClone(bodies);
    stepAtlasPhysics(graph, expected, { is3D: true });
    sim.tick(graph, bodies, '2', false); // hover changes while step is pending
    worker.onmessage({ data: solve(second) });
    expect(bodies).toEqual(expected);

    // Collapsing / topology change terminates worker and ignores stale reply
    tick();
    const oldReply = worker.onmessage;
    const oldState = worker.postMessage.mock.calls[2][0];
    const collapsed = scene(1);
    sim.tick(collapsed.graph, collapsed.bodies, null, false);
    expect(worker.terminate).toHaveBeenCalledOnce();
    oldReply({ data: solve(oldState) });
    expect(bodies).toEqual(expected);
    sim.dispose();
  });

  it('stops solving a stationary layout until it wakes up', () => {
    const { graph, bodies } = scene(1);
    const root = bodies.get('0')!;
    root.pinned = true;
    const sim = new AtlasSimulation(false, vi.fn());
    const tick = () => sim.tick(graph, bodies, null, false);
    for (let i = 0; i < 24; i++) tick();
    root.pinned = false;
    const x = root.x;
    tick();
    expect(root.x).toBe(x);
    sim.wake();
    tick();
    expect(root.x).not.toBe(x);
  });

  it('falls back to the same physics when the browser blocks workers', () => {
    vi.stubGlobal('Worker', class {});
    const { graph, bodies } = scene(550);
    const launch = vi.fn(() => {
      throw new Error('blocked');
    });
    const sim = new AtlasSimulation(false, launch);
    const expected = structuredClone(bodies);
    sim.tick(graph, bodies, null, false);
    sim.tick(graph, bodies, null, false);
    stepAtlasPhysics(graph, expected, { is3D: false });
    expect(launch).toHaveBeenCalledOnce();
    expect(bodies).toEqual(expected);
  });

  it('runs bounded warmUpPhysics cleanly with finite positions and real dt compensation', () => {
    const { graph, bodies } = scene(60);
    const steps = warmUpPhysics(graph, bodies, { is3D: true, maxSteps: 5, budgetMs: 50 });
    expect(steps).toBeGreaterThan(0);
    expect(steps).toBeLessThanOrEqual(5);
    for (const b of bodies.values()) {
      expect(Number.isFinite(b.x)).toBe(true);
      expect(Number.isFinite(b.y)).toBe(true);
      expect(Number.isFinite(b.z)).toBe(true);
    }

    // Verify dt compensation scales damping & displacement stably
    const slow = structuredClone(bodies);
    stepAtlasPhysics(graph, slow, { is3D: true, dt: 1.5 });
    for (const b of slow.values()) {
      expect(Number.isFinite(b.x)).toBe(true);
    }
  });

  it.each([false, true])(
    'preserves exact all-pairs physics parity on single-repo deep trees with 2-tier spatial grid (3D: %s)',
    (is3D) => {
      // Single-repo mix: 1 root + 40 large expanded folders + 260 compact files/folders
      const nodes = Array.from({ length: 301 }, (_, i) => ({
        key: String(i),
        kind: i === 0 ? ('repo' as const) : i <= 40 ? ('dir' as const) : ('file' as const),
        radius: i === 0 ? 54 : i <= 40 ? 12 + (i % 24) : 4 + (i % 9),
        expanded: i <= 40,
        repoFullName: 'storytold/photocraft',
      }));
      const graph: ForceGraph = {
        nodes,
        nodeByKey: new Map(nodes.map((n) => [n.key, n])),
        edges: nodes.slice(1).map((n, idx) => ({
          sourceKey: String(idx < 40 ? 0 : 1 + (idx % 40)),
          targetKey: n.key,
        })),
      };
      const bodies = new Map<string, PhysicsBody>();
      for (let i = 0; i < nodes.length; i += 1) {
        bodies.set(String(i), {
          key: String(i),
          x: (((i * 37) % 97) - 48) * 11,
          y: (((i * 19) % 97) - 48) * 10,
          z: is3D ? (((i * 53) % 97) - 48) * 9 : 0,
          vx: (i % 3) - 1,
          vy: ((i + 1) % 3) - 1,
          vz: 0,
          phase: 0,
        });
      }
      const reference = structuredClone(bodies);
      for (let step = 0; step < 4; step += 1) {
        stepAtlasPhysics(graph, bodies, { is3D, spatial: true });
        stepAtlasPhysics(graph, reference, { is3D, spatial: false });
      }
      for (const [key, body] of bodies) {
        for (const field of ['x', 'y', 'z', 'vx', 'vy', 'vz'] as const) {
          expect(body[field]).toBeCloseTo(reference.get(key)![field], 9);
        }
      }
    }
  );

  it('keeps in-flight worker steps intact on metric-only graph refreshes and runs off-thread warmUpSteps', () => {
    vi.stubGlobal('Worker', class {});
    const { graph, bodies } = scene(550);
    const worker = {
      postMessage: vi.fn((_req: StepRequest) => {}),
      terminate: vi.fn(),
      onmessage: vi.fn(),
    };
    const sim = new AtlasSimulation(false, () => worker as unknown as Worker);

    // First tick on newly expanded large graph requests off-thread warmUpSteps
    sim.tick(graph, bodies, null, false);
    const first = worker.postMessage.mock.calls[0][0];
    expect(first.warmUpSteps).toBe(4);
    const solve = makeSolver(first.layout!);

    // Live line-count tick creates a new graph object with identical topology & slightly updated radius
    const updatedNodes = graph.nodes.map((n, idx) =>
      idx === 1 ? { ...n, radius: n.radius + 1 } : { ...n }
    );
    const metricUpdatedGraph: ForceGraph = {
      nodes: updatedNodes,
      edges: graph.edges.map((e) => ({ ...e })),
      nodeByKey: new Map(updatedNodes.map((n) => [n.key, n])),
    };
    const beforeX = bodies.get('1')!.x;

    // Passing metric-only update while first step is still in flight MUST NOT discard the reply!
    sim.tick(metricUpdatedGraph, bodies, null, false);
    worker.onmessage({ data: solve(first) });
    expect(bodies.get('1')!.x).not.toBe(beforeX);

    // Next tick sends the refreshed radii layout cleanly (without warmUpSteps since topology did not grow)
    sim.tick(metricUpdatedGraph, bodies, null, false);
    const second = worker.postMessage.mock.calls[1][0];
    expect(second.layout).toBeDefined();
    expect(second.warmUpSteps).toBeUndefined();
    sim.dispose();
  });
});
