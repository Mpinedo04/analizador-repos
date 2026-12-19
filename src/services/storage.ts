import type {
  AggregatedHistoryBundle,
  AtlasLineCountResult,
  BotBacklogSanitationReport,
  BotMonitorReport,
  CachedGitTree,
  DeveloperRangeKey,
  MotionRangeKey,
  PortfolioAttentionTimeline,
  PortfolioDevelopersBundle,
  PortfolioMotionBundle,
  PrBacklog,
  PrDayDetail,
  RepoActivityMetrics,
  RepoHistoryBundle,
  RepoMetadata,
  SanitationSubsetBuckets,
  TimeRangeKey,
  Watchlist,
} from '../types/github';

const TOKEN_KEY = 'repopulse_github_token';
const CACHE_PREFIX = 'repopulse_repo_cache_v1:';
const HISTORY_CACHE_PREFIX = 'repopulse_history_cache_v3:';
const PR_CACHE_PREFIX = 'repopulse_pr_backlog_v1:';
const GQL_HISTORY_CACHE_PREFIX = 'repopulse_gql_history_v1:';
const ATTENTION_TIMELINE_CACHE_PREFIX = 'repopulse_attention_timeline_v1:';
const MOTION_CACHE_PREFIX = 'repopulse_motion_v1:';
const DEV_RANGE_CACHE_PREFIX = 'repopulse_devs_v1:';
const BOT_MONITOR_CACHE_PREFIX = 'repopulse_bot_v2:';
const SANITATION_CACHE_PREFIX = 'repopulse_sanitation_v1:';
const SANITATION_SUBSET_CACHE_PREFIX = 'repopulse_sanitation_sub_v1:';
const TREE_CACHE_PREFIX = 'repopulse_tree_v2:';
const LOC_SHA_CACHE_KEY = 'repopulse_loc_sha_v1';
const WATCHLISTS_KEY = 'repopulse_watchlists_v1';
const RECENT_REPOS_KEY = 'repopulse_recent_repos_v1';

const MAX_LOC_SHA_ENTRIES = 6000;
const MAX_LOCALSTORAGE_TREE_ENTRIES = 12000;
const MAX_MEM_GIT_TREES = 6;

const ALL_CACHE_PREFIXES = [
  CACHE_PREFIX,
  HISTORY_CACHE_PREFIX,
  'repopulse_history_cache_v2:',
  PR_CACHE_PREFIX,
  GQL_HISTORY_CACHE_PREFIX,
  ATTENTION_TIMELINE_CACHE_PREFIX,
  MOTION_CACHE_PREFIX,
  DEV_RANGE_CACHE_PREFIX,
  BOT_MONITOR_CACHE_PREFIX,
  SANITATION_CACHE_PREFIX,
  SANITATION_SUBSET_CACHE_PREFIX,
  TREE_CACHE_PREFIX,
  'repopulse_tree_v1:',
];

export const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes

export interface CachedRepoEntry {
  fullName: string;
  cachedAt: number;
  metadata: RepoMetadata;
  metrics: RepoActivityMetrics;
}

const DEFAULT_WATCHLISTS: Watchlist[] = [
  {
    id: 'preset-craft',
    name: 'Ecosistema Craft',
    repos: ['storytold/photocraft', 'storytold/craft-anything'],
    createdAt: 1730000000000,
  },
  {
    id: 'preset-emuladores',
    name: 'Proyectos destacados',
    repos: ['storytold/photocraft', 'storytold/craft-anything', 'boykopovar/AnyPS5'],
    createdAt: 1730000001000,
  },
];

export function getStoredToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}

export function setStoredToken(token: string): void {
  try {
    const trimmed = token.trim();
    if (getStoredToken() !== trimmed) {
      cachedAtlasPage.clear();
      cachedActivity.clear();
      memGitTreeCache.clear();
    }
    if (!trimmed) {
      localStorage.removeItem(TOKEN_KEY);
    } else {
      localStorage.setItem(TOKEN_KEY, trimmed);
    }
  } catch {
    // Ignore storage failures
  }
}

