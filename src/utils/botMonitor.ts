import { tr, locale } from '../i18n';
import type {
  BotActionKind,
  BotActiveWorkItem,
  BotActivityEvent,
  BotExactRepoSummary,
  BotLinkedIssue,
  BotMonitorReport,
  BotRangePreset,
  ProfileRepoItem,
} from '../types/github';

export const BOT_REPO_PALETTE = [
  '#6366f1', // indigo
  '#10b981', // emerald
  '#f59e0b', // amber
  '#ec4899', // pink
  '#06b6d4', // cyan
  '#a855f7', // purple
  '#f97316', // orange
  '#38bdf8', // sky
  '#84cc16', // lime
  '#f43f5e', // rose
];

export const BOT_ACTION_META: Record<
  BotActionKind,
  { label: string; shortLabel: string; color: string; badgeClass: string }
> = {
  pr_created: {
    get label() { return tr('PR creado'); },
    get shortLabel() { return tr('PR abierto'); },
    color: '#818cf8',
    badgeClass: 'border-indigo-500/35 bg-indigo-500/15 text-indigo-300',
  },
  pr_merged: {
    get label() { return tr('PR mergeado'); },
    get shortLabel() { return tr('PR mergeado'); },
    color: '#10b981',
    badgeClass: 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300',
  },
  issue_solved: {
    get label() { return tr('Issue solucionado'); },
    get shortLabel() { return tr('Issue resuelto'); },
    color: '#22d3ee',
    badgeClass: 'border-cyan-500/35 bg-cyan-500/15 text-cyan-300',
  },
  issue_created: {
    get label() { return tr('Issue creado'); },
    get shortLabel() { return tr('Issue creado'); },
    color: '#f59e0b',
    badgeClass: 'border-amber-500/35 bg-amber-500/15 text-amber-300',
  },
  triage_comment: {
    get label() { return tr('Triage / comentario'); },
    shortLabel: 'Triage',
    color: '#c084fc',
    badgeClass: 'border-purple-500/35 bg-purple-500/15 text-purple-300',
  },
};

export interface ParsedBotHandle {
  displayHandle: string;
  slug: string;
  primarySearchAuthor: string;
  fallbackSearchAuthor: string;
  normalizedLogins: Set<string>;
  isExplicitBot: boolean;
}

/**
 * Normalizes any GitHub bot/app/user input (`autocraft-bot[bot]`, `app/autocraft-bot`,
 * `https://github.com/apps/autocraft-bot`, `autocraft-bot`, or human login) into GitHub
 * Search author qualifiers plus normalized logins that match both GraphQL and REST actors.
 */
export function parseBotHandle(raw: string): ParsedBotHandle | null {
  let cleaned = raw.trim();
  if (!cleaned) return null;

  // Strip GitHub URLs like https://github.com/apps/autocraft-bot or https://github.com/user
  const appUrlMatch = cleaned.match(/github\.com\/apps\/([A-Za-z0-9._-]+)/i);
  if (appUrlMatch) {
    cleaned = `app/${appUrlMatch[1]}`;
  } else {
    const userUrlMatch = cleaned.match(/github\.com\/([A-Za-z0-9._-]+(?:\[bot\])?)/i);
    if (userUrlMatch) {
      cleaned = userUrlMatch[1];
    }
  }

  cleaned = cleaned.replace(/^@/, '').trim();
  if (!cleaned) return null;

  const explicitApp = /^app\//i.test(cleaned);
  const explicitBracket = /\[bot\]$/i.test(cleaned);
  const slug = cleaned
    .replace(/^app\//i, '')
    .replace(/\[bot\]$/i, '')
    .replace(/[^A-Za-z0-9._-]/g, '');

  if (!slug) return null;

  const looksLikeBot =
    explicitApp || explicitBracket || /(?:^|[-_])bot$/i.test(slug) || slug.toLowerCase() === 'dependabot';

  const displayHandle = explicitBracket || explicitApp ? `${slug}[bot]` : slug;
  const primarySearchAuthor = looksLikeBot ? `app/${slug}` : slug;
  const fallbackSearchAuthor = looksLikeBot ? slug : `app/${slug}`;

  const lower = slug.toLowerCase();
  const normalizedLogins = new Set<string>([lower, `${lower}[bot]`]);

  return {
    displayHandle,
    slug,
    primarySearchAuthor,
    fallbackSearchAuthor,
    normalizedLogins,
    isExplicitBot: explicitApp || explicitBracket,
  };
}

export interface ParsedScopeInput {
  kind: 'global' | 'org' | 'repo';
  displayScope: string;
  qualifier: string;
}

export function parseScopeInput(raw: string): ParsedScopeInput {
  let cleaned = raw.trim();
  if (!cleaned) {
    return { kind: 'global', displayScope: '', qualifier: '' };
  }

  cleaned = cleaned
    .replace(/^https?:\/\/(www\.)?github\.com\//i, '')
    .replace(/^@/, '')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\.git$/i, '');

  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length >= 2) {
    const owner = parts[0].replace(/[^A-Za-z0-9._-]/g, '');
    const repo = parts[1].replace(/[^A-Za-z0-9._-]/g, '');
    if (owner && repo) {
      return {
        kind: 'repo',
        displayScope: `${owner}/${repo}`,
        qualifier: `repo:${owner}/${repo}`,
      };
    }
  }

  const org = (parts[0] ?? '').replace(/[^A-Za-z0-9._-]/g, '');
  if (!org) {
    return { kind: 'global', displayScope: '', qualifier: '' };
  }

  return {
    kind: 'org',
    displayScope: org,
    qualifier: `org:${org}`,
  };
}

export const MAX_MANUAL_BOT_REPOS = 12;

/**
 * Sanitizes and deduplicates a user-chosen list of `owner/repo` entries into GitHub Search's
 * native `type: ISSUE` multi-repo qualifier (`repo:owner/a repo:owner/b ...`, implicit OR).
 */
export function normalizeSelectedRepos(repos?: string[]): string[] {
  if (!Array.isArray(repos) || repos.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of repos) {
    const cleaned = raw
      .trim()
      .replace(/^https?:\/\/(www\.)?github\.com\//i, '')
      .replace(/^\/+|\/+$/g, '')
      .replace(/\.git$/i, '');
    const parts = cleaned.split('/').filter(Boolean);
    if (parts.length < 2) continue;
    const owner = parts[0].replace(/[^A-Za-z0-9._-]/g, '');
    const name = parts[1].replace(/[^A-Za-z0-9._-]/g, '');
    if (!owner || !name) continue;
    const full = `${owner}/${name}`;
    const key = full.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(full);
      if (out.length >= MAX_MANUAL_BOT_REPOS) break;
    }
  }
  return out;
}

export function buildExplicitReposQualifier(repos?: string[]): string {
  const normalized = normalizeSelectedRepos(repos);
  if (normalized.length === 0) return '';
  return normalized.map((r) => `repo:${r}`).join(' ');
}

