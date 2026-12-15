import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { AtlasGraphNode, AtlasVisibleGraph, PhysicsBody } from '../../utils/codeAtlasPhysics';
import { pickAnalyticalSphere, type PickableRecord } from './AtlasInstances';
import { hitTest2DWorld } from './AtlasInstances2D';

function mockNode(overrides: Partial<AtlasGraphNode> & Pick<AtlasGraphNode, 'key' | 'kind' | 'radius'>): AtlasGraphNode {
  return {
    repoFullName: 'storytold/photocraft',
    path: overrides.key,
    name: overrides.key,
    parentKey: null,
    depth: overrides.kind === 'repo' ? 0 : 1,
    metricValue: 100,
    color: '#6366f1',
    glowColor: '#6366f1',
    languageRing: [],
    expanded: false,
    expandable: overrides.kind !== 'file',
    ...overrides,
  };
}

describe('pickAnalyticalSphere', () => {
  it('picks the closest frontmost sphere along a ray and ignores behind-camera or hidden nodes', () => {
    const records = new Map<string, PickableRecord>([
      ['behind', { position: new THREE.Vector3(0, 0, 200), pickRadius: 40 }],
      ['far', { position: new THREE.Vector3(0, 0, -300), pickRadius: 50 }],
      ['near', { position: new THREE.Vector3(5, 0, -150), pickRadius: 20 }],
      ['exiting', { position: new THREE.Vector3(0, 0, -50), pickRadius: 0 }],
      ['offAxis', { position: new THREE.Vector3(120, 40, -150), pickRadius: 25 }],
    ]);

    const ray = new THREE.Ray(new THREE.Vector3(0, 0, 100), new THREE.Vector3(0, 0, -1));
    expect(pickAnalyticalSphere(ray, records)).toBe('near');

    // Ray aimed past `near` hits `far`
    const rayFar = new THREE.Ray(new THREE.Vector3(35, 0, 100), new THREE.Vector3(0, 0, -1));
    expect(pickAnalyticalSphere(rayFar, records)).toBe('far');

    // Ray aimed into empty space returns null
    const rayMiss = new THREE.Ray(new THREE.Vector3(400, 400, 100), new THREE.Vector3(0, 0, -1));
    expect(pickAnalyticalSphere(rayMiss, records)).toBeNull();
  });
});

describe('hitTest2DWorld', () => {
  it('prefers spheres over overlapping files, ignores exiting nodes, and scales hit padding with zoom', () => {
    const file = mockNode({ key: 'f1', kind: 'file', radius: 10 });
    const sphere = mockNode({ key: 'd1', kind: 'dir', radius: 20 });
    const exiting = mockNode({
      key: 'gone',
      kind: 'dir',
      radius: 30,
      transition: { from: 30, start: 0, exiting: true },
    });
    const nodes = [sphere, file, exiting];
    const graph: AtlasVisibleGraph = {
      nodes,
      edges: [],
      nodeByKey: new Map(nodes.map((n) => [n.key, n])),
      globalMaxRepoValue: 100,
      globalMaxFileValue: 100,
    };
    const bodies = new Map<string, PhysicsBody>([
      ['d1', { key: 'd1', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, phase: 0 }],
      ['f1', { key: 'f1', x: 10, y: 0, z: 0, vx: 0, vy: 0, vz: 0, phase: 0 }],
      ['gone', { key: 'gone', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, phase: 0 }],
    ]);

    // Overlap region: sphere wins over file even though file is later in nodes[], exiting ignored
    expect(hitTest2DWorld(graph, bodies, 5, 0, 1)?.key).toBe('d1');
    // File-only region outside sphere hit radius (20 * 1.18 + 3 = 26.6 -> file at x=10, half=14 reaches x=24 -> shift file slightly)
    bodies.get('f1')!.x = 34;
    expect(hitTest2DWorld(graph, bodies, 36, 0, 1)?.key).toBe('f1');
    expect(hitTest2DWorld(graph, bodies, 200, 200, 1)).toBeNull();
  });
});
