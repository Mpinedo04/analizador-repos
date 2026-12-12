import { describe, expect, it } from 'vitest';
import { getDemoProfileBundle } from '../data/demoData';
import {
  aggregateAndSortDevelopers,
  buildDemoAttentionTimeline,
  buildDemoDevelopersBundle,
  buildDemoMotionBundle,
  classifyAttentionQuadrant,
  computeDynamicMotionThreshold,
  computePortfolioAttention,
  getMotionFrameX,
  interpolateMotionFrame,
} from './portfolioAttention';

describe('computePortfolioAttention', () => {
  it('computes attention shares, quadrants, and shared developers across a repo family', () => {
    const demo = getDemoProfileBundle();
    const list = Object.values(demo.analyses);
    const result = computePortfolioAttention(list);

    expect(result.entries.length).toBe(list.length);
    const totalShare = result.entries.reduce((acc, e) => acc + e.attentionSharePct, 0);
    expect(totalShare).toBeGreaterThan(99);
    expect(totalShare).toBeLessThanOrEqual(100.5);

    // legacy-exporter has very low closed30d (6) and low score (42) -> must be classified as 'abandonado'
    const legacy = result.entries.find((e) => e.shortName === 'legacy-exporter');
    expect(legacy?.quadrant).toBe('abandonado');

    // photocraft has highest closed30d (74) and score 96 -> 'foco_sano'
    const photocraft = result.entries.find((e) => e.shortName === 'photocraft');
    expect(photocraft?.quadrant).toBe('foco_sano');

    // Geometric invariant: EVERY bubble's quadrant MUST match (closed30d >= attentionThreshold, score >= 70)
    for (const e of result.entries) {
      const expected =
        e.closed30d >= result.attentionThreshold
          ? e.score >= 70
            ? 'foco_sano'
            : 'foco_saturado'
          : e.score >= 70
            ? 'piloto_automatico'
            : 'abandonado';
      expect(e.quadrant).toBe(expected);
    }

    // Shared developers should identify elena-core working across multiple repos
    const elena = result.sharedDevelopers.find((d) => d.login === 'elena-core');
    expect(elena).toBeDefined();
    expect(elena!.repos.length).toBeGreaterThanOrEqual(3);
  });

  it('detects monopolized focus when one repo captures >= 65% of monthly closures', () => {
    const demo = getDemoProfileBundle();
    const list = Object.values(demo.analyses).map((item) => {
      if (item.metadata?.name === 'photocraft' && item.metrics) {
        return {
          ...item,
          metrics: { ...item.metrics, closed30d: 500 },
        };
      }
      return item;
    });

    const result = computePortfolioAttention(list);
    expect(result.topRepo?.shortName).toBe('photocraft');
    expect(result.topRepo!.attentionSharePct).toBeGreaterThanOrEqual(65);
    expect(result.verdictTitle).toContain('Foco concentrado en photocraft');
  });

  it('builds a 6-week demo attention migration timeline with shares summing to ~100%', () => {
    const demo = getDemoProfileBundle();
    const summary = computePortfolioAttention(Object.values(demo.analyses));
    const timeline = buildDemoAttentionTimeline(summary.entries);

    expect(timeline.points).toHaveLength(6);
    for (const pt of timeline.points) {
      const shareSum = Object.values(pt.shares).reduce((acc, v) => acc + v, 0);
      expect(shareSum).toBeGreaterThan(98);
      expect(shareSum).toBeLessThanOrEqual(101);
    }
  });

  it('interpolates 2D motion frames smoothly, builds growing trails, and detects quadrant crossings', () => {
    const demo = getDemoProfileBundle();
    const summary = computePortfolioAttention(Object.values(demo.analyses));
    const motion = buildDemoMotionBundle(summary.entries, '30d');

    expect(motion.trajectories.length).toBe(summary.entries.length);
    expect(motion.frameLabels).toHaveLength(6);

    const allClosed = motion.trajectories.flatMap((t) =>
      t.frames.map((f) => getMotionFrameX(f))
    );
    const threshold = computeDynamicMotionThreshold(allClosed);

    // At frame 0, trail has 1 point; at midpoint 2.5, trail has 4 points (0, 1, 2, interpolated 2.5)
    const startBubbles = interpolateMotionFrame(motion.trajectories, 0, threshold);
    const midBubbles = interpolateMotionFrame(motion.trajectories, 2.5, threshold);
    const endBubbles = interpolateMotionFrame(motion.trajectories, 5, threshold);

    expect(startBubbles[0].trail).toHaveLength(1);
    expect(midBubbles[0].trail).toHaveLength(4);
    expect(endBubbles[0].trail).toHaveLength(6);

    // Midpoint interpolation is strictly between frame 2 and frame 3
    const traj0 = motion.trajectories[0];
    const expectedMidY = (traj0.frames[2].score + traj0.frames[3].score) / 2;
    expect(midBubbles[0].y).toBeCloseTo(expectedMidY, 4);

    // At least one demo repo (e.g. photocraft or legacy-exporter) crosses quadrants
    expect(endBubbles.some((b) => b.changedQuadrant)).toBe(true);
  });

  it('generates distinct demo developer bundles per time range and sorts by repos, commits, and project %', () => {
    const demo = getDemoProfileBundle();
    const summary = computePortfolioAttention(Object.values(demo.analyses));
    const allVisible = new Set(summary.entries.map((e) => e.fullName.toLowerCase()));
    const colorMap = new Map(summary.entries.map((e) => [e.fullName.toLowerCase(), e.color]));

    const b24h = buildDemoDevelopersBundle(summary.entries, '24h');
    const b30d = buildDemoDevelopersBundle(summary.entries, '30d');
    const bAll = buildDemoDevelopersBundle(summary.entries, 'all');

    const sumCommits = (b: typeof b30d) =>
      b.repos.reduce((acc, r) => acc + r.totalCommitsInRange, 0);

    expect(sumCommits(b24h)).toBeLessThan(sumCommits(b30d));
    expect(sumCommits(b30d)).toBeLessThan(sumCommits(bAll));

    // Sort by repos desc vs asc
    const byReposDesc = aggregateAndSortDevelopers({
      bundle: b30d,
      visibleRepoKeys: allVisible,
      colorByFullName: colorMap,
      sortBy: 'repos',
      sortDir: 'desc',
      targetRepoFullName: null,
      onlyShared: false,
    });
    const byReposAsc = aggregateAndSortDevelopers({
      bundle: b30d,
      visibleRepoKeys: allVisible,
      colorByFullName: colorMap,
      sortBy: 'repos',
      sortDir: 'asc',
      targetRepoFullName: null,
      onlyShared: false,
    });
    expect(byReposDesc[0].repos.length).toBeGreaterThanOrEqual(
      byReposDesc[byReposDesc.length - 1].repos.length
    );
    expect(byReposAsc[0].repos.length).toBeLessThanOrEqual(
      byReposAsc[byReposAsc.length - 1].repos.length
    );

    // Sort by total commits desc
    const byCommits = aggregateAndSortDevelopers({
      bundle: b30d,
      visibleRepoKeys: allVisible,
      colorByFullName: colorMap,
      sortBy: 'commits',
      sortDir: 'desc',
      targetRepoFullName: null,
      onlyShared: false,
    });
    for (let i = 1; i < byCommits.length; i += 1) {
      expect(byCommits[i - 1].totalCommits).toBeGreaterThanOrEqual(byCommits[i].totalCommits);
    }

    // Sort by % in a specific project (storytold/photocraft)
    const byPhotoPct = aggregateAndSortDevelopers({
      bundle: b30d,
      visibleRepoKeys: allVisible,
      colorByFullName: colorMap,
      sortBy: 'repoPct',
      sortDir: 'desc',
      targetRepoFullName: 'storytold/photocraft',
      onlyShared: false,
    });
    expect(byPhotoPct[0].inTargetRepo).toBe(true);
    expect(byPhotoPct[0].repos[0].shortName).toBe('photocraft');
    for (let i = 1; i < byPhotoPct.length; i += 1) {
      if (byPhotoPct[i - 1].inTargetRepo && byPhotoPct[i].inTargetRepo) {
        expect(byPhotoPct[i - 1].targetRepoPct).toBeGreaterThanOrEqual(
          byPhotoPct[i].targetRepoPct
        );
      }
    }

    // onlyShared filters strictly to developers with >= 2 repos
    const sharedOnly = aggregateAndSortDevelopers({
      bundle: b30d,
      visibleRepoKeys: allVisible,
      colorByFullName: colorMap,
      sortBy: 'repos',
      sortDir: 'desc',
      targetRepoFullName: null,
      onlyShared: true,
    });
    expect(sharedOnly.length).toBeGreaterThan(0);
    expect(sharedOnly.every((d) => d.repos.length >= 2)).toBe(true);

    // Hiding storytold/photocraft excludes it from developer aggregation immediately
    const withoutPhoto = new Set(allVisible);
    withoutPhoto.delete('storytold/photocraft');
    const filtered = aggregateAndSortDevelopers({
      bundle: b30d,
      visibleRepoKeys: withoutPhoto,
      colorByFullName: colorMap,
      sortBy: 'commits',
      sortDir: 'desc',
      targetRepoFullName: null,
      onlyShared: false,
    });
    expect(
      filtered.every((d) => d.repos.every((r) => r.shortName !== 'photocraft'))
    ).toBe(true);
  });

  it('emits accurate non-emerald verdicts for zero-closure and all-saturated portfolios', () => {
    const demo = getDemoProfileBundle();
    const baseList = Object.values(demo.analyses);

    // Zero closures across all repos -> never claims "Atención equilibrada"
    const zeroClosed = baseList.map((item) => ({
      ...item,
      metrics: item.metrics ? { ...item.metrics, closed30d: 0 } : null,
    }));
    const zeroResult = computePortfolioAttention(zeroClosed);
    expect(zeroResult.verdictTitle).toContain('Sin cierres registrados');
    expect(zeroResult.verdictTone).not.toBe('emerald');

    // All repos active with high equal closures but congested score (<70) -> amber/rose, never emerald
    const allSaturated = baseList.slice(0, 3).map((item) => ({
      ...item,
      metrics: item.metrics ? { ...item.metrics, closed30d: 50 } : null,
      health: item.health ? { ...item.health, globalScore: 55 } : null,
    }));
    const satResult = computePortfolioAttention(allSaturated);
    expect(satResult.entries.every((e) => e.quadrant === 'foco_saturado')).toBe(true);
    expect(satResult.verdictTone).not.toBe('emerald');
    expect(satResult.verdictTitle).toContain('saturación');
  });

  it('preserves Desatendido classification when soloing 1 repo against portfolio threshold and varies demo openTotal coherently', () => {
    const demo = getDemoProfileBundle();
    const summary = computePortfolioAttention(Object.values(demo.analyses));
    const portfolioThreshold = computeDynamicMotionThreshold(
      summary.entries.map((e) => e.closed30d)
    );
    const legacy = summary.entries.find((e) => e.shortName === 'legacy-exporter')!;
    // Against the full portfolio threshold, soloing legacy-exporter keeps it Desatendido
    expect(classifyAttentionQuadrant(legacy.closed30d, legacy.score, portfolioThreshold)).toBe(
      'abandonado'
    );

    // Motion demo openTotal shrinks for improving photocraft and grows for congested craft-anything
    const motion = buildDemoMotionBundle(summary.entries, '30d');
    const photoTraj = motion.trajectories.find((t) => t.shortName === 'photocraft')!;
    const craftTraj = motion.trajectories.find((t) => t.shortName === 'craft-anything')!;
    expect(photoTraj.scoreDelta).toBeGreaterThan(0);
    expect(photoTraj.frames[0].openTotal).toBeGreaterThan(
      photoTraj.frames[photoTraj.frames.length - 1].openTotal
    );
    expect(craftTraj.scoreDelta).toBeLessThan(0);
    expect(craftTraj.frames[0].openTotal).toBeLessThan(
      craftTraj.frames[craftTraj.frames.length - 1].openTotal
    );
  });

  it('gives legacy-exporter (76d stale push) 0 commits in 7d/30d demo bundles and aligns 30d share with Bus Factor', () => {
    const demo = getDemoProfileBundle();
    const summary = computePortfolioAttention(Object.values(demo.analyses));

    const b7d = buildDemoDevelopersBundle(summary.entries, '7d');
    const b30d = buildDemoDevelopersBundle(summary.entries, '30d');
    const b90d = buildDemoDevelopersBundle(summary.entries, '90d');

    const legacy7d = b7d.repos.find((r) => r.shortName === 'legacy-exporter')!;
    const legacy30d = b30d.repos.find((r) => r.shortName === 'legacy-exporter')!;
    const legacy90d = b90d.repos.find((r) => r.shortName === 'legacy-exporter')!;
    expect(legacy7d.totalCommitsInRange).toBe(0);
    expect(legacy30d.totalCommitsInRange).toBe(0);
    expect(legacy90d.totalCommitsInRange).toBeGreaterThan(0);

    // photocraft 30d top contributor % matches Radiography Bus Factor (22/50 = 44%)
    const photo30d = b30d.repos.find((r) => r.shortName === 'photocraft')!;
    expect(photo30d.contributors[0].login).toBe('elena-core');
    expect(photo30d.contributors[0].percentage).toBe(44);
  });
});