/**
 * Returns the full offline Demo repository catalog for `storytold` so the manual
 * checkbox picker in Monitor Bot works identically without network calls.
 */
export function getDemoBotOrgRepos(orgName = 'storytold'): ProfileRepoItem[] {
  const org = orgName.trim() || 'storytold';
  const daysAgo = (d: number) => new Date(Date.now() - d * DAY_MS).toISOString();
  const seeds: Array<{
    name: string;
    desc: string;
    stars: number;
    forks: number;
    lang: string;
    pushedDays: number;
  }> = [
    {
      name: 'photocraft',
      desc: 'Editor de imagen GPU de código abierto con filtros WebGPU y capas PSD',
      stars: 4820,
      forks: 312,
      lang: 'Rust',
      pushedDays: 0.2,
    },
    {
      name: 'craft-libs',
      desc: 'Crates compartidos de color, fuentes, ICC y renderizado de la familia Craft',
      stars: 2140,
      forks: 198,
      lang: 'Rust',
      pushedDays: 0.3,
    },
    {
      name: 'wordcraft',
      desc: 'Procesador de textos y documentos colaborativos rápido en Rust',
      stars: 3390,
      forks: 244,
      lang: 'Rust',
      pushedDays: 0.5,
    },
    {
      name: 'autocraft',
      desc: 'Model harness y pipeline de triage/mantenimiento autónomo para GitHub',
      stars: 1860,
      forks: 127,
      lang: 'TypeScript',
      pushedDays: 0.4,
    },
    {
      name: 'designcraft',
      desc: 'Herramienta de diseño de interfaces, componentes y prototipado interactivo',
      stars: 2950,
      forks: 185,
      lang: 'Rust',
      pushedDays: 0.8,
    },
    {
      name: 'filmcraft',
      desc: 'Editor de vídeo no lineal con aceleración por hardware y timeline multicapa',
      stars: 2680,
      forks: 204,
      lang: 'Rust',
      pushedDays: 1.1,
    },
    {
      name: 'vectorcraft',
      desc: 'Editor vectorial Bézier de alta precisión y exportación SVG/PDF',
      stars: 1740,
      forks: 112,
      lang: 'Rust',
      pushedDays: 1.5,
    },
    {
      name: 'pdfcraft',
      desc: 'Visor, anotador y motor de maquetación PDF open-source (sin bot aún)',
      stars: 1520,
      forks: 138,
      lang: 'Rust',
      pushedDays: 3,
    },
    {
      name: 'gridcraft',
      desc: 'Hoja de cálculo de alto rendimiento con motor de fórmulas reactivo (sin bot aún)',
      stars: 1190,
      forks: 94,
      lang: 'Rust',
      pushedDays: 4,
    },
    {
      name: 'canvas-engine',
      desc: 'Motor de renderizado 2D/WebGL ligero compartido por los editores Craft',
      stars: 1240,
      forks: 88,
      lang: 'Rust',
      pushedDays: 2,
    },
  ];

  return seeds.map((s) => ({
    fullName: `${org}/${s.name}`,
    owner: org,
    name: s.name,
    description: s.desc,
    stars: s.stars,
    forks: s.forks,
    language: s.lang,
    pushedAt: daysAgo(s.pushedDays),
    archived: false,
    isFork: false,
    htmlUrl: `https://github.com/${org}/${s.name}`,
  }));
}

/**
 * Extracts issue references closed by a PR body (e.g. `Fixes #142`, `Closes storytold/photocraft#88`).
 * Used as fallback when GraphQL `closingIssuesReferences` is unavailable (unauthenticated REST).
 */
export function extractLinkedIssueNumbersFromBody(
  body: string | null | undefined,
  defaultRepoFullName: string
): Array<{ repoFullName: string; number: number }> {
  if (!body) return [];
  const regex =
    /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s*(?:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))?#(\d+)\b/gi;
  const seen = new Set<string>();
  const results: Array<{ repoFullName: string; number: number }> = [];

  let match = regex.exec(body);
  while (match !== null) {
    const repoFullName = match[1] ? match[1] : defaultRepoFullName;
    const num = Number(match[2]);
    if (Number.isFinite(num) && num > 0) {
      const key = `${repoFullName.toLowerCase()}#${num}`;
      if (!seen.has(key)) {
        seen.add(key);
        results.push({ repoFullName, number: num });
      }
    }
    match = regex.exec(body);
  }
  return results;
}

export interface BotRepoSummary {
  repoFullName: string;
  repoShortName: string;
  repoUrl: string;
  color: string;
  prsCreated: number;
  prsMerged: number;
  issuesSolved: number;
  issuesCreated: number;
  triageActions: number;
  totalActions: number;
  sharePct: number;
  additions: number;
  deletions: number;
  firstSeenMs: number;
  lastSeenMs: number;
}

export function computeBotRepoSummaries(
  events: BotActivityEvent[],
  stableColorMap?: Map<string, string>
): BotRepoSummary[] {
  const byRepo = new Map<
    string,
    Omit<BotRepoSummary, 'color' | 'sharePct'>
  >();
  const seenPrDiffs = new Set<string>();

  for (const ev of events) {
    const key = ev.repoFullName.toLowerCase();
    const existing = byRepo.get(key);
    let additions = 0;
    let deletions = 0;
    if (ev.kind === 'pr_created' || ev.kind === 'pr_merged') {
      const diffKey = `${key}#${ev.number}`;
      if (!seenPrDiffs.has(diffKey) && ((ev.additions ?? 0) > 0 || (ev.deletions ?? 0) > 0)) {
        seenPrDiffs.add(diffKey);
        additions = ev.additions ?? 0;
        deletions = ev.deletions ?? 0;
      }
    }

    if (!existing) {
      byRepo.set(key, {
        repoFullName: ev.repoFullName,
        repoShortName: ev.repoShortName,
        repoUrl: ev.repoUrl,
        prsCreated: ev.kind === 'pr_created' ? 1 : 0,
        prsMerged: ev.kind === 'pr_merged' ? 1 : 0,
        issuesSolved: ev.kind === 'issue_solved' ? 1 : 0,
        issuesCreated: ev.kind === 'issue_created' ? 1 : 0,
        triageActions: ev.kind === 'triage_comment' ? 1 : 0,
        totalActions: 1,
        additions,
        deletions,
        firstSeenMs: ev.timestamp,
        lastSeenMs: ev.timestamp,
      });
    } else {
      if (ev.kind === 'pr_created') existing.prsCreated += 1;
      else if (ev.kind === 'pr_merged') existing.prsMerged += 1;
      else if (ev.kind === 'issue_solved') existing.issuesSolved += 1;
      else if (ev.kind === 'issue_created') existing.issuesCreated += 1;
      else if (ev.kind === 'triage_comment') existing.triageActions += 1;

      existing.totalActions += 1;
      existing.additions += additions;
      existing.deletions += deletions;
      existing.firstSeenMs = Math.min(existing.firstSeenMs, ev.timestamp);
      existing.lastSeenMs = Math.max(existing.lastSeenMs, ev.timestamp);
    }
  }

  const totalAll = Math.max(1, events.length);
  const sorted = Array.from(byRepo.values()).sort((a, b) => {
    if (b.totalActions !== a.totalActions) return b.totalActions - a.totalActions;
    return b.lastSeenMs - a.lastSeenMs;
  });

  return sorted.map((item, idx) => ({
    ...item,
    color:
      stableColorMap?.get(item.repoFullName.toLowerCase()) ??
      BOT_REPO_PALETTE[idx % BOT_REPO_PALETTE.length],
    sharePct: Math.round((item.totalActions / totalAll) * 1000) / 10,
  }));
}

