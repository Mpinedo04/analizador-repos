import { describe, expect, it } from 'vitest';
import type { RepoActivityMetrics, RepoMetadata } from '../types/github';
import { calculateHealthScore } from './healthScore';
import { buildRepoEcgProfile, sampleEcgWaveform } from './repoPulseEcg';

function makeMetrics(
  partial: Pick<RepoActivityMetrics, 'openIssues' | 'openPrs' | 'created30d' | 'closed30d' | 'staleOpen60d'>
): RepoActivityMetrics {
  return {
    ...partial,
    mergedPrs30d: Math.round(partial.closed30d * 0.6),
    busFactor: {
      top1Pct: 35,
      top2Pct: 55,
      top3Pct: 70,
      totalSampled: 50,
      uniqueAuthors: 8,
      topContributors: [],
      source: 'recent_commits',
    },
  };
}

describe('repoPulseEcg', () => {
  it('derives steady emerald rhythm for healthy active repos', () => {
    const metrics = makeMetrics({
      openIssues: 20,
      openPrs: 5,
      created30d: 40,
      closed30d: 38,
      staleOpen60d: 1,
    });
    const health = calculateHealthScore({
      stars: 2000,
      openPrs: metrics.openPrs,
      openIssues: metrics.openIssues,
      created30d: metrics.created30d,
      closed30d: metrics.closed30d,
      staleOpen60d: metrics.staleOpen60d,
    });
    const profile = buildRepoEcgProfile({ health, metrics });
    expect(profile.state).toBe('steady');
    expect(profile.tone).toBe('emerald');
    expect(profile.amplitude).toBeGreaterThan(0.75);
  });

  it('derives elevated amber rhythm for warning repos and weak rose rhythm for critical repos', () => {
    const congested = makeMetrics({
      openIssues: 120,
      openPrs: 60,
      created30d: 90,
      closed30d: 45,
      staleOpen60d: 40,
    });
    const warningHealth = calculateHealthScore({
      stars: 800,
      openPrs: congested.openPrs,
      openIssues: congested.openIssues,
      created30d: congested.created30d,
      closed30d: congested.closed30d,
      staleOpen60d: congested.staleOpen60d,
    });
    const elevated = buildRepoEcgProfile({ health: warningHealth, metrics: congested });
    expect(elevated.state).toBe('elevated');
    expect(elevated.tone).toBe('amber');
    expect(elevated.irregularity).toBeGreaterThan(0.05);

    const stalled = makeMetrics({
      openIssues: 400,
      openPrs: 500,
      created30d: 80,
      closed30d: 0,
      staleOpen60d: 700,
    });
    const criticalHealth = calculateHealthScore({
      stars: 1000,
      openPrs: stalled.openPrs,
      openIssues: stalled.openIssues,
      created30d: stalled.created30d,
      closed30d: stalled.closed30d,
      staleOpen60d: stalled.staleOpen60d,
    });
    const weak = buildRepoEcgProfile({ health: criticalHealth, metrics: stalled });
    expect(weak.state).toBe('weak');
    expect(weak.tone).toBe('rose');
    expect(weak.amplitude).toBeLessThan(0.3);
  });

  it('produces finite P-QRS-T waveform samples and flatlines archived repos', () => {
    const metrics = makeMetrics({
      openIssues: 10,
      openPrs: 2,
      created30d: 0,
      closed30d: 0,
      staleOpen60d: 12,
    });
    const health = calculateHealthScore({
      stars: 500,
      openPrs: metrics.openPrs,
      openIssues: metrics.openIssues,
      created30d: metrics.created30d,
      closed30d: metrics.closed30d,
      staleOpen60d: metrics.staleOpen60d,
    });
    const metadata: RepoMetadata = {
      owner: 'o',
      name: 'r',
      fullName: 'o/r',
      description: null,
      avatarUrl: '',
      htmlUrl: '',
      stars: 500,
      forks: 10,
      language: 'TypeScript',
      license: 'MIT',
      defaultBranch: 'main',
      createdAt: '2024-01-01T00:00:00Z',
      updatedAt: '2024-06-01T00:00:00Z',
      pushedAt: '2024-06-01T00:00:00Z',
      archived: true,
      latestRelease: null,
    };
    const archived = buildRepoEcgProfile({ health, metrics, metadata });
    expect(archived.state).toBe('archived');
    expect(archived.bpm).toBe(0);

    for (let p = 0; p < 240; p += 3) {
      const v = sampleEcgWaveform(p, archived);
      expect(Number.isFinite(v)).toBe(true);
      expect(Math.abs(v)).toBeLessThan(0.2);
    }
  });
});
