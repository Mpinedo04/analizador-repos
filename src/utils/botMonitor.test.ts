import { describe, expect, it } from 'vitest';
import {
  buildBotTimeBuckets,
  buildDemoBotMonitorReport,
  computeBotAnimationState,
  computeBotRepoSummaries,
  computeBotTransitions,
  extractLinkedIssueNumbersFromBody,
  layoutRepoStations,
  parseBotHandle,
  parseScopeInput,
} from './botMonitor';

describe('botMonitor utilities', () => {
  it('normalizes GitHub App bots, bracketed bots, URLs, and standard users cleanly', () => {
    const bracketBot = parseBotHandle('autocraft-bot[bot]');
    expect(bracketBot?.slug).toBe('autocraft-bot');
    expect(bracketBot?.primarySearchAuthor).toBe('app/autocraft-bot');
    expect(bracketBot?.fallbackSearchAuthor).toBe('autocraft-bot');
    expect(bracketBot?.normalizedLogins.has('autocraft-bot')).toBe(true);
    expect(bracketBot?.normalizedLogins.has('autocraft-bot[bot]')).toBe(true);

    const appUrl = parseBotHandle('https://github.com/apps/autocraft-bot');
    expect(appUrl?.primarySearchAuthor).toBe('app/autocraft-bot');
    expect(appUrl?.displayHandle).toBe('autocraft-bot[bot]');

    const bareBotName = parseBotHandle('@autocraft-bot');
    expect(bareBotName?.primarySearchAuthor).toBe('app/autocraft-bot');
    expect(bareBotName?.fallbackSearchAuthor).toBe('autocraft-bot');

    const human = parseBotHandle('elena-core');
    expect(human?.primarySearchAuthor).toBe('elena-core');
    expect(human?.fallbackSearchAuthor).toBe('app/elena-core');
  });

  it('parses global, org, and single-repo scopes correctly', () => {
    expect(parseScopeInput('')).toEqual({
      kind: 'global',
      displayScope: '',
      qualifier: '',
    });
    expect(parseScopeInput('https://github.com/storytold')).toEqual({
      kind: 'org',
      displayScope: 'storytold',
      qualifier: 'org:storytold',
    });
    expect(parseScopeInput('storytold/photocraft')).toEqual({
      kind: 'repo',
      displayScope: 'storytold/photocraft',
      qualifier: 'repo:storytold/photocraft',
    });
  });

  it('extracts linked closing issue numbers from PR body without duplicates', () => {
    const refs = extractLinkedIssueNumbersFromBody(
      'Fixes #142, closes #142, resolves storytold/craft-libs#88 and Fixed: #201.',
      'storytold/photocraft'
    );
    expect(refs).toEqual([
      { repoFullName: 'storytold/photocraft', number: 142 },
      { repoFullName: 'storytold/craft-libs', number: 88 },
      { repoFullName: 'storytold/photocraft', number: 201 },
    ]);
  });

  it('builds demo report spanning custom range with valid repo summaries, hops, and adaptive buckets', () => {
    const toMs = Date.UTC(2026, 11, 10, 12, 0, 0);
    const fromMs = toMs - 7 * 24 * 60 * 60 * 1000;
    const report = buildDemoBotMonitorReport(fromMs, toMs, 'storytold', 'autocraft-bot[bot]');

    expect(report.isDemo).toBe(true);
    expect(report.events.length).toBeGreaterThan(20);
    expect(report.totals.prsCreated).toBeGreaterThan(5);
    expect(report.totals.prsMerged).toBeGreaterThan(4);
    expect(report.totals.issuesSolved).toBeGreaterThan(5);
    expect(report.totals.reposVisited).toBeGreaterThanOrEqual(5);
    expect(report.activeOpenPrs.length).toBeGreaterThanOrEqual(2);

    // Every event strictly inside [fromMs, toMs] and chronologically sorted
    for (let i = 0; i < report.events.length; i += 1) {
      expect(report.events[i].timestamp).toBeGreaterThanOrEqual(fromMs);
      expect(report.events[i].timestamp).toBeLessThanOrEqual(toMs);
      if (i > 0) {
        expect(report.events[i].timestamp).toBeGreaterThanOrEqual(report.events[i - 1].timestamp);
      }
    }

    const repoSummaries = computeBotRepoSummaries(report.events);
    const shareSum = repoSummaries.reduce((acc, r) => acc + r.sharePct, 0);
    expect(shareSum).toBeGreaterThan(99);
    expect(shareSum).toBeLessThan(101);

    const { hops, routes } = computeBotTransitions(report.events);
    expect(hops.length).toBe(report.totals.repoSwitches);
    expect(routes.length).toBeGreaterThan(3);

    const { buckets } = buildBotTimeBuckets(
      report.events,
      fromMs,
      toMs,
      repoSummaries.map((r) => r.repoShortName)
    );
    const bucketEventSum = buckets.reduce((acc, b) => acc + b.total, 0);
    expect(bucketEventSum).toBe(report.events.length);
  });

  it('interpolates animated bot route state accurately along transitions and cumulative counters', () => {
    const toMs = Date.UTC(2026, 11, 10, 12, 0, 0);
    const fromMs = toMs - 48 * 60 * 60 * 1000;
    const report = buildDemoBotMonitorReport(fromMs, toMs);
    const summaries = computeBotRepoSummaries(report.events);
    const stations = layoutRepoStations(summaries, 920, 420);
    const stationMap = new Map(stations.map((s) => [s.repoFullName.toLowerCase(), s]));

    const startSnap = computeBotAnimationState(report.events, stationMap, 0);
    const endSnap = computeBotAnimationState(
      report.events,
      stationMap,
      report.events.length - 1
    );

    expect(startSnap.runningTotals.total).toBe(1);
    expect(endSnap.runningTotals.total).toBe(report.events.length);
    expect(endSnap.runningTotals.switches).toBe(report.totals.repoSwitches);
    expect(Number.isFinite(startSnap.botX)).toBe(true);
    expect(Number.isFinite(endSnap.botY)).toBe(true);

    // Find a repo-switch index and check mid-flight interpolation
    const { hops } = computeBotTransitions(report.events);
    const firstHop = hops[0];
    const midSnap = computeBotAnimationState(
      report.events,
      stationMap,
      firstHop.fromEventIndex + 0.5
    );
    expect(midSnap.isInTransit).toBe(true);
  });
});
