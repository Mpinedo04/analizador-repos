import {
  isSameGraphTopology,
  stepAtlasPhysics,
  type ForceGraph,
  type PhysicsBody,
} from './codeAtlasPhysics';

export type Layout = Pick<ForceGraph, 'nodes' | 'edges'>;
export interface StepRequest {
  layout?: Layout;
  state: Float64Array;
  is3D: boolean;
  pinnedKey: string | null;
  reducedMotion: boolean;
  gravityEnabled?: boolean;
  dt?: number;
  /** Optional multi-step warm-up burst executed off-thread inside the Worker (0ms main-thread block). */
  warmUpSteps?: number;
}
interface StepResult {
  state: Float64Array;
  peak: number;
}

const STRIDE = 7;
export const WORKER_THRESHOLD = 512;

function hasRadiusOrExpandedChange(prev: ForceGraph, next: ForceGraph): boolean {
  for (let i = 0; i < prev.nodes.length; i += 1) {
    const a = prev.nodes[i];
    const b = next.nodes[i];
    if (Math.abs(a.radius - b.radius) >= 0.01 || a.expanded !== b.expanded) {
      return true;
    }
  }
  return false;
}

function pack(state: Float64Array, bodies: PhysicsBody[]) {
  let i = 0;
  for (const b of bodies) {
    state[i++] = b.x;
    state[i++] = b.y;
    state[i++] = b.z;
    state[i++] = b.vx;
    state[i++] = b.vy;
    state[i++] = b.vz;
    state[i++] = b.pinned ? 1 : 0;
  }
}

function unpack(state: Float64Array, bodies: PhysicsBody[], preserveKeys?: ReadonlySet<string>) {
  let i = 0;
  for (const b of bodies) {
    if (preserveKeys?.has(b.key)) {
      i += STRIDE;
      continue;
    }
    b.x = state[i++];
    b.y = state[i++];
    b.z = state[i++];
    b.vx = state[i++];
    b.vy = state[i++];
    b.vz = state[i++];
    b.pinned = !!state[i++];
  }
}

// The worker sees only force parameters, never file contents or repo models.
export function makeSolver(layout: Layout) {
  const indexByKey = new Map<string, number>();
  layout.nodes.forEach((n, idx) => indexByKey.set(n.key, idx));
  const graph = { ...layout, nodeByKey: new Map(layout.nodes.map((n) => [n.key, n])) };
  const bodies: PhysicsBody[] = layout.nodes.map(({ key }) => ({
    key,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    phase: 0,
  }));
  const byKey = new Map(bodies.map((b) => [b.key, b]));
  const edgePairs: number[] = [];
  for (const edge of layout.edges) {
    const si = indexByKey.get(edge.sourceKey);
    const di = indexByKey.get(edge.targetKey);
    if (si !== undefined && di !== undefined) {
      edgePairs.push(si, di);
    }
  }
  const edgeIndices = new Int32Array(edgePairs);
  const now = typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();

  return (req: StepRequest): StepResult => {
    unpack(req.state, bodies);
    const maxSteps = Math.max(1, req.warmUpSteps ?? 1);
    const start = maxSteps > 1 ? now() : 0;
    let peak = 0;
    for (let s = 0; s < maxSteps; s += 1) {
      peak = stepAtlasPhysics(graph, byKey, {
        is3D: req.is3D,
        pinnedKey: req.pinnedKey,
        reducedMotion: req.reducedMotion,
        gravityEnabled: req.gravityEnabled ?? true,
        dt: maxSteps > 1 ? 0.9 : req.dt,
        particles: bodies,
        edgeIndices,
      });
      if (maxSteps === 1 || peak < 0.0001 || now() - start >= 12) break;
    }
    pack(req.state, bodies);
    return { state: req.state, peak };
  };
}

// The renderer owns the positions. Allow just one outstanding solve:
// - Topology changes invalidate in-flight replies completely and queue off-thread warm-up.
// - Live metric-only refreshes (same node keys & edges) update radii without discarding
//   in-flight physics replies or stalling the simulation.
// - Interactive drags register `manualKeys` so neighbors keep parting organically
//   when the worker replies, while user-dragged coordinates never snap back.
export class AtlasSimulation {
  private worker?: Worker;
  private unavailable = false;
  private pending = false;
  private topologyVersion = 0;
  private graph?: ForceGraph;
  private order: PhysicsBody[] = [];
  private buffer?: Float64Array;
  private needLayout = true;
  private pendingWarmUp = 0;
  private hover: string | null = null;
  private lastGravity = true;
  private quietTicks = 0;
  private manualKeys = new Set<string>();
  private lastStepTs = 0;

  constructor(
    private readonly is3D: boolean,
    private readonly launch: () => Worker,
    private readonly workerThreshold = WORKER_THRESHOLD
  ) {}

  /** Wakes a settled simulation without discarding an in-flight physics step. */
  wake() {
    this.quietTicks = 0;
    this.lastStepTs = 0;
  }