/**
 * Hydrates exact GraphQL per-repo totals into `BotRepoSummary[]` with stable colors and
 * recalculated share percentages (used both for full view and when filtering/hiding repos).
 */
export function hydrateExactRepoSummaries(
  exactRepos: BotExactRepoSummary[],
  stableColorMap?: Map<string, string>
): BotRepoSummary[] {
  const sorted = [...exactRepos].sort((a, b) => {
    if (b.totalActions !== a.totalActions) return b.totalActions - a.totalActions;
    return b.lastSeenMs - a.lastSeenMs;
  });
  const totalAll = Math.max(
    1,
    sorted.reduce((sum, r) => sum + r.totalActions, 0)
  );
  return sorted.map((item, idx) => ({
    ...item,
    color:
      stableColorMap?.get(item.repoFullName.toLowerCase()) ??
      BOT_REPO_PALETTE[idx % BOT_REPO_PALETTE.length],
    sharePct: Math.round((item.totalActions / totalAll) * 1000) / 10,
  }));
}

export interface BotHopSegment {
  hopIndex: number;
  fromEventIndex: number;
  toEventIndex: number;
  fromRepo: string;
  toRepo: string;
  fromShort: string;
  toShort: string;
  timestamp: number;
  durationMs: number;
  toKind: BotActionKind;
}

export interface BotRouteAggregate {
  fromRepo: string;
  toRepo: string;
  fromShort: string;
  toShort: string;
  count: number;
  lastTimestamp: number;
}

export function computeBotTransitions(events: BotActivityEvent[]): {
  hops: BotHopSegment[];
  routes: BotRouteAggregate[];
} {
  const hops: BotHopSegment[] = [];
  const routeMap = new Map<string, BotRouteAggregate>();

  for (let i = 1; i < events.length; i += 1) {
    const prev = events[i - 1];
    const curr = events[i];
    if (prev.repoFullName.toLowerCase() === curr.repoFullName.toLowerCase()) {
      continue;
    }

    hops.push({
      hopIndex: hops.length,
      fromEventIndex: i - 1,
      toEventIndex: i,
      fromRepo: prev.repoFullName,
      toRepo: curr.repoFullName,
      fromShort: prev.repoShortName,
      toShort: curr.repoShortName,
      timestamp: curr.timestamp,
      durationMs: Math.max(0, curr.timestamp - prev.timestamp),
      toKind: curr.kind,
    });

    const key = `${prev.repoFullName.toLowerCase()}->${curr.repoFullName.toLowerCase()}`;
    const existing = routeMap.get(key);
    if (existing) {
      existing.count += 1;
      existing.lastTimestamp = Math.max(existing.lastTimestamp, curr.timestamp);
    } else {
      routeMap.set(key, {
        fromRepo: prev.repoFullName,
        toRepo: curr.repoFullName,
        fromShort: prev.repoShortName,
        toShort: curr.repoShortName,
        count: 1,
        lastTimestamp: curr.timestamp,
      });
    }
  }

  const routes = Array.from(routeMap.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return b.lastTimestamp - a.lastTimestamp;
  });

  return { hops, routes };
}

export interface BotTimeBucket {
  startMs: number;
  endMs: number;
  label: string;
  fullRange: string;
  total: number;
  counts: Record<string, number>;
  byKind: {
    pr_created: number;
    pr_merged: number;
    issue_solved: number;
    issue_created: number;
    triage_comment: number;
  };
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function formatShortTime(ms: number): string {
  return new Date(ms).toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatShortDay(ms: number): string {
  return new Date(ms).toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
  });
}

export interface BotBucketSpec {
  startMs: number;
  endMs: number;
  label: string;
  fullRange: string;
}

/**
 * Builds the canonical adaptive time-bucket grid shared by both exact GraphQL bucket queries
 * and local event aggregation. Multi-day ranges (2–16 days) snap cleanly to local calendar
 * midnights so bars labeled e.g. `9 dic` and `10 dic` correspond to exact calendar days.
 */
export function buildBotBucketGrid(
  fromMs: number,
  toMs: number
): { specs: BotBucketSpec[]; granularityLabel: string } {
  const safeFrom = Math.min(fromMs, toMs - 60_000);
  const safeTo = Math.max(toMs, safeFrom + 60_000);
  const spanMs = safeTo - safeFrom;

  // Calendar-day aligned buckets for 2..16 day windows (e.g. 3d, 7d, 14d, custom multi-day)
  if (spanMs > 36 * HOUR_MS && spanMs <= 16 * DAY_MS) {
    const specs: BotBucketSpec[] = [];
    let cursor = safeFrom;

    while (cursor < safeTo) {
      const d = new Date(cursor);
      const nextMidnight = new Date(
        d.getFullYear(),
        d.getMonth(),
        d.getDate() + 1,
        0,
        0,
        0,
        0
      ).getTime();
      const bucketEnd = Math.min(safeTo, nextMidnight - 1000);
      const safeEnd = Math.max(cursor, bucketEnd);
      const dayLabel = formatShortDay(cursor);
      const isPartialStart = cursor === safeFrom && (d.getHours() !== 0 || d.getMinutes() !== 0);
      const isPartialEnd = safeEnd === safeTo && nextMidnight - 1000 > safeTo;
      const fullRange =
        isPartialStart || isPartialEnd
          ? `${dayLabel} (${formatShortTime(cursor)} – ${formatShortTime(safeEnd)})`
          : tr('{0} (día completo)', dayLabel);

      specs.push({
        startMs: cursor,
        endMs: safeEnd,
        label: dayLabel,
        fullRange,
      });

      if (nextMidnight > safeTo) break;
      cursor = nextMidnight;
    }

    return { specs, granularityLabel: 'por día' };
  }

  let bucketCount: number;
  let mode: 'time' | 'day' | 'week';
  let granularityLabel: string;

  if (spanMs <= 8 * HOUR_MS) {
    bucketCount = Math.max(6, Math.min(12, Math.ceil(spanMs / (30 * 60 * 1000))));
    mode = 'time';
    granularityLabel = 'tramos de 30–45 min';
  } else if (spanMs <= 36 * HOUR_MS) {
    bucketCount = Math.max(8, Math.min(12, Math.ceil(spanMs / (2 * HOUR_MS))));
    mode = 'time';
    granularityLabel = 'tramos de 2–3 h';
  } else if (spanMs <= 45 * DAY_MS) {
    bucketCount = Math.max(10, Math.min(15, Math.ceil(spanMs / (3 * DAY_MS))));
    mode = 'day';
    granularityLabel = 'tramos de 2–3 días';
  } else {
    bucketCount = Math.max(10, Math.min(14, Math.ceil(spanMs / (7 * DAY_MS))));
    mode = 'week';
    granularityLabel = 'por semana';
  }

  const stepMs = spanMs / bucketCount;
  const specs: BotBucketSpec[] = [];

  for (let i = 0; i < bucketCount; i += 1) {
    const startMs = Math.round(safeFrom + i * stepMs);
    const endMs =
      i === bucketCount - 1
        ? safeTo
        : Math.max(startMs, Math.round(safeFrom + (i + 1) * stepMs) - 1000);

    const label = mode === 'time' ? formatShortTime(startMs) : formatShortDay(startMs);
    const fullRange =
      mode === 'time'
        ? `${formatShortDay(startMs)} ${formatShortTime(startMs)} – ${formatShortTime(endMs)}`
        : `${formatShortDay(startMs)} – ${formatShortDay(endMs)}`;

    specs.push({ startMs, endMs, label, fullRange });
  }

  return { specs, granularityLabel };
}

