import { afterEach, describe, expect, it, vi } from 'vitest';
import { AtlasSimulation, makeSolver, type StepRequest } from './atlasSimulation';
import { stepAtlasPhysics, type ForceGraph, type PhysicsBody } from './codeAtlasPhysics';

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

  it('uses only one in-flight step, ignores stale replies and releases a collapsed layout', () => {
    vi.stubGlobal('Worker', class {});
    const { graph, bodies } = scene(210);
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
    root.x = 500;
    root.pinned = true;
    sim.wake();
    worker.onmessage({ data: solve(first) });
    expect(root.x).toBe(500);
    tick();
    const next = worker.postMessage.mock.calls[1][0];
    expect(next.layout).toBeUndefined();
    const expected = structuredClone(bodies);
    stepAtlasPhysics(graph, expected, { is3D: true });
    worker.onmessage({ data: solve(next) });
    expect(bodies).toEqual(expected);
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
    const { graph, bodies } = scene(210);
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
});
