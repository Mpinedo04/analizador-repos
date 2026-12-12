import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDemoRepoAnalysis } from '../data/demoData';
import { buildDemoBotMonitorReport } from '../utils/botMonitor';
import { calculateHealthScore } from '../utils/healthScore';
import { pruneExpiredCache } from './storage';
import { clearSnapshots, getBotChange, getRepoChange, recordBot, recordRepo } from './snapshots';

const data = new Map<string, string>();
const store = {
  get length() {
    return data.size;
  },
  key: (index: number) => Array.from(data.keys())[index],
  getItem: (key: string) => data.get(key) ?? null,
  setItem: (key: string, value: string) => data.set(key, value),
  removeItem: (key: string) => data.delete(key),
};

function repo(at: number, openPrs = 84) {
  const item = getDemoRepoAnalysis('storytold/craft-anything');
  const metrics = { ...item.metrics!, openPrs };
  const health = calculateHealthScore({ ...metrics, stars: item.metadata!.stars });
  return { ...item, metrics, health, cachedAt: at, isDemo: false };
}

function bot(at: number) {
  const report = buildDemoBotMonitorReport(1000, 3600000);
  return { ...report, isDemo: false, source: 'graphql' as const, fetchedAt: at };
}

beforeEach(() => {
  data.clear();
  vi.stubGlobal('localStorage', store);
});
afterEach(() => vi.unstubAllGlobals());

describe('historial local de cambios', () => {
  it('conserva dos mediciones ordenadas por repositorio pese a la caducidad de la caché', () => {
    recordRepo(repo(100));
    expect(getRepoChange(repo(100))).toBeNull();
    recordRepo({ ...repo(200, 61), fullName: 'STORYTOLD/CRAFT-ANYTHING' });
    recordRepo(repo(300, 41));
    recordRepo(repo(250));
    recordRepo(repo(300));
    pruneExpiredCache(10);
    expect(data.size).toBe(1);
    expect(JSON.parse([...data.values()][0])).toHaveLength(2);
    expect(getRepoChange({ ...repo(300, 41), fromCache: true })?.prior.openPrs).toBe(61);
    expect(getRepoChange(repo(200))).toBeNull();
  });

  it('excluye lecturas de caché, resultados parciales, errores y datos demo', () => {
    recordRepo(repo(1));
    recordRepo({ ...repo(2), fromCache: true });
    recordRepo({ ...repo(3), loadingPhase: 'error' });
    recordRepo({ ...repo(4), metrics: null });
    recordRepo({ ...repo(5), metrics: { ...repo(5).metrics, partial: true } });
    recordRepo({ ...repo(6), isDemo: true });
    recordRepo(repo(7));
    expect(getRepoChange(repo(7))?.prior.at).toBe(1);
    expect(getRepoChange(repo(7))?.delta).toBe(0);
  });

  it('explica el cambio de diagnóstico por las contribuciones ponderadas', () => {
    const item = getDemoRepoAnalysis('storytold/craft-anything');
    const change = getRepoChange(item)!;
    expect(change.delta).toBe(-8);
    expect(change.before.diagnosis.severity).toBe('warning');
    expect(change.after.diagnosis.isStructuralOverride).toBe(true);
    expect(change.contributions).toHaveLength(5);
    expect(change.contributions[0].label).toBe('Absorción');
    expect(change.contributions[0].points).toBeCloseTo(-5.635);
    expect(data.size).toBe(0);
  });

  it('compara ventanas móviles del mismo bot con selección normalizada', () => {
    recordBot({ ...bot(100), selectedRepos: ['Org/A', 'org/b'] }, '30d');
    const newer = { ...bot(200), fromMs: 2000, toMs: 3601000, selectedRepos: ['org/b', 'org/a'] };
    recordBot(newer, '30d');
    expect(getBotChange(newer, '30d')?.prior.at).toBe(100);
    expect(getBotChange(newer, '7d')).toBeNull();
    expect(getBotChange({ ...newer, scope: 'different' }, '30d')).toBeNull();
    expect(getBotChange({ ...newer, selectedRepos: [] }, '30d')).toBeNull();
    expect(getBotChange({ ...newer, source: 'rest' }, '30d')).toBeNull();
    expect(getBotChange({ ...newer, botHandle: 'dependabot' }, '30d')).toBeNull();
    expect(getBotChange({ ...newer, samplingStrategy: 'stratified' }, '30d')).toBeNull();
  });

  it('exige límites exactos para rangos personalizados e ignora muestras truncadas', () => {
    recordBot(bot(1), 'custom');
    recordBot({ ...bot(2), toMs: 4700000 }, 'custom');
    recordBot({ ...bot(3), truncated: true }, 'custom');
    recordBot({ ...bot(4), fromCache: true }, 'custom');
    recordBot({ ...bot(5), isDemo: true }, 'custom');
    recordBot(bot(6), 'custom');
    expect(getBotChange(bot(6), 'custom')?.prior.at).toBe(1);
    expect(getBotChange({ ...bot(6), truncated: true }, 'custom')).toBeNull();
    expect(data.size).toBe(2);
  });

  it('tolera datos dañados y el almacenamiento restringido o lleno', () => {
    recordRepo(repo(1));
    const key = [...data.keys()][0];
    data.set(key, '{');
    expect(getRepoChange(repo(1))).toBeNull();
    data.set(key, '[null,{"at":1}]');
    expect(getRepoChange(repo(1))).toBeNull();
    vi.stubGlobal('localStorage', {
      ...store,
      setItem: () => {
        throw new Error('quota');
      },
    });
    expect(() => recordRepo(repo(2))).not.toThrow();
    vi.stubGlobal('localStorage', undefined);
    expect(() => recordBot(bot(3), '30d')).not.toThrow();
    expect(getBotChange(bot(3), '30d')).toBeNull();
    expect(clearSnapshots()).toBe(false);
  });

  it('borra únicamente el historial y almacena solo los contadores necesarios', () => {
    recordRepo(repo(1));
    recordBot(bot(2), '7d');
    const raw = [...data.values()].join('');
    expect(raw).not.toMatch(/avatar|contributors|events|title|token|metadata/i);
    data.set('repopulse_watchlists_v1', '[]');
    data.set('repopulse_repo_cache_v1:org/repo', '{}');
    expect(clearSnapshots()).toBe(true);
    expect([...data.keys()]).toEqual([
      'repopulse_watchlists_v1',
      'repopulse_repo_cache_v1:org/repo',
    ]);
  });
});
