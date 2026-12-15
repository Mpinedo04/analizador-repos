import { describe, expect, it } from 'vitest';
import { buildDemoAtlasFamily } from '../data/demoAtlasData';
import { getDemoOrgAnalyses, getDemoRepoAnalysis } from '../data/demoData';
import { mergeRepoLanguages } from './codeAtlas';
import {
  buildAtlasShareCard,
  buildComparatorShareCard,
  buildRadiographyShareCard,
} from './shareCardExport';

describe('shareCardExport', () => {
  it('builds a Radiography share card payload with 5 pillars and real ECG profile', () => {
    const analysis = getDemoRepoAnalysis('storytold/photocraft');
    const card = buildRadiographyShareCard(analysis);
    expect(card).not.toBeNull();
    expect(card!.kind).toBe('radiography');
    expect(card!.bars).toHaveLength(5);
    expect(card!.ecgProfile).toBeDefined();
    expect(card!.score).toBe(analysis.health?.globalScore);
    expect(card!.filename).toMatch(/^repopulse-.*\.png$/);
  });

  it('builds a Comparator share card payload sorted by health score', () => {
    const items = getDemoOrgAnalyses('storytold');
    const card = buildComparatorShareCard(items);
    expect(card).not.toBeNull();
    expect(card!.kind).toBe('comparator');
    expect(card!.bars.length).toBeGreaterThan(0);
    expect(card!.bars[0].pct).toBeGreaterThanOrEqual(card!.bars[card!.bars.length - 1].pct);
  });

  it('builds an Atlas share card payload with language breakdown and exact totals', () => {
    const repos = buildDemoAtlasFamily();
    const merged = mergeRepoLanguages(repos, 'lines');
    const card = buildAtlasShareCard(repos, merged, 'lines');
    expect(card).not.toBeNull();
    expect(card!.kind).toBe('atlas');
    expect(card!.languages && card!.languages.length > 0).toBe(true);
    expect(card!.badge).toContain('100%');
  });
});