/**
 * Adaptive timeline bucketing for arbitrary custom date/time windows.
 * Uses `buildBotBucketGrid` so local/demo charts align 1:1 with exact GraphQL bucket counts.
 */
export function buildBotTimeBuckets(
  events: BotActivityEvent[],
  fromMs: number,
  toMs: number,
  repoShortNames: string[]
): { buckets: BotTimeBucket[]; granularityLabel: string } {
  const { specs, granularityLabel } = buildBotBucketGrid(fromMs, toMs);

  const buckets: BotTimeBucket[] = specs.map((spec) => {
    const counts: Record<string, number> = {};
    for (const shortName of repoShortNames) {
      counts[shortName] = 0;
    }
    return {
      startMs: spec.startMs,
      endMs: spec.endMs,
      label: spec.label,
      fullRange: spec.fullRange,
      total: 0,
      counts,
      byKind: {
        pr_created: 0,
        pr_merged: 0,
        issue_solved: 0,
        issue_created: 0,
        triage_comment: 0,
      },
    };
  });

  const safeFrom = specs[0]?.startMs ?? fromMs;
  const safeTo = specs[specs.length - 1]?.endMs ?? toMs;

  for (const ev of events) {
    if (ev.timestamp < safeFrom || ev.timestamp > safeTo) continue;
    let targetIdx = buckets.length - 1;
    for (let i = 0; i < buckets.length; i += 1) {
      if (ev.timestamp <= buckets[i].endMs || i === buckets.length - 1) {
        targetIdx = i;
        break;
      }
    }
    const bucket = buckets[targetIdx];
    bucket.total += 1;
    bucket.counts[ev.repoShortName] = (bucket.counts[ev.repoShortName] ?? 0) + 1;
    bucket.byKind[ev.kind] += 1;
  }

  return { buckets, granularityLabel };
}

export interface RepoStationNode {
  repoFullName: string;
  repoShortName: string;
  color: string;
  x: number;
  y: number;
  baseRadius: number;
  totalActions: number;
}

/**
 * Computes balanced station coordinates around the SVG arena for N repositories.
 */
export function layoutRepoStations(
  repos: BotRepoSummary[],
  width: number,
  height: number
): RepoStationNode[] {
  const n = repos.length;
  if (n === 0) return [];

  const cx = width / 2;
  const cy = height / 2 + 12;
  const maxActions = Math.max(1, ...repos.map((r) => r.totalActions));

  const calcRadius = (count: number) => {
    const norm = Math.sqrt(Math.max(1, count) / maxActions);
    return Math.round(18 + norm * 16); // 18px..34px
  };

  if (n === 1) {
    return [
      {
        repoFullName: repos[0].repoFullName,
        repoShortName: repos[0].repoShortName,
        color: repos[0].color,
        x: cx,
        y: cy,
        baseRadius: calcRadius(repos[0].totalActions),
        totalActions: repos[0].totalActions,
      },
    ];
  }

  if (n === 2) {
    return repos.map((r, i) => ({
      repoFullName: r.repoFullName,
      repoShortName: r.repoShortName,
      color: r.color,
      x: i === 0 ? cx - 220 : cx + 220,
      y: cy,
      baseRadius: calcRadius(r.totalActions),
      totalActions: r.totalActions,
    }));
  }

  // Elliptical constellation with top-most anchor for the busiest repo
  const rx = Math.min(width * 0.36, 330);
  const ry = Math.min(height * 0.34, 138);

  return repos.map((r, i) => {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    return {
      repoFullName: r.repoFullName,
      repoShortName: r.repoShortName,
      color: r.color,
      x: Math.round(cx + Math.cos(angle) * rx),
      y: Math.round(cy + Math.sin(angle) * ry),
      baseRadius: calcRadius(r.totalActions),
      totalActions: r.totalActions,
    };
  });
}

/**
 * Computes a gentle quadratic Bézier control point curving slightly inward/clockwise
 * so bidirectional routes (A -> B and B -> A) stay visually distinct and readable.
 */
export function computeArcControlPoint(
  x1: number,
  y1: number,
  x2: number,
  y2: number
): { cx: number; cy: number } {
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy) || 1;
  // Perpendicular vector (consistent directional curvature so A->B and B->A separate cleanly)
  const offset = Math.min(54, Math.max(22, dist * 0.16));
  const nx = -dy / dist;
  const ny = dx / dist;
  return {
    cx: mx + nx * offset,
    cy: my + ny * offset,
  };
}

export function evalQuadraticBezier(
  x1: number,
  y1: number,
  cx: number,
  cy: number,
  x2: number,
  y2: number,
  t: number
): { x: number; y: number } {
  const u = 1 - t;
  return {
    x: u * u * x1 + 2 * u * t * cx + t * t * x2,
    y: u * u * y1 + 2 * u * t * cy + t * t * y2,
  };
}

export interface BotAnimationSnapshot {
  eventIndex: number;
  currentEvent: BotActivityEvent | null;
  nextEvent: BotActivityEvent | null;
  botX: number;
  botY: number;
  isInTransit: boolean;
  transitProgress: number;
  pulseProgress: number;
  activeRepoFullName: string | null;
  completedRepoCounts: Map<
    string,
    { total: number; prs: number; prsCreated: number; prsMerged: number; solved: number; triage: number }
  >;
  runningTotals: {
    total: number;
    prsCreated: number;
    prsMerged: number;
    issuesSolved: number;
    issuesCreated: number;
    triageActions: number;
    switches: number;
  };
}