export function getCachedRepo(fullName: string): CachedRepoEntry | null {
  try {
    const key = `${CACHE_PREFIX}${fullName.toLowerCase()}`;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedRepoEntry;
    if (!parsed || typeof parsed.cachedAt !== 'number') {
      localStorage.removeItem(key);
      return null;
    }
    if (Date.now() - parsed.cachedAt > CACHE_TTL_MS) {
      localStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function safeSetCacheItem(key: string, payload: unknown): void {
  const serialized = JSON.stringify(payload);
  try {
    localStorage.setItem(key, serialized);
  } catch {
    // First remove expired entries across ALL prefixes, then evict oldest entries if still full
    pruneExpiredCache(6);
    try {
      localStorage.setItem(key, serialized);
    } catch {
      // Ignore if storage quota still cannot accommodate item
    }
  }
}

export function setCachedRepo(entry: CachedRepoEntry): void {
  safeSetCacheItem(`${CACHE_PREFIX}${entry.fullName.toLowerCase()}`, entry);
}

export function clearRepoCache(fullName?: string): void {
  try {
    if (fullName) {
      localStorage.removeItem(`${CACHE_PREFIX}${fullName.toLowerCase()}`);
      return;
    }
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX)) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    // Ignore
  }
}

export function pruneExpiredCache(evictOldestCount = 0): void {
  try {
    const now = Date.now();
    const keysToRemove: string[] = [];
    const liveEntries: Array<{ key: string; ts: number }> = [];

    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (!k || !ALL_CACHE_PREFIXES.some((p) => k.startsWith(p))) continue;
      try {
        const parsed = JSON.parse(localStorage.getItem(k) ?? '{}') as {
          cachedAt?: number;
          fetchedAt?: number;
        };
        const ts =
          typeof parsed.cachedAt === 'number'
            ? parsed.cachedAt
            : typeof parsed.fetchedAt === 'number'
              ? parsed.fetchedAt
              : 0;
        if (!ts || now - ts > CACHE_TTL_MS) {
          keysToRemove.push(k);
        } else {
          liveEntries.push({ key: k, ts });
        }
      } catch {
        keysToRemove.push(k);
      }
    }

    keysToRemove.forEach((k) => localStorage.removeItem(k));

    if (evictOldestCount > 0 && liveEntries.length > 0) {
      liveEntries.sort((a, b) => a.ts - b.ts);
      const count = Math.min(liveEntries.length, Math.max(evictOldestCount, Math.ceil(liveEntries.length * 0.25)));
      for (let i = 0; i < count; i += 1) {
        localStorage.removeItem(liveEntries[i].key);
      }
    }
  } catch {
    // Ignore
  }
}

function clearPrefixedCache(prefix: string, matchSubstring?: string): void {
  try {
    const needle = matchSubstring?.toLowerCase();
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(prefix)) continue;
      if (!needle || k.toLowerCase().includes(needle)) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    // Ignore
  }
}

export function clearMotionCache(fullName?: string): void {
  clearPrefixedCache(MOTION_CACHE_PREFIX, fullName);
}

export function clearDevelopersCache(fullName?: string): void {
  clearPrefixedCache(DEV_RANGE_CACHE_PREFIX, fullName);
}

export function clearAttentionTimelineCache(fullName?: string): void {
  clearPrefixedCache(ATTENTION_TIMELINE_CACHE_PREFIX, fullName);
}

/**
 * Invalidates REST-degraded or token-sensitive caches when the user saves or removes a GitHub PAT
 * so upgraded GraphQL capabilities take effect immediately instead of serving stale 15-min caches.
 */
export function clearDegradedCachesOnTokenChange(): void {
  clearPrefixedCache(PR_CACHE_PREFIX);
  clearPrefixedCache(HISTORY_CACHE_PREFIX);
  clearPrefixedCache(DEV_RANGE_CACHE_PREFIX, ':rest:');
  clearBotReportCache();
}

