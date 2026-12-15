import { describe, expect, it } from 'vitest';
import { buildDemoAtlasFamily, demoHeat, demoTrack } from '../data/demoAtlasData';
import { countTouches, heatColor, makeFrameReader, sampleRevisions, timelineFor } from './atlasHistory';
import { buildVisibleAtlasGraph, displayRadius, FRAME_FADE_MS, transitionGraph } from './codeAtlasPhysics';
import { makeNodeKey, mergeRepoLanguages } from './codeAtlas';

describe('Actividad y evolución de Tamaño repos', () => {
  it('counts unique touches per path and ancestor per commit', () => {
    const counts = countTouches([
      ['a/b.ts', 'a/c.ts', 'a/b.ts'],
      ['a/b.ts', 'd/e.ts'],
    ]);
    expect(counts.get('')).toBe(2);
    expect(counts.get('a')).toBe(2);
    expect(counts.get('a/c.ts')).toBe(1);
    expect(counts.get('a/b.ts')).toBe(2);
    expect(counts.get('d')).toBe(1);
    expect(heatColor(0, true)).not.toBe(heatColor(0, false));
  });

  it('preserves size and language rings when changing to commit colors', () => {
    const repos = buildDemoAtlasFamily();
    const opts = {
      repos,
      visibleRepoKeys: new Set(repos.map((r) => r.fullName)),
      metric: 'lines' as const,
      expandedKeys: new Set<string>(),
      expandedClusterKeys: new Set<string>(),
    };
    const heat = new Map(repos.map((r) => [r.fullName, demoHeat(r)]));
    const graph = buildVisibleAtlasGraph({ ...opts, heat });
    const normal = buildVisibleAtlasGraph(opts);
    expect(graph.nodes[0].color).toBe(heatColor(12, false));
    expect(graph.nodes[3].color).toBe(heatColor(0, false));
    graph.nodes.forEach((node, i) => {
      expect(node.radius).toBe(normal.nodes[i].radius);
      expect(node.languageRing).toEqual(normal.nodes[i].languageRing);
    });
  });

  it('orders samples, preserves both ends and does not invent a version', () => {
    const revisions = [3, 5, 1, 2, 4].map((at) => ({ at, sha: String(at) }));
    expect(sampleRevisions(revisions, 3).map((c) => c.at)).toEqual([1, 3, 5]);
    expect(sampleRevisions(revisions.slice(1, 2), 8)).toEqual([revisions[1]]);
  });

  it('aligns repos by date, restores deletions when scrubbing back and matches HEAD', () => {
    const repos = buildDemoAtlasFamily();
    const tracks = repos.map(demoTrack);
    const { dates, sizes } = timelineFor(tracks);
    const read = makeFrameReader(tracks);
    dates.forEach((at, i) => {
      expect(mergeRepoLanguages(read(at), 'bytes').totalBytes).toBe(sizes[i]);
    });
    expect(read(dates[0])).toHaveLength(1);
    expect(read(dates[2])).toHaveLength(3);
    const end = read(dates.at(-1)!);
    expect(end).toHaveLength(repos.length);
    expect(mergeRepoLanguages(end, 'bytes')).toEqual(mergeRepoLanguages(repos, 'bytes'));
    expect(end[0].files.has('prototype.js')).toBe(false);
    expect(read(dates[1])[0].files.has('prototype.js')).toBe(true);
    expect(repos[0].snapshotAt).toBeUndefined();
  });

  it('keeps scale stable and animates removed files without keeping them selectable', () => {
    const repo = buildDemoAtlasFamily()[0];
    const tracks = [demoTrack(repo)];
    const scale = timelineFor(tracks);
    const read = makeFrameReader(tracks);
    const graphAt = (i: number) =>
      buildVisibleAtlasGraph({
        repos: read(scale.dates[i]),
        visibleRepoKeys: new Set([repo.fullName]),
        expandedKeys: new Set([makeNodeKey(repo.fullName, 'dir', '')]),
        expandedClusterKeys: new Set(),
        metric: 'bytes',
        scale,
      });
    const start = graphAt(0);
    const end = graphAt(12);
    expect(start.nodes[0].radius).toBeLessThan(end.nodes[0].radius);
    const drawing = transitionGraph(start, end, 100);
    const removed = drawing.nodes.find((n) => n.path === 'prototype.js')!;
    expect(drawing.nodeByKey.has(removed.key)).toBe(false);
    expect(displayRadius(removed, 100 + FRAME_FADE_MS / 2)).toBeGreaterThan(0);
    expect(displayRadius(removed, 100 + FRAME_FADE_MS)).toBe(0);
  });

  it('reuses locally cached SHA line counts in makeFrameReader without touching the network', () => {
    const repo = buildDemoAtlasFamily()[0];
    const track = demoTrack(repo);
    const earlySample = track.samples[0];
    expect(earlySample.tree).toBeDefined();
    const firstBlob = earlySample.tree!.entries.find((e) => e.type === 'blob')!;

    const read = makeFrameReader([track], (sha) =>
      sha === firstBlob.sha ? { lines: 420, nonBlank: 380 } : undefined
    );
    const [model] = read(earlySample.at);
    const hydratedFile = model.files.get(firstBlob.path)!;
    expect(hydratedFile.done).toBe(true);
    expect(hydratedFile.lines).toBe(420);
    expect(hydratedFile.nonBlank).toBe(380);
  });
});
