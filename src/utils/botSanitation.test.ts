import { describe, expect, it } from 'vitest';
import type { SanitationTimeBucket } from '../types/github';
import {
  DEFAULT_BATCH_PATTERN,
  aggregateSubsetFromPerRepoBuckets,
  buildBatchExclusionQualifier,
  buildBatchInclusionQualifier,
  buildDemoBacklogSanitationReport,
  classifyRepoSanitationDiagnosis,
  classifySanitationVerdict,
  computeAbsorptionPct,
  computeSanitationComparison,
  computeSanitationSeries,
  evaluateSanitationRepos,
  findMilestoneBucketLabel,
  matchesBatchPattern,
  parseBatchPatterns,
  resolveSanitationSplitIndex,
} from './botSanitation';
import { buildDemoBotMonitorReport, getDemoBotOrgRepos } from './botMonitor';

describe('botSanitation pure utilities', () => {
  it('parses configurable batch patterns and builds exact GitHub Search NOT in:title qualifiers', () => {
    expect(parseBatchPatterns(DEFAULT_BATCH_PATTERN)).toEqual(['Integration batch']);
    expect(buildBatchExclusionQualifier('Integration batch')).toBe(
      'NOT in:title "Integration batch"'
    );
    expect(buildBatchInclusionQualifier('Integration batch')).toBe(
      'in:title "Integration batch"'
    );

    // Multi-pattern & quote sanitization
    expect(buildBatchExclusionQualifier('Integration batch, "Merge train"')).toBe(
      'NOT in:title "Integration batch" NOT in:title "Merge train"'
    );
    expect(buildBatchInclusionQualifier('Integration batch, Merge train')).toBe(
      '(in:title "Integration batch" OR in:title "Merge train")'
    );
    expect(buildBatchExclusionQualifier('   ')).toBe('');

    // Local title matching
    expect(matchesBatchPattern('Integration batch #412 (craft-libs)', DEFAULT_BATCH_PATTERN)).toBe(
      true
    );
    expect(matchesBatchPattern('fix(gpu): chunked tile flush', DEFAULT_BATCH_PATTERN)).toBe(false);
    expect(
      matchesBatchPattern('Automated merge train #99', 'Integration batch, merge train')
    ).toBe(true);
  });

  it('computes PR and Issue absorption rates cleanly including zero-incoming edge cases', () => {
    expect(computeAbsorptionPct(75, 100)).toBe(75);
    expect(computeAbsorptionPct(120, 100)).toBe(120);
    expect(computeAbsorptionPct(0, 0)).toBe(0);
    expect(computeAbsorptionPct(5, 0)).toBe(100);
  });

  it('reconstructs backlog curve backwards via exact conservation anchored to current open counts', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const t0 = Date.UTC(2026, 10, 1);
    const buckets: SanitationTimeBucket[] = [
      {
        startMs: t0,
        endMs: t0 + 7 * DAY,
        label: '1 nov',
        fullRange: '1 nov – 8 nov',
        prsCreated: 100,
        prsMerged: 50,
        prsClosed: 60, // 50 merged + 10 closed-unmerged -> net queue +40
        issuesCreated: 40,
        issuesClosed: 20, // net queue +20
        batchPrs: 0,
      },
      {
        startMs: t0 + 7 * DAY + 1000,
        endMs: t0 + 14 * DAY,
        label: '8 nov',
        fullRange: '8 nov – 15 nov',
        prsCreated: 100,
        prsMerged: 110,
        prsClosed: 120, // net queue -20
        issuesCreated: 30,
        issuesClosed: 50, // net queue -20
        batchPrs: 80,
      },
    ];

    const series = computeSanitationSeries({
      buckets,
      openPrsRealNow: 200,
      openIssuesNow: 150,
      entity: 'prs',
    });

    // Final bucket anchored identically to current open counts
    expect(series[1].openPrsEnd).toBe(200);
    expect(series[1].openIssuesEnd).toBe(150);
    expect(series[1].resolvedMerged).toBe(110);
    expect(series[1].closedUnmergedPrs).toBe(10);
    expect(series[1].resolved).toBe(120); // merged + closed-unmerged = total queue exits
    expect(series[1].absorptionPct).toBe(120); // queue absorption matches Vista B 1:1
    expect(series[1].mergeRatePct).toBe(110); // separate pure merge rate
    expect(series[1].netDelta).toBe(-20);
    expect(series[1].batchPrs).toBe(80); // tracked separately, never inflating openPrs

    // Previous bucket conserved backwards: open(end_0) = open(end_1) - created_1 + closed_1
    // PRs: 200 - 100 + 120 = 220; Issues: 150 - 30 + 50 = 170
    expect(series[0].openPrsEnd).toBe(220);
    expect(series[0].openIssuesEnd).toBe(170);
    expect(series[1].openPrsEnd - series[0].openPrsEnd).toBe(series[1].netDelta);
    expect(series[0].absorptionPct).toBe(60); // 60 closed / 100 created
    expect(series[0].mergeRatePct).toBe(50);

    // Clamp protects against negative open counts
    const tinySeries = computeSanitationSeries({
      buckets,
      openPrsRealNow: 10,
      openIssuesNow: 5,
      entity: 'both',
    });
    expect(tinySeries[0].openPrsEnd).toBeGreaterThanOrEqual(0);
    expect(tinySeries[0].openIssuesEnd).toBeGreaterThanOrEqual(0);
  });

  it('classifies global sanitation verdicts (draining, slowing, expanding) and milestone split accurately', () => {
    expect(
      classifySanitationVerdict({
        beforeNetPerWeek: 180,
        recentNetPerWeek: -45,
        beforeAbsorptionPct: 55,
        recentAbsorptionPct: 112,
        entity: 'prs',
      }).tone
    ).toBe('draining');

    expect(
      classifySanitationVerdict({
        beforeNetPerWeek: 180,
        recentNetPerWeek: 65,
        beforeAbsorptionPct: 52,
        recentAbsorptionPct: 78,
        entity: 'prs',
      }).tone
    ).toBe('slowing');

    expect(
      classifySanitationVerdict({
        beforeNetPerWeek: 60,
        recentNetPerWeek: 95,
        beforeAbsorptionPct: 60,
        recentAbsorptionPct: 51,
        entity: 'issues',
      }).tone
    ).toBe('expanding');

    const DAY = 24 * 60 * 60 * 1000;
    const base = Date.UTC(2026, 9, 1);
    const buckets: SanitationTimeBucket[] = [
      {
        startMs: base,
        endMs: base + 7 * DAY,
        label: '1 oct',
        fullRange: '1 oct – 8 oct',
        prsCreated: 200,
        prsMerged: 100,
        prsClosed: 110,
        issuesCreated: 100,
        issuesClosed: 50,
        batchPrs: 0,
      },
      {
        startMs: base + 7 * DAY + 1000,
        endMs: base + 14 * DAY,
        label: '8 oct',
        fullRange: '8 oct – 15 oct',
        prsCreated: 200,
        prsMerged: 104,
        prsClosed: 112,
        issuesCreated: 100,
        issuesClosed: 52,
        batchPrs: 0,
      },
      {
        startMs: base + 14 * DAY + 1000,
        endMs: base + 21 * DAY,
        label: '15 oct',
        fullRange: '15 oct – 22 oct',
        prsCreated: 200,
        prsMerged: 160,
        prsClosed: 170,
        issuesCreated: 100,
        issuesClosed: 88,
        batchPrs: 90,
      },
      {
        startMs: base + 21 * DAY + 1000,
        endMs: base + 28 * DAY,
        label: '22 oct',
        fullRange: '22 oct – 29 oct',
        prsCreated: 200,
        prsMerged: 180,
        prsClosed: 190,
        issuesCreated: 100,
        issuesClosed: 96,
        batchPrs: 120,
      },
    ];

    const milestoneMs = base + 15 * DAY;
    expect(findMilestoneBucketLabel(buckets, milestoneMs)).toBe('15 oct');

    const cmp = computeSanitationComparison({
      buckets,
      entity: 'prs',
      botStartMs: milestoneMs,
    });

    expect(cmp.splitMode).toBe('bot_milestone');
    expect(cmp.beforeLabel).toBe('Before the bot');
    expect(cmp.recentLabel).toBe('With the bot');
    // Queue absorption uses total real exits (prsClosed = merged + closed-unmerged):
    // Early: (110+112)/400 = 55.5%; Recent: (170+190)/400 = 90%
    expect(cmp.prAbsorption.beforePct).toBe(55.5);
    expect(cmp.prAbsorption.recentPct).toBe(90);
    expect(cmp.prAbsorption.deltaPp).toBe(34.5);
    // Pure merge rate tracked separately: (100+104)/400 = 51% -> (160+180)/400 = 85%
    expect(cmp.prAbsorption.beforeMergePct).toBe(51);
    expect(cmp.prAbsorption.recentMergePct).toBe(85);
    expect(cmp.mergesPerWeek.deltaPct).toBeGreaterThan(60);
    expect(cmp.verdictTone).toBe('slowing');
    expect(cmp.totalBatchPrs).toBe(210);
  });

  it('classifies per-repo sanitation diagnoses across all 4 core archetypes', () => {
    expect(
      classifyRepoSanitationDiagnosis({
        openPrsReal: 90,
        openTotal: 190,
        earlyAbsorptionPct: 60,
        recentAbsorptionPct: 112,
        earlyNetWeekly: 40,
        recentNetWeekly: -18,
        recentMergesPerWeek: 120,
        coverageTier: 'merge_train',
        botBatches: 60,
      })
    ).toBe('draining');

    expect(
      classifyRepoSanitationDiagnosis({
        openPrsReal: 400,
        openTotal: 900,
        earlyAbsorptionPct: 52,
        recentAbsorptionPct: 84,
        earlyNetWeekly: 150,
        recentNetWeekly: 48,
        recentMergesPerWeek: 260,
        coverageTier: 'merge_train',
        botBatches: 140,
      })
    ).toBe('slowing');

    expect(
      classifyRepoSanitationDiagnosis({
        openPrsReal: 320,
        openTotal: 510,
        earlyAbsorptionPct: 58,
        recentAbsorptionPct: 62,
        earlyNetWeekly: 80,
        recentNetWeekly: 75,
        recentMergesPerWeek: 115,
        coverageTier: 'merge_train',
        botBatches: 85,
      })
    ).toBe('review_bottleneck');

    expect(
      classifyRepoSanitationDiagnosis({
        openPrsReal: 240,
        openTotal: 600,
        earlyAbsorptionPct: 44,
        recentAbsorptionPct: 40,
        earlyNetWeekly: 60,
        recentNetWeekly: 72,
        recentMergesPerWeek: 42,
        coverageTier: 'none',
        botBatches: 0,
      })
    ).toBe('stuck_no_bot');
  });

  it('builds a varied storytold demo with 8 repos and recalculates cleanly on repo subsets', () => {
    const toMs = Date.UTC(2026, 11, 11, 12, 0, 0);
    const fromMs = toMs - 90 * 24 * 60 * 60 * 1000;
    const demo = buildDemoBacklogSanitationReport({
      fromMs,
      toMs,
      scope: 'storytold',
      botHandle: 'autocraft-bot[bot]',
    });

    expect(demo.isDemo).toBe(true);
    expect(demo.repos.length).toBe(8);
    expect(demo.buckets.length).toBeGreaterThanOrEqual(10);
    expect(demo.botStartMs).not.toBeNull();
    expect(demo.mergeTrainStartMs).not.toBeNull();
    expect(demo.totalBatchPrsInRange).toBeGreaterThan(0);

    const evaluated = evaluateSanitationRepos({
      repos: demo.repos,
      fromMs: demo.fromMs,
      toMs: demo.toMs,
      phaseSplitMs: demo.phaseSplitMs,
      entity: 'prs',
      sortBy: 'backlog',
      sortDir: 'desc',
    });

    const diagnoses = new Set(evaluated.map((r) => r.diagnosis));
    expect(diagnoses.has('draining')).toBe(true);
    expect(diagnoses.has('slowing')).toBe(true);
    expect(diagnoses.has('review_bottleneck')).toBe(true);
    expect(diagnoses.has('stuck_no_bot')).toBe(true);

    // Subsetting to only draining repos switches verdict to draining with 0ms local aggregation
    const drainingOnly = demo.repos.filter(
      (r) => r.repoShortName === 'wordcraft' || r.repoShortName === 'designcraft'
    );
    const subset = aggregateSubsetFromPerRepoBuckets(drainingOnly);
    expect(subset).not.toBeNull();
    const subsetCmp = computeSanitationComparison({
      buckets: subset!.buckets,
      entity: 'prs',
      botStartMs: demo.botStartMs,
    });
    expect(subsetCmp.verdictTone).toBe('draining');
  });

  it('filters demo sanitation report strictly to manually selected repos including extra catalog repos', () => {
    const toMs = Date.UTC(2026, 11, 11, 12, 0, 0);
    const fromMs = toMs - 30 * 24 * 60 * 60 * 1000;
    const picked = ['storytold/photocraft', 'storytold/pdfcraft', 'storytold/canvas-engine'];
    const customDemo = buildDemoBacklogSanitationReport({
      fromMs,
      toMs,
      scope: 'storytold',
      botHandle: 'autocraft-bot[bot]',
      selectedRepos: picked,
    });

    expect(customDemo.selectedRepos).toEqual(picked);
    expect(customDemo.repos.map((r) => r.repoShortName).sort()).toEqual([
      'canvas-engine',
      'pdfcraft',
      'photocraft',
    ]);
    const expectedOpenPrs = customDemo.repos.reduce((acc, r) => acc + r.openPrsReal, 0);
    expect(customDemo.openPrsRealNow).toBe(expectedOpenPrs);
    expect(customDemo.buckets.length).toBeGreaterThan(0);
  });

  it('maintains 1:1 conservation between Vista A exits and Vista B backlog in the filmcraft closed-unmerged scenario', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const t0 = Date.UTC(2026, 11, 6);
    const buckets: SanitationTimeBucket[] = [
      {
        startMs: t0,
        endMs: t0 + 3 * DAY,
        label: '6 dic',
        fullRange: '6 dic – 9 dic',
        prsCreated: 95,
        prsMerged: 68,
        prsClosed: 80,
        issuesCreated: 40,
        issuesClosed: 25,
        batchPrs: 20,
      },
      {
        startMs: t0 + 3 * DAY + 1000,
        endMs: t0 + 6 * DAY,
        label: '9 dic',
        fullRange: '9 dic – 12 dic',
        // Exact live filmcraft scenario: fewer merges than created, yet 128 closed-unmerged drops open backlog by -124!
        prsCreated: 161,
        prsMerged: 157,
        prsClosed: 285,
        issuesCreated: 50,
        issuesClosed: 45,
        batchPrs: 42,
      },
    ];

    const series = computeSanitationSeries({
      buckets,
      openPrsRealNow: 975,
      openIssuesNow: 1500,
      entity: 'prs',
    });

    expect(series[1].resolvedMerged).toBe(157);
    expect(series[1].closedUnmergedPrs).toBe(128);
    expect(series[1].resolved).toBe(285);
    expect(series[1].absorptionPct).toBeCloseTo(177.0, 1);
    expect(series[1].mergeRatePct).toBeCloseTo(97.5, 1);
    expect(series[1].netDelta).toBe(-124);
    expect(series[1].openPrsEnd - series[0].openPrsEnd).toBe(-124);

    const cmp = computeSanitationComparison({
      buckets,
      entity: 'prs',
      botStartMs: t0 + 3 * DAY + 2000,
    });
    expect(cmp.verdictTone).toBe('draining');
    expect(cmp.netBacklogPerWeek.recent).toBeLessThan(0);

    // Split index helper matches comparison splitIndex 1:1
    const split = resolveSanitationSplitIndex(buckets, t0 + 3 * DAY + 2000);
    expect(split.splitIndex).toBe(cmp.splitIndex);
  });

  it('diagnoses Issues mode and partial-coverage repos accurately without false review_bottleneck badges', () => {
    // Issues mode draining with 0 PR merges
    expect(
      classifyRepoSanitationDiagnosis({
        openPrsReal: 0,
        openTotal: 80,
        earlyAbsorptionPct: 60,
        recentAbsorptionPct: 105,
        earlyNetWeekly: 10,
        recentNetWeekly: 0,
        recentMergesPerWeek: 0,
        recentResolvedPerWeek: 35,
        coverageTier: 'partial',
        botBatches: 0,
        entity: 'issues',
      })
    ).toBe('draining');

    // Partial coverage repo with 0 PRs / 0 batches should fall back to 'expanding', NOT 'review_bottleneck'
    expect(
      classifyRepoSanitationDiagnosis({
        openPrsReal: 0,
        openTotal: 90,
        earlyAbsorptionPct: 50,
        recentAbsorptionPct: 45,
        earlyNetWeekly: 12,
        recentNetWeekly: 18,
        recentMergesPerWeek: 0,
        recentResolvedPerWeek: 10,
        coverageTier: 'partial',
        botBatches: 0,
        entity: 'issues',
      })
    ).toBe('expanding');
  });

  it('keeps Demo botMonitor, Demo repo picker, and Demo sanitation catalogs consistent', () => {
    const toMs = Date.UTC(2026, 11, 12, 12, 0, 0);
    const fromMs = toMs - 30 * 24 * 60 * 60 * 1000;
    const orgCatalogNames = new Set(getDemoBotOrgRepos('storytold').map((r) => r.name.toLowerCase()));
    const botDemo = buildDemoBotMonitorReport(fromMs, toMs, 'storytold', 'autocraft-bot[bot]');
    const sanDemo = buildDemoBacklogSanitationReport({
      fromMs,
      toMs,
      scope: 'storytold',
      botHandle: 'autocraft-bot[bot]',
    });

    // Every repo in Demo botMonitor must exist in the Demo org catalog
    for (const ev of botDemo.events) {
      expect(orgCatalogNames.has(ev.repoShortName.toLowerCase())).toBe(true);
    }

    // Every default sanitation repo with bot coverage must have matching events in Demo botMonitor
    const botRepos = new Set(botDemo.events.map((e) => e.repoShortName.toLowerCase()));
    for (const r of sanDemo.repos) {
      expect(orgCatalogNames.has(r.repoShortName.toLowerCase())).toBe(true);
      if (r.botBatches + r.botRealPrs + r.botTriage > 0) {
        expect(botRepos.has(r.repoShortName.toLowerCase())).toBe(true);
      }
    }

    // Selecting ONLY no-bot repos clears bot milestones cleanly
    const noBotDemo = buildDemoBacklogSanitationReport({
      fromMs,
      toMs,
      scope: 'storytold',
      botHandle: 'autocraft-bot[bot]',
      selectedRepos: ['storytold/pdfcraft', 'storytold/gridcraft'],
    });
    expect(noBotDemo.botStartMs).toBeNull();
    expect(noBotDemo.mergeTrainStartMs).toBeNull();
  });
});
