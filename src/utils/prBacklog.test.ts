import { describe, expect, it } from 'vitest';
import type { PrDay, RepoHistoryBundle, RepoIssueEvent } from '../types/github';
import {
  analyzeClosures, batchReferences, daySignals, isIntegrationBatch,
  localPrBacklog, prEvents, prTimeline, prWindows,
} from './prBacklog';

const date = '2026-12-13';
const startMs = Date.parse(date + 'T00:00:00Z');
const dayMs = 86_400_000;
const day: PrDay = {
  startMs, endMs: startMs + dayMs - 1, partial: false, created: 69, closed: 200, merged: 163,
};
function event(number: number, offset: number, title = 'Cambio'): RepoIssueEvent {
  return {
    number, createdAt: startMs - 14 * dayMs, closedAt: startMs + offset, updatedAt: startMs + offset, isPr: true,
    pr: { merged: true, title, authorBot: false, actor: { login: 'team', bot: false } },
  };
}

describe('Eventos de PRs', () => {
  it('cubre medianoches UTC sin huecos ni doble recuento y distingue el día en curso', () => {
    const days = prWindows(date, startMs + 4000, 0);
    expect(days).toHaveLength(21);
    expect(days[19].endMs).toBe(startMs - 1);
    expect(days[20]).toEqual({ startMs, endMs: startMs + 4000, partial: true });
    expect(prWindows(date, startMs + dayMs, startMs + 5000)).toEqual([
      { startMs: startMs + 5000, endMs: startMs + dayMs - 1, partial: true },
    ]);
  });

  it('reconstruye la caída de REA sin restar los merges dos veces', () => {
    const points = prTimeline({ days: [day, { ...day, startMs: startMs + dayMs, created: 112, closed: 144, merged: 124 }],
      fetchedAt: startMs + dayMs, openAtEnd: 504 }, 7);
    expect(points[0]).toMatchObject({ net: -131, unmerged: 37, open: 536 });
    expect(points[1]).toMatchObject({ net: -32, unmerged: 20, open: 504 });
    expect(points[0].open! - points[0].net).toBe(667);
  });

  it('no convierte días parciales o semanas incompletas en caídas de entradas', () => {
    const prev = { ...day, created: 200, closed: 107, merged: 105 };
    const week = Array(7).fill(prev);
    expect(daySignals(day, week)).toEqual([expect.stringContaining('fin de semana'), expect.stringContaining('37 frente a 2')]);
    expect(daySignals({ ...day, partial: true }, week)).toHaveLength(1);
    expect(daySignals(day, week.slice(1))).toHaveLength(1);
    expect(daySignals({ ...day, created: 450, closed: 250, merged: 250 }, week)).toHaveLength(2);
  });

  it('restringe REST al tramo fiable y distingue un cierre de tipo desconocido', () => {
    const events = [
      { ...event(1, 2000), pr: undefined }, event(2, 0), { ...event(3, 3000), isPr: false },
      event(4, 4000, 'WIP integration-batch-123'), { ...event(5, 8000), createdAt: startMs + 6000 },
    ];
    const history: RepoHistoryBundle = {
      events, fullName: 'a/b', fetchedAt: startMs + 7000, truncated: true,
      reliableSinceMs: startMs, sampledCount: events.length, isDemo: false,
    };
    expect(prEvents(history, false)).toHaveLength(4);
    expect(localPrBacklog(history, 0, 34, false).days).toHaveLength(1);
    const filtered = localPrBacklog(history, 0, 34, true);
    expect(filtered.openAtEnd).toBeNull();
    expect(prTimeline(filtered, 7)[0]).toMatchObject({ partial: true, created: 1, closed: 1, merged: null, unmerged: null, unknown: 1 });
  });

  it('distingue lotes, menciones locales y enlaces de otros proyectos sin confundir pendientes', () => {
    expect(isIntegrationBatch('Integration batch integration-foo')).toBe(true);
    expect(isIntegrationBatch('WIP integration-batch-131226A')).toBe(true);
    expect(isIntegrationBatch('Dependabot')).toBe(false);
    const body = '### In the branch (3)\r\n- #5\n- Acme/Lib#8\n- b/c#17\n- #5\n- https://github.com/acme/lib/pull/42\n### Done, not found in the branch\n- #9';
    expect(batchReferences(body, 'acme/lib')).toEqual([5, 8, 42]);
    expect(batchReferences('[lib#1](https://github.com/acme/lib/pull/1) other/repo#2', 'acme/lib')).toEqual([1]);
  });

  it('usa una ventana móvil estricta de cinco minutos y acota el cruce al pico', () => {
    const events = Array.from({ length: 10 }, (_, n) => event(n + 1, n * 1000 + 299_500));
    expect(analyzeClosures(events.slice(1)).peak).toBeNull();
    const batch = event(11, 299_500, 'Integration batch');
    batch.pr!.batchRefs = [3, 4, 12, 14];
    const stats = analyzeClosures([event(12, 599_500), ...events.reverse(), batch]);
    expect(stats.peak).toMatchObject({ count: 11, fromMs: startMs + 299_500, batch });
    expect(stats.peak!.referenced.map(e => e.number)).toEqual([3, 4]);
  });

  it('separa la autoría de los responsables de cierres con y sin merge y usa edad real', () => {
    const first = event(1, 0);
    const second = event(2, 1);
    second.pr = { title: 'Fix', authorBot: false, merged: false, actor: { login: 'stale', bot: true } };
    first.pr!.authorBot = true;
    const stats = analyzeClosures([first, second]);
    expect(stats.old).toEqual([second]);
    expect(stats.bots).toEqual([first]);
    expect(stats.closer).toEqual({ login: 'stale', bot: true, count: 1 });
    expect(stats.merger).toEqual({ login: 'team', bot: false, count: 1 });
  });
});