/**
 * Computes the exact interpolated bot position and cumulative metrics at `progress`
 * where `progress` spans `[0, events.length - 1]`.
 */
export function computeBotAnimationState(
  events: BotActivityEvent[],
  stationMap: Map<string, RepoStationNode>,
  progress: number
): BotAnimationSnapshot {
  const emptyCounts = new Map<
    string,
    { total: number; prs: number; prsCreated: number; prsMerged: number; solved: number; triage: number }
  >();

  if (events.length === 0) {
    return {
      eventIndex: 0,
      currentEvent: null,
      nextEvent: null,
      botX: 460,
      botY: 210,
      isInTransit: false,
      transitProgress: 0,
      pulseProgress: 0,
      activeRepoFullName: null,
      completedRepoCounts: emptyCounts,
      runningTotals: {
        total: 0,
        prsCreated: 0,
        prsMerged: 0,
        issuesSolved: 0,
        issuesCreated: 0,
        triageActions: 0,
        switches: 0,
      },
    };
  }

  const maxIdx = events.length - 1;
  const clamped = Math.max(0, Math.min(maxIdx, progress));
  const lo = Math.floor(clamped);
  const hi = Math.min(maxIdx, lo + 1);
  const frac = clamped - lo;

  const curr = events[lo];
  const next = events[hi];

  const completedRepoCounts = new Map<
    string,
    { total: number; prs: number; prsCreated: number; prsMerged: number; solved: number; triage: number }
  >();
  const seenPrByRepo = new Map<string, Set<number>>();
  const runningTotals = {
    total: 0,
    prsCreated: 0,
    prsMerged: 0,
    issuesSolved: 0,
    issuesCreated: 0,
    triageActions: 0,
    switches: 0,
  };

  // Count everything up to and including `lo` (or `hi` when very close to end)
  const countUpTo = frac > 0.92 ? hi : lo;
  for (let i = 0; i <= countUpTo; i += 1) {
    const ev = events[i];
    runningTotals.total += 1;
    if (ev.kind === 'pr_created') runningTotals.prsCreated += 1;
    else if (ev.kind === 'pr_merged') runningTotals.prsMerged += 1;
    else if (ev.kind === 'issue_solved') runningTotals.issuesSolved += 1;
    else if (ev.kind === 'issue_created') runningTotals.issuesCreated += 1;
    else if (ev.kind === 'triage_comment') runningTotals.triageActions += 1;

    if (i > 0 && events[i - 1].repoFullName.toLowerCase() !== ev.repoFullName.toLowerCase()) {
      runningTotals.switches += 1;
    }

    const key = ev.repoFullName.toLowerCase();
    const acc = completedRepoCounts.get(key) ?? {
      total: 0,
      prs: 0,
      prsCreated: 0,
      prsMerged: 0,
      solved: 0,
      triage: 0,
    };
    acc.total += 1;
    if (ev.kind === 'pr_created' || ev.kind === 'pr_merged') {
      if (ev.kind === 'pr_created') acc.prsCreated += 1;
      else acc.prsMerged += 1;
      let prSet = seenPrByRepo.get(key);
      if (!prSet) {
        prSet = new Set<number>();
        seenPrByRepo.set(key, prSet);
      }
      prSet.add(ev.number);
      acc.prs = prSet.size;
    } else if (ev.kind === 'issue_solved') acc.solved += 1;
    else acc.triage += 1;
    completedRepoCounts.set(key, acc);
  }

  const fromNode = stationMap.get(curr.repoFullName.toLowerCase());
  const toNode = stationMap.get(next.repoFullName.toLowerCase());

  const sameRepo = curr.repoFullName.toLowerCase() === next.repoFullName.toLowerCase();
  const isInTransit = !sameRepo && lo !== hi && frac > 0.04 && frac < 0.96;

  let botX = fromNode?.x ?? 460;
  let botY = fromNode?.y ?? 210;

  if (fromNode && toNode && !sameRepo && lo !== hi) {
    // Ease-in-out cubic along the curved arc
    const eased = frac < 0.5 ? 4 * frac * frac * frac : 1 - Math.pow(-2 * frac + 2, 3) / 2;
    const ctrl = computeArcControlPoint(fromNode.x, fromNode.y, toNode.x, toNode.y);
    const pt = evalQuadraticBezier(fromNode.x, fromNode.y, ctrl.cx, ctrl.cy, toNode.x, toNode.y, eased);
    botX = pt.x;
    botY = pt.y;
  } else if (fromNode && sameRepo && lo !== hi) {
    // Smooth small orbit around the station while performing consecutive tasks in the same repo
    const orbitAngle = frac * Math.PI * 2 - Math.PI / 2;
    const orbitR = fromNode.baseRadius + 10;
    botX = fromNode.x + Math.cos(orbitAngle) * orbitR;
    botY = fromNode.y + Math.sin(orbitAngle) * orbitR;
  }

  const activeEvent = frac > 0.72 ? next : curr;

  return {
    eventIndex: countUpTo,
    currentEvent: activeEvent,
    nextEvent: lo !== hi ? next : null,
    botX,
    botY,
    isInTransit,
    transitProgress: isInTransit ? frac : 0,
    pulseProgress: frac,
    activeRepoFullName: activeEvent.repoFullName,
    completedRepoCounts,
    runningTotals,
  };
}

export function getPresetWindowMs(preset: Exclude<BotRangePreset, 'custom'>, now = Date.now()): {
  fromMs: number;
  toMs: number;
} {
  const durations: Record<Exclude<BotRangePreset, 'custom'>, number> = {
    '6h': 6 * HOUR_MS,
    '24h': 24 * HOUR_MS,
    '3d': 3 * DAY_MS,
    '7d': 7 * DAY_MS,
    '14d': 14 * DAY_MS,
    '30d': 30 * DAY_MS,
    '90d': 90 * DAY_MS,
    '6m': 180 * DAY_MS,
  };
  return {
    fromMs: now - durations[preset],
    toMs: now,
  };
}