export function getCachedAttentionTimeline(
  signature: string,
  weeks: number
): PortfolioAttentionTimeline | null {
  try {
    const key = `${ATTENTION_TIMELINE_CACHE_PREFIX}${weeks}:${signature}`;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PortfolioAttentionTimeline;
    if (!parsed || typeof parsed.fetchedAt !== 'number' || !Array.isArray(parsed.points)) {
      localStorage.removeItem(key);
      return null;
    }
    if (Date.now() - parsed.fetchedAt > CACHE_TTL_MS) {
      localStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function setCachedAttentionTimeline(
  signature: string,
  weeks: number,
  timeline: PortfolioAttentionTimeline
): void {
  safeSetCacheItem(`${ATTENTION_TIMELINE_CACHE_PREFIX}${weeks}:${signature}`, {
    ...timeline,
    fetchedAt: timeline.fetchedAt ?? Date.now(),
  });
}

export function getWatchlists(): Watchlist[] {
  try {
    const raw = localStorage.getItem(WATCHLISTS_KEY);
    if (!raw) return DEFAULT_WATCHLISTS;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_WATCHLISTS;
    return parsed as Watchlist[];
  } catch {
    return DEFAULT_WATCHLISTS;
  }
}

export function saveWatchlists(watchlists: Watchlist[]): void {
  try {
    localStorage.setItem(WATCHLISTS_KEY, JSON.stringify(watchlists));
  } catch {
    // Ignore
  }
}

export function getCachedHistory(fullName: string): RepoHistoryBundle | null {
  try {
    const key = `${HISTORY_CACHE_PREFIX}${fullName.toLowerCase()}`;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RepoHistoryBundle;
    if (!parsed || typeof parsed.fetchedAt !== 'number') {
      localStorage.removeItem(key);
      return null;
    }
    if (Date.now() - parsed.fetchedAt > CACHE_TTL_MS) {
      localStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function setCachedHistory(bundle: RepoHistoryBundle): void {
  safeSetCacheItem(`${HISTORY_CACHE_PREFIX}${bundle.fullName.toLowerCase()}`, bundle);
}

export function clearHistoryCache(fullName?: string): void {
  clearPrefixedCache(PR_CACHE_PREFIX, fullName ? `:${fullName}:` : undefined);
  try {
    const prefixes = [HISTORY_CACHE_PREFIX, GQL_HISTORY_CACHE_PREFIX];
    if (fullName) {
      const lower = fullName.toLowerCase();
      localStorage.removeItem(`${HISTORY_CACHE_PREFIX}${lower}`);
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i);
        if (k && k.startsWith(`${GQL_HISTORY_CACHE_PREFIX}${lower}:`)) {
          keysToRemove.push(k);
        }
      }
      keysToRemove.forEach((k) => localStorage.removeItem(k));
      return;
    }
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && prefixes.some((p) => k.startsWith(p))) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    // Ignore
  }
}

export function getCachedPrData<T extends PrBacklog | PrDayDetail>(key: string): T | null {
  try {
    const raw = localStorage.getItem(PR_CACHE_PREFIX + key);
    if (!raw) return null;
    const data = JSON.parse(raw) as T;
    return Date.now() - data.fetchedAt < CACHE_TTL_MS ? data : null;
  } catch {
    return null;
  }
}

export function setCachedPrData(key: string, data: PrBacklog | PrDayDetail): void {
  safeSetCacheItem(PR_CACHE_PREFIX + key, data);
}

export function getCachedAggregatedHistory(
  fullName: string,
  range: TimeRangeKey
): AggregatedHistoryBundle | null {
  try {
    const key = `${GQL_HISTORY_CACHE_PREFIX}${fullName.toLowerCase()}:${range}`;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AggregatedHistoryBundle;
    if (!parsed || typeof parsed.fetchedAt !== 'number' || !Array.isArray(parsed.buckets)) {
      localStorage.removeItem(key);
      return null;
    }
    if (Date.now() - parsed.fetchedAt > CACHE_TTL_MS) {
      localStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function setCachedAggregatedHistory(bundle: AggregatedHistoryBundle): void {
  safeSetCacheItem(`${GQL_HISTORY_CACHE_PREFIX}${bundle.fullName.toLowerCase()}:${bundle.range}`, bundle);
}

export function getCachedMotionBundle(
  signature: string,
  range: MotionRangeKey
): PortfolioMotionBundle | null {
  try {
    const key = `${MOTION_CACHE_PREFIX}${range}:${signature}`;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PortfolioMotionBundle;
    if (!parsed || typeof parsed.fetchedAt !== 'number' || !Array.isArray(parsed.trajectories)) {
      localStorage.removeItem(key);
      return null;
    }
    if (Date.now() - parsed.fetchedAt > CACHE_TTL_MS) {
      localStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function setCachedMotionBundle(
  signature: string,
  bundle: PortfolioMotionBundle
): void {
  safeSetCacheItem(`${MOTION_CACHE_PREFIX}${bundle.range}:${signature}`, bundle);
}

export function getCachedDevelopersBundle(
  signature: string,
  range: DeveloperRangeKey
): PortfolioDevelopersBundle | null {
  try {
    const key = `${DEV_RANGE_CACHE_PREFIX}${range}:${signature}`;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PortfolioDevelopersBundle;
    if (!parsed || typeof parsed.fetchedAt !== 'number' || !Array.isArray(parsed.repos)) {
      localStorage.removeItem(key);
      return null;
    }
    if (Date.now() - parsed.fetchedAt > CACHE_TTL_MS) {
      localStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function setCachedDevelopersBundle(
  signature: string,
  bundle: PortfolioDevelopersBundle
): void {
  safeSetCacheItem(`${DEV_RANGE_CACHE_PREFIX}${bundle.range}:${signature}`, bundle);
}

export function getCachedBotReport(cacheKey: string): BotMonitorReport | null {
  try {
    const key = `${BOT_MONITOR_CACHE_PREFIX}${cacheKey}`;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BotMonitorReport;
    if (!parsed || typeof parsed.fetchedAt !== 'number' || !Array.isArray(parsed.events)) {
      localStorage.removeItem(key);
      return null;
    }
    if (Date.now() - parsed.fetchedAt > CACHE_TTL_MS) {
      localStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function setCachedBotReport(cacheKey: string, report: BotMonitorReport): void {
  safeSetCacheItem(`${BOT_MONITOR_CACHE_PREFIX}${cacheKey}`, report);
}

export function clearBotReportCache(): void {
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (
        k &&
        (k.startsWith(BOT_MONITOR_CACHE_PREFIX) ||
          k.startsWith(SANITATION_CACHE_PREFIX) ||
          k.startsWith(SANITATION_SUBSET_CACHE_PREFIX))
      ) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    // Ignore
  }
}

export function getCachedSanitationReport(
  cacheKey: string
): BotBacklogSanitationReport | null {
  try {
    const key = `${SANITATION_CACHE_PREFIX}${cacheKey}`;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BotBacklogSanitationReport;
    if (!parsed || typeof parsed.fetchedAt !== 'number' || !Array.isArray(parsed.buckets)) {
      localStorage.removeItem(key);
      return null;
    }
    if (Date.now() - parsed.fetchedAt > CACHE_TTL_MS) {
      localStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function setCachedSanitationReport(
  cacheKey: string,
  report: BotBacklogSanitationReport
): void {
  safeSetCacheItem(`${SANITATION_CACHE_PREFIX}${cacheKey}`, report);
}

export function getCachedSanitationSubset(
  cacheKey: string
): SanitationSubsetBuckets | null {
  try {
    const key = `${SANITATION_SUBSET_CACHE_PREFIX}${cacheKey}`;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SanitationSubsetBuckets;
    if (!parsed || typeof parsed.fetchedAt !== 'number' || !Array.isArray(parsed.buckets)) {
      localStorage.removeItem(key);
      return null;
    }
    if (Date.now() - parsed.fetchedAt > CACHE_TTL_MS) {
      localStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function setCachedSanitationSubset(
  cacheKey: string,
  subset: SanitationSubsetBuckets
): void {
  safeSetCacheItem(`${SANITATION_SUBSET_CACHE_PREFIX}${cacheKey}`, subset);
}

export function getRecentRepos(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_REPOS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string').slice(0, 6) : [];
  } catch {
    return [];
  }
}

export function addRecentRepo(fullName: string): string[] {
  const existing = getRecentRepos().filter(
    (item) => item.toLowerCase() !== fullName.toLowerCase()
  );
  const next = [fullName, ...existing].slice(0, 6);
  try {
    localStorage.setItem(RECENT_REPOS_KEY, JSON.stringify(next));
  } catch {
    // Ignore
  }
  return next;
}

// ============================================================================
// Git Tree Cache (15-min TTL) & Immutable Blob SHA Line-Count Cache
// ============================================================================

const memGitTreeCache = new Map<string, CachedGitTree>();

function setMemGitTree(key: string, tree: CachedGitTree): void {
  memGitTreeCache.delete(key);
  memGitTreeCache.set(key, tree);
  while (memGitTreeCache.size > MAX_MEM_GIT_TREES) {
    const oldestKey = memGitTreeCache.keys().next().value;
    if (oldestKey === undefined) break;
    memGitTreeCache.delete(oldestKey);
  }
}

function buildTreeExclusionSuffix(excludedDirs?: readonly string[]): string {
  if (!excludedDirs || excludedDirs.length === 0) return '';
  const clean = Array.from(
    new Set(
      excludedDirs
        .map((d) =>
          d
            .trim()
            .replace(/\\/g, '/')
            .replace(/^\.\/+/, '')
            .replace(/^\/+|\/+$/g, '')
            .toLowerCase()
        )
        .filter(Boolean)
    )
  ).sort();
  return clean.length > 0 ? `|excl:${clean.join(',')}` : '';
}

export function getCachedGitTree(
  fullName: string,
  ref?: string,
  excludedDirs?: readonly string[]
): CachedGitTree | null {
  const exclSuffix = buildTreeExclusionSuffix(excludedDirs);
  const suffix = ref
    ? `${fullName.toLowerCase()}@${ref}${exclSuffix}`
    : `${fullName.toLowerCase()}@default${exclSuffix}`;
  const key = `${TREE_CACHE_PREFIX}${suffix}`;

  const memHit = memGitTreeCache.get(key);
  if (memHit) {
    if (Date.now() - memHit.fetchedAt <= CACHE_TTL_MS) {
      return memHit;
    }
    memGitTreeCache.delete(key);
  }

  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedGitTree;
    if (!parsed || typeof parsed.fetchedAt !== 'number' || !Array.isArray(parsed.entries)) {
      localStorage.removeItem(key);
      return null;
    }
    if (Date.now() - parsed.fetchedAt > CACHE_TTL_MS) {
      localStorage.removeItem(key);
      return null;
    }
    setMemGitTree(key, parsed);
    return parsed;
  } catch {
    return null;
  }
}

export function setCachedGitTree(tree: CachedGitTree, asDefault = true): void {
  const exclSuffix = buildTreeExclusionSuffix(tree.excludedDirs);
  const refKey = `${TREE_CACHE_PREFIX}${tree.fullName.toLowerCase()}@${tree.ref}${exclSuffix}`;
  const defaultKey = `${TREE_CACHE_PREFIX}${tree.fullName.toLowerCase()}@default${exclSuffix}`;

  // Always cache in memory for fast tab-session reuse (supports 100k+ entry repos safely)
  setMemGitTree(refKey, tree);
  if (asDefault) {
    setMemGitTree(defaultKey, tree);
  }

  // Only persist compact trees to localStorage so giant repos never trigger QuotaExceededError evictions
  if (tree.entries.length <= MAX_LOCALSTORAGE_TREE_ENTRIES) {
    safeSetCacheItem(refKey, tree);
    if (asDefault) {
      safeSetCacheItem(defaultKey, tree);
    }
  }
}

type RawLocShaMap = Record<string, [number, number] | 0>;

let memLocShaCache: RawLocShaMap | null = null;
let memLocShaCount = 0;
let locPersistTimer: ReturnType<typeof setTimeout> | null = null;
let locPersistDirty = false;
let locUnloadHooked = false;
const LOC_PERSIST_DEBOUNCE_MS = 2500;

function readLocShaMap(): RawLocShaMap {
  if (memLocShaCache) return memLocShaCache;
  try {
    const raw = localStorage.getItem(LOC_SHA_CACHE_KEY);
    if (!raw) {
      memLocShaCache = {};
      memLocShaCount = 0;
      return memLocShaCache;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      memLocShaCache = parsed as RawLocShaMap;
      memLocShaCount = Object.keys(memLocShaCache).length;
      return memLocShaCache;
    }
  } catch {
    // Ignore corrupt cache
  }
  memLocShaCache = {};
  memLocShaCount = 0;
  return memLocShaCache;
}

function persistLocShaMap(map: RawLocShaMap): void {
  if (memLocShaCount > MAX_LOC_SHA_ENTRIES) {
    const keys = Object.keys(map);
    const excess = keys.length - MAX_LOC_SHA_ENTRIES;
    for (let i = 0; i < excess; i += 1) {
      delete map[keys[i]];
    }
    memLocShaCount = Math.max(0, keys.length - excess);
  }
  locPersistDirty = false;
  try {
    localStorage.setItem(LOC_SHA_CACHE_KEY, JSON.stringify(map));
  } catch {
    pruneExpiredCache(8);
    try {
      localStorage.setItem(LOC_SHA_CACHE_KEY, JSON.stringify(map));
    } catch {
      // Keep in-memory cache working even if storage is full
    }
  }
}

export function flushLocShaCache(): void {
  if (locPersistTimer) {
    clearTimeout(locPersistTimer);
    locPersistTimer = null;
  }
  if (!locPersistDirty || !memLocShaCache) return;
  persistLocShaMap(memLocShaCache);
}

function scheduleLocPersist(): void {
  locPersistDirty = true;
  if (!locUnloadHooked && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    locUnloadHooked = true;
    window.addEventListener('pagehide', flushLocShaCache);
    window.addEventListener('beforeunload', flushLocShaCache);
  }
  if (locPersistTimer) return;
  locPersistTimer = setTimeout(() => {
    locPersistTimer = null;
    if (locPersistDirty && memLocShaCache) {
      persistLocShaMap(memLocShaCache);
    }
  }, LOC_PERSIST_DEBOUNCE_MS);
}

/**
 * Returns cached exact line count for an immutable Git blob SHA:
 * - `{ lines, nonBlank }` for counted text blobs
 * - `null` for confirmed binary blobs
 * - `undefined` when not yet cached
 */
export function getCachedBlobLines(sha: string): AtlasLineCountResult | undefined {
  const map = readLocShaMap();
  const val = map[sha];
  if (val === undefined) return undefined;
  if (val === 0) return null;
  if (Array.isArray(val) && val.length >= 2) {
    return { lines: val[0], nonBlank: val[1] };
  }
  return undefined;
}

export function setCachedBlobLinesBatch(
  entries: Array<{ sha: string; result: AtlasLineCountResult }>
): void {
  if (entries.length === 0) return;
  const map = readLocShaMap();
  for (const { sha, result } of entries) {
    if (!(sha in map)) memLocShaCount += 1;
    map[sha] = result ? [result.lines, result.nonBlank] : 0;
  }
  scheduleLocPersist();
}

export function getLocCacheCount(): number {
  readLocShaMap();
  return memLocShaCount;
}

export function clearLocCache(): number {
  const map = readLocShaMap();
  const count = memLocShaCount || Object.keys(map).length;
  if (locPersistTimer) {
    clearTimeout(locPersistTimer);
    locPersistTimer = null;
  }
  locPersistDirty = false;
  memLocShaCache = {};
  memLocShaCount = 0;
  try {
    localStorage.removeItem(LOC_SHA_CACHE_KEY);
  } catch {
    // Ignore
  }
  return count;
}

// Historical trees can be much larger than localStorage. Keep compact results in
// memory for this tab, bounded by total entries and the normal 15-minute TTL.
function createPageCache() {
  const pages = new Map<string, { at: number; weight: number; value: unknown }>();
  let totalWeight = 0;
  let cacheIdentity = '';

  async function cachedPage<T>(
    key: string, fetchPage: () => Promise<T>, weight: (value: T) => number
  ): Promise<T> {
    const identity = getStoredToken();
    if (identity !== cacheIdentity) {
      pages.clear();
      totalWeight = 0;
      cacheIdentity = identity;
    }
    const hit = pages.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value as T;
    const value = await fetchPage();
    const size = Math.max(1, weight(value));
    if (size > 250_000 || identity !== cacheIdentity) return value;
    totalWeight -= pages.get(key)?.weight ?? 0;
    pages.delete(key);
    pages.set(key, { value, at: Date.now(), weight: size });
    totalWeight += size;
    while (totalWeight > 250_000 || pages.size > 1200) {
      const [oldKey, old] = pages.entries().next().value!;
      totalWeight -= old.weight;
      pages.delete(oldKey);
    }
    return value;
  }
  return Object.assign(cachedPage, { clear() {
    cacheIdentity = '';
    pages.clear();
    totalWeight = 0;
  } });
}

export const cachedAtlasPage = createPageCache();
export const cachedActivity = createPageCache();
