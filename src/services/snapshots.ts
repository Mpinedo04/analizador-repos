import type { BotMonitorReport, BotRangePreset, RepoAnalysis } from '../types/github';
import { calculateHealthScore, PILLAR_WEIGHTS, type HealthScoreInput } from '../utils/healthScore';

// Only the inputs to the score and two bot counters survive the API cache.
type RepoSnapshot = Pick<
  HealthScoreInput,
  'stars' | 'openPrs' | 'openIssues' | 'created30d' | 'closed30d' | 'staleOpen60d'
> & { at: number };
type BotSnapshot = { at: number; prsCreated: number; prsMerged: number };
const PREFIX = 'repopulse_snapshots_v1:';
const repoKey = (name: string) => PREFIX + 'repo:' + name.toLowerCase();

function botKey(report: BotMonitorReport, range: BotRangePreset) {
  const { botHandle, resolvedQueryAuthor, scope, selectedRepos, source, samplingStrategy } = report;
  return (
    PREFIX +
    'bot:' +
    JSON.stringify([
      botHandle.toLowerCase(),
      resolvedQueryAuthor.toLowerCase(),
      scope.toLowerCase(),
      selectedRepos?.map((name) => name.toLowerCase()).sort() ?? [],
      range === 'custom' ? [report.fromMs, report.toMs] : range,
      source,
      samplingStrategy ?? 'complete',
    ])
  );
}

function valid(value: unknown, fields: string[]) {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, number>;
  return (
    fields.every((key) => Number.isSafeInteger(row[key]) && row[key] >= 0) &&
    row.at > 0 &&
    row.at <= 8.64e15
  );
}

function readPair<T extends { at: number }>(key: string, example: T): T[] {
  try {
    const rows = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(rows)
      ? rows.filter((row) => valid(row, Object.keys(example))).slice(0, 2)
      : [];
  } catch {
    return [];
  }
}

function save<T extends { at: number }>(key: string, next: T) {
  if (!valid(next, Object.keys(next))) return;
  const [last] = readPair(key, next);
  if (last && last.at >= next.at) return;
  try {
    localStorage.setItem(key, JSON.stringify(last ? [next, last] : [next]));
  } catch {
    // A blocked or full local store must never interrupt a successful analysis.
  }
}

export function clearSnapshots() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith(PREFIX)) localStorage.removeItem(key);
    }
    return true;
  } catch {
    return false;
  }
}

function repoSnapshot(item: RepoAnalysis): RepoSnapshot | null {
  const { loadingPhase, cachedAt, metadata, health, metrics } = item;
  if (
    loadingPhase !== 'complete' ||
    !metadata ||
    !health ||
    !metrics ||
    metrics.partial ||
    !cachedAt
  )
    return null;
  const { openPrs, openIssues, created30d, closed30d, staleOpen60d } = metrics;
  return {
    at: cachedAt,
    stars: metadata.stars,
    openPrs,
    openIssues,
    created30d,
    closed30d,
    staleOpen60d,
  };
}

export function recordRepo(item: RepoAnalysis) {
  const next = repoSnapshot(item);
  if (next && !item.isDemo && !item.fromCache) save(repoKey(item.fullName), next);
}

function botSnapshot(report: BotMonitorReport): BotSnapshot | null {
  if (report.truncated || report.samplingStrategy === 'recent_only') return null;
  const { prsCreated, prsMerged } = report.totals;
  return { at: report.fetchedAt, prsCreated, prsMerged };
}

export function recordBot(report: BotMonitorReport, range: BotRangePreset) {
  const next = botSnapshot(report);
  if (next && !report.isDemo && !report.fromCache) save(botKey(report, range), next);
}

// Match the visible measurement, even when a different tab has since updated the store.
function previous<T extends { at: number }>(key: string, current: T) {
  const [latest, prior] = readPair(key, current);
  return latest?.at === current.at ? prior : undefined;
}

const WEEK = 7 * 86400000;
const demoBaseline: Record<string, Partial<RepoSnapshot>> = {
  'storytold/photocraft': { openPrs: 23, closed30d: 61, staleOpen60d: 20 },
  'storytold/craft-anything': { openPrs: 68, closed30d: 72 },
  'storytold/canvas-engine': { closed30d: 26 },
  'storytold/legacy-exporter': { closed30d: 12, staleOpen60d: 105 },
  'boykopovar/anyps5': { openPrs: 30, closed30d: 20 },
};

const pillars = [
  ['Absorción', 'scoreAbsorcion', PILLAR_WEIGHTS.absorcion],
  ['Carga de PRs', 'scorePRs', PILLAR_WEIGHTS.prs],
  ['Carga de issues', 'scoreIssues', PILLAR_WEIGHTS.issues],
  ['Equilibrio', 'scoreEquilibrio', PILLAR_WEIGHTS.equilibrio],
  ['Frescura', 'scoreFrescura', PILLAR_WEIGHTS.frescura],
] as const;

export function getRepoChange(item: RepoAnalysis) {
  const current = repoSnapshot(item);
  if (!current || !item.health) return null;
  const prior = item.isDemo
    ? { ...current, ...demoBaseline[item.fullName.toLowerCase()], at: current.at - WEEK }
    : previous(repoKey(item.fullName), current);
  if (!prior) return null;
  const before = calculateHealthScore(prior);
  const after = item.health;
  const contributions = pillars
    .map(([label, key, weight]) => ({
      label,
      points: (after.pillars[key] - before.pillars[key]) * weight,
    }))
    .sort((a, b) => Math.abs(b.points) - Math.abs(a.points));
  return {
    current,
    prior,
    before,
    after,
    delta: after.globalScore - before.globalScore,
    contributions,
  };
}

export function getBotChange(report: BotMonitorReport, range: BotRangePreset) {
  const current = botSnapshot(report);
  if (!current) return null;
  const prior = report.isDemo
    ? {
        at: current.at - WEEK,
        prsCreated: Math.floor(current.prsCreated * 0.8),
        prsMerged: Math.floor(current.prsMerged * 0.7),
      }
    : previous(botKey(report, range), current);
  return prior ? { prior, current } : null;
}
