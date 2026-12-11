import type {
  AggregatedHistoryBundle,
  BotBacklogSanitationReport,
  BotMonitorReport,
  DeveloperRangeKey,
  MotionRangeKey,
  PortfolioDevelopersBundle,
  PortfolioMotionBundle,
  RepoActivityMetrics,
  RepoHistoryBundle,
  RepoMetadata,
  SanitationSubsetBuckets,
  TimeRangeKey,
  Watchlist,
} from '../types/github';

const TOKEN_KEY = 'repopulse_github_token';
const CACHE_PREFIX = 'repopulse_repo_cache_v1:';
const HISTORY_CACHE_PREFIX = 'repopulse_history_cache_v2:';
const GQL_HISTORY_CACHE_PREFIX = 'repopulse_gql_history_v1:';
const MOTION_CACHE_PREFIX = 'repopulse_motion_v1:';
const DEV_RANGE_CACHE_PREFIX = 'repopulse_devs_v1:';
const BOT_MONITOR_CACHE_PREFIX = 'repopulse_bot_v2:';
const SANITATION_CACHE_PREFIX = 'repopulse_sanitation_v1:';
const SANITATION_SUBSET_CACHE_PREFIX = 'repopulse_sanitation_sub_v1:';
const WATCHLISTS_KEY = 'repopulse_watchlists_v1';
const RECENT_REPOS_KEY = 'repopulse_recent_repos_v1';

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

export function setCachedRepo(entry: CachedRepoEntry): void {
  try {
    const key = `${CACHE_PREFIX}${entry.fullName.toLowerCase()}`;
    localStorage.setItem(key, JSON.stringify(entry));
  } catch {
    // Evict expired cache entries if quota exceeded, then retry once
    pruneExpiredCache();
    try {
      const key = `${CACHE_PREFIX}${entry.fullName.toLowerCase()}`;
      localStorage.setItem(key, JSON.stringify(entry));
    } catch {
      // Ignore if still full
    }
  }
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

export function pruneExpiredCache(): void {
  try {
    const now = Date.now();
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX)) {
        try {
          const parsed = JSON.parse(localStorage.getItem(k) ?? '{}') as Partial<CachedRepoEntry>;
          if (!parsed.cachedAt || now - parsed.cachedAt > CACHE_TTL_MS) {
            keysToRemove.push(k);
          }
        } catch {
          keysToRemove.push(k);
        }
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    // Ignore
  }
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
  try {
    const key = `${HISTORY_CACHE_PREFIX}${bundle.fullName.toLowerCase()}`;
    localStorage.setItem(key, JSON.stringify(bundle));
  } catch {
    pruneExpiredCache();
    try {
      const key = `${HISTORY_CACHE_PREFIX}${bundle.fullName.toLowerCase()}`;
      localStorage.setItem(key, JSON.stringify(bundle));
    } catch {
      // Ignore if storage quota exceeded
    }
  }
}

export function clearHistoryCache(fullName?: string): void {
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
  try {
    const key = `${GQL_HISTORY_CACHE_PREFIX}${bundle.fullName.toLowerCase()}:${bundle.range}`;
    localStorage.setItem(key, JSON.stringify(bundle));
  } catch {
    pruneExpiredCache();
    try {
      const key = `${GQL_HISTORY_CACHE_PREFIX}${bundle.fullName.toLowerCase()}:${bundle.range}`;
      localStorage.setItem(key, JSON.stringify(bundle));
    } catch {
      // Ignore if quota full
    }
  }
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
  try {
    const key = `${MOTION_CACHE_PREFIX}${bundle.range}:${signature}`;
    localStorage.setItem(key, JSON.stringify(bundle));
  } catch {
    pruneExpiredCache();
    try {
      const key = `${MOTION_CACHE_PREFIX}${bundle.range}:${signature}`;
      localStorage.setItem(key, JSON.stringify(bundle));
    } catch {
      // Ignore
    }
  }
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
  try {
    const key = `${DEV_RANGE_CACHE_PREFIX}${bundle.range}:${signature}`;
    localStorage.setItem(key, JSON.stringify(bundle));
  } catch {
    pruneExpiredCache();
    try {
      const key = `${DEV_RANGE_CACHE_PREFIX}${bundle.range}:${signature}`;
      localStorage.setItem(key, JSON.stringify(bundle));
    } catch {
      // Ignore
    }
  }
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
  try {
    const key = `${BOT_MONITOR_CACHE_PREFIX}${cacheKey}`;
    localStorage.setItem(key, JSON.stringify(report));
  } catch {
    pruneExpiredCache();
    try {
      const key = `${BOT_MONITOR_CACHE_PREFIX}${cacheKey}`;
      localStorage.setItem(key, JSON.stringify(report));
    } catch {
      // Ignore
    }
  }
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
  try {
    const key = `${SANITATION_CACHE_PREFIX}${cacheKey}`;
    localStorage.setItem(key, JSON.stringify(report));
  } catch {
    pruneExpiredCache();
    try {
      const key = `${SANITATION_CACHE_PREFIX}${cacheKey}`;
      localStorage.setItem(key, JSON.stringify(report));
    } catch {
      // Ignore
    }
  }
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
  try {
    const key = `${SANITATION_SUBSET_CACHE_PREFIX}${cacheKey}`;
    localStorage.setItem(key, JSON.stringify(subset));
  } catch {
    pruneExpiredCache();
    try {
      const key = `${SANITATION_SUBSET_CACHE_PREFIX}${cacheKey}`;
      localStorage.setItem(key, JSON.stringify(subset));
    } catch {
      // Ignore
    }
  }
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
