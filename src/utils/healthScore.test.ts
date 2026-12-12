import { describe, expect, it } from 'vitest';
import { calculateHealthScore, simulateHealthScore } from './healthScore';

describe('calculateHealthScore', () => {
  it('applies baseStars floor of 100 for small repositories', () => {
    const result = calculateHealthScore({
      stars: 12,
      openPrs: 4,
      openIssues: 8,
      created30d: 10,
      closed30d: 9,
      staleOpen60d: 2,
    });

    expect(result.derived.baseStars).toBe(100);
    // 4 / 100 * 1000 = 40 PRs/1k
    expect(result.derived.prDensity1k).toBe(40);
    // 8 / 100 * 1000 = 80 Issues/1k
    expect(result.derived.issueDensity1k).toBe(80);
    // (4*2 + 8) / 100 * 1000 = 160
    expect(result.derived.weightedPressure1k).toBe(160);
    expect(result.pillars.scorePRs).toBe(50);
    expect(result.pillars.scoreIssues).toBe(50);
  });

  it('computes exact weighted global score and healthy diagnosis', () => {
    const result = calculateHealthScore({
      stars: 10_000,
      openPrs: 15,
      openIssues: 60,
      created30d: 100,
      closed30d: 110,
      staleOpen60d: 10,
    });

    expect(result.derived.absorptionRate30d).toBe(110);
    expect(result.pillars.scoreAbsorcion).toBe(100);
    expect(result.globalScore).toBeGreaterThanOrEqual(85);
    expect(result.diagnosis.label).toBe('Saludable y ágil');
    expect(result.diagnosis.severity).toBe('healthy');
  });

  it('triggers CI / Review bottleneck diagnosis when ratioPRIssue > 1.2 and openPrs > 50', () => {
    const result = calculateHealthScore({
      stars: 5_000,
      openPrs: 120,
      openIssues: 40,
      created30d: 150,
      closed30d: 90,
      staleOpen60d: 20,
    });

    expect(result.derived.prIssueRatio).toBe(3);
    expect(result.diagnosis.label).toBe('Cuello de botella en revisión / CI');
    expect(result.diagnosis.severity).toBe('danger');
  });

  it('triggers Stale / Accumulated debt diagnosis when stale > 60% and absorption < 40%', () => {
    const result = calculateHealthScore({
      stars: 2_000,
      openPrs: 15,
      openIssues: 85,
      created30d: 40,
      closed30d: 10,
      staleOpen60d: 75,
    });

    expect(result.derived.stalePercentage).toBe(75);
    expect(result.derived.absorptionRate30d).toBe(25);
    expect(result.diagnosis.label).toBe('Estancado / Deuda acumulada');
    expect(result.diagnosis.severity).toBe('danger');
  });

  it('triggers Active but congested diagnosis for scores between 40 and 69 (unified 70/40 scale)', () => {
    const result = calculateHealthScore({
      stars: 1_000,
      openPrs: 25,
      openIssues: 60,
      created30d: 100,
      closed30d: 55,
      staleOpen60d: 35,
    });

    expect(result.globalScore).toBeGreaterThanOrEqual(40);
    expect(result.globalScore).toBeLessThan(70);
    expect(result.diagnosis.label).toBe('Activo pero congestionado');
    expect(result.diagnosis.severity).toBe('warning');
  });

  it('triggers Saturated diagnosis when global score < 40 without specific override', () => {
    const result = calculateHealthScore({
      stars: 500,
      openPrs: 48,
      openIssues: 160,
      created30d: 100,
      closed30d: 15,
      staleOpen60d: 110,
    });

    expect(result.globalScore).toBeLessThan(40);
    expect(result.diagnosis.label).toBe('Saturado');
    expect(result.diagnosis.severity).toBe('danger');
  });

  it('handles zero open issues, zero open PRs, and zero created items cleanly as neutral stable', () => {
    const result = calculateHealthScore({
      stars: 250,
      openPrs: 0,
      openIssues: 0,
      created30d: 0,
      closed30d: 0,
      staleOpen60d: 0,
    });

    expect(Number.isFinite(result.globalScore)).toBe(true);
    expect(result.globalScore).toBe(100);
    expect(result.derived.stalePercentage).toBe(0);
    expect(result.derived.prIssueRatio).toBe(0);
    expect(result.pillars.scoreFrescura).toBe(100);
    expect(result.diagnosis.severity).toBe('healthy');
    expect(result.diagnosis.label).toBe('Estable / Sin actividad reciente');
  });

  it('recalculates improved health score in What-If simulation without integer stale quantization', () => {
    const baseline = simulateHealthScore({
      stars: 2_000,
      openPrs: 120,
      openIssues: 180,
      absorptionRate30d: 40,
      stalePercentage: 50,
    });

    const improved = simulateHealthScore({
      stars: 2_000,
      openPrs: 20,
      openIssues: 60,
      absorptionRate30d: 95,
      stalePercentage: 50,
    });

    expect(improved.globalScore).toBeGreaterThan(baseline.globalScore);
    expect(improved.globalScore).toBeGreaterThanOrEqual(70);

    // Smooth non-quantized stale simulation even on tiny 3-ticket repos
    const tinyLow = simulateHealthScore({
      stars: 500,
      openPrs: 1,
      openIssues: 2,
      absorptionRate30d: 80,
      stalePercentage: 16,
    });
    const tinyMid = simulateHealthScore({
      stars: 500,
      openPrs: 1,
      openIssues: 2,
      absorptionRate30d: 80,
      stalePercentage: 17,
    });
    expect(Math.abs(tinyLow.pillars.scoreFrescura - tinyMid.pillars.scoreFrescura)).toBeLessThanOrEqual(1.1);
  });
});
