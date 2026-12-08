import { describe, expect, it } from 'vitest';
import { getDemoProfileBundle } from '../data/demoData';
import {
  buildDemoAttentionTimeline,
  computePortfolioAttention,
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
});
