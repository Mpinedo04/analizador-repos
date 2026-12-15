import { stepAtlasPhysics, type ForceGraph, type PhysicsBody } from './codeAtlasPhysics';

export type Layout = Pick<ForceGraph, 'nodes' | 'edges'>;
export interface StepRequest {
  layout?: Layout;
  state: Float64Array;
  is3D: boolean;
  pinnedKey: string | null;
  reducedMotion: boolean;
}
interface StepResult {
  state: Float64Array;
  peak: number;
}

const STRIDE = 7;
const WORKER_THRESHOLD = 192;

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

function unpack(state: Float64Array, bodies: PhysicsBody[]) {
  let i = 0;
  for (const b of bodies) {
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
  return (req: StepRequest): StepResult => {
    unpack(req.state, bodies);
    const peak = stepAtlasPhysics(graph, byKey, req);
    pack(req.state, bodies);
    return { state: req.state, peak };
  };
}

// The renderer owns the positions. Allow just one outstanding solve, and
// invalidate its reply whenever the graph or a dragged subtree changes.
export class AtlasSimulation {
  private worker?: Worker;
  private unavailable = false;
  private pending = false;
  private revision = 0;
  private graph?: ForceGraph;
  private order: PhysicsBody[] = [];
  private buffer?: Float64Array;
  private needLayout = true;
  private hover: string | null = null;
  private quietTicks = 0;

  constructor(
    private readonly is3D: boolean,
    private readonly launch: () => Worker
  ) {}

  wake() {
    this.revision++;
    this.quietTicks = 0;
  }

  dispose() {
    this.worker?.terminate();
    this.worker = undefined;
    this.graph = undefined;
    this.order = [];
    this.buffer = undefined;
    this.pending = false;
    this.wake();
  }

  private settle(peak: number) {
    // Less than a hundredth of a world unit for 24 consecutive steps.
    this.quietTicks = peak < 0.0001 ? this.quietTicks + 1 : 0;
  }

  tick(
    graph: ForceGraph,
    bodies: Map<string, PhysicsBody>,
    pinnedKey: string | null,
    reducedMotion: boolean
  ) {
    const small = graph.nodes.length < WORKER_THRESHOLD;
    if (this.worker && small) this.dispose();
    if (this.graph !== graph) {
      this.graph = graph;
      this.order = graph.nodes.map((n) => bodies.get(n.key)!);
      this.needLayout = true;
      this.wake();
    }
    if (pinnedKey !== this.hover) {
      this.hover = pinnedKey;
      this.wake();
    }
    if (this.pending || this.quietTicks >= 24 || !graph.nodes.length) return;

    if (small || this.unavailable || typeof Worker === 'undefined') {
      this.settle(stepAtlasPhysics(graph, bodies, { is3D: this.is3D, pinnedKey, reducedMotion }));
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
      const version = this.revision;
      const worker = this.worker;
      const length = this.order.length * STRIDE;
      const state = this.buffer?.length === length ? this.buffer : new Float64Array(length);
      pack(state, this.order);
      const req: StepRequest = { state, is3D: this.is3D, pinnedKey, reducedMotion };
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
        if (version !== this.revision) return;
        unpack(data.state, this.order);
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
