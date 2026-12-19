import { describe, expect, it } from 'vitest';
import { buildDemoBacklogSanitationReport } from './botSanitation';
import { actorKind, commitAccount, computeImpact, countClosures, DAY, demoImpact, demoRadar, filterCommits, filterMotion,
  readActivity, type ActivityNode, type ActivityReport } from './attribution';

const bot = { login: 'autocraft-bot', __typename: 'Bot' };
const dev = { login: 'sara', __typename: 'User' };
const app = 'app/autocraft-bot';
const from = Date.UTC(2026, 0, 1);
const to = from + DAY;
const createdAt = new Date(from).toISOString();
const closedAt = new Date(to).toISOString();
const pr: ActivityNode = {
  __typename: 'PullRequest', number: 1, title: 'Handle null colors', createdAt, closedAt, mergedAt: closedAt,
  author: bot, mergedBy: dev,
};
const issue: ActivityNode = {
  __typename: 'Issue', number: 2, createdAt, closedAt, author: dev, stateReason: 'COMPLETED',
  timelineItems: { nodes: [{ actor: dev, createdAt: closedAt, closer: pr }] },
};
const buckets = [{ startMs: from, endMs: to, label: 'period' }];
function sample(...nodes: ActivityNode[]): ActivityReport {
  const items = nodes.map(n => readActivity(n, 'Integration batch')).filter(i => i !== null);
  return { from, to, cost: 0, repos: [{ name: 'org/repo', partial: false, items }] };
}

describe('actor and contribution attribution', () => {
  it('distinguishes integration from authorship and credits the closing PR once per resolved issue', () => {
    const data = sample(pr, issue, { ...pr, author: dev, mergedBy: bot });
    expect(countClosures(data.repos[0], from, to)).toEqual({ human: 2, bot: 1, unknown: 0 });
    const target = computeImpact(data, app, 'target', buckets);
    expect(target.total).toMatchObject({ resolved: 2, issues: 1, created: 1, proposed: 1, accepted: 1, duration: DAY, net: -1 });
    expect(target.series[0]).toMatchObject({ target: 2, community: 1 });
    expect(computeImpact(data, app, 'community', buckets).total.resolved).toBe(1);
    expect(target.resolutions).toBe(3);
  });

  it('keeps discarded PRs, unrelated accounts, missing actors, and batch titles distinct', () => {
    const batch = { ...pr, title: 'Integration batch 128' };
    const data = sample(batch, { ...pr, mergedAt: null, mergedBy: null },
      { ...pr, author: { login: 'other[bot]' } }, { ...pr, author: { login: bot.login, type: 'User' } },
      { ...issue, timelineItems: { nodes: [{ actor: bot, createdAt: closedAt, closer: batch }] } });
    expect(data.repos[0].items).toHaveLength(4);
    expect(computeImpact(data, app, 'target', buckets).total).toMatchObject({
      target: 0, human: 1, bot: 1, unknown: 1, proposed: 1, accepted: 0, pending: 0,
    });
    expect(computeImpact(data, app, 'community', buckets).total.resolved).toBe(2);
    expect(computeImpact(data, app, 'global', buckets).total.resolved).toBe(3);
    expect(countClosures(data.repos[0], from, to).unknown).toBe(1);
  });

  it('separates proposals made during the period and work completed during the period', () => {
    const later = new Date(to + DAY).toISOString();
    const data = sample({ ...pr, closedAt: later, mergedAt: later }, { ...pr, createdAt: new Date(from - DAY).toISOString() },
      { ...issue, stateReason: 'NOT_PLANNED' });
    expect(computeImpact(data, app, 'target', buckets).total).toMatchObject({
      pending: 1, proposed: 1, accepted: 0, merged: 1, duration: 2 * DAY, resolved: 1,
    });
  });

  it('does not substitute authors for missing or stale closing actors', () => {
    const data = sample({ ...issue, timelineItems: { nodes: [{ actor: bot, createdAt }] } },
      { ...issue, timelineItems: { nodes: [{ actor: bot, createdAt: closedAt }] } });
    expect(countClosures(data.repos[0], from, to)).toEqual({ human: 0, bot: 1, unknown: 1 });
    expect(computeImpact(data, app, 'target', buckets).total.issues).toBe(1);
    expect(actorKind({ login: 'maybe-bot' })).toBe('unknown');
    expect(actorKind({ login: 'maybe-bot', type: 'User' })).toBe('human');
  });

  it('recognizes app commit identities without trusting arbitrary names', () => {
    expect(actorKind(commitAccount(null, '123+worker[bot]@users.noreply.github.com'))).toBe('bot');
    expect(actorKind(commitAccount(null, 'worker[bot]@example.org'))).toBe('unknown');
    expect(actorKind(commitAccount(dev, 'worker[bot]@users.noreply.github.com'))).toBe('human');
  });

  it('renormalizes filtered contributors without modifying the source', () => {
    const bundle = { range: '7d' as const, source: 'rest' as const, fetchedAt: 1, graphqlCost: 0, repos: [{
      fullName: 'a/b', shortName: 'b', totalCommitsInRange: 10, sampledCommits: 10, truncated: false,
      contributors: [
        { login: 'a', commits: 6, percentage: 60, kind: 'human' as const },
        { login: 'b[bot]', commits: 3, percentage: 30, kind: 'bot' as const },
        { login: 'c', commits: 1, percentage: 10, kind: 'unknown' as const },
      ],
    }] };
    expect(filterCommits(bundle, 'bot').repos[0]).toMatchObject({ sampledCommits: 3, contributors: [{ percentage: 100 }] });
    expect(filterCommits(bundle, 'human').repos[0].sampledCommits).toBe(6);
    expect(filterCommits(bundle, 'all').repos[0].sampledCommits).toBe(10);
  });

  it('changes only the horizontal coordinate of historical frames and counts a boundary once', () => {
    const frames = [to, to + DAY].map(timestamp => ({ timestamp, label: '', fullDateLabel: '', closedInBucket: 8,
      createdInBucket: 3, bucketDays: 1, score: 76, openTotal: 2, isPreCreation: false }));
    const filtered = filterMotion({ range: '7d', fetchedAt: to, frameLabels: [], frameFullDates: [], isDemo: false,
      graphqlCost: 0, trajectories: [{ fullName: 'org/repo', shortName: 'repo', color: '', frames, scoreDelta: 0 }] },
      sample(pr), 'human');
    expect(filtered.trajectories[0].frames).toEqual([{ ...frames[0], closedInBucket: 1 }, { ...frames[1], closedInBucket: 0 }]);
  });

  it('preserves offline demo totals, including repos without bot activity', () => {
    const radar = demoRadar([{ fullName: 'a/b', closed30d: 73 }], to);
    expect(Object.values(countClosures(radar.repos[0], to - 30 * DAY, to)).reduce((a,b) => a+b)).toBe(73);
    const report = buildDemoBacklogSanitationReport({ fromMs: from, toMs: from + 30 * DAY });
    const impact = computeImpact(demoImpact(report), app, 'target', report.buckets);
    expect(impact.resolutions).toBe(report.buckets.reduce((n,b) => n + b.prsMerged + b.issuesClosed, 0));
    expect(impact.series.reduce((n,b) => n + b.target, 0)).toBe(impact.total.resolved);
    impact.rows.forEach((row,i) => {
      if (!report.repos[i].botRealPrs && !report.repos[i].botTriage) expect(row.resolved + row.created).toBe(0);
    });
  });
});