  /** Invalidates any in-flight worker reply (for topology or bulk unpin resets). */
  invalidate() {
    this.topologyVersion++;
    this.manualKeys.clear();
    this.quietTicks = 0;
    this.lastStepTs = 0;
  }

  /**
   * Records manually dragged node keys so an in-flight worker reply updates all other
   * neighboring bodies smoothly without overwriting the user's dragged positions.
   */
  markManualMove(keys: Iterable<string>) {
    for (const key of keys) this.manualKeys.add(key);
    this.quietTicks = 0;
  }

  dispose() {
    this.worker?.terminate();
    this.worker = undefined;
    this.graph = undefined;
    this.order = [];
    this.buffer = undefined;
    this.pending = false;
    this.pendingWarmUp = 0;
    this.invalidate();
  }

  private settle(peak: number) {
    // Less than a hundredth of a world unit for 24 consecutive steps.
    this.quietTicks = peak < 0.0001 && this.manualKeys.size === 0 ? this.quietTicks + 1 : 0;
  }

  private computeDt(nowMs?: number): number {
    if (nowMs === undefined) return 1;
    if (this.lastStepTs <= 0) {
      this.lastStepTs = nowMs;
      return 1;
    }
    const elapsed = nowMs - this.lastStepTs;
    this.lastStepTs = nowMs;
    if (elapsed <= 0 || elapsed > 250) return 1;
    return Math.min(1.5, Math.max(0.5, elapsed / 16.6667));
  }

  tick(
    graph: ForceGraph,
    bodies: Map<string, PhysicsBody>,
    pinnedKey: string | null,
    reducedMotion: boolean,
    nowMs?: number,
    gravityEnabled = true
  ) {
    const small = graph.nodes.length < this.workerThreshold;
    if (this.worker && small) this.dispose();
    if (this.graph !== graph) {
      const prev = this.graph;
      const sameTopo = isSameGraphTopology(prev, graph);
      this.graph = graph;
      if (sameTopo && prev) {
        // Keep `this.order` intact and NEVER discard an in-flight worker reply on metric ticks.
        if (hasRadiusOrExpandedChange(prev, graph)) {
          this.needLayout = true;
          this.wake();
        }
      } else {
        const grew = graph.nodes.length > (prev?.nodes.length ?? 0);
        this.order = graph.nodes.map((n) => bodies.get(n.key)!);
        this.needLayout = true;
        this.pendingWarmUp = !small && grew ? 4 : 0;
        this.invalidate();
      }
    }
    if (pinnedKey !== this.hover) {
      this.hover = pinnedKey;
      // Wake a sleeping layout on hover change without discarding the in-flight worker step.
      if (this.quietTicks >= 24) this.wake();
    }
    if (gravityEnabled !== this.lastGravity) {
      this.lastGravity = gravityEnabled;
      this.wake();
    }
    if (this.pending || this.quietTicks >= 24 || !graph.nodes.length) return;

    const dt = this.computeDt(nowMs);

    if (small || this.unavailable || typeof Worker === 'undefined') {
      this.manualKeys.clear();
      this.settle(
        stepAtlasPhysics(graph, bodies, {
          is3D: this.is3D,
          pinnedKey,
          reducedMotion,
          gravityEnabled,
          dt,
        })
      );
      return;
    }

    try {
      if (!this.worker) {
        const started = this.launch();
        this.worker = started;
        started.onerror = () => {
          if (this.worker !== started) return;
          this.unavailable = true;
          this.dispose();
        };
      }
      const version = this.topologyVersion;
      const worker = this.worker;
      const length = this.order.length * STRIDE;
      const state = this.buffer?.length === length ? this.buffer : new Float64Array(length);
      pack(state, this.order);
      // Positions currently in `manualKeys` are now baked into `state`; clear so only
      // subsequent drags arriving while this step is in flight are preserved on merge.
      this.manualKeys.clear();
      const warmUpSteps = this.pendingWarmUp > 1 ? this.pendingWarmUp : undefined;
      this.pendingWarmUp = 0;
      const req: StepRequest = {
        state,
        is3D: this.is3D,
        pinnedKey,
        reducedMotion,
        gravityEnabled,
        dt,
        warmUpSteps,
      };
      if (this.needLayout) {
        req.layout = {
          nodes: graph.nodes.map(({ key, kind, radius, expanded, repoFullName }) => ({
            key,
            kind,
            radius,
            expanded,
            repoFullName,
          })),
          edges: graph.edges.map(({ sourceKey, targetKey }) => ({ sourceKey, targetKey })),
        };
        this.needLayout = false;
      }
      worker.onmessage = ({ data }: MessageEvent<StepResult>) => {
        if (worker !== this.worker) return;
        this.pending = false;
        this.buffer = data.state;
        if (version !== this.topologyVersion) return;
        unpack(data.state, this.order, this.manualKeys.size > 0 ? this.manualKeys : undefined);
        this.settle(data.peak);
      };
      this.pending = true;
      worker.postMessage(req, [state.buffer]);
    } catch {
      this.unavailable = true;
      this.dispose();
    }
  }
}