export function toDateTimeLocalValue(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromDateTimeLocalValue(value: string): number | null {
  if (!value) return null;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

export function formatDurationSpanish(ms: number): string {
  const safeMs = Math.max(60_000, ms);
  const totalMinutes = Math.round(safeMs / 60_000);
  const totalHours = Math.floor(totalMinutes / 60);
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  const remMins = totalMinutes % 60;

  if (days >= 1) {
    if (remHours === 0) return `${days} ${days === 1 ? tr('día') : tr('días')}`;
    return `${days}d ${remHours}h`;
  }
  if (totalHours >= 1) {
    if (remMins === 0) return `${totalHours} ${totalHours === 1 ? tr('hora') : tr('horas')}`;
    return `${totalHours}h ${remMins}m`;
  }
  return `${totalMinutes} min`;
}

export function formatEventDateTime(ms: number): string {
  return new Date(ms).toLocaleString(locale, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Generates a realistic offline demo dataset modeling `autocraft-bot[bot]` operating across
 * the `storytold` family (`photocraft`, `wordcraft`, `figcraft`, `craft-libs`, `autocraft`, `canvas-engine`)
 * over ANY custom `[fromMs, toMs]` time range chosen by the user.
 */
export function buildDemoBotMonitorReport(
  fromMs: number,
  toMs: number,
  scope = 'storytold',
  botHandle = 'autocraft-bot[bot]',
  selectedRepos?: string[]
): BotMonitorReport {
  const safeFrom = Math.min(fromMs, toMs - 30 * 60_000);
  const safeTo = Math.max(toMs, safeFrom + 30 * 60_000);
  const spanMs = safeTo - safeFrom;
  const orgName = scope && !scope.includes('/') ? scope : 'storytold';
  const normalizedSelected = normalizeSelectedRepos(selectedRepos);

  interface DemoTemplateEvent {
    frac: number; // position in [0.03 .. 0.98]
    repo: string;
    kind: BotActionKind;
    number: number;
    title: string;
    state: 'OPEN' | 'CLOSED' | 'MERGED';
    isDraft?: boolean;
    additions?: number;
    deletions?: number;
    changedFiles?: number;
    labels: Array<{ name: string; color?: string }>;
    linkedIssueNum?: number;
    linkedIssueTitle?: string;
    detail?: string;
  }

  const script: DemoTemplateEvent[] = [
    {
      frac: 0.03,
      repo: 'photocraft',
      kind: 'triage_comment',
      number: 1842,
      title: 'Crash al exportar capas WebGPU > 8K en Wayland',
      state: 'OPEN',
      labels: [{ name: 'triage', color: 'a855f7' }, { name: 'gpu', color: '06b6d4' }],
      detail: 'AutoCraft clasificó severidad P1 y vinculó 2 reportes duplicados',
    },
    {
      frac: 0.07,
      repo: 'photocraft',
      kind: 'pr_created',
      number: 1849,
      title: 'fix(gpu): chunked tile flush for >8K WebGPU texture export',
      state: 'MERGED',
      additions: 248,
      deletions: 64,
      changedFiles: 7,
      labels: [{ name: 'autocraft', color: '6366f1' }, { name: 'bug', color: 'f43f5e' }],
      linkedIssueNum: 1842,
      linkedIssueTitle: 'Crash al exportar capas WebGPU > 8K en Wayland',
    },
    {
      frac: 0.11,
      repo: 'photocraft',
      kind: 'pr_merged',
      number: 1849,
      title: 'fix(gpu): chunked tile flush for >8K WebGPU texture export',
      state: 'MERGED',
      additions: 248,
      deletions: 64,
      changedFiles: 7,
      labels: [{ name: 'autocraft', color: '6366f1' }, { name: 'bug', color: 'f43f5e' }],
      linkedIssueNum: 1842,
      linkedIssueTitle: 'Crash al exportar capas WebGPU > 8K en Wayland',
    },
    {
      frac: 0.12,
      repo: 'photocraft',
      kind: 'issue_solved',
      number: 1842,
      title: 'Crash al exportar capas WebGPU > 8K en Wayland',
      state: 'CLOSED',
      labels: [{ name: 'gpu', color: '06b6d4' }],
      detail: 'Solucionado automáticamente al mergear PR #1849',
    },
    {
      frac: 0.17,
      repo: 'craft-libs',
      kind: 'pr_created',
      number: 412,
      title: 'feat(color): unify ICC sRGB/Display-P3 conversion across Craft crates',
      state: 'MERGED',
      additions: 412,
      deletions: 118,
      changedFiles: 11,
      labels: [{ name: 'autocraft', color: '6366f1' }, { name: 'integration-batch', color: '10b981' }],
      linkedIssueNum: 398,
      linkedIssueTitle: 'Desfase de perfil Display-P3 entre Photocraft y Designcraft',
    },
    {
      frac: 0.22,
      repo: 'craft-libs',
      kind: 'pr_merged',
      number: 412,
      title: 'feat(color): unify ICC sRGB/Display-P3 conversion across Craft crates',
      state: 'MERGED',
      additions: 412,
      deletions: 118,
      changedFiles: 11,
      labels: [{ name: 'autocraft', color: '6366f1' }, { name: 'integration-batch', color: '10b981' }],
      linkedIssueNum: 398,
      linkedIssueTitle: 'Desfase de perfil Display-P3 entre Photocraft y Designcraft',
    },
    {
      frac: 0.23,
      repo: 'craft-libs',
      kind: 'issue_solved',
      number: 398,
      title: 'Desfase de perfil Display-P3 entre Photocraft y Designcraft',
      state: 'CLOSED',
      labels: [{ name: 'color', color: 'f59e0b' }],
      detail: 'Solucionado automáticamente al mergear PR #412',
    },
    {
      frac: 0.28,
      repo: 'wordcraft',
      kind: 'triage_comment',
      number: 924,
      title: 'Salto de cursor en tablas Markdown anidadas al pegar desde clipboard',
      state: 'CLOSED',
      labels: [{ name: 'duplicate', color: '94a3b8' }, { name: 'triage', color: 'a855f7' }],
      detail: 'Detectado duplicado semántico de #901 (similitud 0.94)',
    },
    {
      frac: 0.30,
      repo: 'wordcraft',
      kind: 'issue_solved',
      number: 924,
      title: 'Salto de cursor en tablas Markdown anidadas al pegar desde clipboard',
      state: 'CLOSED',
      labels: [{ name: 'duplicate', color: '94a3b8' }],
      detail: 'Cerrado por AutoCraft tras confirmar duplicado de #901',
    },
    {
      frac: 0.35,
      repo: 'wordcraft',
      kind: 'pr_created',
      number: 931,
      title: 'fix(editor): preserve selection offset when pasting nested Markdown tables',
      state: 'MERGED',
      additions: 164,
      deletions: 42,
      changedFiles: 5,
      labels: [{ name: 'autocraft', color: '6366f1' }, { name: 'editor', color: '38bdf8' }],
      linkedIssueNum: 901,
      linkedIssueTitle: 'Cursor pierde foco al pegar tablas anidadas',
    },
    {
      frac: 0.40,
      repo: 'wordcraft',
      kind: 'pr_merged',
      number: 931,
      title: 'fix(editor): preserve selection offset when pasting nested Markdown tables',
      state: 'MERGED',
      additions: 164,
      deletions: 42,
      changedFiles: 5,
      labels: [{ name: 'autocraft', color: '6366f1' }],
      linkedIssueNum: 901,
      linkedIssueTitle: 'Cursor pierde foco al pegar tablas anidadas',
    },
    {
      frac: 0.41,
      repo: 'wordcraft',
      kind: 'issue_solved',
      number: 901,
      title: 'Cursor pierde foco al pegar tablas anidadas',
      state: 'CLOSED',
      labels: [{ name: 'editor', color: '38bdf8' }],
      detail: 'Solucionado automáticamente al mergear PR #931',
    },
    {
      frac: 0.46,
      repo: 'designcraft',
      kind: 'pr_created',
      number: 615,
      title: 'fix(vector): prevent Bezier handle snap jitter at zoom > 800%',
      state: 'MERGED',
      additions: 132,
      deletions: 29,
      changedFiles: 4,
      labels: [{ name: 'autocraft', color: '6366f1' }, { name: 'vector', color: 'ec4899' }],
      linkedIssueNum: 589,
      linkedIssueTitle: 'Vibración de manejadores Bézier con zoom alto',
    },
    {
      frac: 0.50,
      repo: 'designcraft',
      kind: 'pr_merged',
      number: 615,
      title: 'fix(vector): prevent Bezier handle snap jitter at zoom > 800%',
      state: 'MERGED',
      additions: 132,
      deletions: 29,
      changedFiles: 4,
      labels: [{ name: 'autocraft', color: '6366f1' }],
      linkedIssueNum: 589,
      linkedIssueTitle: 'Vibración de manejadores Bézier con zoom alto',
    },
    {
      frac: 0.51,
      repo: 'designcraft',
      kind: 'issue_solved',
      number: 589,
      title: 'Vibración de manejadores Bézier con zoom alto',
      state: 'CLOSED',
      labels: [{ name: 'vector', color: 'ec4899' }],
      detail: 'Solucionado automáticamente al mergear PR #615',
    },
    {
      frac: 0.57,
      repo: 'autocraft',
      kind: 'issue_created',
      number: 274,
      title: 'Tracking: lote de integración semanal craft-libs v0.19 en 4 repos',
      state: 'OPEN',
      labels: [{ name: 'tracking', color: 'f59e0b' }, { name: 'autocraft', color: '6366f1' }],
      detail: 'Issue de seguimiento creado por AutoCraft para coordinar actualizaciones',
    },
    {
      frac: 0.61,
      repo: 'autocraft',
      kind: 'pr_created',
      number: 276,
      title: 'chore(harness): tighten duplicate embedding cosine threshold to 0.91',
      state: 'MERGED',
      additions: 88,
      deletions: 31,
      changedFiles: 3,
      labels: [{ name: 'autocraft', color: '6366f1' }, { name: 'triage', color: 'a855f7' }],
      linkedIssueNum: 268,
      linkedIssueTitle: 'Falsos positivos en cierre automático de duplicados',
    },
    {
      frac: 0.65,
      repo: 'autocraft',
      kind: 'pr_merged',
      number: 276,
      title: 'chore(harness): tighten duplicate embedding cosine threshold to 0.91',
      state: 'MERGED',
      additions: 88,
      deletions: 31,
      changedFiles: 3,
      labels: [{ name: 'autocraft', color: '6366f1' }],
      linkedIssueNum: 268,
      linkedIssueTitle: 'Falsos positivos en cierre automático de duplicados',
    },
    {
      frac: 0.66,
      repo: 'autocraft',
      kind: 'issue_solved',
      number: 268,
      title: 'Falsos positivos en cierre automático de duplicados',
      state: 'CLOSED',
      labels: [{ name: 'triage', color: 'a855f7' }],
      detail: 'Solucionado automáticamente al mergear PR #276',
    },
    {
      frac: 0.72,
      repo: 'photocraft',
      kind: 'pr_created',
      number: 1861,
      title: 'perf(brushes): SIMD rasterizer batch for soft airbrush strokes',
      state: 'MERGED',
      additions: 390,
      deletions: 145,
      changedFiles: 9,
      labels: [{ name: 'autocraft', color: '6366f1' }, { name: 'perf', color: '10b981' }],
      linkedIssueNum: 1790,
      linkedIssueTitle: 'Caída de FPS con pincel suave de tamaño > 300px',
    },
    {
      frac: 0.76,
      repo: 'photocraft',
      kind: 'pr_merged',
      number: 1861,
      title: 'perf(brushes): SIMD rasterizer batch for soft airbrush strokes',
      state: 'MERGED',
      additions: 390,
      deletions: 145,
      changedFiles: 9,
      labels: [{ name: 'autocraft', color: '6366f1' }],
      linkedIssueNum: 1790,
      linkedIssueTitle: 'Caída de FPS con pincel suave de tamaño > 300px',
    },
    {
      frac: 0.77,
      repo: 'photocraft',
      kind: 'issue_solved',
      number: 1790,
      title: 'Caída de FPS con pincel suave de tamaño > 300px',
      state: 'CLOSED',
      labels: [{ name: 'perf', color: '10b981' }],
      detail: 'Solucionado automáticamente al mergear PR #1861',
    },
    {
      frac: 0.81,
      repo: 'filmcraft',
      kind: 'pr_created',
      number: 319,
      title: 'fix(timeline): release stale GPU framebuffers when scrubbing 4K ProRes clips',
      state: 'MERGED',
      additions: 114,
      deletions: 27,
      changedFiles: 3,
      labels: [{ name: 'autocraft', color: '6366f1' }, { name: 'memory', color: 'f97316' }],
      linkedIssueNum: 311,
      linkedIssueTitle: 'Fuga de VRAM tras hacer scrub repetido en clips 4K',
    },
    {
      frac: 0.84,
      repo: 'filmcraft',
      kind: 'pr_merged',
      number: 319,
      title: 'fix(timeline): release stale GPU framebuffers when scrubbing 4K ProRes clips',
      state: 'MERGED',
      additions: 114,
      deletions: 27,
      changedFiles: 3,
      labels: [{ name: 'autocraft', color: '6366f1' }],
      linkedIssueNum: 311,
      linkedIssueTitle: 'Fuga de VRAM tras hacer scrub repetido en clips 4K',
    },
    {
      frac: 0.85,
      repo: 'filmcraft',
      kind: 'issue_solved',
      number: 311,
      title: 'Fuga de VRAM tras hacer scrub repetido en clips 4K',
      state: 'CLOSED',
      labels: [{ name: 'memory', color: 'f97316' }],
      detail: 'Solucionado automáticamente al mergear PR #319',
    },
    {
      frac: 0.88,
      repo: 'vectorcraft',
      kind: 'pr_created',
      number: 404,
      title: 'fix(paths): preserve miter join limits on boolean union of closed paths',
      state: 'MERGED',
      additions: 142,
      deletions: 38,
      changedFiles: 4,
      labels: [{ name: 'autocraft', color: '6366f1' }, { name: 'geometry', color: '06b6d4' }],
      linkedIssueNum: 389,
      linkedIssueTitle: 'Unión booleana de trazados rompe esquinas en ángulo agudo',
    },
    {
      frac: 0.895,
      repo: 'vectorcraft',
      kind: 'pr_merged',
      number: 404,
      title: 'fix(paths): preserve miter join limits on boolean union of closed paths',
      state: 'MERGED',
      additions: 142,
      deletions: 38,
      changedFiles: 4,
      labels: [{ name: 'autocraft', color: '6366f1' }],
      linkedIssueNum: 389,
      linkedIssueTitle: 'Unión booleana de trazados rompe esquinas en ángulo agudo',
    },
    {
      frac: 0.91,
      repo: 'designcraft',
      kind: 'pr_created',
      number: 628,
      title: 'feat(export): SVG gradient transform matrix preservation for nested symbols',
      state: 'OPEN',
      isDraft: false,
      additions: 276,
      deletions: 54,
      changedFiles: 6,
      labels: [{ name: 'autocraft', color: '6366f1' }, { name: 'needs-review', color: 'f59e0b' }],
      linkedIssueNum: 619,
      linkedIssueTitle: 'Gradientes rotados pierden transformación al exportar a SVG',
    },
    {
      frac: 0.95,
      repo: 'photocraft',
      kind: 'triage_comment',
      number: 1874,
      title: 'Soporte de importación RAW (.CR3 / .NEF) con demosaicing GPU',
      state: 'OPEN',
      labels: [{ name: 'needs-decision', color: 'f59e0b' }, { name: 'triage', color: 'a855f7' }],
      detail: 'AutoCraft propuso tarjeta de acción y solicitó decisión de mantenedor',
    },
    {
      frac: 0.98,
      repo: 'photocraft',
      kind: 'pr_created',
      number: 1877,
      title: 'wip(layers): batch integration of craft-libs v0.19 ICC pipeline & PSD alpha fixes',
      state: 'OPEN',
      isDraft: true,
      additions: 518,
      deletions: 192,
      changedFiles: 14,
      labels: [{ name: 'autocraft', color: '6366f1' }, { name: 'integration-batch', color: '10b981' }],
      linkedIssueNum: 1868,
      linkedIssueTitle: 'Canal alfa invertido al importar PSD 16-bit',
    },
  ];

  // Respect explicit manual repo selection (or single-repo scope filter)
  const selectedShortSet =
    normalizedSelected.length > 0
      ? new Set(normalizedSelected.map((r) => (r.split('/')[1] ?? r).toLowerCase()))
      : null;
  const repoScopeFilter = scope.includes('/') ? scope.split('/')[1]?.toLowerCase() : null;

  const finalScript = selectedShortSet
    ? script.filter((s) => selectedShortSet.has(s.repo.toLowerCase()))
    : repoScopeFilter
      ? (() => {
          const matched = script.filter((s) => s.repo.toLowerCase() === repoScopeFilter);
          return matched.length > 0 ? matched : script;
        })()
      : script;

  const events: BotActivityEvent[] = finalScript.map((item, idx) => {
    const repoFullName = `${orgName}/${item.repo}`;
    const timestamp = Math.round(safeFrom + item.frac * spanMs);
    const isPr = item.kind === 'pr_created' || item.kind === 'pr_merged';
    const pathSegment = isPr ? 'pull' : 'issues';
    const linkedIssues: BotLinkedIssue[] | undefined = item.linkedIssueNum
      ? [
          {
            number: item.linkedIssueNum,
            title: item.linkedIssueTitle ?? `Issue #${item.linkedIssueNum}`,
            url: `https://github.com/${repoFullName}/issues/${item.linkedIssueNum}`,
            repoFullName,
            state: item.state === 'MERGED' ? 'CLOSED' : 'OPEN',
          },
        ]
      : undefined;

    return {
      id: `demo-${item.kind}-${repoFullName}-${item.number}-${idx}`,
      kind: item.kind,
      timestamp,
      repoFullName,
      repoShortName: item.repo,
      repoUrl: `https://github.com/${repoFullName}`,
      number: item.number,
      title: item.title,
      url: `https://github.com/${repoFullName}/${pathSegment}/${item.number}`,
      state: item.state,
      isDraft: item.isDraft,
      additions: item.additions,
      deletions: item.deletions,
      changedFiles: item.changedFiles,
      labels: item.labels,
      linkedIssues,
      detail: item.detail,
    };
  });

  events.sort((a, b) => a.timestamp - b.timestamp);

  const activeOpenPrs: BotActiveWorkItem[] = events
    .filter((ev) => ev.kind === 'pr_created' && ev.state === 'OPEN')
    .reverse()
    .map((ev) => ({
      repoFullName: ev.repoFullName,
      repoShortName: ev.repoShortName,
      number: ev.number,
      title: ev.title,
      url: ev.url,
      isDraft: Boolean(ev.isDraft),
      createdAt: new Date(ev.timestamp).toISOString(),
      updatedAt: new Date(Math.min(safeTo, ev.timestamp + 15 * 60_000)).toISOString(),
      additions: ev.additions,
      deletions: ev.deletions,
      changedFiles: ev.changedFiles,
      labels: ev.labels,
      linkedIssues: ev.linkedIssues ?? [],
    }));

  const { hops } = computeBotTransitions(events);
  const reposVisited = new Set(events.map((e) => e.repoFullName.toLowerCase())).size;
  const prsCreatedEvs = events.filter((e) => e.kind === 'pr_created');

  return {
    botHandle,
    resolvedQueryAuthor: `app/${botHandle.replace(/\[bot\]$/i, '')}`,
    scope: scope || orgName,
    selectedRepos: normalizedSelected.length > 0 ? normalizedSelected : undefined,
    fromMs: safeFrom,
    toMs: safeTo,
    fetchedAt: Date.now(),
    source: 'demo',
    graphqlCost: 0,
    isDemo: true,
    truncated: false,
    totals: {
      prsCreated: prsCreatedEvs.length,
      prsMerged: events.filter((e) => e.kind === 'pr_merged').length,
      prsOpenInRange: prsCreatedEvs.filter((e) => e.state === 'OPEN').length,
      issuesSolved: events.filter((e) => e.kind === 'issue_solved').length,
      issuesCreated: events.filter((e) => e.kind === 'issue_created').length,
      triageActions: events.filter((e) => e.kind === 'triage_comment').length,
      reposVisited,
      repoSwitches: hops.length,
      additions: prsCreatedEvs.reduce((acc, e) => acc + (e.additions ?? 0), 0),
      deletions: prsCreatedEvs.reduce((acc, e) => acc + (e.deletions ?? 0), 0),
    },
    events,
    activeOpenPrs,
  };
}
