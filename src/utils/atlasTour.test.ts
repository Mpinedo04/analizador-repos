import { describe, expect, it } from 'vitest';
import { buildDemoAtlasFamily, demoHeat } from '../data/demoAtlasData';
import { buildAtlasTourStops } from './atlasTour';

describe('buildAtlasTourStops', () => {
  it('picks the largest repo and top non-redundant modules in Size mode', () => {
    const repos = buildDemoAtlasFamily();
    const visible = new Set(repos.map((r) => r.fullName.toLowerCase()));
    const stops = buildAtlasTourStops({ repos, visibleRepoKeys: visible, metric: 'lines', maxStops: 5 });

    expect(stops.length).toBeGreaterThanOrEqual(3);
    expect(stops.length).toBeLessThanOrEqual(5);
    expect(stops[0].kind).toBe('dir');
    expect(stops[0].path).toBe('');
    expect(stops[0].ancestorsToExpand.length).toBeGreaterThan(0);
    expect(stops[1].path.length).toBeGreaterThan(0);
    expect(stops[1].caption).toContain('archivos');
  });

  it('spotlights the hottest files with commit counts in Heat mode', () => {
    const repos = buildDemoAtlasFamily();
    const visible = new Set(repos.map((r) => r.fullName.toLowerCase()));
    const heat = new Map(repos.map((r) => [r.fullName, demoHeat(r)]));
    const stops = buildAtlasTourStops({ repos, visibleRepoKeys: visible, metric: 'lines', heat, maxStops: 4 });

    expect(stops.length).toBeGreaterThan(0);
    expect(stops[0].kind).toBe('file');
    expect(stops[0].caption).toMatch(/commit/);
    expect(stops[0].ancestorsToExpand.length).toBeGreaterThan(0);
  });
});
