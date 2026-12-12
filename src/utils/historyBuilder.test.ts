import { describe, expect, it } from 'vitest';
import type { RepoActivityMetrics, RepoHistoryBundle, RepoMetadata } from '../types/github';
import { calculateHealthScore } from './healthScore';
import {
  buildHealthTimeline,
  buildTimelineFromAggregatedBuckets,
  formatAdaptivePointLabel,
  generateDemoHistoryBundle,
} from './historyBuilder';

const NOW = 1_765_200_000_000; // Dec 2025 reference epoch
const DAY_MS = 24 * 60 * 60 * 1000;

const SAMPLE_META: RepoMetadata = {
  fullName: 'acme/pulse-demo',
  owner: 'acme',
  name: 'pulse-demo',
  description: 'Repo de prueba',
  htmlUrl: 'https://github.com/acme/pulse-demo',
  avatarUrl: '',
  stars: 2000,
  forks: 100,
  language: 'TypeScript',
  license: 'MIT',
  pushedAt: new Date(NOW - DAY_MS).toISOString(),
  updatedAt: new Date(NOW - DAY_MS).toISOString(),
  createdAt: new Date(NOW - 300 * DAY_MS).toISOString(),
  archived: false,
  defaultBranch: 'main',
  latestRelease: null,
};

const SAMPLE_METRICS: RepoActivityMetrics = {
  openIssues: 40,
  openPrs: 12,
  created30d: 50,
  closed30d: 45,
  mergedPrs30d: 18,
  staleOpen60d: 10,
  busFactor: {
    top1Pct: 40,
    top2Pct: 65,
    top3Pct: 80,
    totalSampled: 50,
    uniqueAuthors: 6,
    topContributors: [],
    source: 'recent_commits',
  },
};

