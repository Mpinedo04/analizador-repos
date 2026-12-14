import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDemoRepoAnalysis } from '../data/demoData';
import { fetchPrBacklog, fetchPrDayDetail, fetchRepoHistoryEvents } from './githubApi';
import { clearHistoryCache } from './storage';

const metadata = { ...getDemoRepoAnalysis('storytold/photocraft')!.metadata!, createdAt: '2026-01-01T00:00:00Z' };
const startMs = Date.parse('2026-12-14T00:00:00Z');
const day = { startMs, endMs: startMs + 3600000, partial: true, created: 4, closed: 2, merged: 1 };

const fetchMock = vi.fn();
const json = (body: unknown) => new Response(JSON.stringify(body));
const node = {
  number: 1, title: 'Update', createdAt: '2026-11-02T00:00:00Z', closedAt: '2026-12-14T00:30:00Z',
  mergedAt: null, author: { login: 'author', __typename: 'User' }, mergedBy: null,
  timelineItems: { nodes: [{ actor: { login: 'cleaner', __typename: 'Bot' }, createdAt: '2026-12-14T00:30:02Z' }] },
  commits: { totalCount: 2 }, files: { nodes: [{ path: '.github/workflows/ci.yml' }] },
};
function page(nodes: unknown[], issueCount: number, hasNextPage = false) {
  return json({ data: { search: { issueCount, nodes, pageInfo: { hasNextPage, endCursor: 'next' } } } });
}
beforeEach(() => {
  const values = new Map<string, string>([['repopulse_github_token', 'test']]);
  vi.stubGlobal('localStorage', {
    get length() { return values.size; },
    key: (i: number) => [...values.keys()][i],
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, value: string) => values.set(k, value),
    removeItem: (k: string) => values.delete(k),
  });
  vi.stubGlobal('fetch', fetchMock.mockReset());
  vi.spyOn(Date, 'now').mockReturnValue(day.endMs);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Carga de eventos de PRs', () => {
  it('agrupa por días, filtra todas las consultas y separa e invalida la caché', async () => {
    const queries: string[] = [];
    fetchMock.mockImplementation((_, init) => {
      const { query, variables } = JSON.parse(init.body);
      queries.push(...Object.values(variables) as string[]);
      const data = Object.fromEntries([...query.matchAll(/(\w+): search\(/g)].map(m =>
        [m[1], { issueCount: m[1] === 'open' ? 100 : 1 }]));
      return json({ data });
    });
    const date = '2026-12-13';
    const result = await fetchPrBacklog(metadata, date, true);
    expect(result.openAtEnd).toBe(101);
    expect(result.days).toHaveLength(21);
    expect(queries.every(q => q.includes('is:pr NOT in:title "Integration batch"'))).toBe(true);
    expect(queries.some(q => q.includes('closed:>2026-12-13T23:59:59Z'))).toBe(true);
    await fetchPrBacklog(metadata, date, true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await fetchPrBacklog(metadata, date, false);
    clearHistoryCache(metadata.fullName);
    await fetchPrBacklog(metadata, date, false);
    expect(fetchMock).toHaveBeenCalledTimes(9);
  });

  it('no interpreta respuestas parciales como tramos con cero actividad', async () => {
    fetchMock.mockImplementation(() => json({ data: {} }));
    await expect(fetchPrBacklog(metadata, '2026-12-14', false)).rejects.toThrow('incompletos');
  });

  it('pagina solo el día pedido, deduplica y diferencia el autor del último cierre', async () => {
    fetchMock.mockResolvedValueOnce(page([node], 2, true))
      .mockResolvedValueOnce(page([node, { ...node, number: 2, mergedAt: node.closedAt,
        mergedBy: { __typename: 'User', login: 'dev' } }], 2));
    const data = await fetchPrDayDetail(metadata.fullName, day, false);
    expect(data.truncated).toBe(false);
    expect(data.events).toHaveLength(2);
    expect(data.events[0].pr).toMatchObject({ actor: { bot: true, login: 'cleaner' }, authorBot: false, merged: false });
    expect(data.events[1].pr).toMatchObject({ actor: { bot: false, login: 'dev' }, infra: true });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).variables).toMatchObject({
      cursor: 'next', q: expect.stringContaining('closed:2026-12-14T00:00:00Z..2026-12-14T01:00:00Z'),
    });
    await fetchPrDayDetail(metadata.fullName, day, false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('no confunde reaperturas, fechas externas ni más de 1000 resultados con cobertura completa', async () => {
    fetchMock.mockImplementation(() => page([node, { ...node, number: 2, closedAt: null },
      { ...node, number: 3, closedAt: '2026-12-14T02:00:00Z' }], 1234, true));
    const data = await fetchPrDayDetail(metadata.fullName, day, false);
    expect(data.events).toHaveLength(1);
    expect(data.truncated).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(10);
  });

  it('solo consulta el cuerpo del lote del pico y conserva las referencias locales', async () => {
    const nodes = Array.from({ length: 10 }, (_, n) => ({
      ...node, number: n + 1, title: n < 2 ? 'Integration batch' : 'Editorial',
      mergedAt: node.closedAt, commits: { totalCount: n + 1 },
    }));
    fetchMock.mockResolvedValueOnce(page(nodes, nodes.length))
      .mockResolvedValueOnce(json({ body: 'Includes #3, #4 and other/other#7' }));
    const data = await fetchPrDayDetail(metadata.fullName, { ...day, closed: nodes.length }, false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toContain('/issues/2');
    expect(data.events[1].pr?.batchRefs).toEqual([3, 4]);
  });

  it('reutiliza las dos consultas REST sin buscar cada PR', async () => {
    fetchMock.mockImplementation(() => json([{
      number: 1, created_at: node.createdAt, closed_at: node.closedAt, updated_at: node.closedAt,
      user: { login: 'app[bot]' }, closed_by: { login: 'dev', type: 'User' }, title: 'Update',
      pull_request: { merged_at: null },
    }]));
    const history = await fetchRepoHistoryEvents('a', 'b');
    expect(history.events[0].pr).toMatchObject({ authorBot: true, actor: { login: 'dev', bot: false }, merged: false });
    expect(history.events).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
