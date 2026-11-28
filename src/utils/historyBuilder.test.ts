import { describe, expect, it } from 'vitest';
import type { RepoActivityMetrics, RepoHistoryBundle, RepoMetadata } from '../types/github';
import { calculateHealthScore } from './healthScore';
import { buildHealthTimeline, generateDemoHistoryBundle } from './historyBuilder';

const NOW = 1_760_000_000_000;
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
      // Timestamps strictly ascending
      for (let i = 1; i < points.length; i += 1) {
        expect(points[i].timestamp).toBeGreaterThan(points[i - 1].timestamp);
      }

      const last = points[points.length - 1];
      expect(last.globalScore).toBe(exactNow.globalScore);
      expect(last.openPrs).toBe(SAMPLE_METRICS.openPrs);
      expect(last.openIssues).toBe(SAMPLE_METRICS.openIssues);
    }
  });

  it('replays open PRs and issues accurately backwards from events', () => {
    const history: RepoHistoryBundle = {
      fullName: SAMPLE_META.fullName,
      fetchedAt: NOW,
      sampledCount: 2,
      truncated: false,
      isDemo: false,
      events: [
        // Opened 12 hours ago and still open -> was NOT open 24h ago (-1 PR)
        {
          isPr: true,
          createdAt: NOW - 12 * 60 * 60 * 1000,
          closedAt: null,
          updatedAt: NOW - 12 * 60 * 60 * 1000,
        },
        // Opened 5 days ago, closed 6 hours ago -> WAS open 24h ago (+1 Issue)
        {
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
});
