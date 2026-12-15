import { describe, expect, it } from 'vitest';
import {
  buildDemoBotMonitorReport,
  computeBotRepoSummaries,
  computeBotTransitions,
  getPresetWindowMs,
  layoutRepoStations,
} from './botMonitor';
import { computeBotCometVisuals } from './botComets';

describe('computeBotCometVisuals', () => {
  it('emits colored Bezier comet trails and landing +1 badges deterministically during playback', () => {
    const { fromMs, toMs } = getPresetWindowMs('30d');
    const report = buildDemoBotMonitorReport(fromMs, toMs);
    const summaries = computeBotRepoSummaries(report.events);
    const stations = layoutRepoStations(summaries, 920, 446);
    const stationMap = new Map(stations.map((s) => [s.repoFullName.toLowerCase(), s]));
    const { hops } = computeBotTransitions(report.events);

    expect(hops.length).toBeGreaterThan(0);
    const targetHop = hops[0];
    const midProgress = targetHop.fromEventIndex + 0.55;
    const visuals = computeBotCometVisuals(report.events, hops, stationMap, midProgress);

    expect(visuals.comets.length).toBeGreaterThan(0);
    expect(visuals.comets[0].trail.length).toBe(8);
    expect(Number.isFinite(visuals.comets[0].headX)).toBe(true);
    expect(Number.isFinite(visuals.comets[0].headY)).toBe(true);

    // Arrival right after destination event spawns shockwave + `+1` floating badge
    const arrival = computeBotCometVisuals(
      report.events,
      hops,
      stationMap,
      targetHop.toEventIndex + 0.25
    );
    expect(arrival.landings.length).toBeGreaterThan(0);
    expect(arrival.landings[0].badge).toMatch(/^\+1 /);
    expect(arrival.landings[0].rippleOpacity).toBeGreaterThan(0);
  });

  it('returns empty visuals cleanly for empty events', () => {
    expect(computeBotCometVisuals([], [], new Map(), 0)).toEqual({ comets: [], landings: [] });
  });
});