describe('buildHealthTimeline', () => {
  it('anchors the final point exactly to current health score and open counts across all ranges', () => {
    const exactNow = calculateHealthScore({
      stars: SAMPLE_META.stars,
      openPrs: SAMPLE_METRICS.openPrs,
      openIssues: SAMPLE_METRICS.openIssues,
      created30d: SAMPLE_METRICS.created30d,
      closed30d: SAMPLE_METRICS.closed30d,
      staleOpen60d: SAMPLE_METRICS.staleOpen60d,
    });

    const history = generateDemoHistoryBundle(SAMPLE_META, SAMPLE_METRICS, NOW);
    const ranges = ['24h', '3d', '7d', '30d', 'all'] as const;

    for (const range of ranges) {
      const points = buildHealthTimeline({
        metadata: SAMPLE_META,
        metrics: SAMPLE_METRICS,
        history,
        range,
        now: NOW,
      });

      expect(points.length).toBeGreaterThanOrEqual(8);
      for (let i = 1; i < points.length; i += 1) {
        expect(points[i].timestamp).toBeGreaterThan(points[i - 1].timestamp);
      }

      const last = points[points.length - 1];
      expect(last.globalScore).toBe(exactNow.globalScore);
      expect(last.openPrs).toBe(SAMPLE_METRICS.openPrs);
      expect(last.openIssues).toBe(SAMPLE_METRICS.openIssues);
      expect(last.isOutsideCoverage).toBe(false);
    }
  });

  it('replays open PRs and issues accurately backwards from events', () => {
    const history: RepoHistoryBundle = {
      fullName: SAMPLE_META.fullName,
      fetchedAt: NOW,
      sampledCount: 2,
      reliableSinceMs: 0,
      truncated: false,
      isDemo: false,
      events: [
        // Opened 12 hours ago and still open -> was NOT open 24h ago (-1 PR)
        {
          number: 101,
          isPr: true,
          createdAt: NOW - 12 * 60 * 60 * 1000,
          closedAt: null,
          updatedAt: NOW - 12 * 60 * 60 * 1000,
        },
        // Opened 5 days ago, closed 6 hours ago -> WAS open 24h ago (+1 Issue)
        {
          number: 102,
          isPr: false,
          createdAt: NOW - 5 * DAY_MS,
          closedAt: NOW - 6 * 60 * 60 * 1000,
          updatedAt: NOW - 6 * 60 * 60 * 1000,
        },
      ],
    };

    const points = buildHealthTimeline({
      metadata: SAMPLE_META,
      metrics: SAMPLE_METRICS,
      history,
      range: '24h',
      now: NOW,
    });

    const first = points[0]; // 24h ago
    expect(first.openPrs).toBe(SAMPLE_METRICS.openPrs - 1);
    expect(first.openIssues).toBe(SAMPLE_METRICS.openIssues + 1);
  });

  it('prevents the survivorship-bias drop to 0% absorption when sample is truncated', () => {
    // Reproduces the exact autocraft scenario: a young 25-day repo whose closed stream
    // was truncated at NOW - 10 days, while old still-open issues appear from NOW - 20 days.
    const youngMeta: RepoMetadata = {
      ...SAMPLE_META,
      createdAt: new Date(NOW - 25 * DAY_MS).toISOString(),
    };
    const youngMetrics: RepoActivityMetrics = {
      ...SAMPLE_METRICS,
      created30d: 250,
      closed30d: 220, // 88% absorption
      staleOpen60d: 0,
    };

    const reliableSinceMs = NOW - 10 * DAY_MS;
    const events = [
      // Old open issues created BEFORE reliableSinceMs (updated recently)
      ...Array.from({ length: 15 }, (_, i) => ({
        number: i + 1,
        isPr: false,
        createdAt: NOW - (18 - (i % 5)) * DAY_MS,
        closedAt: null,
        updatedAt: NOW - DAY_MS,
      })),
      // Balanced created + closed inside reliableSinceMs..NOW (~87.5% closed evenly distributed)
      ...Array.from({ length: 40 }, (_, i) => ({
        number: 100 + i,
        isPr: i % 3 === 0,
        createdAt: NOW - Math.round(((i + 1) / 40) * 9.5 * DAY_MS),
        closedAt: i % 8 !== 0 ? NOW - Math.round(((i + 0.5) / 40) * 9 * DAY_MS) : null,
        updatedAt: NOW - Math.round(((i + 0.5) / 40) * 9 * DAY_MS),
      })),
    ];

    const history: RepoHistoryBundle = {
      fullName: youngMeta.fullName,
      fetchedAt: NOW,
      events,
      sampledCount: events.length,
      reliableSinceMs,
      truncated: true,
      isDemo: false,
    };

    const points = buildHealthTimeline({
      metadata: youngMeta,
      metrics: youngMetrics,
      history,
      range: 'all',
      now: NOW,
    });

    // Not a single point should collapse to 0% absorption!
    for (const pt of points) {
      expect(pt.scoreAbsorcion).toBeGreaterThan(50);
    }

    // Earlier points before reliableSinceMs are honestly marked outside coverage
    expect(points[0].isOutsideCoverage).toBe(true);
    expect(points[points.length - 1].isOutsideCoverage).toBe(false);
  });

  it('updates Frescura dynamically when old stale tickets close (no algebraic cancellation)', () => {
    const history: RepoHistoryBundle = {
      fullName: SAMPLE_META.fullName,
      fetchedAt: NOW,
      sampledCount: 15,
      reliableSinceMs: 0,
      truncated: false,
      isDemo: false,
      events: Array.from({ length: 15 }, (_, i) => ({
        number: 200 + i,
        isPr: false,
        // Created 120 days ago, closed 5 days ago -> WERE stale 15 days ago!
        createdAt: NOW - 120 * DAY_MS,
        closedAt: NOW - 5 * DAY_MS,
        updatedAt: NOW - 5 * DAY_MS,
      })),
    };

    const points = buildHealthTimeline({
      metadata: SAMPLE_META,
      metrics: { ...SAMPLE_METRICS, openIssues: 20, openPrs: 5, staleOpen60d: 2 },
      history,
      range: '30d',
      now: NOW,
    });

    const thirtyDaysAgo = points[0];
    const today = points[points.length - 1];

    // 30 days ago there were 15 additional stale open tickets -> significantly lower Frescura
    expect(thirtyDaysAgo.staleOpen60d).toBeGreaterThan(today.staleOpen60d);
    expect(thirtyDaysAgo.scoreFrescura).toBeLessThan(today.scoreFrescura);
  });

  it('uses day-month labels instead of repeated month-year labels for young repos on "all"', () => {
    const youngMeta: RepoMetadata = {
      ...SAMPLE_META,
      createdAt: new Date(NOW - 28 * DAY_MS).toISOString(),
    };
    const points = buildHealthTimeline({
      metadata: youngMeta,
      metrics: SAMPLE_METRICS,
      history: null,
      range: 'all',
      now: NOW,
    });

    const uniqueLabels = new Set(points.map((p) => p.label));
    // With 15 points over 28 days, labels must be distinct dates (not "nov 25" repeated 11x)
    expect(uniqueLabels.size).toBeGreaterThanOrEqual(10);
    expect(formatAdaptivePointLabel(NOW, 25 * DAY_MS)).toMatch(/\d{1,2}/);
  });

  it('reconstructs 100% coverage monthly bars & exact PR/Issue conservation from GraphQL buckets', () => {
    const bundle = {
      fullName: 'storytold/photocraft',
      range: '30d' as const,
      fetchedAt: NOW,
      graphqlCost: 2,
      buckets: Array.from({ length: 10 }, (_, i) => ({
        startMs: NOW - (10 - i) * 3 * DAY_MS,
        endMs: NOW - (9 - i) * 3 * DAY_MS,
        created: 900 + i * 20,
        closed: 700 + i * 15,
        prsCreated: 300,
        prsClosed: 250,
      })),
    };

    const megaMetrics: RepoActivityMetrics = {
      ...SAMPLE_METRICS,
      openPrs: 2000,
      openIssues: 5000,
      created30d: 9900,
      closed30d: 7675,
      staleOpen60d: 400,
    };

    const points = buildTimelineFromAggregatedBuckets({
      metadata: { ...SAMPLE_META, stars: 83_000 },
      metrics: megaMetrics,
      bundle,
      now: NOW,
    });

    expect(points).toHaveLength(10);
    // Every single bucket across the full month has 100% real coverage & exact bar counts
    for (let i = 0; i < points.length; i += 1) {
      expect(points[i].isOutsideCoverage).toBe(false);
      expect(points[i].createdInBucket).toBe(bundle.buckets[i].created);
      expect(points[i].closedInBucket).toBe(bundle.buckets[i].closed);
    }

    // Backwards PR conservation: each bucket had +50 net PRs (300 - 250), so 9 steps earlier = 2000 - 450 = 1550
    expect(points[points.length - 1].openPrs).toBe(2000);
    expect(points[0].openPrs).toBe(2000 - 9 * 50);
  });

  it('keeps "Hoy" transition smooth on 30d GraphQL timelines even when the penultimate bucket dips', () => {
    const bundle = {
      fullName: 'acme/smooth-transition',
      range: '30d' as const,
      fetchedAt: NOW,
      graphqlCost: 2,
      buckets: Array.from({ length: 10 }, (_, i) => ({
        startMs: NOW - (10 - i) * 3 * DAY_MS,
        endMs: NOW - (9 - i) * 3 * DAY_MS,
        created: 100,
        // Penultimate buckets dip sharply to 20% while 30d baseline is 90%
        closed: i === 8 ? 20 : 90,
        prsCreated: 30,
        prsClosed: 25,
      })),
    };

    const points = buildTimelineFromAggregatedBuckets({
      metadata: SAMPLE_META,
      metrics: { ...SAMPLE_METRICS, created30d: 1000, closed30d: 900 },
      bundle,
      now: NOW,
    });

    const penultimate = points[points.length - 2];
    const last = points[points.length - 1];
    // End smoothing pulls the penultimate point gently toward 90% instead of crashing to 20%
    expect(Math.abs(last.absorptionRate - penultimate.absorptionRate)).toBeLessThan(20);
  });

  it('does not deflate stars on 90d or young <30d "all" bundles', () => {
    const youngMeta: RepoMetadata = {
      ...SAMPLE_META,
      stars: 1000,
      createdAt: new Date(NOW - 20 * DAY_MS).toISOString(),
    };
    const buckets = Array.from({ length: 6 }, (_, i) => ({
      startMs: NOW - (6 - i) * 3 * DAY_MS,
      endMs: NOW - (5 - i) * 3 * DAY_MS,
      created: 20,
      closed: 18,
      prsCreated: 6,
      prsClosed: 5,
    }));

    const pts30 = buildTimelineFromAggregatedBuckets({
      metadata: youngMeta,
      metrics: SAMPLE_METRICS,
      bundle: { fullName: youngMeta.fullName, range: '30d', fetchedAt: NOW, graphqlCost: 2, buckets },
      now: NOW,
    });
    const ptsAllYoung = buildTimelineFromAggregatedBuckets({
      metadata: youngMeta,
      metrics: SAMPLE_METRICS,
      bundle: { fullName: youngMeta.fullName, range: 'all', fetchedAt: NOW, graphqlCost: 2, buckets },
      now: NOW,
    });
    // For a 20-day-old repo (span <= 45d), 'all' must not artificially scale stars down
    expect(ptsAllYoung[0].scorePRs).toBe(pts30[0].scorePRs);

    // For a 90d bundle with scaleStarsByAge: false, star count remains constant across all 6 frames
    const buckets90d = Array.from({ length: 6 }, (_, i) => ({
      startMs: NOW - (6 - i) * 15 * DAY_MS,
      endMs: NOW - (5 - i) * 15 * DAY_MS,
      created: 20,
      closed: 20,
      prsCreated: 5,
      prsClosed: 5,
    }));
    const pts90d = buildTimelineFromAggregatedBuckets({
      metadata: SAMPLE_META,
      metrics: SAMPLE_METRICS,
      bundle: {
        fullName: SAMPLE_META.fullName,
        range: 'all',
        scaleStarsByAge: false,
        fetchedAt: NOW,
        graphqlCost: 2,
        buckets: buckets90d,
      },
      now: NOW,
    });
    // Zero net PR change + constant stars -> scorePRs stays constant across the 90d span
    expect(pts90d[0].scorePRs).toBe(pts90d[pts90d.length - 1].scorePRs);
  });

  it('produces unique pointKeys and disambiguated labels for 24h and 10-month "all" timelines', () => {
    const pts24h = buildHealthTimeline({
      metadata: SAMPLE_META,
      metrics: SAMPLE_METRICS,
      history: null,
      range: '24h',
      now: NOW,
    });
    expect(pts24h[pts24h.length - 1].label).toBe('Ahora');
    expect(new Set(pts24h.map((p) => p.pointKey)).size).toBe(pts24h.length);
    expect(new Set(pts24h.map((p) => p.label)).size).toBe(pts24h.length);

    const pts10m = buildHealthTimeline({
      metadata: SAMPLE_META, // 300 days old (~10 months)
      metrics: SAMPLE_METRICS,
      history: null,
      range: 'all',
      now: NOW,
    });
    expect(new Set(pts10m.map((p) => p.pointKey)).size).toBe(pts10m.length);
    expect(new Set(pts10m.map((p) => p.label)).size).toBe(pts10m.length);
  });
});
