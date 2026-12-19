import { actorKind, commitAccount, type ActorKind } from '../utils/attribution';
import { tr, locale } from '../i18n';
import type {
  AggregatedHistoryBucket,
  AggregatedHistoryBundle,
  AttentionTimelinePoint,
  BotActiveWorkItem,
  BotActivityEvent,
  BotActivityLabel,
  BotBacklogSanitationReport,
  BotExactRepoSummary,
  BotExactTimeBucket,
  BotExactTimeline,
  BotLinkedIssue,
  BotMonitorReport,
  BusFactorMetrics,
  CachedGitTree,
  ContributorShare,
  DeveloperRangeKey,
  GitHubProfile,
  GitTreeApiEntry,
  MotionFramePoint,
  MotionRangeKey,
  PortfolioAttentionTimeline,
  PortfolioDevelopersBundle,
  PortfolioMotionBundle,
  PrBacklog,
  PrDay,
  PrDayDetail,
  PrFacts,
  ProfileRepoItem,
  RateLimitState,
  RepoActivityMetrics,
  RepoAnalysis,
  RepoContributorWindowData,
  RepoHistoryBundle,
  RepoIssueEvent,
  RepoMetadata,
  RepoMotionTrajectory,
  RepoRelease,
  SanitationRepoEntry,
  SanitationSubsetBuckets,
  SanitationTimeBucket,
  TimeRangeKey,
} from '../types/github';
import {
  buildBotBucketGrid,
  buildExplicitReposQualifier,
  computeBotRepoSummaries,
  computeBotTransitions,
  extractLinkedIssueNumbersFromBody,
  normalizeSelectedRepos,
  parseBotHandle,
  parseScopeInput,
} from '../utils/botMonitor';
import {
  DEFAULT_BATCH_PATTERN,
  buildBatchExclusionQualifier,
  buildBatchInclusionQualifier,
  buildSanitationBucketGrid,
  resolveSanitationSplitIndex,
} from '../utils/botSanitation';
import { isPathExcluded, normalizeExcludedDirsList } from '../utils/codeAtlas';
import { calculateHealthScore } from '../utils/healthScore';
import { buildTimelineFromAggregatedBuckets } from '../utils/historyBuilder';
import { analyzeClosures, batchReferences, prWindows } from '../utils/prBacklog';
import {
  getCachedAggregatedHistory,
  getCachedAttentionTimeline,
  getCachedBotReport,
  getCachedDevelopersBundle,
  getCachedGitTree,
  getCachedHistory,
  getCachedMotionBundle,
  getCachedPrData,
  getCachedRepo,
  getCachedSanitationReport,
  getCachedSanitationSubset,
  getStoredToken,
  setCachedAggregatedHistory,
  setCachedAttentionTimeline,
  setCachedBotReport,
  setCachedDevelopersBundle,
  setCachedGitTree,
  setCachedHistory,
  setCachedMotionBundle,
  setCachedPrData,
  setCachedRepo,
  setCachedSanitationReport,
  setCachedSanitationSubset,
} from './storage';

const API_BASE = 'https://api.github.com';

function toGitHubISOTimestamp(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export class GitHubApiError extends Error {
  status: number;
  type: 'rate_limit' | 'not_found' | 'network' | 'unknown';
  resetAt: number | null;
  bucket?: 'core' | 'search';

  constructor(
    message: string,
    status: number,
    type: 'rate_limit' | 'not_found' | 'network' | 'unknown',
    resetAt: number | null = null,
    bucket?: 'core' | 'search'
  ) {
    super(message);
    this.name = 'GitHubApiError';
    this.status = status;
    this.type = type;
    this.resetAt = resetAt;
    this.bucket = bucket;
  }
}

type RateLimitListener = (state: RateLimitState) => void;

const rateLimitListeners = new Set<RateLimitListener>();

let currentRateLimit: RateLimitState = {
  core: { limit: 60, remaining: 60, resetAt: null },
  search: { limit: 10, remaining: 10, resetAt: null },
  hasToken: Boolean(getStoredToken()),
};

export function getRateLimitState(): RateLimitState {
  return currentRateLimit;
}

export function subscribeRateLimit(listener: RateLimitListener): () => void {
  rateLimitListeners.add(listener);
  listener(currentRateLimit);
  return () => {
    rateLimitListeners.delete(listener);
  };
}

function emitRateLimit(next: RateLimitState): void {
  currentRateLimit = next;
  rateLimitListeners.forEach((fn) => fn(next));
}

function updateBucketFromHeaders(bucket: 'core' | 'search', headers: Headers): void {
  const limitRaw = headers.get('x-ratelimit-limit');
  const remainingRaw = headers.get('x-ratelimit-remaining');
  const resetRaw = headers.get('x-ratelimit-reset');

  if (!limitRaw && !remainingRaw) return;

  const prev = currentRateLimit[bucket];
  const limit = limitRaw ? Number(limitRaw) : prev.limit;
  const remaining = remainingRaw ? Number(remainingRaw) : prev.remaining;
  const resetAt = resetRaw ? Number(resetRaw) * 1000 : prev.resetAt;

  emitRateLimit({
    ...currentRateLimit,
    hasToken: Boolean(getStoredToken()),
    [bucket]: {
      limit: Number.isFinite(limit) ? limit : prev.limit,
      remaining: Number.isFinite(remaining) ? remaining : prev.remaining,
      resetAt: Number.isFinite(resetAt ?? NaN) ? resetAt : prev.resetAt,
    },
  });
}

function buildHeaders(): HeadersInit {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

/**
 * Throttled queue for GitHub `/search/issues` calls.
 * Without a token, GitHub allows 10 search requests/minute — executing serially with a small delay
 * avoids secondary abuse limits and surfaces rate-limit exhaustion cleanly.
 */
class SearchRequestQueue {
  private chain: Promise<void> = Promise.resolve();
  private lastCallAt = 0;

  enqueue<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const result = this.chain.then(async () => {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      const hasToken = Boolean(getStoredToken());
      const minSpacingMs = hasToken ? 220 : 650;
      const elapsed = Date.now() - this.lastCallAt;
      if (elapsed < minSpacingMs) {
        await delay(minSpacingMs - elapsed, signal);
      }

      this.lastCallAt = Date.now();
      return task();
    });

    // Keep queue alive even when an individual request fails
    this.chain = result.then(
      () => undefined,
      () => undefined
    );

    return result;
  }
}

const searchQueue = new SearchRequestQueue();

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function githubFetch<T>(
  path: string,
  bucket: 'core' | 'search',
  signal?: AbortSignal,
  onHeaders?: (headers: Headers) => void
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      headers: buildHeaders(),
      signal,
    });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      throw err;
    }
    throw new GitHubApiError(
      tr('No se pudo conectar con la API de GitHub. Revisa tu conexión o prueba el modo demostración.'),
      0,
      'network'
    );
  }

  updateBucketFromHeaders(bucket, response.headers);

  if (response.status === 403 || response.status === 429) {
    const resetHeader = response.headers.get('x-ratelimit-reset');
    const resetAt = resetHeader ? Number(resetHeader) * 1000 : null;
    const isSearch = bucket === 'search';
    const hasToken = Boolean(getStoredToken());

    let detail = isSearch
      ? hasToken
        ? tr('Se alcanzó el límite de la API de búsqueda de GitHub (30 req/min).')
        : tr('Se alcanzó el límite de búsquedas sin token (10 req/min). Añade un GitHub Token o carga los datos de demostración.')
      : hasToken
        ? tr('Se alcanzó el límite de peticiones de GitHub API.')
        : tr('Se alcanzó el límite gratuito de 60 req/h de GitHub API. Añade un GitHub Token (hasta 5.000 req/h) o usa los datos de demostración.');

    try {
      const body = (await response.json()) as { message?: string };
      if (body?.message && /secondary rate limit/i.test(body.message)) {
        detail =
          tr('GitHub activó un límite temporal por ráfaga (secondary rate limit). Espera unos segundos, añade un token o usa el modo demostración.');
      }
    } catch {
      // Ignore JSON parse error
    }

    throw new GitHubApiError(detail, response.status, 'rate_limit', resetAt, bucket);
  }

  if (response.status === 401) {
    throw new GitHubApiError(
      tr('Tu GitHub Token no es válido o ha caducado (HTTP 401). Ábrelo en «GitHub Token» para corregirlo o eliminarlo.'),
      401,
      'unknown'
    );
  }

  if (response.status === 404) {
    throw new GitHubApiError(
      tr('No se encontró el repositorio u organización en GitHub (comprueba que sea público y esté bien escrito).'),
      404,
      'not_found'
    );
  }

  if (!response.ok) {
    let apiDetail = '';
    try {
      const body = (await response.json()) as {
        message?: string;
        errors?: Array<{ message?: string }>;
      };
      const firstErr = body?.errors?.[0]?.message;
      apiDetail = firstErr || body?.message || '';
    } catch {
      // Ignore JSON parse errors
    }

    if (response.status === 422) {
      const hasToken = Boolean(getStoredToken());
      const hint = hasToken
        ? tr('Si usas un Fine-Grained Token (github_pat_...), asegúrate de elegir «Public Repositories (read-only)» o usa un Classic Token sin marcar ningún permiso.')
        : tr('Comprueba que el repositorio sea público y tenga issues/PRs accesibles.');
      throw new GitHubApiError(
        tr('GitHub rechazó la consulta (HTTP 422){0}. {1}', apiDetail ? `: ${apiDetail}` : '', hint),
        422,
        'unknown'
      );
    }

    throw new GitHubApiError(
      tr('Error de GitHub API (HTTP {0}){1}.', response.status, apiDetail ? `: ${apiDetail}` : ''),
      response.status,
      'unknown'
    );
  }

  onHeaders?.(response.headers);
  return (await response.json()) as T;
}

/**
 * Fetches current rate limits without consuming API quota.
 */
export async function syncRateLimit(): Promise<RateLimitState> {
  const hasToken = Boolean(getStoredToken());
  try {
    const response = await fetch(`${API_BASE}/rate_limit`, {
      headers: buildHeaders(),
    });
    if (!response.ok) {
      emitRateLimit({
        ...currentRateLimit,
        hasToken,
      });
      return currentRateLimit;
    }
    const data = (await response.json()) as {
      resources?: {
        core?: { limit: number; remaining: number; reset: number };
        search?: { limit: number; remaining: number; reset: number };
      };
    };

    const core = data.resources?.core;
    const search = data.resources?.search;

    const next: RateLimitState = {
      hasToken,
      core: core
        ? { limit: core.limit, remaining: core.remaining, resetAt: core.reset * 1000 }
        : currentRateLimit.core,
      search: search
        ? { limit: search.limit, remaining: search.remaining, resetAt: search.reset * 1000 }
        : currentRateLimit.search,
    };
    emitRateLimit(next);
    return next;
  } catch {
    emitRateLimit({
      ...currentRateLimit,
      hasToken,
    });
    return currentRateLimit;
  }
}

interface GitHubRepoResponse {
  full_name: string;
  name: string;
  private?: boolean;
  description: string | null;
  html_url: string;
  stargazers_count: number;
  forks_count: number;
  language: string | null;
  pushed_at: string;
  updated_at: string;
  created_at: string;
  archived: boolean;
  fork?: boolean;
  default_branch: string;
  owner: {
    login: string;
    avatar_url: string;
  };
  license?: {
    spdx_id?: string | null;
    name?: string | null;
  } | null;
}

interface GitHubUserResponse {
  login: string;
  name: string | null;
  avatar_url: string;
  bio: string | null;
  html_url: string;
  type: 'User' | 'Organization';
  public_repos: number;
  followers: number;
}

interface GitHubReleaseResponse {
  tag_name: string;
  name: string | null;
  published_at: string;
  html_url: string;
}

interface GitHubCommitItem {
  author?: {
    login?: string;
    avatar_url?: string;
  } | null;
  commit?: {
    author?: {
      name?: string;
      email?: string;
    } | null;
  } | null;
}

interface GitHubContributorItem {
  login: string;
  avatar_url?: string;
  contributions: number;
}

interface GitHubSearchIssuesResponse {
  total_count: number;
  incomplete_results?: boolean;
}

async function fetchLatestRelease(
  owner: string,
  repo: string,
  signal?: AbortSignal
): Promise<RepoRelease | null> {
  try {
    const res = await githubFetch<GitHubReleaseResponse>(
      `/repos/${owner}/${repo}/releases/latest`,
      'core',
      signal
    );
    return {
      tagName: res.tag_name,
      name: res.name,
      publishedAt: res.published_at,
      htmlUrl: res.html_url,
    };
  } catch (err) {
    if (err instanceof GitHubApiError && err.status === 404) {
      return null;
    }
    // Non-fatal: release info is nice-to-have
    return null;
  }
}

async function fetchBusFactor(
  owner: string,
  repo: string,
  signal?: AbortSignal
): Promise<BusFactorMetrics> {
  try {
    const commits = await githubFetch<GitHubCommitItem[]>(
      `/repos/${owner}/${repo}/commits?per_page=50`,
      'core',
      signal
    );

    if (Array.isArray(commits) && commits.length > 0) {
      const counts = new Map<string, { login: string; commits: number; avatarUrl?: string }>();

      for (const item of commits) {
        const login =
          item.author?.login ?? item.commit?.author?.name ?? tr('desconocido');
        const key = login.toLowerCase();
        const prev = counts.get(key);
        counts.set(key, {
          login: prev?.login ?? login,
          commits: (prev?.commits ?? 0) + 1,
          avatarUrl: prev?.avatarUrl ?? item.author?.avatar_url,
        });
      }

      const sorted = Array.from(counts.values())
        .map((info): ContributorShare => ({
          login: info.login,
          avatarUrl: info.avatarUrl,
          commits: info.commits,
          percentage: Math.round((info.commits / commits.length) * 1000) / 10,
        }))
        .sort((a, b) => b.commits - a.commits);

      const top1Pct = sorted[0]?.percentage ?? 0;
      const top2Pct =
        Math.round(((sorted[0]?.percentage ?? 0) + (sorted[1]?.percentage ?? 0)) * 10) / 10;
      const top3Pct =
        Math.round(
          ((sorted[0]?.percentage ?? 0) +
            (sorted[1]?.percentage ?? 0) +
            (sorted[2]?.percentage ?? 0)) *
            10
        ) / 10;

      return {
        top1Pct,
        top2Pct: Math.min(100, top2Pct),
        top3Pct: Math.min(100, top3Pct),
        totalSampled: commits.length,
        uniqueAuthors: sorted.length,
        topContributors: sorted.slice(0, 5),
        source: 'recent_commits',
      };
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    if (err instanceof GitHubApiError && err.type === 'rate_limit') throw err;
  }

  // Fallback to /contributors?per_page=10
  try {
    const contributors = await githubFetch<GitHubContributorItem[]>(
      `/repos/${owner}/${repo}/contributors?per_page=10`,
      'core',
      signal
    );

    if (Array.isArray(contributors) && contributors.length > 0) {
      const total = contributors.reduce((acc, c) => acc + c.contributions, 0);
      const sorted = contributors
        .map((c): ContributorShare => ({
          login: c.login,
          avatarUrl: c.avatar_url,
          commits: c.contributions,
          percentage: total > 0 ? Math.round((c.contributions / total) * 1000) / 10 : 0,
        }))
        .sort((a, b) => b.commits - a.commits);

      return {
        top1Pct: sorted[0]?.percentage ?? 0,
        top2Pct: Math.min(
          100,
          Math.round(((sorted[0]?.percentage ?? 0) + (sorted[1]?.percentage ?? 0)) * 10) / 10
        ),
        top3Pct: Math.min(
          100,
          Math.round(
            ((sorted[0]?.percentage ?? 0) +
              (sorted[1]?.percentage ?? 0) +
              (sorted[2]?.percentage ?? 0)) *
              10
          ) / 10
        ),
        totalSampled: total,
        uniqueAuthors: sorted.length,
        topContributors: sorted.slice(0, 5),
        source: 'contributors',
      };
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
  }

  return {
    top1Pct: 0,
    top2Pct: 0,
    top3Pct: 0,
    totalSampled: 0,
    uniqueAuthors: 0,
    topContributors: [],
    source: 'recent_commits',
  };
}

async function searchIssuesCount(query: string, signal?: AbortSignal, onPartial?: () => void): Promise<number> {
  const encoded = encodeURIComponent(query);
  const run = async () => {
    const data = await githubFetch<GitHubSearchIssuesResponse>(
      `/search/issues?q=${encoded}&per_page=1`,
      'search',
      signal
    );
    if (data.incomplete_results || !Number.isFinite(data.total_count)) onPartial?.();
    return data.total_count ?? 0;
  };

  return searchQueue.enqueue(run, signal);
}

export interface AnalyzeRepoOptions {
  forceRefresh?: boolean;
  includeMergedPrs?: boolean;
  signal?: AbortSignal;
  onProgress?: (partial: RepoAnalysis) => void;
}

/**
 * Analyzes a GitHub repository progressively:
 * 1. Checks 15-minute localStorage cache (unless forceRefresh is true).
 * 2. Loads base metadata (/repos/{owner}/{repo}) and emits immediately for skeleton-free header rendering.
 * 3. Loads latest release, Bus Factor (/commits?per_page=50), and separated /search/issues metrics.
 * 4. Computes health score (0-100) and persists to cache.
 */
export async function analyzeRepository(
  owner: string,
  repo: string,
  options: AnalyzeRepoOptions = {}
): Promise<RepoAnalysis> {
  const requestedName = `${owner}/${repo}`;
  const { forceRefresh = false, includeMergedPrs = true, signal, onProgress } = options;

  if (!forceRefresh) {
    const cached = getCachedRepo(requestedName);
    if (cached) {
      let effectiveMetrics = cached.metrics;
      const effectiveCachedAt = cached.cachedAt;

      // Backfill mergedPrs30d if this repo was cached without merged PR count (e.g. Comparator scan without token)
      if (includeMergedPrs && cached.metrics.mergedPrs30d === null) {
        try {
          const backfillCutoff = toGitHubISOTimestamp(Date.now() - 30 * 24 * 60 * 60 * 1000);
          const mergedCount = await searchIssuesCount(
            `repo:${cached.fullName} is:pr is:merged merged:>=${backfillCutoff}`,
            signal
          );
          effectiveMetrics = { ...cached.metrics, mergedPrs30d: mergedCount };
          setCachedRepo({
            fullName: cached.fullName,
            cachedAt: effectiveCachedAt,
            metadata: cached.metadata,
            metrics: effectiveMetrics,
          });
        } catch (err) {
          if ((err as Error)?.name === 'AbortError') throw err;
          // Non-fatal: keep cached metrics cleanly
        }
      }

      const health = calculateHealthScore({
        stars: cached.metadata.stars,
        openPrs: effectiveMetrics.openPrs,
        openIssues: effectiveMetrics.openIssues,
        created30d: effectiveMetrics.created30d,
        closed30d: effectiveMetrics.closed30d,
        staleOpen60d: effectiveMetrics.staleOpen60d,
      });

      const analysis: RepoAnalysis = {
        fullName: cached.fullName,
        loadingPhase: 'complete',
        fromCache: true,
        cachedAt: effectiveCachedAt,
        isDemo: false,
        metadata: cached.metadata,
        metrics: effectiveMetrics,
        health,
        error: null,
      };
      onProgress?.(analysis);
      return analysis;
    }
  }

  onProgress?.({
    fullName: requestedName,
    loadingPhase: 'metadata',
    fromCache: false,
    cachedAt: null,
    isDemo: false,
    metadata: null,
    metrics: null,
    health: null,
    error: null,
  });

  // Step 1: Repo metadata (never using open_issues_count as open issues!)
  const repoRes = await githubFetch<GitHubRepoResponse>(
    `/repos/${owner}/${repo}`,
    'core',
    signal
  );

  const canonicalFullName = repoRes.full_name;
  const canonicalOwner = repoRes.owner.login;
  const canonicalRepo = repoRes.name;

  const baseMetadata: RepoMetadata = {
    fullName: canonicalFullName,
    owner: canonicalOwner,
    name: canonicalRepo,
    description: repoRes.description,
    htmlUrl: repoRes.html_url,
    avatarUrl: repoRes.owner.avatar_url,
    stars: repoRes.stargazers_count,
    forks: repoRes.forks_count,
    language: repoRes.language,
    license:
      repoRes.license?.spdx_id && repoRes.license.spdx_id !== 'NOASSERTION'
        ? repoRes.license.spdx_id
        : repoRes.license?.name ?? null,
    pushedAt: repoRes.pushed_at,
    updatedAt: repoRes.updated_at,
    createdAt: repoRes.created_at,
    archived: Boolean(repoRes.archived),
    defaultBranch: repoRes.default_branch,
    latestRelease: null,
  };

  onProgress?.({
    fullName: canonicalFullName,
    loadingPhase: 'metrics',
    fromCache: false,
    cachedAt: null,
    isDemo: false,
    metadata: baseMetadata,
    metrics: null,
    health: null,
    error: null,
  });

  // Step 2: Release + Bus Factor in parallel with throttled Search API calls
  const queryNowMs = Date.now();
  const date30d = toGitHubISOTimestamp(queryNowMs - 30 * 24 * 60 * 60 * 1000);
  const date60d = toGitHubISOTimestamp(queryNowMs - 60 * 24 * 60 * 60 * 1000);
  const repoFilter = `repo:${canonicalFullName}`;

  const coreExtrasPromise = Promise.all([
    fetchLatestRelease(canonicalOwner, canonicalRepo, signal),
    fetchBusFactor(canonicalOwner, canonicalRepo, signal),
  ]);

  // Note: Search calls run sequentially through SearchRequestQueue when unauthenticated.
  // If GitHub Search returns HTTP 422 (e.g. Fine-Grained PAT scope restriction or repo not yet indexed),
  // fall back automatically to counting separated issues & PRs via Core API `/repos/{owner}/{repo}/issues`.
  let openIssues = 0;
  let openPrs = 0;
  let created30d = 0;
  let closed30d = 0;
  let staleOpen60d = 0;
  let mergedPrs30d: number | null = null;
  let partial = false;

  try {
    const count = (query: string) => searchIssuesCount(query, signal, () => { partial = true; });
    openIssues = await count(`${repoFilter} is:issue is:open`);
    openPrs = await count(`${repoFilter} is:pr is:open`);
    created30d = await count(`${repoFilter} created:>=${date30d}`);
    closed30d = await count(`${repoFilter} is:closed closed:>=${date30d}`);
    staleOpen60d = await count(`${repoFilter} is:open updated:<=${date60d}`);

    if (includeMergedPrs) {
      try {
        mergedPrs30d = await searchIssuesCount(
          `${repoFilter} is:pr is:merged merged:>=${date30d}`,
          signal
        );
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') throw err;
        mergedPrs30d = null;
      }
    }
  } catch (err) {
    if (err instanceof GitHubApiError && err.status === 422) {
      partial = true;
      // Reset counters so any partial counts fetched before 422 never double-count
      openIssues = 0;
      openPrs = 0;
      created30d = 0;
      closed30d = 0;
      staleOpen60d = 0;
      mergedPrs30d = null;

      const nowMs = Date.now();
      const cutoff30dMs = nowMs - 30 * 24 * 60 * 60 * 1000;
      const cutoff60dMs = nowMs - 60 * 24 * 60 * 60 * 1000;

      const openItems: GitHubIssueListItem[] = [];
      for (let page = 1; page <= 3; page += 1) {
        const batch = await githubFetch<GitHubIssueListItem[]>(
          `/repos/${canonicalOwner}/${canonicalRepo}/issues?state=open&per_page=100&page=${page}`,
          'core',
          signal
        );
        if (!Array.isArray(batch) || batch.length === 0) break;
        openItems.push(...batch);
        if (batch.length < 100) break;
      }

      const recentClosed: GitHubIssueListItem[] = [];
      for (let page = 1; page <= 2; page += 1) {
        const batch = await githubFetch<GitHubIssueListItem[]>(
          `/repos/${canonicalOwner}/${canonicalRepo}/issues?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`,
          'core',
          signal
        );
        if (!Array.isArray(batch) || batch.length === 0) break;
        recentClosed.push(...batch);
        if (batch.length < 100) break;
      }

      const byNum = new Map<number, GitHubIssueListItem>();
      openItems.forEach((it) => byNum.set(it.number, it));
      recentClosed.forEach((it) => byNum.set(it.number, it));

      for (const it of openItems) {
        if (it.pull_request) openPrs += 1;
        else openIssues += 1;
        const updatedMs = new Date(it.updated_at).getTime();
        if (Number.isFinite(updatedMs) && updatedMs <= cutoff60dMs) {
          staleOpen60d += 1;
        }
      }

      for (const it of byNum.values()) {
        const createdMs = new Date(it.created_at).getTime();
        if (Number.isFinite(createdMs) && createdMs >= cutoff30dMs) {
          created30d += 1;
        }
        if (it.closed_at) {
          const closedMs = new Date(it.closed_at).getTime();
          if (Number.isFinite(closedMs) && closedMs >= cutoff30dMs) {
            closed30d += 1;
          }
        }
      }
      mergedPrs30d = null;
    } else {
      throw err;
    }
  }

  const [latestRelease, busFactor] = await coreExtrasPromise;

  const fullMetadata: RepoMetadata = {
    ...baseMetadata,
    latestRelease,
  };

  const metrics: RepoActivityMetrics = {
    partial,
    openIssues,
    openPrs,
    created30d,
    closed30d,
    mergedPrs30d,
    staleOpen60d,
    busFactor,
  };

  const health = calculateHealthScore({
    stars: fullMetadata.stars,
    openPrs: metrics.openPrs,
    openIssues: metrics.openIssues,
    created30d: metrics.created30d,
    closed30d: metrics.closed30d,
    staleOpen60d: metrics.staleOpen60d,
  });

  const cachedAt = Date.now();
  setCachedRepo({
    fullName: canonicalFullName,
    cachedAt,
    metadata: fullMetadata,
    metrics,
  });

  const completeAnalysis: RepoAnalysis = {
    fullName: canonicalFullName,
    loadingPhase: 'complete',
    fromCache: false,
    cachedAt,
    isDemo: false,
    metadata: fullMetadata,
    metrics,
    health,
    error: null,
  };

  onProgress?.(completeAnalysis);
  return completeAnalysis;
}

export interface OrgRepoSummary {
  fullName: string;
  owner: string;
  name: string;
  stars: number;
  pushedAt: string;
  archived: boolean;
  language: string | null;
}

/**
 * Fetches the top 10-15 most recently active public repos for a GitHub organization
 * (automatically falling back to /users/{name}/repos if it is a personal account).
 */
export async function fetchOrgTopRepos(
  orgOrUser: string,
  limit = 12,
  signal?: AbortSignal
): Promise<OrgRepoSummary[]> {
  let rawRepos: GitHubRepoResponse[];
  try {
    rawRepos = await githubFetch<GitHubRepoResponse[]>(
      `/orgs/${encodeURIComponent(orgOrUser)}/repos?type=public&sort=pushed&direction=desc&per_page=${Math.min(limit + 3, 20)}`,
      'core',
      signal
    );
  } catch (err) {
    if (err instanceof GitHubApiError && err.status === 404) {
      rawRepos = await githubFetch<GitHubRepoResponse[]>(
        `/users/${encodeURIComponent(orgOrUser)}/repos?type=owner&sort=pushed&direction=desc&per_page=${Math.min(limit + 3, 20)}`,
        'core',
        signal
      );
    } else {
      throw err;
    }
  }

  return rawRepos
    .filter((r) => !r.archived)
    .slice(0, limit)
    .map((r) => ({
      fullName: r.full_name,
      owner: r.owner.login,
      name: r.name,
      stars: r.stargazers_count,
      pushedAt: r.pushed_at,
      archived: r.archived,
      language: r.language,
    }));
}

interface PrAccount {
  login: string;
  type?: string;
  __typename?: string;
}

function isBot(account?: PrAccount | null): boolean | null {
  if (!account) return null;
  const type = account.type ?? account.__typename;
  if (type === 'Bot' || /\[bot\]$/i.test(account.login)) return true;
  return type === 'User' ? false : null;
}

function prActor(account?: PrAccount | null): PrFacts['actor'] {
  return account?.login ? { login: account.login, bot: isBot(account) } : null;
}

interface GitHubIssueListItem {
  number: number;
  created_at: string;
  closed_at: string | null;
  updated_at: string;
  pull_request?: { merged_at?: string | null };
  title: string;
  user?: PrAccount | null;
  closed_by?: PrAccount | null;
}

/**
 * Fetches TWO balanced Core API streams (no Search API quota consumed):
 * 1) `state=all&sort=created&direction=desc` — unbiased creation history
 * 2) `state=closed&sort=updated&direction=desc` — unbiased recent closures
 *
 * Deduplicates by issue number and calculates `reliableSinceMs`: the earliest
 * timestamp where BOTH streams have complete coverage, preventing survivorship bias.
 */
export async function fetchRepoHistoryEvents(
  owner: string,
  repo: string,
  options: { forceRefresh?: boolean; pagesPerStream?: number; signal?: AbortSignal } = {}
): Promise<RepoHistoryBundle> {
  const fullName = `${owner}/${repo}`;
  const hasToken = Boolean(getStoredToken());
  const defaultPages = hasToken ? 4 : 2;
  const pagesPerStream = Math.min(6, Math.max(1, options.pagesPerStream ?? defaultPages));
  const { forceRefresh = false, signal } = options;

  if (!forceRefresh) {
    const cached = getCachedHistory(fullName);
    if (cached && (cached.pagesPerStream ?? 2) >= pagesPerStream) {
      return cached;
    }
  }

  const fetchStream = async (query: string) => {
    const collected: GitHubIssueListItem[] = [];
    let streamTruncated = false;

    for (let page = 1; page <= pagesPerStream; page += 1) {
      const items = await githubFetch<GitHubIssueListItem[]>(
        `/repos/${owner}/${repo}/issues?${query}&per_page=100&page=${page}`,
        'core',
        signal
      );

      if (!Array.isArray(items) || items.length === 0) break;
      collected.push(...items);

      if (items.length < 100) {
        break;
      }
      if (page === pagesPerStream) {
        streamTruncated = true;
      }
    }

    return { collected, streamTruncated };
  };

  // Run the two streams in parallel (both use Core API, 60/h or 5000/h)
  const [createdStream, closedStream] = await Promise.all([
    fetchStream('state=all&sort=created&direction=desc'),
    fetchStream('state=closed&sort=updated&direction=desc'),
  ]);

  const byNumber = new Map<number, RepoIssueEvent>();
  const addItems = (items: GitHubIssueListItem[]) => {
    for (const item of items) {
      const createdAt = new Date(item.created_at).getTime();
      const closedAt = item.closed_at ? new Date(item.closed_at).getTime() : null;
      const updatedAt = new Date(item.updated_at).getTime();
      if (!Number.isFinite(createdAt)) continue;

      byNumber.set(item.number, {
        number: item.number,
        isPr: Boolean(item.pull_request),
        pr: item.pull_request ? {
          title: item.title,
          merged: item.pull_request.merged_at === undefined ? null : Boolean(item.pull_request.merged_at),
          authorBot: isBot(item.user),
          actor: prActor(item.closed_by),
        } : undefined,
        createdAt,
        closedAt: closedAt && Number.isFinite(closedAt) ? closedAt : null,
        updatedAt: Number.isFinite(updatedAt) ? updatedAt : createdAt,
      });
    }
  };

  addItems(createdStream.collected);
  addItems(closedStream.collected);

  const oldestCreatedMs = createdStream.collected.reduce<number>(
    (min, item) => Math.min(min, new Date(item.created_at).getTime()),
    Infinity
  );

  // For closed stream sorted by updated desc, the safe complete lower bound for closed_at
  // is the oldest updated_at returned (since closed_at <= updated_at for every closed issue)
  const oldestClosedUpdatedMs = closedStream.collected.reduce<number>(
    (min, item) => Math.min(min, new Date(item.updated_at).getTime()),
    Infinity
  );

  const createdFloor =
    createdStream.streamTruncated && Number.isFinite(oldestCreatedMs)
      ? oldestCreatedMs
      : 0;
  const closedFloor =
    closedStream.streamTruncated && Number.isFinite(oldestClosedUpdatedMs)
      ? oldestClosedUpdatedMs
      : 0;

  const reliableSinceMs = Math.max(createdFloor, closedFloor);
  const truncated = createdStream.streamTruncated || closedStream.streamTruncated;
  const events = Array.from(byNumber.values());

  const bundle: RepoHistoryBundle = {
    fullName,
    fetchedAt: Date.now(),
    events,
    sampledCount: events.length,
    createdSampled: createdStream.collected.length,
    closedSampled: closedStream.collected.length,
    pagesPerStream,
    reliableSinceMs,
    truncated,
    isDemo: false,
  };

  setCachedHistory(bundle);
  return bundle;
}

function prQuery(fullName: string, excludeBatches: boolean) {
  return buildSearchString([
    `repo:${fullName} is:pr`,
    excludeBatches ? buildBatchExclusionQualifier(DEFAULT_BATCH_PATTERN) : '',
  ]);
}

export async function fetchPrBacklog(
  metadata: RepoMetadata, until: string, excludeBatches: boolean, signal?: AbortSignal
): Promise<PrBacklog> {
  const token = getStoredToken();
  if (!token) throw new GitHubApiError(tr('Se necesita un token de GitHub.'), 401, 'unknown');
  const key = `${metadata.fullName.toLowerCase()}:days:${until}:${excludeBatches}`;
  const cached = getCachedPrData<PrBacklog>(key);
  if (cached) return cached;

  const fetchedAt = Date.now();
  const windows = prWindows(until, fetchedAt, Date.parse(metadata.createdAt));
  if (!windows.length) throw new Error(tr('Elige una fecha desde la creación del repositorio hasta hoy.'));
  const base = prQuery(metadata.fullName, excludeBatches);
  // PRs still open now plus those that closed after the cutoff, excluding later creations.
  const cutoff = toGitHubISOTimestamp(windows[windows.length - 1].endMs);
  const queries: Record<string, string> = {
    open: `${base} is:open created:<=${cutoff}`,
    later: `${base} is:closed created:<=${cutoff} closed:>${cutoff}`,
  };
  windows.forEach((w, i) => {
    const span = toGitHubISORange(w.startMs, w.endMs);
    queries['in' + i] = `${base} created:${span}`;
    queries['out' + i] = `${base} is:closed closed:${span}`;
    queries['merged' + i] = `${base} is:merged closed:${span}`;
  });
  const { counts } = await runGraphQLSearchCounts(token, queries, signal, true);
  const days = windows.map((w, i) => {
    const closed = counts['out' + i];
    const merged = counts['merged' + i];
    if (merged > closed) throw new Error(tr('GitHub devolvió cifras incompatibles. Vuelve a intentarlo.'));
    return { ...w, created: counts['in' + i], closed, merged };
  });
  const result = { fetchedAt, openAtEnd: counts.open + counts.later, days };
  setCachedPrData(key, result);
  return result;
}

interface PrNode {
  number: number;
  title: string;
  createdAt: string;
  closedAt: string | null;
  mergedAt: string | null;
  author: PrAccount | null;
  mergedBy: PrAccount | null;
  timelineItems: { nodes: { actor: PrAccount | null; createdAt: string }[] };
  commits: { totalCount: number };
  files?: { nodes: { path: string }[] } | null;
}

const PR_CLOSURES_QUERY = `query($q: String!, $cursor: String) {
  search(type: ISSUE, query: $q, first: 100, after: $cursor) {
    issueCount
    pageInfo { hasNextPage endCursor }
    nodes { ... on PullRequest {
      number title createdAt closedAt mergedAt
      author { __typename login }
      mergedBy { __typename login }
      commits { totalCount }
      files(first: 5) { nodes { path } }
      timelineItems(last: 1, itemTypes: [CLOSED_EVENT]) {
        nodes { ... on ClosedEvent { createdAt actor { __typename login } } }
      }
    } }
  }
}`;

export async function fetchPrDayDetail(
  fullName: string, day: PrDay, excludeBatches: boolean, signal?: AbortSignal,
  onProgress?: (loaded: number) => void
): Promise<PrDayDetail> {
  const token = getStoredToken();
  if (!token) throw new GitHubApiError(tr('Se necesita un token de GitHub.'), 401, 'unknown');
  const span = toGitHubISORange(day.startMs, day.endMs);
  const key = `${fullName.toLowerCase()}:closures:${span}:${excludeBatches}`;
  const cached = getCachedPrData<PrDayDetail>(key);
  if (cached) return cached;
  const q = `${prQuery(fullName, excludeBatches)} is:closed closed:${span}`;
  const events = new Map<number, RepoIssueEvent>();
  let total = 0;
  let cursor: string | null = null;
  let more = false;
  // GitHub Search only exposes the first 1000 results. Never extrapolate missing closures.
  for (let page = 0; page < 10; page++) {
    const response = await fetch(`${API_BASE}/graphql`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: PR_CLOSURES_QUERY, variables: { q, cursor } }),
      signal,
    });
    if (!response.ok) {
      const limited = response.status === 403 || response.status === 429;
      throw new GitHubApiError(limited ? tr('Se alcanzó el límite de GitHub.') : tr('No se pudieron consultar los cierres en GitHub.'),
        response.status, limited ? 'rate_limit' : 'network');
    }
    const result: {
      errors?: unknown[];
      data?: { search: { issueCount: number; nodes: (PrNode | null)[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } };
    } = await response.json();
    const search = result.data?.search;
    if (result.errors?.length || !search) throw new Error(tr('GitHub no pudo completar el detalle de cierres.'));
    total = search.issueCount;
    for (const node of search.nodes) {
      if (!node?.closedAt) continue;
      const closedAt = Date.parse(node.closedAt);
      const createdAt = Date.parse(node.createdAt);
      if (!(closedAt >= day.startMs && closedAt <= day.endMs && createdAt <= closedAt)) continue;
      const close = node.timelineItems.nodes[0];
      // GitHub can record the ClosedEvent a few seconds after closedAt.
      const actor = node.mergedBy ?? (close && Math.abs(Date.parse(close.createdAt) - closedAt) <= 5000 ? close.actor : null);
      events.set(node.number, {
        number: node.number, createdAt, closedAt, updatedAt: closedAt, isPr: true,
        pr: {
          title: node.title, merged: Boolean(node.mergedAt), authorBot: isBot(node.author),
          actor: prActor(actor), commits: node.commits.totalCount,
          infra: node.files?.nodes.some(f => /^\.github\/(workflows\/|actions\/|CODEOWNERS$)/.test(f.path)),
        },
      });
    }
    onProgress?.(events.size);
    more = search.pageInfo.hasNextPage;
    cursor = search.pageInfo.endCursor;
    if (!more || !cursor) break;
  }
  const truncated = more || total !== events.size || total !== day.closed;
  const detail = { fetchedAt: Date.now(), events: [...events.values()], total, truncated };
  // Only inspect the largest integration PR inside the peak, never one call per closure.
  const batch = analyzeClosures(detail.events).peak?.batch;
  if (batch?.number && batch.pr) {
    try {
      const item = await githubFetch<{ body?: string | null }>(
        `/repos/${fullName}/issues/${batch.number}`, 'core', signal
      );
      batch.pr.batchRefs = batchReferences(item.body ?? '', fullName);
    } catch (error) {
      if (signal?.aborted) throw error;
      // The measured burst is still useful if GitHub withholds the description.
    }
  }
  if (!truncated) setCachedPrData(key, detail);
  return detail;
}

function buildBucketWindows(
  range: TimeRangeKey,
  repoCreatedAtISO: string,
  now: number
): Array<{ startMs: number; endMs: number }> {
  const HOUR_MS = 60 * 60 * 1000;
  const DAY_MS = 24 * HOUR_MS;
  const createdMs = Number.isFinite(new Date(repoCreatedAtISO).getTime())
    ? new Date(repoCreatedAtISO).getTime()
    : now - 365 * DAY_MS;
  const minStart = Math.min(createdMs, now - HOUR_MS);

  let start = now - 30 * DAY_MS;
  let bucketCount = 10;

  switch (range) {
    case '24h':
      start = Math.max(minStart, now - DAY_MS);
      bucketCount = 8; // 3h each
      break;
    case '3d':
      start = Math.max(minStart, now - 3 * DAY_MS);
      bucketCount = 9; // 8h each
      break;
    case '7d':
      start = Math.max(minStart, now - 7 * DAY_MS);
      bucketCount = 7; // 1d each
      break;
    case '30d':
      start = Math.max(minStart, now - 30 * DAY_MS);
      bucketCount = 10; // 3d each
      break;
    case 'all':
      start = minStart;
      bucketCount = 10;
      break;
  }

  const span = Math.max(HOUR_MS, now - start);
  const windows: Array<{ startMs: number; endMs: number }> = [];
  for (let i = 0; i < bucketCount; i += 1) {
    const rawStart = Math.round(start + (span * i) / bucketCount);
    const endMs =
      i === bucketCount - 1 ? now : Math.round(start + (span * (i + 1)) / bucketCount);
    const startMs = i === 0 ? rawStart : Math.min(endMs, rawStart + 1000);
    windows.push({ startMs, endMs });
  }
  return windows;
}

function toGitHubISORange(startMs: number, endMs: number): string {
  return `${toGitHubISOTimestamp(startMs)}..${toGitHubISOTimestamp(endMs)}`;
}

/**
 * Fetches 100% exact aggregated historical buckets via GitHub GraphQL API
 * (requires a Personal Access Token; uses ~2 points out of 5,000 GraphQL pts/h
 * and 0 REST Search API calls, even on repos with 100,000+ issues/PRs).
 */
export async function fetchAggregatedHistoryGraphQL(
  owner: string,
  repo: string,
  range: TimeRangeKey,
  repoCreatedAtISO: string,
  options: { forceRefresh?: boolean; signal?: AbortSignal } = {}
): Promise<AggregatedHistoryBundle> {
  const token = getStoredToken();
  if (!token) {
    throw new GitHubApiError(tr('GraphQL requiere un GitHub Token.'), 401, 'unknown');
  }

  const fullName = `${owner}/${repo}`;
  const { forceRefresh = false, signal } = options;

  if (!forceRefresh) {
    const cached = getCachedAggregatedHistory(fullName, range);
    if (cached) return cached;
  }

  const now = Date.now();
  const windows = buildBucketWindows(range, repoCreatedAtISO, now);
  const repoFilter = `repo:${fullName}`;

  const runChunk = async (
    chunk: Array<{ startMs: number; endMs: number }>,
    offset: number
  ): Promise<{ buckets: AggregatedHistoryBucket[]; cost: number }> => {
    const aliasBlocks = chunk.map((w, localIdx) => {
      const idx = offset + localIdx;
      const span = toGitHubISORange(w.startMs, w.endMs);
      return [
        `b${idx}_c: search(query: "${repoFilter} created:${span}", type: ISSUE, first: 1) { issueCount }`,
        `b${idx}_x: search(query: "${repoFilter} is:closed closed:${span}", type: ISSUE, first: 1) { issueCount }`,
        `b${idx}_pc: search(query: "${repoFilter} is:pr created:${span}", type: ISSUE, first: 1) { issueCount }`,
        `b${idx}_px: search(query: "${repoFilter} is:pr is:closed closed:${span}", type: ISSUE, first: 1) { issueCount }`,
      ].join('\n');
    });

    const query = `query {\n  rateLimit { cost remaining limit }\n  ${aliasBlocks.join('\n  ')}\n}`;

    const response = await fetch(`${API_BASE}/graphql`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query }),
      signal,
    });

    if (!response.ok) {
      throw new GitHubApiError(
        tr('Error en GitHub GraphQL (HTTP {0}).', response.status),
        response.status,
        response.status === 403 || response.status === 429 ? 'rate_limit' : 'unknown'
      );
    }

    const payload = (await response.json()) as {
      data?: Record<string, { issueCount?: number; cost?: number }>;
      errors?: Array<{ message?: string }>;
    };

    if (payload.errors?.length && !payload.data) {
      throw new GitHubApiError(
        payload.errors[0]?.message ?? tr('Error en consulta GraphQL.'),
        422,
        'unknown'
      );
    }

    const data = payload.data ?? {};
    const cost = Number(data.rateLimit?.cost ?? 1);

    const buckets: AggregatedHistoryBucket[] = chunk.map((w, localIdx) => {
      const idx = offset + localIdx;
      const created = Number(data[`b${idx}_c`]?.issueCount ?? 0);
      const closed = Number(data[`b${idx}_x`]?.issueCount ?? 0);
      const prsCreated = Math.min(created, Number(data[`b${idx}_pc`]?.issueCount ?? 0));
      const prsClosed = Math.min(closed, Number(data[`b${idx}_px`]?.issueCount ?? 0));
      return {
        startMs: w.startMs,
        endMs: w.endMs,
        created,
        closed,
        prsCreated,
        prsClosed,
      };
    });

    return { buckets, cost };
  };

  // Split into 2 compact parallel chunks (<= 20 aliases each) for speed & timeout safety
  const mid = Math.ceil(windows.length / 2);
  const [firstHalf, secondHalf] = await Promise.all([
    runChunk(windows.slice(0, mid), 0),
    windows.length > mid
      ? runChunk(windows.slice(mid), mid)
      : Promise.resolve({ buckets: [], cost: 0 }),
  ]);

  const bundle: AggregatedHistoryBundle = {
    fullName,
    range,
    fetchedAt: now,
    buckets: [...firstHalf.buckets, ...secondHalf.buckets],
    graphqlCost: firstHalf.cost + secondHalf.cost,
  };

  setCachedAggregatedHistory(bundle);
  return bundle;
}

/**
 * Fetches a GitHub user or organization profile along with up to 100 public repositories
 * sorted by most recently pushed (2 Core API calls total).
 */
export async function fetchGitHubProfileAndRepos(
  usernameOrOrg: string,
  signal?: AbortSignal
): Promise<{ profile: GitHubProfile; repos: ProfileRepoItem[] }> {
  const cleanLogin = encodeURIComponent(usernameOrOrg.trim());
  const userRes = await githubFetch<GitHubUserResponse>(
    `/users/${cleanLogin}`,
    'core',
    signal
  );

  const profile: GitHubProfile = {
    login: userRes.login,
    name: userRes.name,
    avatarUrl: userRes.avatar_url,
    bio: userRes.bio,
    htmlUrl: userRes.html_url,
    type: userRes.type === 'Organization' ? 'Organization' : 'User',
    publicRepos: userRes.public_repos ?? 0,
    followers: userRes.followers ?? 0,
  };

  const reposEndpoint =
    profile.type === 'Organization'
      ? `/orgs/${encodeURIComponent(profile.login)}/repos?type=public&sort=pushed&direction=desc&per_page=100`
      : `/users/${encodeURIComponent(profile.login)}/repos?type=owner&sort=pushed&direction=desc&per_page=100`;

  const rawRepos = await githubFetch<GitHubRepoResponse[]>(
    reposEndpoint,
    'core',
    signal
  );

  const repos: ProfileRepoItem[] = (Array.isArray(rawRepos) ? rawRepos : []).map((r) => ({
    fullName: r.full_name,
    owner: r.owner.login,
    name: r.name,
    description: r.description,
    stars: r.stargazers_count,
    forks: r.forks_count,
    language: r.language,
    pushedAt: r.pushed_at,
    archived: Boolean(r.archived),
    isFork: Boolean(r.fork),
    htmlUrl: r.html_url,
  }));

  return { profile, repos };
}

export interface GraphQLCommitAuthorNode {
  author?: {
    name?: string | null;
    user?: {
      login?: string | null;
      avatarUrl?: string | null;
    } | null;
  } | null;
}

/**
 * Computes Bus Factor concentration metrics from GraphQL `history(first: 50).nodes`.
 */
export function computeBusFactorFromGraphQLCommits(
  nodes: GraphQLCommitAuthorNode[]
): BusFactorMetrics {
  if (!Array.isArray(nodes) || nodes.length === 0) {
    return {
      top1Pct: 0,
      top2Pct: 0,
      top3Pct: 0,
      totalSampled: 0,
      uniqueAuthors: 0,
      topContributors: [],
      source: 'recent_commits',
    };
  }

  const counts = new Map<string, { login: string; commits: number; avatarUrl?: string }>();
  for (const node of nodes) {
    const login =
      node?.author?.user?.login || node?.author?.name || tr('desconocido');
    const key = login.toLowerCase();
    const prev = counts.get(key);
    counts.set(key, {
      login: prev?.login ?? login,
      commits: (prev?.commits ?? 0) + 1,
      avatarUrl: prev?.avatarUrl ?? node?.author?.user?.avatarUrl ?? undefined,
    });
  }

  const sorted = Array.from(counts.values())
    .map((info): ContributorShare => ({
      login: info.login,
      avatarUrl: info.avatarUrl,
      commits: info.commits,
      percentage: Math.round((info.commits / nodes.length) * 1000) / 10,
    }))
    .sort((a, b) => b.commits - a.commits);

  const top1Pct = sorted[0]?.percentage ?? 0;
  const top2Pct = Math.min(
    100,
    Math.round(((sorted[0]?.percentage ?? 0) + (sorted[1]?.percentage ?? 0)) * 10) / 10
  );
  const top3Pct = Math.min(
    100,
    Math.round(
      ((sorted[0]?.percentage ?? 0) +
        (sorted[1]?.percentage ?? 0) +
        (sorted[2]?.percentage ?? 0)) *
        10
    ) / 10
  );

  return {
    top1Pct,
    top2Pct,
    top3Pct,
    totalSampled: nodes.length,
    uniqueAuthors: sorted.length,
    topContributors: sorted.slice(0, 5),
    source: 'recent_commits',
  };
}

interface GraphQLRepoNode {
  nameWithOwner: string;
  name: string;
  description: string | null;
  url: string;
  stargazerCount: number;
  forkCount: number;
  pushedAt: string | null;
  updatedAt: string;
  createdAt: string;
  isArchived: boolean;
  owner: {
    login: string;
    avatarUrl: string;
  };
  primaryLanguage?: { name: string } | null;
  licenseInfo?: { spdxId?: string | null; name?: string | null } | null;
  latestRelease?: {
    tagName: string;
    name: string | null;
    publishedAt: string | null;
    url: string;
  } | null;
  defaultBranchRef?: {
    name: string;
    target?: {
      history?: {
        nodes?: GraphQLCommitAuthorNode[];
      };
    } | null;
  } | null;
}

/**
 * Analyzes multiple GitHub repositories rapidly in batches of 3 via GraphQL
 * (requires a GitHub Token; costs ~1-2 GraphQL pts per 3 repos out of 5,000/h
 * and consumes 0 REST Search API calls). Shares the 15-min localStorage cache.
 */
export async function analyzeRepositoriesBatchGraphQL(
  repos: Array<{ owner: string; repo: string }>,
  options: {
    forceRefresh?: boolean;
    signal?: AbortSignal;
    onRepoComplete?: (analysis: RepoAnalysis) => void;
  } = {}
): Promise<RepoAnalysis[]> {
  const token = getStoredToken();
  if (!token) {
    throw new GitHubApiError(tr('GraphQL en lote requiere un GitHub Token.'), 401, 'unknown');
  }

  const { forceRefresh = false, signal, onRepoComplete } = options;
  const results: RepoAnalysis[] = [];
  const toFetch: Array<{ owner: string; repo: string }> = [];

  // 1. Resolve cached repos immediately
  for (const target of repos) {
    const requestedName = `${target.owner}/${target.repo}`;
    if (!forceRefresh) {
      const cached = getCachedRepo(requestedName);
      if (cached) {
        const health = calculateHealthScore({
          stars: cached.metadata.stars,
          openPrs: cached.metrics.openPrs,
          openIssues: cached.metrics.openIssues,
          created30d: cached.metrics.created30d,
          closed30d: cached.metrics.closed30d,
          staleOpen60d: cached.metrics.staleOpen60d,
        });
        const analysis: RepoAnalysis = {
          fullName: cached.fullName,
          loadingPhase: 'complete',
          fromCache: true,
          cachedAt: cached.cachedAt,
          isDemo: false,
          metadata: cached.metadata,
          metrics: cached.metrics,
          health,
          error: null,
        };
        results.push(analysis);
        onRepoComplete?.(analysis);
        continue;
      }
    }
    toFetch.push(target);
  }

  if (toFetch.length === 0) return results;

  const batchNowMs = Date.now();
  const date30d = toGitHubISOTimestamp(batchNowMs - 30 * 24 * 60 * 60 * 1000);
  const date60d = toGitHubISOTimestamp(batchNowMs - 60 * 24 * 60 * 60 * 1000);
  const BATCH_SIZE = 3;

  for (let start = 0; start < toFetch.length; start += BATCH_SIZE) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const batch = toFetch.slice(start, start + BATCH_SIZE);
    const blocks = batch.map((item, idx) => {
      const safeOwner = item.owner.replace(/"/g, '');
      const safeRepo = item.repo.replace(/"/g, '');
      const full = `${safeOwner}/${safeRepo}`;
      return `
  r${idx}: repository(owner: "${safeOwner}", name: "${safeRepo}") {
    nameWithOwner
    name
    description
    url
    stargazerCount
    forkCount
    pushedAt
    updatedAt
    createdAt
    isArchived
    owner { login avatarUrl }
    primaryLanguage { name }
    licenseInfo { spdxId name }
    latestRelease { tagName name publishedAt url }
    defaultBranchRef {
      name
      target {
        ... on Commit {
          history(first: 50) {
            nodes {
              author {
                name
                user { login avatarUrl }
              }
            }
          }
        }
      }
    }
  }
  r${idx}_oi: search(query: "repo:${full} is:issue is:open", type: ISSUE, first: 1) { issueCount }
  r${idx}_op: search(query: "repo:${full} is:pr is:open", type: ISSUE, first: 1) { issueCount }
  r${idx}_c30: search(query: "repo:${full} created:>=${date30d}", type: ISSUE, first: 1) { issueCount }
  r${idx}_x30: search(query: "repo:${full} is:closed closed:>=${date30d}", type: ISSUE, first: 1) { issueCount }
  r${idx}_s60: search(query: "repo:${full} is:open updated:<=${date60d}", type: ISSUE, first: 1) { issueCount }
  r${idx}_m30: search(query: "repo:${full} is:pr is:merged merged:>=${date30d}", type: ISSUE, first: 1) { issueCount }`;
    });

    const query = `query {\n  rateLimit { cost remaining limit }${blocks.join('\n')}\n}`;

    let response: Response;
    try {
      response = await fetch(`${API_BASE}/graphql`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ query }),
        signal,
      });
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') throw err;
      throw new GitHubApiError(
        tr('No se pudo conectar con GitHub GraphQL.'),
        0,
        'network'
      );
    }

    if (!response.ok) {
      throw new GitHubApiError(
        tr('Error de GitHub GraphQL (HTTP {0}).', response.status),
        response.status,
        response.status === 403 || response.status === 429 ? 'rate_limit' : 'unknown'
      );
    }

    const payload = (await response.json()) as {
      data?: Record<string, unknown>;
      errors?: Array<{ message?: string; path?: Array<string | number> }>;
    };

    if (!payload.data && payload.errors?.length) {
      throw new GitHubApiError(
        payload.errors[0]?.message ?? tr('Error en consulta GraphQL en lote.'),
        422,
        'unknown'
      );
    }

    const data = payload.data ?? {};
    const now = Date.now();

    // Index GraphQL alias errors so failed search counts are never silently cached as 0
    const errorByAlias = new Map<string, string>();
    for (const err of payload.errors ?? []) {
      const rootAlias = typeof err.path?.[0] === 'string' ? err.path[0] : null;
      if (rootAlias && !errorByAlias.has(rootAlias)) {
        errorByAlias.set(rootAlias, err.message ?? tr('Error en consulta GraphQL.'));
      }
    }

    for (let idx = 0; idx < batch.length; idx += 1) {
      const item = batch[idx];
      const requestedName = `${item.owner}/${item.repo}`;
      const repoNode = data[`r${idx}`] as GraphQLRepoNode | null | undefined;

      if (!repoNode) {
        const errAnalysis: RepoAnalysis = {
          fullName: requestedName,
          loadingPhase: 'error',
          fromCache: false,
          cachedAt: null,
          isDemo: false,
          metadata: null,
          metrics: null,
          health: null,
          error: errorByAlias.get(`r${idx}`) ?? tr('Repositorio no encontrado o sin permisos de lectura.'),
          errorType: 'not_found',
        };
        results.push(errAnalysis);
        onRepoComplete?.(errAnalysis);
        continue;
      }

      const searchAliases = [
        `r${idx}_oi`,
        `r${idx}_op`,
        `r${idx}_c30`,
        `r${idx}_x30`,
        `r${idx}_s60`,
        `r${idx}_m30`,
      ];
      const searchErr = searchAliases.map((a) => errorByAlias.get(a)).find(Boolean);
      const wasRedirected =
        repoNode.nameWithOwner.toLowerCase() !== requestedName.toLowerCase();

      let openIssues = 0;
      let openPrs = 0;
      let created30d = 0;
      let closed30d = 0;
      let staleOpen60d = 0;
      let mergedPrs30d = 0;
      let partial = false;

      if (wasRedirected) {
        // Repo was renamed/transferred: re-run the 6 search counts with its canonical nameWithOwner
        const safeCanonical = repoNode.nameWithOwner.replace(/"/g, '');
        try {
          const rerun = await runGraphQLSearchCounts(
            token,
            {
              oi: `repo:${safeCanonical} is:issue is:open`,
              op: `repo:${safeCanonical} is:pr is:open`,
              c30: `repo:${safeCanonical} created:>=${date30d}`,
              x30: `repo:${safeCanonical} is:closed closed:>=${date30d}`,
              s60: `repo:${safeCanonical} is:open updated:<=${date60d}`,
              m30: `repo:${safeCanonical} is:pr is:merged merged:>=${date30d}`,
            },
            signal
          );
          openIssues = rerun.counts.oi ?? 0;
          openPrs = rerun.counts.op ?? 0;
          created30d = rerun.counts.c30 ?? 0;
          closed30d = rerun.counts.x30 ?? 0;
          staleOpen60d = rerun.counts.s60 ?? 0;
          mergedPrs30d = rerun.counts.m30 ?? 0;
        } catch (err) {
          if ((err as Error)?.name === 'AbortError') throw err;
          const errAnalysis: RepoAnalysis = {
            fullName: repoNode.nameWithOwner,
            loadingPhase: 'error',
            fromCache: false,
            cachedAt: null,
            isDemo: false,
            metadata: null,
            metrics: null,
            health: null,
            error:
              err instanceof Error
                ? err.message
                : tr('No se pudieron obtener las métricas del repositorio renombrado.'),
            errorType: err instanceof GitHubApiError ? err.type : 'unknown',
          };
          results.push(errAnalysis);
          onRepoComplete?.(errAnalysis);
          continue;
        }
      } else if (searchErr) {
        const errAnalysis: RepoAnalysis = {
          fullName: repoNode.nameWithOwner,
          loadingPhase: 'error',
          fromCache: false,
          cachedAt: null,
          isDemo: false,
          metadata: null,
          metrics: null,
          health: null,
          error: tr('Error al consultar métricas en GraphQL: {0}', searchErr),
          errorType: 'unknown',
        };
        results.push(errAnalysis);
        onRepoComplete?.(errAnalysis);
        continue;
      } else {
        const countOf = (key: string) => {
          const value = (data[key] as { issueCount?: number } | undefined)?.issueCount;
          if (!Number.isFinite(value)) partial = true;
          return Number(value ?? 0);
        };
        openIssues = countOf(`r${idx}_oi`);
        openPrs = countOf(`r${idx}_op`);
        created30d = countOf(`r${idx}_c30`);
        closed30d = countOf(`r${idx}_x30`);
        staleOpen60d = countOf(`r${idx}_s60`);
        mergedPrs30d = countOf(`r${idx}_m30`);
      }

      const metadata: RepoMetadata = {
        fullName: repoNode.nameWithOwner,
        owner: repoNode.owner.login,
        name: repoNode.name,
        description: repoNode.description,
        htmlUrl: repoNode.url,
        avatarUrl: repoNode.owner.avatarUrl,
        stars: repoNode.stargazerCount,
        forks: repoNode.forkCount,
        language: repoNode.primaryLanguage?.name ?? null,
        license:
          repoNode.licenseInfo?.spdxId && repoNode.licenseInfo.spdxId !== 'NOASSERTION'
            ? repoNode.licenseInfo.spdxId
            : repoNode.licenseInfo?.name ?? null,
        pushedAt: repoNode.pushedAt ?? repoNode.updatedAt,
        updatedAt: repoNode.updatedAt,
        createdAt: repoNode.createdAt,
        archived: Boolean(repoNode.isArchived),
        defaultBranch: repoNode.defaultBranchRef?.name ?? 'main',
        latestRelease: repoNode.latestRelease
          ? {
              tagName: repoNode.latestRelease.tagName,
              name: repoNode.latestRelease.name,
              publishedAt: repoNode.latestRelease.publishedAt ?? repoNode.updatedAt,
              htmlUrl: repoNode.latestRelease.url,
            }
          : null,
      };

      const commitNodes =
        repoNode.defaultBranchRef?.target?.history?.nodes ?? [];

      const metrics: RepoActivityMetrics = {
        partial,
        openIssues,
        openPrs,
        created30d,
        closed30d,
        staleOpen60d,
        mergedPrs30d,
        busFactor: computeBusFactorFromGraphQLCommits(commitNodes),
      };

      const health = calculateHealthScore({
        stars: metadata.stars,
        openPrs: metrics.openPrs,
        openIssues: metrics.openIssues,
        created30d: metrics.created30d,
        closed30d: metrics.closed30d,
        staleOpen60d: metrics.staleOpen60d,
      });

      setCachedRepo({
        fullName: metadata.fullName,
        cachedAt: now,
        metadata,
        metrics,
      });

      const complete: RepoAnalysis = {
        fullName: metadata.fullName,
        loadingPhase: 'complete',
        fromCache: false,
        cachedAt: now,
        isDemo: false,
        metadata,
        metrics,
        health,
        error: null,
      };

      results.push(complete);
      onRepoComplete?.(complete);
    }
  }

  return results;
}

/**
 * Fetches a 6-week weekly closure stream across up to 6 repositories in 1–2 compact
 * GitHub GraphQL requests (~1–2 pts out of 5,000/h) to visualize how developer attention
 * migrated across an organization's family of apps over time.
 */
export async function fetchPortfolioAttentionTimelineGraphQL(
  repos: Array<{ fullName: string; shortName: string }>,
  options: { weeks?: number; signal?: AbortSignal } = {}
): Promise<PortfolioAttentionTimeline> {
  const token = getStoredToken();
  if (!token) {
    throw new GitHubApiError(tr('El flujo temporal multi-repo requiere un GitHub Token.'), 401, 'unknown');
  }

  const targetRepos = repos.slice(0, 6);
  const weeks = Math.min(8, Math.max(4, options.weeks ?? 6));
  const cacheSignature = targetRepos
    .map((r) => r.fullName.toLowerCase())
    .join('|');
  const cachedTimeline = getCachedAttentionTimeline(cacheSignature, weeks);
  if (cachedTimeline) {
    return cachedTimeline;
  }

  const now = Date.now();
  const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

  const weekWindows: Array<{ startMs: number; endMs: number; label: string; fullRange: string }> = [];
  const fmtDay = (ms: number) =>
    new Date(ms).toLocaleDateString(locale, { day: '2-digit', month: 'short' });

  for (let w = weeks - 1; w >= 0; w -= 1) {
    const endMs = now - w * WEEK_MS;
    const rawStart = endMs - WEEK_MS;
    const startMs = w === weeks - 1 ? rawStart : rawStart + 1000;
    weekWindows.push({
      startMs,
      endMs,
      label: w === 0 ? tr('Esta sem.') : fmtDay(endMs),
      fullRange: `${fmtDay(startMs)} – ${fmtDay(endMs)}`,
    });
  }

  // Up to 6 repos × 6 weeks = 36 search aliases -> split cleanly into 2 parallel GraphQL calls (<= 18 aliases each)
  const mid = Math.ceil(weekWindows.length / 2);

  const runChunk = async (
    chunk: typeof weekWindows,
    weekOffset: number
  ): Promise<{ countsByWeek: Record<number, Record<string, number>>; cost: number }> => {
    const aliases: string[] = [];
    chunk.forEach((win, localW) => {
      const wIdx = weekOffset + localW;
      const span = toGitHubISORange(win.startMs, win.endMs);
      targetRepos.forEach((repo, rIdx) => {
        const safeFull = repo.fullName.replace(/"/g, '');
        aliases.push(
          `w${wIdx}_r${rIdx}: search(query: "repo:${safeFull} is:closed closed:${span}", type: ISSUE, first: 1) { issueCount }`
        );
      });
    });

    const query = `query {\n  rateLimit { cost remaining limit }\n  ${aliases.join('\n  ')}\n}`;
    const response = await fetch(`${API_BASE}/graphql`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query }),
      signal: options.signal,
    });

    if (!response.ok) {
      throw new GitHubApiError(
        tr('Error en GitHub GraphQL (HTTP {0}).', response.status),
        response.status,
        response.status === 403 || response.status === 429 ? 'rate_limit' : 'unknown'
      );
    }

    const payload = (await response.json()) as {
      data?: Record<string, { issueCount?: number; cost?: number }>;
      errors?: Array<{ message?: string }>;
    };

    if (payload.errors?.length) {
      throw new GitHubApiError(
        payload.errors[0]?.message ?? tr('Error consultando flujo multi-repo en GraphQL.'),
        422,
        'unknown'
      );
    }

    const data = payload.data ?? {};
    const cost = Number(data.rateLimit?.cost ?? 1);
    const countsByWeek: Record<number, Record<string, number>> = {};

    chunk.forEach((_, localW) => {
      const wIdx = weekOffset + localW;
      const weekMap: Record<string, number> = {};
      targetRepos.forEach((repo, rIdx) => {
        weekMap[repo.shortName] = Number(data[`w${wIdx}_r${rIdx}`]?.issueCount ?? 0);
      });
      countsByWeek[wIdx] = weekMap;
    });

    return { countsByWeek, cost };
  };

  const [first, second] = await Promise.all([
    runChunk(weekWindows.slice(0, mid), 0),
    weekWindows.length > mid
      ? runChunk(weekWindows.slice(mid), mid)
      : Promise.resolve({ countsByWeek: {}, cost: 0 }),
  ]);

  const mergedCounts: Record<number, Record<string, number>> = {
    ...first.countsByWeek,
    ...second.countsByWeek,
  };

  const points: AttentionTimelinePoint[] = weekWindows.map((win, wIdx) => {
    const counts = mergedCounts[wIdx] ?? {};
    const totalClosed = Object.values(counts).reduce((acc, v) => acc + v, 0);
    const shares: Record<string, number> = {};
    targetRepos.forEach((repo) => {
      const c = counts[repo.shortName] ?? 0;
      shares[repo.shortName] =
        totalClosed > 0 ? Math.round((c / totalClosed) * 1000) / 10 : 0;
    });
    return {
      startMs: win.startMs,
      endMs: win.endMs,
      label: win.label,
      fullRange: win.fullRange,
      totalClosed,
      counts,
      shares,
    };
  });

  const result: PortfolioAttentionTimeline = {
    repos: targetRepos.map((r) => r.shortName),
    points,
    graphqlCost: first.cost + second.cost,
    fetchedAt: now,
    isDemo: false,
  };
  setCachedAttentionTimeline(cacheSignature, weeks, result);
  return result;
}

/**
 * Fetches 6-frame 2D motion trajectories `(X = closedInBucket, Y = healthScore)` across
 * up to 10 selected repositories via compact batched GitHub GraphQL queries (~1 pt per chunk
 * of 24 aliases, 0 REST Search calls, cached 15 min in localStorage).
 */
export async function fetchPortfolioMotionGraphQL(
  entries: Array<{ analysis: RepoAnalysis; color: string }>,
  range: MotionRangeKey,
  options: { signal?: AbortSignal } = {}
): Promise<PortfolioMotionBundle> {
  const token = getStoredToken();
  if (!token) {
    throw new GitHubApiError(tr('La animación histórica multi-repo requiere un GitHub Token.'), 401, 'unknown');
  }

  const valid = entries
    .filter((e) => e.analysis.metadata && e.analysis.metrics && e.analysis.health)
    .slice(0, 10);

  if (valid.length === 0) {
    return {
      range,
      fetchedAt: Date.now(),
      frameLabels: [],
      frameFullDates: [],
      trajectories: [],
      graphqlCost: 0,
      isDemo: false,
    };
  }

  const signature = valid
    .map((e) => e.analysis.fullName.toLowerCase())
    .sort()
    .join('|');

  const cached = getCachedMotionBundle(signature, range);
  if (cached) {
    // Re-apply current color mapping so colors always match the parent panel
    const colorByFull = new Map(
      valid.map((e) => [e.analysis.fullName.toLowerCase(), e.color])
    );
    return {
      ...cached,
      trajectories: cached.trajectories.map((t) => ({
        ...t,
        color: colorByFull.get(t.fullName.toLowerCase()) ?? t.color,
      })),
    };
  }

  const now = Date.now();
  const DAY_MS = 24 * 60 * 60 * 1000;
  const FRAME_COUNT = 6;

  // Earliest start across the selected repos (Infinity seed so young <30d repos aren't forced back to 30d)
  const rawEarliestMs = valid.reduce((min, e) => {
    const ms = new Date(e.analysis.metadata!.createdAt).getTime();
    return Number.isFinite(ms) ? Math.min(min, ms) : min;
  }, Infinity);
  const earliestRepoCreatedMs = Number.isFinite(rawEarliestMs)
    ? rawEarliestMs
    : now - 30 * DAY_MS;

  let startMs: number;
  switch (range) {
    case '7d':
      startMs = Math.max(earliestRepoCreatedMs, now - 7 * DAY_MS);
      break;
    case '30d':
      startMs = Math.max(earliestRepoCreatedMs, now - 30 * DAY_MS);
      break;
    case '90d':
      startMs = Math.max(earliestRepoCreatedMs, now - 90 * DAY_MS);
      break;
    case 'all':
      startMs = Math.min(earliestRepoCreatedMs, now - 7 * DAY_MS);
      break;
  }

  const spanMs = Math.max(DAY_MS, now - startMs);
  const windows: Array<{ startMs: number; endMs: number }> = [];
  for (let i = 0; i < FRAME_COUNT; i += 1) {
    const rawStart = Math.round(startMs + (spanMs * i) / FRAME_COUNT);
    const end =
      i === FRAME_COUNT - 1 ? now : Math.round(startMs + (spanMs * (i + 1)) / FRAME_COUNT);
    windows.push({
      startMs: i === 0 ? rawStart : Math.min(end, rawStart + 1000),
      endMs: end,
    });
  }

  // Build flat list of (repoIdx, frameIdx) tasks and send in chunks of 6 tasks (24 aliases each)
  interface QueryTask {
    repoIdx: number;
    frameIdx: number;
    fullName: string;
    span: string;
  }
  const tasks: QueryTask[] = [];
  valid.forEach((entry, repoIdx) => {
    const safeFull = entry.analysis.fullName.replace(/"/g, '');
    windows.forEach((w, frameIdx) => {
      tasks.push({
        repoIdx,
        frameIdx,
        fullName: safeFull,
        span: toGitHubISORange(w.startMs, w.endMs),
      });
    });
  });

  const TASKS_PER_CALL = 6; // 6 * 4 = 24 aliases per GraphQL request
  const chunks: QueryTask[][] = [];
  for (let i = 0; i < tasks.length; i += TASKS_PER_CALL) {
    chunks.push(tasks.slice(i, i + TASKS_PER_CALL));
  }

  const bucketMatrix: AggregatedHistoryBucket[][] = valid.map(() =>
    windows.map((w) => ({
      startMs: w.startMs,
      endMs: w.endMs,
      created: 0,
      closed: 0,
      prsCreated: 0,
      prsClosed: 0,
    }))
  );

  let totalCost = 0;

  // Execute up to 3 chunks concurrently to stay fast and avoid secondary rate limits
  const CONCURRENCY = 3;
  for (let c = 0; c < chunks.length; c += CONCURRENCY) {
    const batchChunks = chunks.slice(c, c + CONCURRENCY);
    await Promise.all(
      batchChunks.map(async (chunk) => {
        const aliases = chunk.map((t, idx) =>
          [
            `t${idx}_c: search(query: "repo:${t.fullName} created:${t.span}", type: ISSUE, first: 1) { issueCount }`,
            `t${idx}_x: search(query: "repo:${t.fullName} is:closed closed:${t.span}", type: ISSUE, first: 1) { issueCount }`,
            `t${idx}_pc: search(query: "repo:${t.fullName} is:pr created:${t.span}", type: ISSUE, first: 1) { issueCount }`,
            `t${idx}_px: search(query: "repo:${t.fullName} is:pr is:closed closed:${t.span}", type: ISSUE, first: 1) { issueCount }`,
          ].join('\n')
        );

        const query = `query {\n  rateLimit { cost }\n  ${aliases.join('\n  ')}\n}`;
        const response = await fetch(`${API_BASE}/graphql`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ query }),
          signal: options.signal,
        });

        if (!response.ok) {
          throw new GitHubApiError(
            tr('Error en GitHub GraphQL (HTTP {0}).', response.status),
            response.status,
            response.status === 403 || response.status === 429 ? 'rate_limit' : 'unknown'
          );
        }

        const payload = (await response.json()) as {
          data?: Record<string, { issueCount?: number; cost?: number }>;
          errors?: Array<{ message?: string }>;
        };
        if (payload.errors?.length) {
          throw new GitHubApiError(
            payload.errors[0]?.message ?? tr('Error al cargar trayectorias GraphQL.'),
            422,
            'unknown'
          );
        }

        const data = payload.data ?? {};
        totalCost += Number(data.rateLimit?.cost ?? 1);

        chunk.forEach((t, idx) => {
          const created = Number(data[`t${idx}_c`]?.issueCount ?? 0);
          const closed = Number(data[`t${idx}_x`]?.issueCount ?? 0);
          const prsCreated = Math.min(created, Number(data[`t${idx}_pc`]?.issueCount ?? 0));
          const prsClosed = Math.min(closed, Number(data[`t${idx}_px`]?.issueCount ?? 0));
          bucketMatrix[t.repoIdx][t.frameIdx] = {
            startMs: windows[t.frameIdx].startMs,
            endMs: windows[t.frameIdx].endMs,
            created,
            closed,
            prsCreated,
            prsClosed,
          };
        });
      })
    );
  }

  const mappedRange: TimeRangeKey =
    range === '7d' ? '7d' : range === '30d' ? '30d' : 'all';

  const trajectories: RepoMotionTrajectory[] = valid.map((entry, idx) => {
    const meta = entry.analysis.metadata!;
    const met = entry.analysis.metrics!;
    const repoCreatedMs = new Date(meta.createdAt).getTime();
    const timelinePoints = buildTimelineFromAggregatedBuckets({
      metadata: meta,
      metrics: met,
      bundle: {
        fullName: meta.fullName,
        range: mappedRange,
        scaleStarsByAge: range === 'all',
        fetchedAt: now,
        buckets: bucketMatrix[idx],
        graphqlCost: 0,
      },
      now,
    });

    const frames: MotionFramePoint[] = timelinePoints.map((pt, fIdx) => {
      const win = windows[fIdx];
      const bucketDays = win
        ? Math.max(0.05, (win.endMs - win.startMs) / DAY_MS)
        : Math.max(1, spanMs / FRAME_COUNT / DAY_MS);
      const isPreCreation =
        Number.isFinite(repoCreatedMs) && win ? win.endMs < repoCreatedMs : false;
      return {
        timestamp: pt.timestamp,
        label: pt.label,
        fullDateLabel: pt.fullDateLabel,
        closedInBucket: pt.closedInBucket,
        createdInBucket: pt.createdInBucket,
        bucketDays,
        isPreCreation,
        score: pt.globalScore,
        openTotal: pt.openPrs + pt.openIssues,
      };
    });

    const firstActiveFrame = frames.find((f) => !f.isPreCreation) ?? frames[0];
    const scoreDelta =
      frames.length >= 2 && firstActiveFrame
        ? frames[frames.length - 1].score - firstActiveFrame.score
        : 0;

    return {
      fullName: meta.fullName,
      shortName: meta.name,
      color: entry.color,
      frames,
      scoreDelta,
    };
  });

  const firstFrames = trajectories[0]?.frames ?? [];
  const bundle: PortfolioMotionBundle = {
    range,
    fetchedAt: now,
    frameLabels: firstFrames.map((f) => f.label),
    frameFullDates: firstFrames.map((f) => f.fullDateLabel),
    trajectories,
    graphqlCost: totalCost,
    isDemo: false,
  };

  setCachedMotionBundle(signature, bundle);
  return bundle;
}

interface RawCommitAuthorAcc {
  kind: ActorKind;
  login: string;
  avatarUrl?: string;
  commits: number;
}

function finalizeRepoContributors(
  fullName: string,
  shortName: string,
  authorMap: Map<string, RawCommitAuthorAcc>,
  totalCommitsInRange: number,
  sampledCommits: number,
  truncated: boolean
): RepoContributorWindowData {
  const denom = Math.max(1, sampledCommits);
  const contributors = Array.from(authorMap.values())
    .sort((a, b) => b.commits - a.commits)
    .map((c) => ({
      login: c.login,
      kind: c.kind,
      avatarUrl: c.avatarUrl,
      commits: c.commits,
      percentage: Math.round((c.commits / denom) * 1000) / 10,
    }));

  return {
    fullName,
    shortName,
    totalCommitsInRange: Math.max(totalCommitsInRange, sampledCommits),
    sampledCommits,
    truncated,
    contributors,
  };
}

/**
 * Fetches time-aligned developer commit counts across a portfolio of repositories:
 * - `'all'` ("Desde creación"): uses REST `/repos/{owner}/{repo}/contributors?per_page=30`
 *   to obtain exact all-time commit counts since repo creation in 1 lightweight Core call/repo.
 * - `'24h' | '7d' | '30d' | '90d'` with a GitHub Token: uses batched GitHub GraphQL
 *   `defaultBranchRef.target.history(first: 100, since: $since)` (up to 3 pages / 300 commits
 *   for busy repos, ~1 pt per chunk of 4 repos).
 * - `'24h' | '7d' | '30d' | '90d'` without a token: falls back to Core REST `/commits?since=...`.
 * Results are cached for 15 minutes in localStorage.
 */
export async function fetchPortfolioDevelopersByRange(
  entries: Array<{ fullName: string; shortName: string }>,
  range: DeveloperRangeKey,
  options: { signal?: AbortSignal } = {}
): Promise<PortfolioDevelopersBundle> {
  const token = getStoredToken();
  const limit = token || range === 'all' ? 12 : 8;
  const targets = entries.slice(0, limit);

  if (targets.length === 0) {
    return {
      range,
      fetchedAt: Date.now(),
      source: token && range !== 'all' ? 'graphql' : 'rest',
      graphqlCost: 0,
      repos: [],
    };
  }

  const sourceTag = range === 'all' ? 'all' : token ? 'gql' : 'rest';
  const signature = `actors:${sourceTag}:${targets
    .map((e) => e.fullName.toLowerCase())
    .sort()
    .join('|')}`;

  const cached = getCachedDevelopersBundle(signature, range);
  if (cached) {
    return cached;
  }

  const now = Date.now();
  const HOUR_MS = 60 * 60 * 1000;
  const DAY_MS = 24 * HOUR_MS;

  // CASE 1: 'all' ("Desde creación") -> Exact all-time contributor totals via Core REST /contributors
  if (range === 'all') {
    const repoResults: RepoContributorWindowData[] = new Array(targets.length);
    const CONCURRENCY = 4;

    for (let i = 0; i < targets.length; i += CONCURRENCY) {
      const batch = targets.slice(i, i + CONCURRENCY);
      await Promise.all(
        batch.map(async (repo, localIdx) => {
          const globalIdx = i + localIdx;
          const [owner, name] = repo.fullName.split('/');
          const url = `${API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/contributors?per_page=30&anon=false`;
          const response = await fetch(url, {
            headers: buildHeaders(),
            signal: options.signal,
          });
          updateBucketFromHeaders('core', response.headers);

          if (response.status === 204 || response.status === 409) {
            repoResults[globalIdx] = {
              fullName: repo.fullName,
              shortName: repo.shortName,
              totalCommitsInRange: 0,
              sampledCommits: 0,
              truncated: false,
              contributors: [],
            };
            return;
          }

          if (response.status === 403 || response.status === 429) {
            const rem = response.headers.get('x-ratelimit-remaining');
            if (rem === '0' || response.status === 429) {
              const resetRaw = response.headers.get('x-ratelimit-reset');
              throw new GitHubApiError(
                tr('Has agotado la cuota Core de GitHub al consultar los contribuidores históricos.'),
                response.status,
                'rate_limit',
                resetRaw ? Number(resetRaw) * 1000 : null,
                'core'
              );
            }
            // Non-rate-limit 403 on giant repos (>10k contributors): fall back to latest 100 commits
            const fallbackItems = await githubFetch<
              Array<{
                author?: { type?: string; login?: string; avatar_url?: string } | null;
                commit?: { author?: { name?: string; email?: string } };
              }>
            >(
              `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/commits?per_page=100`,
              'core',
              options.signal
            ).catch(() => []);

            const map = new Map<string, RawCommitAuthorAcc>();
            for (const c of fallbackItems) {
              const account = commitAccount(c.author, c.commit?.author?.email);
              const login = account?.login || c.commit?.author?.name || tr('Desconocido');
              const key = actorKind(account) + ':' + login.toLowerCase();
              const prev = map.get(key);
              if (prev) {
                prev.commits += 1;
                prev.avatarUrl = prev.avatarUrl ?? c.author?.avatar_url;
              } else {
                map.set(key, { login, kind: actorKind(account), avatarUrl: c.author?.avatar_url, commits: 1 });
              }
            }
            repoResults[globalIdx] = finalizeRepoContributors(
              repo.fullName,
              repo.shortName,
              map,
              fallbackItems.length,
              fallbackItems.length,
              true
            );
            return;
          }

          if (!response.ok) {
            repoResults[globalIdx] = {
              fullName: repo.fullName,
              shortName: repo.shortName,
              totalCommitsInRange: 0,
              sampledCommits: 0,
              truncated: false,
              contributors: [],
            };
            return;
          }

          const rawList = (await response.json()) as Array<{
            type?: string;
            login?: string;
            avatar_url?: string;
            contributions?: number;
          }>;
          const items = Array.isArray(rawList) ? rawList : [];
          const hasNextPage = Boolean(response.headers.get('link')?.includes('rel="next"'));
          const map = new Map<string, RawCommitAuthorAcc>();
          let totalContribs = 0;

          for (const item of items) {
            const count = Number(item.contributions ?? 0);
            if (count <= 0) continue;
            const login = item.login || tr('Desconocido');
            const key = actorKind(item) + ':' + login.toLowerCase();
            totalContribs += count;
            const prev = map.get(key);
            if (prev) {
              prev.commits += count;
              prev.avatarUrl = prev.avatarUrl ?? item.avatar_url;
            } else {
              map.set(key, { login, kind: actorKind(item), avatarUrl: item.avatar_url, commits: count });
            }
          }

          repoResults[globalIdx] = finalizeRepoContributors(
            repo.fullName,
            repo.shortName,
            map,
            totalContribs,
            totalContribs,
            hasNextPage
          );
        })
      );
    }

    const bundle: PortfolioDevelopersBundle = {
      range,
      fetchedAt: Date.now(),
      source: 'rest',
      graphqlCost: 0,
      repos: repoResults,
    };
    setCachedDevelopersBundle(signature, bundle);
    return bundle;
  }

  // Compute exact ISO start timestamp for windowed ranges ('24h' | '7d' | '30d' | '90d')
  const durationMs =
    range === '24h'
      ? 24 * HOUR_MS
      : range === '7d'
        ? 7 * DAY_MS
        : range === '30d'
          ? 30 * DAY_MS
          : 90 * DAY_MS;
  const sinceISO = new Date(now - durationMs).toISOString();

  // CASE 2: Windowed range WITH Token -> Fast batched GitHub GraphQL commit history (up to 3 pages/repo)
  if (token) {
    interface GraphQLCommitNode {
      author?: {
        name?: string | null;
        email?: string | null;
        user?: { __typename?: string; login?: string | null; avatarUrl?: string | null } | null;
      } | null;
    }

    interface GraphQLHistoryBlock {
      totalCount?: number;
      pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
      nodes?: GraphQLCommitNode[];
    }

    interface GraphQLRepoBlock {
      defaultBranchRef?: {
        target?: {
          history?: GraphQLHistoryBlock;
        } | null;
      } | null;
    }

    interface RepoAccumState {
      fullName: string;
      shortName: string;
      owner: string;
      name: string;
      authors: Map<string, RawCommitAuthorAcc>;
      totalCount: number;
      sampled: number;
      hasNextPage: boolean;
      cursor: string | null;
    }

    const states: RepoAccumState[] = targets.map((t) => {
      const [owner, name] = t.fullName.split('/');
      return {
        fullName: t.fullName,
        shortName: t.shortName,
        owner: (owner ?? '').replace(/"/g, ''),
        name: (name ?? '').replace(/"/g, ''),
        authors: new Map(),
        totalCount: 0,
        sampled: 0,
        hasNextPage: false,
        cursor: null,
      };
    });

    let totalCost = 0;

    const runGraphQLBatch = async (
      batchStates: RepoAccumState[],
      useCursors: boolean
    ): Promise<void> => {
      if (batchStates.length === 0) return;

      const aliases = batchStates.map((st, idx) => {
        const afterClause =
          useCursors && st.cursor
            ? `, after: "${st.cursor.replace(/"/g, '\\"')}"`
            : '';
        return `r${idx}: repository(owner: "${st.owner}", name: "${st.name}") {
          defaultBranchRef {
            target {
              ... on Commit {
                history(first: 100, since: $since${afterClause}) {
                  totalCount
                  pageInfo { hasNextPage endCursor }
                  nodes {
                    author {
                      name
                      email
                      user { __typename login avatarUrl }
                    }
                  }
                }
              }
            }
          }
        }`;
      });

      const query = `query($since: GitTimestamp!) {\n  rateLimit { cost }\n  ${aliases.join('\n  ')}\n}`;
      const response = await fetch(`${API_BASE}/graphql`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ query, variables: { since: sinceISO } }),
        signal: options.signal,
      });

      if (!response.ok) {
        throw new GitHubApiError(
          tr('Error consultando commits por rango en GitHub GraphQL (HTTP {0}).', response.status),
          response.status,
          response.status === 403 || response.status === 429 ? 'rate_limit' : 'unknown'
        );
      }

      const payload = (await response.json()) as {
        data?: Record<string, GraphQLRepoBlock & { cost?: number }>;
        errors?: Array<{ message?: string }>;
      };
      if (!payload.data && payload.errors?.length) {
        throw new GitHubApiError(
          payload.errors[0]?.message ?? tr('Error al cargar desarrolladores vía GraphQL.'),
          422,
          'unknown'
        );
      }

      const data = payload.data ?? {};
      totalCost += Number(data.rateLimit?.cost ?? 1);

      batchStates.forEach((st, idx) => {
        const hist = data[`r${idx}`]?.defaultBranchRef?.target?.history;
        if (!hist) {
          st.hasNextPage = false;
          st.cursor = null;
          return;
        }
        if (!useCursors) {
          st.totalCount = Number(hist.totalCount ?? 0);
        }
        const nodes = Array.isArray(hist.nodes) ? hist.nodes : [];
        for (const node of nodes) {
          const account = commitAccount(node.author?.user, node.author?.email);
          const login =
            account?.login ||
            node?.author?.name ||
            node?.author?.email ||
            tr('Desconocido');
          const avatarUrl = node?.author?.user?.avatarUrl ?? undefined;
          const key = actorKind(account) + ':' + login.toLowerCase();
          st.sampled += 1;
          const prev = st.authors.get(key);
          if (prev) {
            prev.commits += 1;
            prev.avatarUrl = prev.avatarUrl ?? avatarUrl;
          } else {
            st.authors.set(key, { login, kind: actorKind(account), avatarUrl, commits: 1 });
          }
        }
        st.hasNextPage = Boolean(hist.pageInfo?.hasNextPage && hist.pageInfo?.endCursor);
        st.cursor = hist.pageInfo?.endCursor ?? null;
      });
    };

    // Page 1 across all repos in chunks of 4
    const REPOS_PER_GQL = 4;
    const initialChunks: RepoAccumState[][] = [];
    for (let i = 0; i < states.length; i += REPOS_PER_GQL) {
      initialChunks.push(states.slice(i, i + REPOS_PER_GQL));
    }
    await Promise.all(initialChunks.map((chunk) => runGraphQLBatch(chunk, false)));

    // Up to 2 additional pages (max 300 commits/repo) ONLY for busy repos that still have more commits in window
    for (let extraPage = 0; extraPage < 2; extraPage += 1) {
      const busy = states.filter((st) => st.hasNextPage && st.cursor);
      if (busy.length === 0) break;
      const pageChunks: RepoAccumState[][] = [];
      for (let i = 0; i < busy.length; i += REPOS_PER_GQL) {
        pageChunks.push(busy.slice(i, i + REPOS_PER_GQL));
      }
      await Promise.all(pageChunks.map((chunk) => runGraphQLBatch(chunk, true)));
    }

    const repos = states.map((st) =>
      finalizeRepoContributors(
        st.fullName,
        st.shortName,
        st.authors,
        st.totalCount,
        st.sampled,
        st.totalCount > st.sampled
      )
    );

    const bundle: PortfolioDevelopersBundle = {
      range,
      fetchedAt: Date.now(),
      source: 'graphql',
      graphqlCost: totalCost,
      repos,
    };
    setCachedDevelopersBundle(signature, bundle);
    return bundle;
  }

  // CASE 3: Windowed range WITHOUT Token -> Core REST `/commits?since=...&per_page=100`
  const restRepos: RepoContributorWindowData[] = new Array(targets.length);
  const CONCURRENCY = 3;

  for (let i = 0; i < targets.length; i += CONCURRENCY) {
    const batch = targets.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (repo, localIdx) => {
        const globalIdx = i + localIdx;
        const [owner, name] = repo.fullName.split('/');
        const url = `${API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/commits?since=${encodeURIComponent(sinceISO)}&per_page=100`;
        const response = await fetch(url, {
          headers: buildHeaders(),
          signal: options.signal,
        });
        updateBucketFromHeaders('core', response.headers);

        if (response.status === 409 || response.status === 204) {
          restRepos[globalIdx] = {
            fullName: repo.fullName,
            shortName: repo.shortName,
            totalCommitsInRange: 0,
            sampledCommits: 0,
            truncated: false,
            contributors: [],
          };
          return;
        }

        if (response.status === 403 || response.status === 429) {
          const resetRaw = response.headers.get('x-ratelimit-reset');
          throw new GitHubApiError(
            tr('Has alcanzado el límite de peticiones sin token de GitHub. Añade un GitHub Token para consultar commits por rango en GraphQL.'),
            response.status,
            'rate_limit',
            resetRaw ? Number(resetRaw) * 1000 : null,
            'core'
          );
        }

        if (!response.ok) {
          restRepos[globalIdx] = {
            fullName: repo.fullName,
            shortName: repo.shortName,
            totalCommitsInRange: 0,
            sampledCommits: 0,
            truncated: false,
            contributors: [],
          };
          return;
        }

        const items = (await response.json()) as Array<{
          author?: { type?: string; login?: string; avatar_url?: string } | null;
          commit?: { author?: { name?: string; email?: string } };
        }>;
        const list = Array.isArray(items) ? items : [];
        const hasNextPage = Boolean(response.headers.get('link')?.includes('rel="next"'));
        const map = new Map<string, RawCommitAuthorAcc>();

        for (const item of list) {
          const account = commitAccount(item.author, item.commit?.author?.email);
          const login =
            account?.login ||
            item.commit?.author?.name ||
            item.commit?.author?.email ||
            tr('Desconocido');
          const key = actorKind(account) + ':' + login.toLowerCase();
          const prev = map.get(key);
          if (prev) {
            prev.commits += 1;
            prev.avatarUrl = prev.avatarUrl ?? item.author?.avatar_url;
          } else {
            map.set(key, {
              login,
              kind: actorKind(account),
              avatarUrl: item.author?.avatar_url,
              commits: 1,
            });
          }
        }

        restRepos[globalIdx] = finalizeRepoContributors(
          repo.fullName,
          repo.shortName,
          map,
          list.length,
          list.length,
          hasNextPage || list.length === 100
        );
      })
    );
  }

  const bundle: PortfolioDevelopersBundle = {
    range,
    fetchedAt: Date.now(),
    source: 'rest',
    graphqlCost: 0,
    repos: restRepos,
  };
  setCachedDevelopersBundle(signature, bundle);
  return bundle;
}

function toGitHubSearchISO(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function repoShortFromFullName(fullName: string): string {
  const parts = fullName.split('/');
  return parts[1] ?? fullName;
}

function buildSearchString(parts: Array<string | null | undefined>): string {
  return parts
    .map((p) => (p ?? '').trim())
    .filter(Boolean)
    .join(' ');
}

/**
 * Executes an arbitrary map of `{ alias -> searchQuery }` against GitHub GraphQL returning
 * exact `issueCount` values (0 nodes fetched per alias), automatically chunked into safe
 * batches of 24 aliases run in parallel.
 */
async function runGraphQLSearchCounts(
  token: string,
  queries: Record<string, string>,
  signal?: AbortSignal,
  requireComplete = false
): Promise<{ counts: Record<string, number>; cost: number }> {
  const entries = Object.entries(queries);
  if (entries.length === 0) return { counts: {}, cost: 0 };

  const CHUNK_SIZE = 24;
  const chunks: Array<Array<[string, string]>> = [];
  for (let i = 0; i < entries.length; i += CHUNK_SIZE) {
    chunks.push(entries.slice(i, i + CHUNK_SIZE));
  }

  const counts: Record<string, number> = {};
  let totalCost = 0;

  await Promise.all(
    chunks.map(async (chunk) => {
      const varDecls: string[] = [];
      const aliasBlocks: string[] = [];
      const variables: Record<string, string> = {};

      chunk.forEach(([alias, q], idx) => {
        const varName = `q${idx}`;
        varDecls.push(`$${varName}: String!`);
        variables[varName] = q;
        aliasBlocks.push(`${alias}: search(query: $${varName}, type: ISSUE) { issueCount }`);
      });

      const query = `query(${varDecls.join(', ')}) { rateLimit { cost } ${aliasBlocks.join(' ')} }`;
      const resp = await fetch(`${API_BASE}/graphql`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ query, variables }),
        signal,
      });

      if (!resp.ok) {
        if (resp.status === 403 || resp.status === 429) {
          const resetRaw = resp.headers.get('x-ratelimit-reset');
          throw new GitHubApiError(
            tr('Se alcanzó el límite de peticiones de GitHub GraphQL al calcular conteos exactos por tramo.'),
            resp.status,
            'rate_limit',
            resetRaw ? Number(resetRaw) * 1000 : null,
            'core'
          );
        }
        if (resp.status === 401) {
          throw new GitHubApiError(
            tr('Tu GitHub Token no es válido o ha caducado (HTTP 401).'),
            401,
            'unknown'
          );
        }
        throw new GitHubApiError(
          tr('Error en GitHub GraphQL al calcular conteos exactos (HTTP {0}).', resp.status),
          resp.status,
          'network'
        );
      }

      const json = (await resp.json()) as {
        data?: Record<string, { issueCount?: number; cost?: number } | null>;
        errors?: Array<{ message?: string; path?: Array<string | number> }>;
      };
      if (json.errors?.length) {
        const chunkAliases = new Set(chunk.map(([a]) => a));
        const aliasErr = json.errors.find(
          (e) => !e.path?.length || chunkAliases.has(String(e.path[0]))
        );
        if (aliasErr || !json.data) {
          throw new GitHubApiError(
            aliasErr?.message ??
              json.errors[0]?.message ??
              tr('GitHub GraphQL devolvió errores al calcular los conteos.'),
            422,
            'unknown'
          );
        }
      }
      const d = json.data ?? {};
      totalCost += Number(d.rateLimit?.cost ?? 1);
      for (const [alias] of chunk) {
        if (requireComplete && !Number.isInteger(d[alias]?.issueCount)) {
          throw new GitHubApiError(tr('GitHub devolvió conteos incompletos. Vuelve a intentarlo.'), 422, 'unknown');
        }
        counts[alias] = Number(d[alias]?.issueCount ?? 0);
      }
    })
  );

  return { counts, cost: totalCost };
}

interface GraphQLBotPrNode {
  __typename?: string;
  number?: number;
  title?: string;
  url?: string;
  state?: 'OPEN' | 'CLOSED' | 'MERGED';
  isDraft?: boolean;
  createdAt?: string;
  updatedAt?: string;
  mergedAt?: string | null;
  closedAt?: string | null;
  additions?: number;
  deletions?: number;
  changedFiles?: number;
  repository?: {
    nameWithOwner?: string;
    name?: string;
    url?: string;
  } | null;
  labels?: {
    nodes?: Array<{ name?: string; color?: string } | null>;
  } | null;
  closingIssuesReferences?: {
    nodes?: Array<{
      number?: number;
      title?: string;
      url?: string;
      state?: 'OPEN' | 'CLOSED';
      closedAt?: string | null;
      repository?: { nameWithOwner?: string } | null;
    } | null>;
  } | null;
}

interface GraphQLBotIssueNode {
  __typename?: string;
  number?: number;
  title?: string;
  url?: string;
  state?: 'OPEN' | 'CLOSED';
  stateReason?: string | null;
  createdAt?: string;
  updatedAt?: string;
  closedAt?: string | null;
  repository?: {
    nameWithOwner?: string;
    name?: string;
    url?: string;
  } | null;
  labels?: {
    nodes?: Array<{ name?: string; color?: string } | null>;
  } | null;
  timelineItems?: {
    nodes?: Array<{
      createdAt?: string;
      actor?: { login?: string | null } | null;
    } | null>;
  } | null;
}

interface GraphQLBotTriageNode {
  __typename?: 'Issue' | 'PullRequest';
  number?: number;
  title?: string;
  url?: string;
  state?: 'OPEN' | 'CLOSED' | 'MERGED';
  createdAt?: string;
  updatedAt?: string;
  author?: { login?: string | null } | null;
  repository?: {
    nameWithOwner?: string;
    name?: string;
    url?: string;
  } | null;
  labels?: {
    nodes?: Array<{ name?: string; color?: string } | null>;
  } | null;
  comments?: {
    nodes?: Array<{
      createdAt?: string;
      author?: { login?: string | null } | null;
    } | null>;
  } | null;
}

interface GraphQLSearchConnection<T> {
  issueCount?: number;
  pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
  nodes?: Array<T | null>;
}

const BOT_PR_FIELDS_FRAGMENT = `
  ... on PullRequest {
    __typename
    number
    title
    url
    state
    isDraft
    createdAt
    updatedAt
    mergedAt
    closedAt
    additions
    deletions
    changedFiles
    repository { nameWithOwner name url }
    labels(first: 6) { nodes { name color } }
    closingIssuesReferences(first: 8) {
      nodes {
        number
        title
        url
        state
        closedAt
        repository { nameWithOwner }
      }
    }
  }
`;

const BOT_ISSUE_FIELDS_FRAGMENT = `
  ... on Issue {
    __typename
    number
    title
    url
    state
    stateReason
    createdAt
    updatedAt
    closedAt
    repository { nameWithOwner name url }
    labels(first: 6) { nodes { name color } }
  }
`;

const BOT_CLOSED_ISSUE_FIELDS_FRAGMENT = `
  ... on Issue {
    __typename
    number
    title
    url
    state
    stateReason
    createdAt
    updatedAt
    closedAt
    repository { nameWithOwner name url }
    labels(first: 6) { nodes { name color } }
    timelineItems(last: 2, itemTypes: [CLOSED_EVENT]) {
      nodes {
        ... on ClosedEvent {
          createdAt
          actor { login }
        }
      }
    }
  }
`;

const BOT_TRIAGE_FIELDS_FRAGMENT = `
  ... on Issue {
    __typename
    number
    title
    url
    state
    createdAt
    updatedAt
    author { login }
    repository { nameWithOwner name url }
    labels(first: 5) { nodes { name color } }
    comments(last: 6) {
      nodes {
        createdAt
        author { login }
      }
    }
  }
  ... on PullRequest {
    __typename
    number
    title
    url
    state
    createdAt
    updatedAt
    author { login }
    repository { nameWithOwner name url }
    labels(first: 5) { nodes { name color } }
    comments(last: 6) {
      nodes {
        createdAt
        author { login }
      }
    }
  }
`;

function normalizeGqlLabels(
  nodes?: Array<{ name?: string; color?: string } | null> | null
): BotActivityLabel[] {
  if (!Array.isArray(nodes)) return [];
  return nodes
    .filter((n): n is { name: string; color?: string } => Boolean(n && n.name))
    .map((n) => ({ name: n.name, color: n.color }));
}

function normalizeGqlLinkedIssues(
  pr: GraphQLBotPrNode
): BotLinkedIssue[] {
  const defaultRepo = pr.repository?.nameWithOwner ?? '';
  const nodes = pr.closingIssuesReferences?.nodes;
  if (!Array.isArray(nodes)) return [];
  const seen = new Set<string>();
  const out: BotLinkedIssue[] = [];
  for (const node of nodes) {
    if (!node || typeof node.number !== 'number') continue;
    const repoFullName = node.repository?.nameWithOwner || defaultRepo;
    const key = `${repoFullName.toLowerCase()}#${node.number}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      number: node.number,
      title: node.title || `Issue #${node.number}`,
      url: node.url || `https://github.com/${repoFullName}/issues/${node.number}`,
      repoFullName,
      state: node.state === 'CLOSED' ? 'CLOSED' : 'OPEN',
      closedAt: node.closedAt ?? null,
    });
  }
  return out;
}

/**
 * Monitors a GitHub Bot / App / User (e.g. `autocraft-bot[bot]` in `storytold`) across ANY
 * custom `[fromMs, toMs]` date/time window.
 *
 * - With PAT: executes a single batched GraphQL query (1-2 pts, optional page 2) capturing PRs created,
 *   PRs merged, active open PRs, issues created, issues solved (via PR `closingIssuesReferences` + direct
 *   bot closures), and triage comments with exact timestamps.
 * - Without PAT: falls back cleanly to throttled REST `/search/issues` + PR body closing-keyword parsing.
 * - Automatically retries once with alternate `app/<slug>` <-> `<slug>` identity if primary returns 0 items.
 */
export async function fetchBotActivityReport(options: {
  botHandle: string;
  scope?: string;
  selectedRepos?: string[];
  fromMs: number;
  toMs: number;
  forceRefresh?: boolean;
  signal?: AbortSignal;
}): Promise<BotMonitorReport> {
  const parsedBot = parseBotHandle(options.botHandle);
  if (!parsedBot) {
    throw new GitHubApiError(
      tr('Introduce un bot o usuario de GitHub válido (ej. autocraft-bot[bot]).'),
      400,
      'unknown'
    );
  }

  const parsedScope = parseScopeInput(options.scope ?? '');
  const normalizedSelected = normalizeSelectedRepos(options.selectedRepos);
  const hasExplicitRepos = normalizedSelected.length > 0;
  const effectiveScopeQualifier = hasExplicitRepos
    ? buildExplicitReposQualifier(normalizedSelected)
    : parsedScope.qualifier;

  const safeFrom = Math.min(options.fromMs, options.toMs - 60_000);
  const safeTo = Math.max(options.toMs, safeFrom + 60_000);
  const fromISO = toGitHubSearchISO(safeFrom);
  const toISO = toGitHubSearchISO(safeTo);

  const token = getStoredToken();
  const fromMin = Math.floor(safeFrom / 60_000);
  const toMin = Math.floor(safeTo / 60_000);
  const selectedKey = hasExplicitRepos
    ? [...normalizedSelected].map((r) => r.toLowerCase()).sort().join(',')
    : '';
  const cacheKey = `${parsedBot.slug.toLowerCase()}|${parsedScope.displayScope.toLowerCase()}|${selectedKey}|${token ? 'gql' : 'rest'}|${fromMin}|${toMin}`;

  if (!options.forceRefresh) {
    const cached = getCachedBotReport(cacheKey);
    if (cached) return { ...cached, fromCache: true };
  }

  // ==================== FAST PATH: GITHUB GRAPHQL ====================
  if (token) {
    const runGraphQLAttempt = async (
      authorQualifier: string
    ): Promise<{
      report: BotMonitorReport;
      rawMatchCount: number;
    }> => {
      const scopeQ = effectiveScopeQualifier;
      const qPrsCreated = buildSearchString([
        scopeQ,
        'is:pr',
        `author:${authorQualifier}`,
        `created:${fromISO}..${toISO}`,
        'sort:created-desc',
      ]);
      const qPrsMerged = buildSearchString([
        scopeQ,
        'is:pr',
        `author:${authorQualifier}`,
        'is:merged',
        `merged:${fromISO}..${toISO}`,
        'sort:updated-desc',
      ]);
      const qPrsOpen = buildSearchString([
        scopeQ,
        'is:pr',
        'is:open',
        `author:${authorQualifier}`,
        'sort:updated-desc',
      ]);
      const qIssuesCreated = buildSearchString([
        scopeQ,
        'is:issue',
        `author:${authorQualifier}`,
        `created:${fromISO}..${toISO}`,
        'sort:created-desc',
      ]);
      const qIssuesClosed = buildSearchString([
        scopeQ,
        'is:issue',
        'is:closed',
        `commenter:${authorQualifier}`,
        `closed:${fromISO}..${toISO}`,
        'sort:updated-desc',
      ]);
      const qPrsOpenInRange = buildSearchString([
        scopeQ,
        'is:pr',
        'is:open',
        `author:${authorQualifier}`,
        `created:${fromISO}..${toISO}`,
      ]);
      const qTriage = buildSearchString([
        scopeQ,
        `commenter:${authorQualifier}`,
        `updated:${fromISO}..${toISO}`,
        'sort:updated-desc',
      ]);

      const isOrgScope =
        !hasExplicitRepos && parsedScope.kind === 'org' && Boolean(parsedScope.displayScope);
      const ownerVarDecl = isOrgScope ? ',\n          $ownerLogin: String!' : '';
      const ownerReposField = isOrgScope
        ? `
          ownerRepos: repositoryOwner(login: $ownerLogin) {
            repositories(first: 25, orderBy: { field: PUSHED_AT, direction: DESC }) {
              nodes { nameWithOwner name url }
            }
          }`
        : '';

      const query = `
        query(
          $qPrsCreated: String!,
          $qPrsMerged: String!,
          $qPrsOpen: String!,
          $qPrsOpenInRange: String!,
          $qIssuesCreated: String!,
          $qIssuesClosed: String!,
          $qTriage: String!${ownerVarDecl}
        ) {
          rateLimit { cost remaining limit resetAt }${ownerReposField}
          prsCreated: search(query: $qPrsCreated, type: ISSUE, first: 50) {
            issueCount
            pageInfo { hasNextPage endCursor }
            nodes { ${BOT_PR_FIELDS_FRAGMENT} }
          }
          prsMerged: search(query: $qPrsMerged, type: ISSUE, first: 50) {
            issueCount
            pageInfo { hasNextPage endCursor }
            nodes { ${BOT_PR_FIELDS_FRAGMENT} }
          }
          prsOpen: search(query: $qPrsOpen, type: ISSUE, first: 25) {
            issueCount
            nodes { ${BOT_PR_FIELDS_FRAGMENT} }
          }
          prsOpenInRange: search(query: $qPrsOpenInRange, type: ISSUE) {
            issueCount
          }
          issuesCreated: search(query: $qIssuesCreated, type: ISSUE, first: 50) {
            issueCount
            pageInfo { hasNextPage endCursor }
            nodes { ${BOT_ISSUE_FIELDS_FRAGMENT} }
          }
          issuesClosed: search(query: $qIssuesClosed, type: ISSUE, first: 50) {
            issueCount
            pageInfo { hasNextPage endCursor }
            nodes { ${BOT_CLOSED_ISSUE_FIELDS_FRAGMENT} }
          }
          triageActivity: search(query: $qTriage, type: ISSUE, first: 40) {
            issueCount
            pageInfo { hasNextPage endCursor }
            nodes { ${BOT_TRIAGE_FIELDS_FRAGMENT} }
          }
        }
      `;

      const variables: Record<string, string> = {
        qPrsCreated,
        qPrsMerged,
        qPrsOpen,
        qPrsOpenInRange,
        qIssuesCreated,
        qIssuesClosed,
        qTriage,
      };
      if (isOrgScope) {
        variables.ownerLogin = parsedScope.displayScope;
      }

      const response = await fetch(`${API_BASE}/graphql`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ query, variables }),
        signal: options.signal,
      });

      if (response.status === 401) {
        throw new GitHubApiError(
          tr('Tu GitHub Token no es válido o ha caducado (HTTP 401).'),
          401,
          'unknown'
        );
      }
      if (response.status === 403 || response.status === 429) {
        const resetRaw = response.headers.get('x-ratelimit-reset');
        throw new GitHubApiError(
          tr('Se alcanzó el límite de peticiones de GitHub GraphQL.'),
          response.status,
          'rate_limit',
          resetRaw ? Number(resetRaw) * 1000 : null,
          'core'
        );
      }
      if (!response.ok) {
        throw new GitHubApiError(
          tr('Error consultando el monitor de bot en GitHub GraphQL (HTTP {0}).', response.status),
          response.status,
          'unknown'
        );
      }

      const payload = (await response.json()) as {
        data?: {
          rateLimit?: { cost?: number; remaining?: number; limit?: number; resetAt?: string };
          ownerRepos?: {
            repositories?: {
              nodes?: Array<{
                nameWithOwner?: string;
                name?: string;
                url?: string;
              } | null>;
            } | null;
          } | null;
          prsCreated?: GraphQLSearchConnection<GraphQLBotPrNode>;
          prsMerged?: GraphQLSearchConnection<GraphQLBotPrNode>;
          prsOpen?: GraphQLSearchConnection<GraphQLBotPrNode>;
          issuesCreated?: GraphQLSearchConnection<GraphQLBotIssueNode>;
          issuesClosed?: GraphQLSearchConnection<GraphQLBotIssueNode>;
          triageActivity?: GraphQLSearchConnection<GraphQLBotTriageNode>;
        };
        errors?: Array<{ message?: string }>;
      };

      if (!payload.data && payload.errors?.length) {
        throw new GitHubApiError(
          payload.errors[0]?.message ?? tr('Error al consultar el bot en GitHub GraphQL.'),
          422,
          'unknown'
        );
      }

      const data = payload.data ?? {};
      let totalCost = Number(data.rateLimit?.cost ?? 1);

      const prsCreatedNodes: GraphQLBotPrNode[] = (data.prsCreated?.nodes ?? []).filter(
        (n): n is GraphQLBotPrNode => Boolean(n && typeof n.number === 'number')
      );
      const prsMergedNodes: GraphQLBotPrNode[] = (data.prsMerged?.nodes ?? []).filter(
        (n): n is GraphQLBotPrNode => Boolean(n && typeof n.number === 'number')
      );
      const prsOpenNodes: GraphQLBotPrNode[] = (data.prsOpen?.nodes ?? []).filter(
        (n): n is GraphQLBotPrNode => Boolean(n && typeof n.number === 'number')
      );
      const issuesCreatedNodes: GraphQLBotIssueNode[] = (data.issuesCreated?.nodes ?? []).filter(
        (n): n is GraphQLBotIssueNode => Boolean(n && typeof n.number === 'number')
      );
      const issuesClosedNodes: GraphQLBotIssueNode[] = (data.issuesClosed?.nodes ?? []).filter(
        (n): n is GraphQLBotIssueNode => Boolean(n && typeof n.number === 'number')
      );
      const triageNodes: GraphQLBotTriageNode[] = (data.triageActivity?.nodes ?? []).filter(
        (n): n is GraphQLBotTriageNode => Boolean(n && typeof n.number === 'number')
      );

      const rawMatchCount =
        (data.prsCreated?.issueCount ?? 0) +
        (data.prsMerged?.issueCount ?? 0) +
        (data.prsOpen?.issueCount ?? 0) +
        (data.issuesCreated?.issueCount ?? 0) +
        (data.issuesClosed?.issueCount ?? 0) +
        (data.triageActivity?.issueCount ?? 0);

      const isHighVolume =
        rawMatchCount > 0 &&
        ((data.prsCreated?.issueCount ?? 0) > prsCreatedNodes.length ||
          (data.prsMerged?.issueCount ?? 0) > prsMergedNodes.length ||
          (data.issuesCreated?.issueCount ?? 0) > issuesCreatedNodes.length ||
          (data.issuesClosed?.issueCount ?? 0) > issuesClosedNodes.length);

      let stillTruncated = isHighVolume || Boolean(data.triageActivity?.pageInfo?.hasNextPage);
      let samplingStrategy: 'complete' | 'stratified' | 'recent_only' = 'complete';
      let exactRepoSummaries: BotExactRepoSummary[] | undefined;
      let exactTimeline: BotExactTimeline | undefined;

      // HIGH-VOLUME PATH (e.g. autocraft-bot creating 500–1,100+ PRs/day):
      // Instead of truncating to the newest 100 items (which leaves earlier days falsely empty),
      // fetch exact GraphQL `issueCount` per time bucket + exact per-repo matrix + stratified
      // event samples distributed across EVERY active bucket in [safeFrom, safeTo].
      if (isHighVolume) {
        samplingStrategy = 'stratified';
        const { specs: bucketSpecs, granularityLabel } = buildBotBucketGrid(safeFrom, safeTo);

        // Phase A: Exact per-bucket kind totals across the entire window
        const bucketCountQueries: Record<string, string> = {};
        bucketSpecs.forEach((b, i) => {
          const bFrom = toGitHubSearchISO(b.startMs);
          const bTo = toGitHubSearchISO(b.endMs);
          bucketCountQueries[`bc_${i}`] = buildSearchString([
            scopeQ,
            'is:pr',
            `author:${authorQualifier}`,
            `created:${bFrom}..${bTo}`,
          ]);
          bucketCountQueries[`bm_${i}`] = buildSearchString([
            scopeQ,
            'is:pr',
            `author:${authorQualifier}`,
            'is:merged',
            `merged:${bFrom}..${bTo}`,
          ]);
          bucketCountQueries[`bi_${i}`] = buildSearchString([
            scopeQ,
            'is:issue',
            `author:${authorQualifier}`,
            `created:${bFrom}..${bTo}`,
          ]);
          bucketCountQueries[`bs_${i}`] = buildSearchString([
            scopeQ,
            'is:issue',
            'is:closed',
            `commenter:${authorQualifier}`,
            `closed:${bFrom}..${bTo}`,
          ]);
        });

        const bucketCountsRes = await runGraphQLSearchCounts(
          token,
          bucketCountQueries,
          options.signal
        );
        totalCost += bucketCountsRes.cost;
        const bCounts = bucketCountsRes.counts;

        const activeBucketIndices = bucketSpecs
          .map((_, i) => i)
          .filter(
            (i) =>
              (bCounts[`bc_${i}`] ?? 0) +
                (bCounts[`bm_${i}`] ?? 0) +
                (bCounts[`bi_${i}`] ?? 0) +
                (bCounts[`bs_${i}`] ?? 0) >
              0
          );

        // Phase B: Stratified event sampling across EVERY active bucket (covers the full date range evenly!)
        const BUCKETS_PER_SAMPLE_REQ = 3;
        const sampleChunks: number[][] = [];
        for (let i = 0; i < activeBucketIndices.length; i += BUCKETS_PER_SAMPLE_REQ) {
          sampleChunks.push(activeBucketIndices.slice(i, i + BUCKETS_PER_SAMPLE_REQ));
        }

        const stratifiedPrsCreated: GraphQLBotPrNode[] = [];
        const stratifiedPrsMerged: GraphQLBotPrNode[] = [];
        const stratifiedIssuesCreated: GraphQLBotIssueNode[] = [];
        const stratifiedIssuesClosed: GraphQLBotIssueNode[] = [];

        await Promise.all(
          sampleChunks.map(async (chunkIndices) => {
            const varDecls: string[] = [];
            const vars: Record<string, string> = {};
            const aliases: string[] = [];

            for (const bIdx of chunkIndices) {
              const b = bucketSpecs[bIdx];
              const bFrom = toGitHubSearchISO(b.startMs);
              const bTo = toGitHubSearchISO(b.endMs);

              if ((bCounts[`bc_${bIdx}`] ?? 0) > 0) {
                varDecls.push(`$pc_${bIdx}: String!`);
                vars[`pc_${bIdx}`] = buildSearchString([
                  scopeQ,
                  'is:pr',
                  `author:${authorQualifier}`,
                  `created:${bFrom}..${bTo}`,
                  'sort:created-desc',
                ]);
                aliases.push(
                  `pc_${bIdx}: search(query: $pc_${bIdx}, type: ISSUE, first: 8) { nodes { ${BOT_PR_FIELDS_FRAGMENT} } }`
                );
              }
              if ((bCounts[`bm_${bIdx}`] ?? 0) > 0) {
                varDecls.push(`$pm_${bIdx}: String!`);
                vars[`pm_${bIdx}`] = buildSearchString([
                  scopeQ,
                  'is:pr',
                  `author:${authorQualifier}`,
                  'is:merged',
                  `merged:${bFrom}..${bTo}`,
                  'sort:updated-desc',
                ]);
                aliases.push(
                  `pm_${bIdx}: search(query: $pm_${bIdx}, type: ISSUE, first: 6) { nodes { ${BOT_PR_FIELDS_FRAGMENT} } }`
                );
              }
              if ((bCounts[`bi_${bIdx}`] ?? 0) > 0) {
                varDecls.push(`$ic_${bIdx}: String!`);
                vars[`ic_${bIdx}`] = buildSearchString([
                  scopeQ,
                  'is:issue',
                  `author:${authorQualifier}`,
                  `created:${bFrom}..${bTo}`,
                  'sort:created-desc',
                ]);
                aliases.push(
                  `ic_${bIdx}: search(query: $ic_${bIdx}, type: ISSUE, first: 3) { nodes { ${BOT_ISSUE_FIELDS_FRAGMENT} } }`
                );
              }
              if ((bCounts[`bs_${bIdx}`] ?? 0) > 0) {
                varDecls.push(`$is_${bIdx}: String!`);
                vars[`is_${bIdx}`] = buildSearchString([
                  scopeQ,
                  'is:issue',
                  'is:closed',
                  `commenter:${authorQualifier}`,
                  `closed:${bFrom}..${bTo}`,
                  'sort:updated-desc',
                ]);
                aliases.push(
                  `is_${bIdx}: search(query: $is_${bIdx}, type: ISSUE, first: 4) { nodes { ${BOT_CLOSED_ISSUE_FIELDS_FRAGMENT} } }`
                );
              }
            }

            if (aliases.length === 0) return;

            const sQuery = `query(${varDecls.join(', ')}) { rateLimit { cost } ${aliases.join('\n')} }`;
            try {
              const sResp = await fetch(`${API_BASE}/graphql`, {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${token}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({ query: sQuery, variables: vars }),
                signal: options.signal,
              });
              if (!sResp.ok) return;
              const sJson = (await sResp.json()) as {
                data?: Record<string, GraphQLSearchConnection<unknown> & { cost?: number }>;
              };
              const sd = sJson.data ?? {};
              totalCost += Number(sd.rateLimit?.cost ?? 1);

              for (const bIdx of chunkIndices) {
                const pcNodes = (sd[`pc_${bIdx}`]?.nodes ?? []) as Array<GraphQLBotPrNode | null>;
                for (const n of pcNodes) {
                  if (n && typeof n.number === 'number') stratifiedPrsCreated.push(n);
                }
                const pmNodes = (sd[`pm_${bIdx}`]?.nodes ?? []) as Array<GraphQLBotPrNode | null>;
                for (const n of pmNodes) {
                  if (n && typeof n.number === 'number') stratifiedPrsMerged.push(n);
                }
                const icNodes = (sd[`ic_${bIdx}`]?.nodes ?? []) as Array<GraphQLBotIssueNode | null>;
                for (const n of icNodes) {
                  if (n && typeof n.number === 'number') stratifiedIssuesCreated.push(n);
                }
                const isNodes = (sd[`is_${bIdx}`]?.nodes ?? []) as Array<GraphQLBotIssueNode | null>;
                for (const n of isNodes) {
                  if (n && typeof n.number === 'number') stratifiedIssuesClosed.push(n);
                }
              }
            } catch (err) {
              if ((err as Error)?.name === 'AbortError') throw err;
            }
          })
        );

        // Replace recent-only arrays with balanced stratified samples (plus keep initial top items for latest freshness!)
        const dedupByRepoNum = <
          T extends { number?: number; repository?: { nameWithOwner?: string } | null },
        >(
          list: T[]
        ): T[] => {
          const seen = new Set<string>();
          const out: T[] = [];
          for (const item of list) {
            const k = `${(item.repository?.nameWithOwner ?? '').toLowerCase()}#${item.number ?? 0}`;
            if (!seen.has(k)) {
              seen.add(k);
              out.push(item);
            }
          }
          return out;
        };

        // Prioritize evenly balanced per-bucket nodes first, and blend in top recent items without drowning earlier days
        const mergedPrsCreated = dedupByRepoNum([
          ...stratifiedPrsCreated,
          ...prsCreatedNodes.slice(0, 12),
        ]);
        const mergedPrsMerged = dedupByRepoNum([
          ...stratifiedPrsMerged,
          ...prsMergedNodes.slice(0, 10),
        ]);
        const mergedIssuesCreated = dedupByRepoNum([
          ...stratifiedIssuesCreated,
          ...issuesCreatedNodes.slice(0, 8),
        ]);
        const mergedIssuesClosed = dedupByRepoNum([
          ...stratifiedIssuesClosed,
          ...issuesClosedNodes.slice(0, 8),
        ]);

        prsCreatedNodes.length = 0;
        prsCreatedNodes.push(...mergedPrsCreated);
        prsMergedNodes.length = 0;
        prsMergedNodes.push(...mergedPrsMerged);
        issuesCreatedNodes.length = 0;
        issuesCreatedNodes.push(...mergedIssuesCreated);
        issuesClosedNodes.length = 0;
        issuesClosedNodes.push(...mergedIssuesClosed);

        // Phase C: Discover all candidate repos (org active repos + all repos seen across every bucket)
        const candidateRepoMap = new Map<
          string,
          { repoFullName: string; repoShortName: string; repoUrl: string }
        >();
        const registerCandidate = (
          full?: string | null,
          short?: string | null,
          url?: string | null
        ) => {
          if (!full) return;
          const k = full.toLowerCase();
          if (candidateRepoMap.has(k)) return;
          candidateRepoMap.set(k, {
            repoFullName: full,
            repoShortName: short || repoShortFromFullName(full),
            repoUrl: url || `https://github.com/${full}`,
          });
        };

        if (hasExplicitRepos) {
          for (const explicitRepo of normalizedSelected) {
            registerCandidate(explicitRepo);
          }
        } else {
          if (parsedScope.kind === 'repo' && parsedScope.displayScope) {
            registerCandidate(parsedScope.displayScope);
          }
          for (const r of data.ownerRepos?.repositories?.nodes ?? []) {
            if (r?.nameWithOwner) registerCandidate(r.nameWithOwner, r.name, r.url);
          }
        }
        for (const pr of [...prsCreatedNodes, ...prsMergedNodes, ...prsOpenNodes]) {
          registerCandidate(
            pr.repository?.nameWithOwner,
            pr.repository?.name,
            pr.repository?.url
          );
        }
        for (const iss of [...issuesCreatedNodes, ...issuesClosedNodes, ...triageNodes]) {
          registerCandidate(
            iss.repository?.nameWithOwner,
            iss.repository?.name,
            iss.repository?.url
          );
        }

        const candidates = Array.from(candidateRepoMap.values()).slice(0, 24);

        // Exact full-window counts per candidate repo (eliminates sampling bias in top ribbon & breakdown table!)
        const repoTotalQueries: Record<string, string> = {};
        candidates.forEach((cand, idx) => {
          const rq = `repo:${cand.repoFullName}`;
          repoTotalQueries[`r${idx}_pc`] = buildSearchString([
            rq,
            'is:pr',
            `author:${authorQualifier}`,
            `created:${fromISO}..${toISO}`,
          ]);
          repoTotalQueries[`r${idx}_pm`] = buildSearchString([
            rq,
            'is:pr',
            `author:${authorQualifier}`,
            'is:merged',
            `merged:${fromISO}..${toISO}`,
          ]);
          repoTotalQueries[`r${idx}_ic`] = buildSearchString([
            rq,
            'is:issue',
            `author:${authorQualifier}`,
            `created:${fromISO}..${toISO}`,
          ]);
          repoTotalQueries[`r${idx}_is`] = buildSearchString([
            rq,
            'is:issue',
            'is:closed',
            `commenter:${authorQualifier}`,
            `closed:${fromISO}..${toISO}`,
          ]);
        });

        const repoTotalsRes = await runGraphQLSearchCounts(
          token,
          repoTotalQueries,
          options.signal
        );
        totalCost += repoTotalsRes.cost;
        const rCounts = repoTotalsRes.counts;

        const exactReposRaw: BotExactRepoSummary[] = [];
        candidates.forEach((cand, idx) => {
          const pc = rCounts[`r${idx}_pc`] ?? 0;
          const pm = rCounts[`r${idx}_pm`] ?? 0;
          const ic = rCounts[`r${idx}_ic`] ?? 0;
          const isClosed = rCounts[`r${idx}_is`] ?? 0;
          const total = pc + pm + ic + isClosed;
          if (total <= 0) return;
          exactReposRaw.push({
            repoFullName: cand.repoFullName,
            repoShortName: cand.repoShortName,
            repoUrl: cand.repoUrl,
            prsCreated: pc,
            prsMerged: pm,
            issuesSolved: isClosed,
            issuesCreated: ic,
            triageActions: 0,
            totalActions: total,
            additions: 0,
            deletions: 0,
            firstSeenMs: safeFrom,
            lastSeenMs: safeTo,
          });
        });

        exactReposRaw.sort((a, b) => b.totalActions - a.totalActions);

        // Phase D: Exact Per-Repo × Per-Bucket created matrix for the TRUE top 8 repos
        const topRepoEntries = exactReposRaw.slice(0, 8);
        const topRepoShorts = topRepoEntries.map((r) => r.repoShortName);

        const cellCounts: Record<string, number> = {};
        if (topRepoEntries.length === 1 && parsedScope.kind === 'repo') {
          activeBucketIndices.forEach((bIdx) => {
            cellCounts[`c_0_${bIdx}`] = (bCounts[`bc_${bIdx}`] ?? 0) + (bCounts[`bi_${bIdx}`] ?? 0);
          });
        } else if (topRepoEntries.length > 0 && activeBucketIndices.length > 0) {
          const matrixQueries: Record<string, string> = {};
          topRepoEntries.forEach((repo, rIdx) => {
            for (const bIdx of activeBucketIndices) {
              const b = bucketSpecs[bIdx];
              matrixQueries[`c_${rIdx}_${bIdx}`] = buildSearchString([
                `repo:${repo.repoFullName}`,
                `author:${authorQualifier}`,
                `created:${toGitHubSearchISO(b.startMs)}..${toGitHubSearchISO(b.endMs)}`,
              ]);
            }
          });
          const matrixRes = await runGraphQLSearchCounts(token, matrixQueries, options.signal);
          totalCost += matrixRes.cost;
          Object.assign(cellCounts, matrixRes.counts);
        }

        let hasAnyOthers = false;
        const exactBuckets: BotExactTimeBucket[] = bucketSpecs.map((b, bIdx) => {
          const pc = bCounts[`bc_${bIdx}`] ?? 0;
          const pm = bCounts[`bm_${bIdx}`] ?? 0;
          const ic = bCounts[`bi_${bIdx}`] ?? 0;
          const isClosed = bCounts[`bs_${bIdx}`] ?? 0;
          const exactCreatedTotal = pc + ic;

          const repoCounts: Record<string, number> = {};
          let topSum = 0;
          topRepoEntries.forEach((repo, rIdx) => {
            const val = cellCounts[`c_${rIdx}_${bIdx}`] ?? 0;
            repoCounts[repo.repoShortName] = val;
            topSum += val;
          });

          const residual = Math.max(0, exactCreatedTotal - topSum);
          if (residual > 0 || exactReposRaw.length > topRepoEntries.length) {
            repoCounts['Otros'] = residual;
            if (residual > 0) hasAnyOthers = true;
          }

          return {
            startMs: b.startMs,
            endMs: b.endMs,
            label: b.label,
            fullRange: b.fullRange,
            exactCreatedTotal,
            repoCounts,
            byKind: {
              pr_created: pc,
              pr_merged: pm,
              issue_solved: isClosed,
              issue_created: ic,
              triage_comment: 0,
            },
          };
        });

        if (exactReposRaw.length > 0) {
          exactRepoSummaries = exactReposRaw;
        }
        exactTimeline = {
          granularityLabel,
          topRepos: topRepoShorts,
          hasOthers: hasAnyOthers,
          buckets: exactBuckets,
        };
      }

      const events: BotActivityEvent[] = [];
      const seenEventIds = new Set<string>();
      const solvedIssueKeys = new Set<string>();
      const prCodeDiffSeen = new Set<string>();
      let totalAdditions = 0;
      let totalDeletions = 0;

      const pushUniqueEvent = (ev: BotActivityEvent) => {
        if (ev.timestamp < safeFrom || ev.timestamp > safeTo) return;
        if (seenEventIds.has(ev.id)) return;
        seenEventIds.add(ev.id);
        events.push(ev);
      };

      // 1) PRs Created in window
      for (const pr of prsCreatedNodes) {
        const repoFullName = pr.repository?.nameWithOwner;
        if (!repoFullName || typeof pr.number !== 'number' || !pr.createdAt) continue;
        const ts = Date.parse(pr.createdAt);
        if (!Number.isFinite(ts)) continue;

        const linkedIssues = normalizeGqlLinkedIssues(pr);
        const repoKey = `${repoFullName.toLowerCase()}#${pr.number}`;
        if (!prCodeDiffSeen.has(repoKey)) {
          prCodeDiffSeen.add(repoKey);
          totalAdditions += pr.additions ?? 0;
          totalDeletions += pr.deletions ?? 0;
        }

        pushUniqueEvent({
          id: `pr_created:${repoFullName.toLowerCase()}#${pr.number}`,
          kind: 'pr_created',
          timestamp: ts,
          repoFullName,
          repoShortName: pr.repository?.name || repoShortFromFullName(repoFullName),
          repoUrl: pr.repository?.url || `https://github.com/${repoFullName}`,
          number: pr.number,
          title: pr.title || `PR #${pr.number}`,
          url: pr.url || `https://github.com/${repoFullName}/pull/${pr.number}`,
          state: pr.state === 'MERGED' ? 'MERGED' : pr.state === 'CLOSED' ? 'CLOSED' : 'OPEN',
          isDraft: Boolean(pr.isDraft),
          additions: pr.additions,
          deletions: pr.deletions,
          changedFiles: pr.changedFiles,
          labels: normalizeGqlLabels(pr.labels?.nodes),
          linkedIssues: linkedIssues.length > 0 ? linkedIssues : undefined,
        });
      }

      // 2) PRs Merged in window + Issues solved via merged PRs
      for (const pr of prsMergedNodes) {
        const repoFullName = pr.repository?.nameWithOwner;
        if (!repoFullName || typeof pr.number !== 'number' || !pr.mergedAt) continue;
        const mergedTs = Date.parse(pr.mergedAt);
        if (!Number.isFinite(mergedTs)) continue;

        const linkedIssues = normalizeGqlLinkedIssues(pr);
        const repoKey = `${repoFullName.toLowerCase()}#${pr.number}`;
        if (!prCodeDiffSeen.has(repoKey)) {
          prCodeDiffSeen.add(repoKey);
          totalAdditions += pr.additions ?? 0;
          totalDeletions += pr.deletions ?? 0;
        }

        pushUniqueEvent({
          id: `pr_merged:${repoFullName.toLowerCase()}#${pr.number}`,
          kind: 'pr_merged',
          timestamp: mergedTs,
          repoFullName,
          repoShortName: pr.repository?.name || repoShortFromFullName(repoFullName),
          repoUrl: pr.repository?.url || `https://github.com/${repoFullName}`,
          number: pr.number,
          title: pr.title || `PR #${pr.number}`,
          url: pr.url || `https://github.com/${repoFullName}/pull/${pr.number}`,
          state: 'MERGED',
          additions: pr.additions,
          deletions: pr.deletions,
          changedFiles: pr.changedFiles,
          labels: normalizeGqlLabels(pr.labels?.nodes),
          linkedIssues: linkedIssues.length > 0 ? linkedIssues : undefined,
          detail:
            linkedIssues.length > 0
              ? tr('Solucionó {0}', linkedIssues.map((i) => `#${i.number}`).join(', '))
              : undefined,
        });

        // Register every linked issue closed by this merged PR as definitively solved by the bot
        for (const issue of linkedIssues) {
          const issueKey = `${issue.repoFullName.toLowerCase()}#${issue.number}`;
          if (solvedIssueKeys.has(issueKey)) continue;
          solvedIssueKeys.add(issueKey);

          const closedTsRaw = issue.closedAt ? Date.parse(issue.closedAt) : mergedTs;
          const solvedTs =
            Number.isFinite(closedTsRaw) && closedTsRaw >= safeFrom && closedTsRaw <= safeTo
              ? closedTsRaw
              : mergedTs;

          pushUniqueEvent({
            id: `issue_solved:${issueKey}`,
            kind: 'issue_solved',
            timestamp: solvedTs,
            repoFullName: issue.repoFullName,
            repoShortName: repoShortFromFullName(issue.repoFullName),
            repoUrl: `https://github.com/${issue.repoFullName}`,
            number: issue.number,
            title: issue.title,
            url: issue.url,
            state: 'CLOSED',
            labels: [],
            detail: tr('Solucionado al mergear PR #{0}', pr.number),
          });
        }
      }

      // 3) Issues created directly by the bot (e.g. tracking / batch issues)
      for (const issue of issuesCreatedNodes) {
        const repoFullName = issue.repository?.nameWithOwner;
        if (!repoFullName || typeof issue.number !== 'number' || !issue.createdAt) continue;
        const ts = Date.parse(issue.createdAt);
        if (!Number.isFinite(ts)) continue;

        pushUniqueEvent({
          id: `issue_created:${repoFullName.toLowerCase()}#${issue.number}`,
          kind: 'issue_created',
          timestamp: ts,
          repoFullName,
          repoShortName: issue.repository?.name || repoShortFromFullName(repoFullName),
          repoUrl: issue.repository?.url || `https://github.com/${repoFullName}`,
          number: issue.number,
          title: issue.title || `Issue #${issue.number}`,
          url: issue.url || `https://github.com/${repoFullName}/issues/${issue.number}`,
          state: issue.state === 'CLOSED' ? 'CLOSED' : 'OPEN',
          stateReason: issue.stateReason ?? null,
          labels: normalizeGqlLabels(issue.labels?.nodes),
        });
      }

      // 4) Issues directly closed by the bot (verified via ClosedEvent.actor)
      for (const issue of issuesClosedNodes) {
        const repoFullName = issue.repository?.nameWithOwner;
        if (!repoFullName || typeof issue.number !== 'number') continue;
        const issueKey = `${repoFullName.toLowerCase()}#${issue.number}`;
        if (solvedIssueKeys.has(issueKey)) continue;

        const closedEvents = (issue.timelineItems?.nodes ?? []).filter(
          (n): n is { createdAt?: string; actor?: { login?: string | null } | null } => Boolean(n)
        );
        const closedByBot = closedEvents.find((ce) => {
          const login = ce.actor?.login?.toLowerCase();
          return Boolean(login && parsedBot.normalizedLogins.has(login));
        });

        if (!closedByBot) continue;

        const closedTs = Date.parse(closedByBot.createdAt || issue.closedAt || '');
        if (!Number.isFinite(closedTs) || closedTs < safeFrom || closedTs > safeTo) continue;

        solvedIssueKeys.add(issueKey);
        const reasonDetail =
          issue.stateReason === 'NOT_PLANNED'
            ? tr('Cerrado directamente por el bot (duplicado / descartado)')
            : tr('Cerrado directamente por el bot como completado');

        pushUniqueEvent({
          id: `issue_solved:${issueKey}`,
          kind: 'issue_solved',
          timestamp: closedTs,
          repoFullName,
          repoShortName: issue.repository?.name || repoShortFromFullName(repoFullName),
          repoUrl: issue.repository?.url || `https://github.com/${repoFullName}`,
          number: issue.number,
          title: issue.title || `Issue #${issue.number}`,
          url: issue.url || `https://github.com/${repoFullName}/issues/${issue.number}`,
          state: 'CLOSED',
          stateReason: issue.stateReason ?? null,
          labels: normalizeGqlLabels(issue.labels?.nodes),
          detail: reasonDetail,
        });
      }

      // 5) Triage / comments left by the bot strictly inside [safeFrom, safeTo]
      for (const item of triageNodes) {
        const repoFullName = item.repository?.nameWithOwner;
        if (!repoFullName || typeof item.number !== 'number') continue;

        const matchingComments = (item.comments?.nodes ?? []).filter((c) => {
          if (!c || !c.createdAt) return false;
          const login = c.author?.login?.toLowerCase();
          if (!login || !parsedBot.normalizedLogins.has(login)) return false;
          const ts = Date.parse(c.createdAt);
          return Number.isFinite(ts) && ts >= safeFrom && ts <= safeTo;
        });

        if (matchingComments.length === 0) continue;

        // Use latest comment timestamp inside window per item so one chatty thread doesn't spam 6 identical points
        const latestComment = matchingComments[matchingComments.length - 1];
        const ts = Date.parse(latestComment?.createdAt ?? '');
        if (!Number.isFinite(ts)) continue;

        pushUniqueEvent({
          id: `triage:${repoFullName.toLowerCase()}#${item.number}`,
          kind: 'triage_comment',
          timestamp: ts,
          repoFullName,
          repoShortName: item.repository?.name || repoShortFromFullName(repoFullName),
          repoUrl: item.repository?.url || `https://github.com/${repoFullName}`,
          number: item.number,
          title: item.title || `#${item.number}`,
          url:
            item.url ||
            `https://github.com/${repoFullName}/${item.__typename === 'PullRequest' ? 'pull' : 'issues'}/${item.number}`,
          state:
            item.state === 'MERGED' ? 'MERGED' : item.state === 'CLOSED' ? 'CLOSED' : 'OPEN',
          labels: normalizeGqlLabels(item.labels?.nodes),
          detail:
            matchingComments.length > 1
              ? tr('{0} comentarios / acciones de triage en el rango', matchingComments.length)
              : item.__typename === 'PullRequest'
                ? tr('Comentario / revisión automática en PR')
                : tr('Triage / comentario automático en issue'),
        });
      }

      events.sort((a, b) => a.timestamp - b.timestamp);

      // Build currently active OPEN PRs list ("Trabajando ahora mismo")
      const activeOpenPrs: BotActiveWorkItem[] = prsOpenNodes
        .filter((pr) => Boolean(pr.repository?.nameWithOwner && typeof pr.number === 'number'))
        .map((pr) => {
          const repoFullName = pr.repository?.nameWithOwner ?? '';
          return {
            repoFullName,
            repoShortName: pr.repository?.name || repoShortFromFullName(repoFullName),
            number: pr.number ?? 0,
            title: pr.title || `PR #${pr.number}`,
            url: pr.url || `https://github.com/${repoFullName}/pull/${pr.number}`,
            isDraft: Boolean(pr.isDraft),
            createdAt: pr.createdAt ?? new Date().toISOString(),
            updatedAt: pr.updatedAt ?? pr.createdAt ?? new Date().toISOString(),
            additions: pr.additions,
            deletions: pr.deletions,
            changedFiles: pr.changedFiles,
            labels: normalizeGqlLabels(pr.labels?.nodes),
            linkedIssues: normalizeGqlLinkedIssues(pr),
          };
        });

      const { hops } = computeBotTransitions(events);
      const sampledRepoSummaries = computeBotRepoSummaries(events);
      const sampledRepoMap = new Map(
        sampledRepoSummaries.map((r) => [r.repoFullName.toLowerCase(), r])
      );

      // Enrich exact GraphQL per-repo counts with observed timestamps & sampled code diff metrics
      // (keep `totalActions` equal to exact actions + included triage so breakdown columns match ribbon)
      const enrichedExactRepos = exactRepoSummaries?.map((repo) => {
        const sampled = sampledRepoMap.get(repo.repoFullName.toLowerCase());
        const triageActions = sampled?.triageActions ?? repo.triageActions;
        const exactCoreActions =
          repo.prsCreated + repo.prsMerged + repo.issuesSolved + repo.issuesCreated;
        return {
          ...repo,
          triageActions,
          totalActions: exactCoreActions + triageActions,
          additions: sampled?.additions ?? repo.additions,
          deletions: sampled?.deletions ?? repo.deletions,
          firstSeenMs: sampled?.firstSeenMs ?? repo.firstSeenMs,
          lastSeenMs: sampled?.lastSeenMs ?? repo.lastSeenMs,
        };
      });

      const sampledReposVisited = new Set(events.map((e) => e.repoFullName.toLowerCase())).size;
      const reposVisited = enrichedExactRepos
        ? enrichedExactRepos.length
        : sampledReposVisited;
      const prsCreatedInEvs = events.filter((e) => e.kind === 'pr_created');
      const sampledIssuesSolved = events.filter((e) => e.kind === 'issue_solved').length;
      const exactPrsOpenInRange = (
        data as Record<string, { issueCount?: number } | undefined>
      ).prsOpenInRange?.issueCount;

      const report: BotMonitorReport = {
        botHandle: parsedBot.displayHandle,
        resolvedQueryAuthor: authorQualifier,
        scope: parsedScope.displayScope,
        selectedRepos: hasExplicitRepos ? normalizedSelected : undefined,
        fromMs: safeFrom,
        toMs: safeTo,
        fetchedAt: Date.now(),
        source: 'graphql',
        graphqlCost: totalCost,
        isDemo: false,
        truncated: stillTruncated,
        samplingStrategy,
        totals: {
          prsCreated: Math.max(data.prsCreated?.issueCount ?? 0, prsCreatedInEvs.length),
          prsMerged: Math.max(
            data.prsMerged?.issueCount ?? 0,
            events.filter((e) => e.kind === 'pr_merged').length
          ),
          prsOpenInRange:
            typeof exactPrsOpenInRange === 'number'
              ? exactPrsOpenInRange
              : prsCreatedInEvs.filter((e) => e.state === 'OPEN').length,
          issuesSolved: isHighVolume
            ? Math.max(sampledIssuesSolved, data.issuesClosed?.issueCount ?? 0)
            : sampledIssuesSolved,
          issuesCreated: Math.max(
            data.issuesCreated?.issueCount ?? 0,
            events.filter((e) => e.kind === 'issue_created').length
          ),
          triageActions: events.filter((e) => e.kind === 'triage_comment').length,
          reposVisited,
          repoSwitches: hops.length,
          additions: totalAdditions,
          deletions: totalDeletions,
        },
        events,
        activeOpenPrs,
        exactRepoSummaries: enrichedExactRepos,
        exactTimeline,
      };

      return { report, rawMatchCount };
    };

    const primaryAttempt = await runGraphQLAttempt(parsedBot.primarySearchAuthor);
    if (
      primaryAttempt.rawMatchCount === 0 &&
      parsedBot.fallbackSearchAuthor !== parsedBot.primarySearchAuthor
    ) {
      const fallbackAttempt = await runGraphQLAttempt(parsedBot.fallbackSearchAuthor);
      if (fallbackAttempt.rawMatchCount > 0) {
        setCachedBotReport(cacheKey, fallbackAttempt.report);
        return fallbackAttempt.report;
      }
    }

    setCachedBotReport(cacheKey, primaryAttempt.report);
    return primaryAttempt.report;
  }

  // ==================== FALLBACK WITHOUT TOKEN: REST SEARCH ====================
  interface RestSearchItem {
    number: number;
    title: string;
    html_url: string;
    repository_url: string;
    state: 'open' | 'closed';
    draft?: boolean;
    body?: string | null;
    created_at: string;
    updated_at: string;
    closed_at: string | null;
    state_reason?: string | null;
    pull_request?: { merged_at?: string | null; html_url?: string };
    labels?: Array<{ name?: string; color?: string }>;
  }

  interface RestSearchResp {
    total_count: number;
    incomplete_results: boolean;
    items: RestSearchItem[];
  }

  const runRestSearch = (q: string, perPage = 100): Promise<RestSearchResp> =>
    searchQueue.enqueue(
      () =>
        githubFetch<RestSearchResp>(
          `/search/issues?q=${encodeURIComponent(q)}&per_page=${perPage}`,
          'search',
          options.signal
        ),
      options.signal
    );

  const repoFullFromApiUrl = (repositoryUrl: string): string => {
    const marker = '/repos/';
    const idx = repositoryUrl.indexOf(marker);
    return idx >= 0 ? repositoryUrl.slice(idx + marker.length) : repositoryUrl;
  };

  const runRestAttempt = async (
    authorQualifier: string
  ): Promise<{ report: BotMonitorReport; rawMatchCount: number }> => {
    const scopeQ = effectiveScopeQualifier;
    const prsCreatedResp = await runRestSearch(
      buildSearchString([
        scopeQ,
        'is:pr',
        `author:${authorQualifier}`,
        `created:${fromISO}..${toISO}`,
        'sort:created-desc',
      ])
    );
    const prsMergedResp = await runRestSearch(
      buildSearchString([
        scopeQ,
        'is:pr',
        `author:${authorQualifier}`,
        'is:merged',
        `merged:${fromISO}..${toISO}`,
        'sort:updated-desc',
      ])
    );
    const issuesCreatedResp = await runRestSearch(
      buildSearchString([
        scopeQ,
        'is:issue',
        `author:${authorQualifier}`,
        `created:${fromISO}..${toISO}`,
        'sort:created-desc',
      ])
    );
    const issuesClosedResp = await runRestSearch(
      buildSearchString([
        scopeQ,
        'is:issue',
        'is:closed',
        `commenter:${authorQualifier}`,
        `closed:${fromISO}..${toISO}`,
        'sort:updated-desc',
      ])
    );

    const rawMatchCount =
      prsCreatedResp.total_count +
      prsMergedResp.total_count +
      issuesCreatedResp.total_count +
      issuesClosedResp.total_count;

    const events: BotActivityEvent[] = [];
    const seenEventIds = new Set<string>();
    const solvedIssueKeys = new Set<string>();

    const pushUnique = (ev: BotActivityEvent) => {
      if (ev.timestamp < safeFrom || ev.timestamp > safeTo) return;
      if (seenEventIds.has(ev.id)) return;
      seenEventIds.add(ev.id);
      events.push(ev);
    };

    const parseLabels = (raw?: Array<{ name?: string; color?: string }>): BotActivityLabel[] =>
      (raw ?? [])
        .filter((l): l is { name: string; color?: string } => Boolean(l?.name))
        .slice(0, 6)
        .map((l) => ({ name: l.name, color: l.color }));

    for (const item of prsCreatedResp.items) {
      const repoFullName = repoFullFromApiUrl(item.repository_url);
      const ts = Date.parse(item.created_at);
      if (!Number.isFinite(ts)) continue;
      const isMerged = Boolean(item.pull_request?.merged_at);
      const bodyRefs = extractLinkedIssueNumbersFromBody(item.body, repoFullName).map((r) => ({
        number: r.number,
        title: `Issue #${r.number}`,
        url: `https://github.com/${r.repoFullName}/issues/${r.number}`,
        repoFullName: r.repoFullName,
        state: (isMerged ? 'CLOSED' : 'OPEN') as 'OPEN' | 'CLOSED',
      }));

      pushUnique({
        id: `pr_created:${repoFullName.toLowerCase()}#${item.number}`,
        kind: 'pr_created',
        timestamp: ts,
        repoFullName,
        repoShortName: repoShortFromFullName(repoFullName),
        repoUrl: `https://github.com/${repoFullName}`,
        number: item.number,
        title: item.title,
        url: item.html_url,
        state: isMerged ? 'MERGED' : item.state === 'closed' ? 'CLOSED' : 'OPEN',
        isDraft: Boolean(item.draft),
        labels: parseLabels(item.labels),
        linkedIssues: bodyRefs.length > 0 ? bodyRefs : undefined,
      });
    }

    for (const item of prsMergedResp.items) {
      const repoFullName = repoFullFromApiUrl(item.repository_url);
      const mergedAtRaw = item.pull_request?.merged_at || item.closed_at || item.updated_at;
      const ts = Date.parse(mergedAtRaw);
      if (!Number.isFinite(ts)) continue;
      const bodyRefs = extractLinkedIssueNumbersFromBody(item.body, repoFullName).map((r) => ({
        number: r.number,
        title: `Issue #${r.number}`,
        url: `https://github.com/${r.repoFullName}/issues/${r.number}`,
        repoFullName: r.repoFullName,
        state: 'CLOSED' as const,
      }));

      pushUnique({
        id: `pr_merged:${repoFullName.toLowerCase()}#${item.number}`,
        kind: 'pr_merged',
        timestamp: ts,
        repoFullName,
        repoShortName: repoShortFromFullName(repoFullName),
        repoUrl: `https://github.com/${repoFullName}`,
        number: item.number,
        title: item.title,
        url: item.html_url,
        state: 'MERGED',
        labels: parseLabels(item.labels),
        linkedIssues: bodyRefs.length > 0 ? bodyRefs : undefined,
      });

      for (const issueRef of bodyRefs) {
        const key = `${issueRef.repoFullName.toLowerCase()}#${issueRef.number}`;
        if (solvedIssueKeys.has(key)) continue;
        solvedIssueKeys.add(key);
        pushUnique({
          id: `issue_solved:${key}`,
          kind: 'issue_solved',
          timestamp: ts,
          repoFullName: issueRef.repoFullName,
          repoShortName: repoShortFromFullName(issueRef.repoFullName),
          repoUrl: `https://github.com/${issueRef.repoFullName}`,
          number: issueRef.number,
          title: tr('Issue #{0} (enlazado en PR #{1})', issueRef.number, item.number),
          url: issueRef.url,
          state: 'CLOSED',
          labels: [],
          detail: tr('Referenciado con Fixes/Closes en PR #{0}', item.number),
        });
      }
    }

    for (const item of issuesCreatedResp.items) {
      const repoFullName = repoFullFromApiUrl(item.repository_url);
      const ts = Date.parse(item.created_at);
      if (!Number.isFinite(ts)) continue;
      pushUnique({
        id: `issue_created:${repoFullName.toLowerCase()}#${item.number}`,
        kind: 'issue_created',
        timestamp: ts,
        repoFullName,
        repoShortName: repoShortFromFullName(repoFullName),
        repoUrl: `https://github.com/${repoFullName}`,
        number: item.number,
        title: item.title,
        url: item.html_url,
        state: item.state === 'closed' ? 'CLOSED' : 'OPEN',
        stateReason: item.state_reason ?? null,
        labels: parseLabels(item.labels),
      });
    }

    for (const item of issuesClosedResp.items) {
      const repoFullName = repoFullFromApiUrl(item.repository_url);
      const ts = Date.parse(item.closed_at || item.updated_at);
      if (!Number.isFinite(ts)) continue;
      const key = `${repoFullName.toLowerCase()}#${item.number}`;
      if (solvedIssueKeys.has(key)) continue;
      solvedIssueKeys.add(key);

      pushUnique({
        id: `issue_solved:${key}`,
        kind: 'issue_solved',
        timestamp: ts,
        repoFullName,
        repoShortName: repoShortFromFullName(repoFullName),
        repoUrl: `https://github.com/${repoFullName}`,
        number: item.number,
        title: item.title,
        url: item.html_url,
        state: 'CLOSED',
        stateReason: item.state_reason ?? null,
        labels: parseLabels(item.labels),
        detail: tr('Issue cerrado con participación directa del bot'),
      });
    }

    events.sort((a, b) => a.timestamp - b.timestamp);

    const activeOpenPrs: BotActiveWorkItem[] = prsCreatedResp.items
      .filter((item) => item.state === 'open')
      .map((item) => {
        const repoFullName = repoFullFromApiUrl(item.repository_url);
        return {
          repoFullName,
          repoShortName: repoShortFromFullName(repoFullName),
          number: item.number,
          title: item.title,
          url: item.html_url,
          isDraft: Boolean(item.draft),
          createdAt: item.created_at,
          updatedAt: item.updated_at,
          labels: parseLabels(item.labels),
          linkedIssues: extractLinkedIssueNumbersFromBody(item.body, repoFullName).map((r) => ({
            number: r.number,
            title: `Issue #${r.number}`,
            url: `https://github.com/${r.repoFullName}/issues/${r.number}`,
            repoFullName: r.repoFullName,
            state: 'OPEN' as const,
          })),
        };
      });

    const { hops } = computeBotTransitions(events);
    const reposVisited = new Set(events.map((e) => e.repoFullName.toLowerCase())).size;
    const prsCreatedInEvs = events.filter((e) => e.kind === 'pr_created');

    const restTruncated = [prsCreatedResp, prsMergedResp, issuesCreatedResp, issuesClosedResp]
      .some(result => result.incomplete_results || result.total_count > result.items.length);

    const report: BotMonitorReport = {
      botHandle: parsedBot.displayHandle,
      resolvedQueryAuthor: authorQualifier,
      scope: parsedScope.displayScope,
      selectedRepos: hasExplicitRepos ? normalizedSelected : undefined,
      fromMs: safeFrom,
      toMs: safeTo,
      fetchedAt: Date.now(),
      source: 'rest',
      graphqlCost: 0,
      isDemo: false,
      truncated: restTruncated,
      samplingStrategy: restTruncated ? 'recent_only' : 'complete',
      totals: {
        prsCreated: prsCreatedResp.total_count,
        prsMerged: prsMergedResp.total_count,
        prsOpenInRange: prsCreatedInEvs.filter((e) => e.state === 'OPEN').length,
        issuesSolved: restTruncated
          ? Math.max(events.filter((e) => e.kind === 'issue_solved').length, issuesClosedResp.total_count)
          : events.filter((e) => e.kind === 'issue_solved').length,
        issuesCreated: issuesCreatedResp.total_count,
        triageActions: 0,
        reposVisited,
        repoSwitches: hops.length,
        additions: 0,
        deletions: 0,
      },
      events,
      activeOpenPrs,
    };

    return { report, rawMatchCount };
  };

  const primaryRest = await runRestAttempt(parsedBot.primarySearchAuthor);
  if (
    primaryRest.rawMatchCount === 0 &&
    parsedBot.fallbackSearchAuthor !== parsedBot.primarySearchAuthor
  ) {
    const fallbackRest = await runRestAttempt(parsedBot.fallbackSearchAuthor);
    if (fallbackRest.rawMatchCount > 0) {
      setCachedBotReport(cacheKey, fallbackRest.report);
      return fallbackRest.report;
    }
  }

  setCachedBotReport(cacheKey, primaryRest.report);
  return primaryRest.report;
}

/**
 * Fetches exact Backlog Sanitation analytics for an organization / repository family via
 * batched GitHub GraphQL `search(..., type: ISSUE) { issueCount }` queries:
 *  - Excludes merge-train noise (`NOT in:title "Integration batch"` or custom pattern) from all real PR metrics
 *  - Tracks integration batch PRs separately as merge-train load
 *  - Auto-detects two milestones: bot start (`sort:created-asc`) & merge-train start
 *  - Builds exact time-series buckets (PRs created/merged/closed, Issues created/closed, batch PRs)
 *  - Evaluates up to 12 top repos in the family (including stuck repos with NO bot coverage)
 * Cached for 15 minutes in localStorage; zero calls to unauthenticated REST `/search/issues`.
 */
export async function fetchBotBacklogSanitation(options: {
  botHandle: string;
  scope?: string;
  selectedRepos?: string[];
  fromMs: number;
  toMs: number;
  batchPattern?: string;
  knownRepos?: Array<{ repoFullName: string; repoShortName: string; repoUrl: string }>;
  forceRefresh?: boolean;
  signal?: AbortSignal;
}): Promise<BotBacklogSanitationReport> {
  const token = getStoredToken();
  if (!token) {
    throw new GitHubApiError(
      tr('«Saneamiento del Backlog» requiere un GitHub Token para ejecutar consultas exactas por tramos en GraphQL sin saturar el límite REST (10 req/min).'),
      401,
      'unknown'
    );
  }

  const parsedBot = parseBotHandle(options.botHandle);
  if (!parsedBot) {
    throw new GitHubApiError(
      tr('Introduce un bot o usuario de GitHub válido (ej. autocraft-bot[bot]).'),
      400,
      'unknown'
    );
  }

  const parsedScope = parseScopeInput(options.scope ?? '');
  const normalizedSelected = normalizeSelectedRepos(options.selectedRepos);
  const hasExplicitRepos = normalizedSelected.length > 0;
  const batchPattern =
    options.batchPattern !== undefined ? options.batchPattern.trim() : DEFAULT_BATCH_PATTERN;
  const batchExcQ = buildBatchExclusionQualifier(batchPattern);
  const batchIncQ = buildBatchInclusionQualifier(batchPattern);

  const safeFrom = Math.min(options.fromMs, options.toMs - 60_000);
  const safeTo = Math.max(options.toMs, safeFrom + 60_000);
  const fromISO = toGitHubSearchISO(safeFrom);
  const toISO = toGitHubSearchISO(safeTo);

  const fromMin = Math.floor(safeFrom / 60_000);
  const toMin = Math.floor(safeTo / 60_000);
  const selectedKey = hasExplicitRepos
    ? [...normalizedSelected].map((r) => r.toLowerCase()).sort().join(',')
    : '';
  const cacheKey = `${parsedBot.slug.toLowerCase()}|${parsedScope.displayScope.toLowerCase()}|${selectedKey}|${batchPattern.toLowerCase()}|${fromMin}|${toMin}`;

  if (!options.forceRefresh) {
    const cached = getCachedSanitationReport(cacheKey);
    if (cached) return cached;
  }

  const isOrgScope =
    !hasExplicitRepos && parsedScope.kind === 'org' && Boolean(parsedScope.displayScope);
  const scopeQ = hasExplicitRepos
    ? buildExplicitReposQualifier(normalizedSelected)
    : isOrgScope
      ? buildSearchString([parsedScope.qualifier, 'archived:false'])
      : parsedScope.qualifier;

  // ==================== STEP 1: Milestones, Current Open Queues & Family Repo Discovery ====================
  const qFirstBotPrimary = buildSearchString([
    scopeQ,
    `author:${parsedBot.primarySearchAuthor}`,
    'sort:created-asc',
  ]);
  const qFirstBotFallback = buildSearchString([
    scopeQ,
    `author:${parsedBot.fallbackSearchAuthor}`,
    'sort:created-asc',
  ]);
  const qOpenPrsReal = buildSearchString([scopeQ, 'is:pr', 'is:open', batchExcQ]);
  const qOpenIssues = buildSearchString([scopeQ, 'is:issue', 'is:open']);

  const varDecls: string[] = [
    '$qFirstBotPrimary: String!',
    '$qFirstBotFallback: String!',
    '$qOpenPrsReal: String!',
    '$qOpenIssues: String!',
  ];
  const step1Vars: Record<string, string> = {
    qFirstBotPrimary,
    qFirstBotFallback,
    qOpenPrsReal,
    qOpenIssues,
  };

  let batchFields = '';
  if (batchIncQ) {
    varDecls.push('$qFirstBatchPrimary: String!', '$qFirstBatchFallback: String!', '$qOpenBatches: String!');
    step1Vars.qFirstBatchPrimary = buildSearchString([
      scopeQ,
      'is:pr',
      `author:${parsedBot.primarySearchAuthor}`,
      batchIncQ,
      'sort:created-asc',
    ]);
    step1Vars.qFirstBatchFallback = buildSearchString([
      scopeQ,
      'is:pr',
      `author:${parsedBot.fallbackSearchAuthor}`,
      batchIncQ,
      'sort:created-asc',
    ]);
    step1Vars.qOpenBatches = buildSearchString([scopeQ, 'is:pr', 'is:open', batchIncQ]);
    batchFields = `
      firstBatchPrimary: search(query: $qFirstBatchPrimary, type: ISSUE, first: 1) {
        issueCount
        nodes { ... on PullRequest { createdAt } }
      }
      firstBatchFallback: search(query: $qFirstBatchFallback, type: ISSUE, first: 1) {
        issueCount
        nodes { ... on PullRequest { createdAt } }
      }
      openBatchPrsNow: search(query: $qOpenBatches, type: ISSUE) { issueCount }
    `;
  }

  let ownerReposField = '';
  if (isOrgScope) {
    varDecls.push('$ownerLogin: String!');
    step1Vars.ownerLogin = parsedScope.displayScope;
    ownerReposField = `
      ownerRepos: repositoryOwner(login: $ownerLogin) {
        repositories(first: 30, orderBy: { field: PUSHED_AT, direction: DESC }) {
          nodes {
            nameWithOwner
            name
            url
            isArchived
            issues(states: OPEN) { totalCount }
            pullRequests(states: OPEN) { totalCount }
          }
        }
      }
    `;
  }

  const step1Query = `
    query(${varDecls.join(', ')}) {
      rateLimit { cost }
      firstBotPrimary: search(query: $qFirstBotPrimary, type: ISSUE, first: 1) {
        issueCount
        nodes {
          ... on PullRequest { createdAt }
          ... on Issue { createdAt }
        }
      }
      firstBotFallback: search(query: $qFirstBotFallback, type: ISSUE, first: 1) {
        issueCount
        nodes {
          ... on PullRequest { createdAt }
          ... on Issue { createdAt }
        }
      }
      openPrsRealNow: search(query: $qOpenPrsReal, type: ISSUE) { issueCount }
      openIssuesNow: search(query: $qOpenIssues, type: ISSUE) { issueCount }
      ${batchFields}
      ${ownerReposField}
    }
  `;

  const step1Resp = await fetch(`${API_BASE}/graphql`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query: step1Query, variables: step1Vars }),
    signal: options.signal,
  });

  if (step1Resp.status === 401) {
    throw new GitHubApiError(
      tr('Tu GitHub Token no es válido o ha caducado (HTTP 401).'),
      401,
      'unknown'
    );
  }
  if (step1Resp.status === 403 || step1Resp.status === 429) {
    const resetRaw = step1Resp.headers.get('x-ratelimit-reset');
    throw new GitHubApiError(
      tr('Se alcanzó el límite de peticiones de GitHub GraphQL.'),
      step1Resp.status,
      'rate_limit',
      resetRaw ? Number(resetRaw) * 1000 : null,
      'core'
    );
  }
  if (!step1Resp.ok) {
    throw new GitHubApiError(
      tr('Error consultando Saneamiento del Backlog en GitHub GraphQL (HTTP {0}).', step1Resp.status),
      step1Resp.status,
      'unknown'
    );
  }

  interface FirstNodeConn {
    issueCount?: number;
    nodes?: Array<{ createdAt?: string } | null>;
  }
  interface OwnerRepoNode {
    nameWithOwner?: string;
    name?: string;
    url?: string;
    isArchived?: boolean;
    issues?: { totalCount?: number } | null;
    pullRequests?: { totalCount?: number } | null;
  }

  const step1Json = (await step1Resp.json()) as {
    data?: {
      rateLimit?: { cost?: number };
      firstBotPrimary?: FirstNodeConn;
      firstBotFallback?: FirstNodeConn;
      firstBatchPrimary?: FirstNodeConn;
      firstBatchFallback?: FirstNodeConn;
      openPrsRealNow?: { issueCount?: number };
      openIssuesNow?: { issueCount?: number };
      openBatchPrsNow?: { issueCount?: number };
      ownerRepos?: { repositories?: { nodes?: Array<OwnerRepoNode | null> } | null } | null;
    };
    errors?: Array<{ message?: string }>;
  };

  if (!step1Json.data && step1Json.errors?.length) {
    throw new GitHubApiError(
      step1Json.errors[0]?.message ?? tr('Error al consultar Saneamiento del Backlog en GraphQL.'),
      422,
      'unknown'
    );
  }

  const d1 = step1Json.data ?? {};
  let totalCost = Number(d1.rateLimit?.cost ?? 1);

  const primaryBotCount = d1.firstBotPrimary?.issueCount ?? 0;
  const fallbackBotCount = d1.firstBotFallback?.issueCount ?? 0;
  const useFallbackAuthor = primaryBotCount === 0 && fallbackBotCount > 0;
  const resolvedAuthor = useFallbackAuthor
    ? parsedBot.fallbackSearchAuthor
    : parsedBot.primarySearchAuthor;

  const firstBotCreatedStr = (
    useFallbackAuthor ? d1.firstBotFallback?.nodes?.[0] : d1.firstBotPrimary?.nodes?.[0]
  )?.createdAt;
  const botStartMs =
    firstBotCreatedStr && Number.isFinite(Date.parse(firstBotCreatedStr))
      ? Date.parse(firstBotCreatedStr)
      : null;

  const firstBatchCreatedStr = (
    useFallbackAuthor ? d1.firstBatchFallback?.nodes?.[0] : d1.firstBatchPrimary?.nodes?.[0]
  )?.createdAt;
  const mergeTrainStartMs =
    firstBatchCreatedStr && Number.isFinite(Date.parse(firstBatchCreatedStr))
      ? Date.parse(firstBatchCreatedStr)
      : null;

  const openPrsRealNow = Number(d1.openPrsRealNow?.issueCount ?? 0);
  const openIssuesNow = Number(d1.openIssuesNow?.issueCount ?? 0);
  const openBatchPrsNow = Number(d1.openBatchPrsNow?.issueCount ?? 0);

  // ==================== STEP 2: Exact Time-Series Buckets ====================
  const { specs: bucketSpecs, granularityLabel } = buildSanitationBucketGrid(safeFrom, safeTo);
  const bucketQueries: Record<string, string> = {};

  bucketSpecs.forEach((b, i) => {
    const bFrom = toGitHubSearchISO(b.startMs);
    const bTo = toGitHubSearchISO(b.endMs);
    bucketQueries[`b${i}_pc`] = buildSearchString([
      scopeQ,
      'is:pr',
      batchExcQ,
      `created:${bFrom}..${bTo}`,
    ]);
    bucketQueries[`b${i}_pm`] = buildSearchString([
      scopeQ,
      'is:pr',
      'is:merged',
      batchExcQ,
      `merged:${bFrom}..${bTo}`,
    ]);
    bucketQueries[`b${i}_pcl`] = buildSearchString([
      scopeQ,
      'is:pr',
      'is:closed',
      batchExcQ,
      `closed:${bFrom}..${bTo}`,
    ]);
    bucketQueries[`b${i}_ic`] = buildSearchString([
      scopeQ,
      'is:issue',
      `created:${bFrom}..${bTo}`,
    ]);
    bucketQueries[`b${i}_icl`] = buildSearchString([
      scopeQ,
      'is:issue',
      'is:closed',
      `closed:${bFrom}..${bTo}`,
    ]);
    if (batchIncQ) {
      bucketQueries[`b${i}_bp`] = buildSearchString([
        scopeQ,
        'is:pr',
        batchIncQ,
        `created:${bFrom}..${bTo}`,
      ]);
    }
  });

  // If the custom window ends significantly in the past (>1h before now), fetch post-window flow
  // so Vista B anchors accurately to `openAt(toMs)` instead of today's live open count
  const nowMs = Date.now();
  const isHistoricalWindow = nowMs - safeTo > 60 * 60 * 1000;
  if (isHistoricalWindow) {
    const afterFromISO = toGitHubSearchISO(safeTo + 1000);
    const afterToISO = toGitHubSearchISO(nowMs);
    bucketQueries.after_pc = buildSearchString([scopeQ, 'is:pr', batchExcQ, `created:${afterFromISO}..${afterToISO}`]);
    bucketQueries.after_pcl = buildSearchString([scopeQ, 'is:pr', 'is:closed', batchExcQ, `closed:${afterFromISO}..${afterToISO}`]);
    bucketQueries.after_ic = buildSearchString([scopeQ, 'is:issue', `created:${afterFromISO}..${afterToISO}`]);
    bucketQueries.after_icl = buildSearchString([scopeQ, 'is:issue', 'is:closed', `closed:${afterFromISO}..${afterToISO}`]);
  }

  const bucketRes = await runGraphQLSearchCounts(token, bucketQueries, options.signal);
  totalCost += bucketRes.cost;
  const bc = bucketRes.counts;

  const openPrsRealAtWindowEnd = isHistoricalWindow
    ? Math.max(0, openPrsRealNow - (bc.after_pc ?? 0) + (bc.after_pcl ?? 0))
    : openPrsRealNow;
  const openIssuesAtWindowEnd = isHistoricalWindow
    ? Math.max(0, openIssuesNow - (bc.after_ic ?? 0) + (bc.after_icl ?? 0))
    : openIssuesNow;

  const buckets: SanitationTimeBucket[] = bucketSpecs.map((b, i) => {
    const prsMerged = bc[`b${i}_pm`] ?? 0;
    const prsClosed = Math.max(prsMerged, bc[`b${i}_pcl`] ?? 0);
    return {
      startMs: b.startMs,
      endMs: b.endMs,
      label: b.label,
      fullRange: b.fullRange,
      prsCreated: bc[`b${i}_pc`] ?? 0,
      prsMerged,
      prsClosed,
      issuesCreated: bc[`b${i}_ic`] ?? 0,
      issuesClosed: bc[`b${i}_icl`] ?? 0,
      batchPrs: batchIncQ ? bc[`b${i}_bp`] ?? 0 : 0,
    };
  });

  // ==================== STEP 3: Family Repo Sanitation Matrix (up to 12 top repos) ====================
  interface CandidateRepoInfo {
    repoFullName: string;
    repoShortName: string;
    repoUrl: string;
    knownOpenIssues?: number;
    priorityScore: number;
  }

  const candidateMap = new Map<string, CandidateRepoInfo>();

  if (hasExplicitRepos) {
    normalizedSelected.forEach((fullName, idx) => {
      candidateMap.set(fullName.toLowerCase(), {
        repoFullName: fullName,
        repoShortName: repoShortFromFullName(fullName),
        repoUrl: `https://github.com/${fullName}`,
        priorityScore: 1_000_000 - idx,
      });
    });
  } else {
    if (parsedScope.kind === 'repo' && parsedScope.displayScope) {
      candidateMap.set(parsedScope.displayScope.toLowerCase(), {
        repoFullName: parsedScope.displayScope,
        repoShortName: repoShortFromFullName(parsedScope.displayScope),
        repoUrl: `https://github.com/${parsedScope.displayScope}`,
        knownOpenIssues: openIssuesNow,
        priorityScore: 1_000_000,
      });
    }

    for (const node of d1.ownerRepos?.repositories?.nodes ?? []) {
      if (!node?.nameWithOwner || node.isArchived) continue;
      const oIssues = Number(node.issues?.totalCount ?? 0);
      const oPrs = Number(node.pullRequests?.totalCount ?? 0);
      candidateMap.set(node.nameWithOwner.toLowerCase(), {
        repoFullName: node.nameWithOwner,
        repoShortName: node.name || repoShortFromFullName(node.nameWithOwner),
        repoUrl: node.url || `https://github.com/${node.nameWithOwner}`,
        knownOpenIssues: oIssues,
        priorityScore: oIssues + oPrs * 1.5,
      });
    }

    for (const known of options.knownRepos ?? []) {
      const k = known.repoFullName.toLowerCase();
      const existing = candidateMap.get(k);
      if (existing) {
        // Boost bot-visited repos slightly so both active and stuck-without-bot repos appear together
        existing.priorityScore += 50;
      } else {
        candidateMap.set(k, {
          repoFullName: known.repoFullName,
          repoShortName: known.repoShortName,
          repoUrl: known.repoUrl,
          priorityScore: 40,
        });
      }
    }
  }

  const selectedRepos = Array.from(candidateMap.values())
    .sort((a, b) => b.priorityScore - a.priorityScore)
    .slice(0, 12);

  // Align phase split boundary strictly to the exact bucket start used by `computeSanitationComparison`
  // so global KPIs and per-repo Matrix rows agree 1:1 (including when soloing a single repo!)
  const { splitIndex: alignedSplitIdx } = resolveSanitationSplitIndex(bucketSpecs, botStartMs);
  const phaseSplitMs =
    alignedSplitIdx >= 1 && alignedSplitIdx < bucketSpecs.length
      ? bucketSpecs[alignedSplitIdx].startMs
      : Math.round((safeFrom + safeTo) / 2);

  const earlyToISO = toGitHubSearchISO(Math.max(safeFrom, phaseSplitMs - 1000));
  const recentFromISO = toGitHubSearchISO(phaseSplitMs);

  const repoQueries: Record<string, string> = {};
  selectedRepos.forEach((repo, idx) => {
    const rq = `repo:${repo.repoFullName}`;
    repoQueries[`r${idx}_op`] = buildSearchString([rq, 'is:pr', 'is:open', batchExcQ]);
    if (repo.knownOpenIssues === undefined) {
      repoQueries[`r${idx}_oi`] = buildSearchString([rq, 'is:issue', 'is:open']);
    }
    if (batchIncQ) {
      repoQueries[`r${idx}_ob`] = buildSearchString([rq, 'is:pr', 'is:open', batchIncQ]);
      repoQueries[`r${idx}_bb`] = buildSearchString([
        rq,
        'is:pr',
        `author:${resolvedAuthor}`,
        batchIncQ,
        `created:${fromISO}..${toISO}`,
      ]);
    }
    // Early phase
    repoQueries[`r${idx}_epc`] = buildSearchString([
      rq,
      'is:pr',
      batchExcQ,
      `created:${fromISO}..${earlyToISO}`,
    ]);
    repoQueries[`r${idx}_epm`] = buildSearchString([
      rq,
      'is:pr',
      'is:merged',
      batchExcQ,
      `merged:${fromISO}..${earlyToISO}`,
    ]);
    repoQueries[`r${idx}_epcl`] = buildSearchString([
      rq,
      'is:pr',
      'is:closed',
      batchExcQ,
      `closed:${fromISO}..${earlyToISO}`,
    ]);
    repoQueries[`r${idx}_eic`] = buildSearchString([
      rq,
      'is:issue',
      `created:${fromISO}..${earlyToISO}`,
    ]);
    repoQueries[`r${idx}_eicl`] = buildSearchString([
      rq,
      'is:issue',
      'is:closed',
      `closed:${fromISO}..${earlyToISO}`,
    ]);
    // Recent phase
    repoQueries[`r${idx}_rpc`] = buildSearchString([
      rq,
      'is:pr',
      batchExcQ,
      `created:${recentFromISO}..${toISO}`,
    ]);
    repoQueries[`r${idx}_rpm`] = buildSearchString([
      rq,
      'is:pr',
      'is:merged',
      batchExcQ,
      `merged:${recentFromISO}..${toISO}`,
    ]);
    repoQueries[`r${idx}_rpcl`] = buildSearchString([
      rq,
      'is:pr',
      'is:closed',
      batchExcQ,
      `closed:${recentFromISO}..${toISO}`,
    ]);
    repoQueries[`r${idx}_ric`] = buildSearchString([
      rq,
      'is:issue',
      `created:${recentFromISO}..${toISO}`,
    ]);
    repoQueries[`r${idx}_ricl`] = buildSearchString([
      rq,
      'is:issue',
      'is:closed',
      `closed:${recentFromISO}..${toISO}`,
    ]);
    // Bot coverage in window
    repoQueries[`r${idx}_bpr`] = buildSearchString([
      rq,
      'is:pr',
      `author:${resolvedAuthor}`,
      batchExcQ,
      `created:${fromISO}..${toISO}`,
    ]);
    repoQueries[`r${idx}_bt`] = buildSearchString([
      rq,
      `commenter:${resolvedAuthor}`,
      `updated:${fromISO}..${toISO}`,
    ]);
  });

  const repoRes = await runGraphQLSearchCounts(token, repoQueries, options.signal);
  totalCost += repoRes.cost;
  const rc = repoRes.counts;

  const repos: SanitationRepoEntry[] = selectedRepos
    .map((repo, idx) => {
      const openPrsReal = rc[`r${idx}_op`] ?? 0;
      const openIssues =
        repo.knownOpenIssues !== undefined ? repo.knownOpenIssues : rc[`r${idx}_oi`] ?? 0;
      const openBatchPrs = batchIncQ ? rc[`r${idx}_ob`] ?? 0 : 0;

      const epm = rc[`r${idx}_epm`] ?? 0;
      const rpm = rc[`r${idx}_rpm`] ?? 0;

      return {
        repoFullName: repo.repoFullName,
        repoShortName: repo.repoShortName,
        repoUrl: repo.repoUrl,
        openPrsReal,
        openIssues,
        openBatchPrs,
        early: {
          prsCreated: rc[`r${idx}_epc`] ?? 0,
          prsMerged: epm,
          prsClosed: Math.max(epm, rc[`r${idx}_epcl`] ?? 0),
          issuesCreated: rc[`r${idx}_eic`] ?? 0,
          issuesClosed: rc[`r${idx}_eicl`] ?? 0,
        },
        recent: {
          prsCreated: rc[`r${idx}_rpc`] ?? 0,
          prsMerged: rpm,
          prsClosed: Math.max(rpm, rc[`r${idx}_rpcl`] ?? 0),
          issuesCreated: rc[`r${idx}_ric`] ?? 0,
          issuesClosed: rc[`r${idx}_ricl`] ?? 0,
        },
        botRealPrs: rc[`r${idx}_bpr`] ?? 0,
        botBatches: batchIncQ ? rc[`r${idx}_bb`] ?? 0 : 0,
        botTriage: rc[`r${idx}_bt`] ?? 0,
      };
    })
    .filter(
      (r) =>
        hasExplicitRepos ||
        r.openPrsReal +
          r.openIssues +
          r.early.prsCreated +
          r.recent.prsCreated +
          r.early.issuesCreated +
          r.recent.issuesCreated +
          r.botRealPrs +
          r.botBatches >
          0
    );

  const totalBatchPrsInRange = buckets.reduce((acc, b) => acc + b.batchPrs, 0);

  const report: BotBacklogSanitationReport = {
    botHandle: parsedBot.displayHandle,
    resolvedQueryAuthor: resolvedAuthor,
    scope: parsedScope.displayScope,
    selectedRepos: hasExplicitRepos ? normalizedSelected : undefined,
    batchPattern,
    fromMs: safeFrom,
    toMs: safeTo,
    fetchedAt: Date.now(),
    source: 'graphql',
    graphqlCost: totalCost,
    isDemo: false,
    granularityLabel,
    botStartMs,
    mergeTrainStartMs,
    phaseSplitMs,
    openPrsRealNow: openPrsRealAtWindowEnd,
    openIssuesNow: openIssuesAtWindowEnd,
    openBatchPrsNow,
    totalBatchPrsInRange,
    buckets,
    repos,
  };

  setCachedSanitationReport(cacheKey, report);
  return report;
}

/**
 * Lightweight GraphQL helper (~3-4 pts, cached 15 min) that recalculates exact time-series
 * sanitation buckets and open queues for a filtered/soloed subset of repositories when the
 * user hides or isolates repos in live mode.
 */
export async function fetchSanitationSubsetBuckets(options: {
  scope: string;
  hasExplicitSelection?: boolean;
  visibleFullNames: string[];
  hiddenFullNames: string[];
  fromMs: number;
  toMs: number;
  batchPattern: string;
  forceRefresh?: boolean;
  signal?: AbortSignal;
}): Promise<SanitationSubsetBuckets> {
  const token = getStoredToken();
  if (!token) {
    throw new GitHubApiError(tr('Requiere GitHub Token para recalcular subconjuntos en GraphQL.'), 401, 'unknown');
  }

  const parsedScope = parseScopeInput(options.scope);
  const batchExcQ = buildBatchExclusionQualifier(options.batchPattern);
  const batchIncQ = buildBatchInclusionQualifier(options.batchPattern);

  let subsetScopeQ: string;
  if (options.visibleFullNames.length === 1) {
    subsetScopeQ = `repo:${options.visibleFullNames[0]}`;
  } else if (options.visibleFullNames.length > 1 && options.visibleFullNames.length <= 12) {
    // Match the exact visible repos in the Matrix 1:1 (never pull in unlisted org repos #13+)
    subsetScopeQ = buildExplicitReposQualifier(options.visibleFullNames);
  } else if (parsedScope.kind === 'org' && options.hiddenFullNames.length > 0) {
    const exclusions = options.hiddenFullNames.map((r) => `-repo:${r}`).join(' ');
    subsetScopeQ = `${parsedScope.qualifier} archived:false ${exclusions}`;
  } else {
    subsetScopeQ = parsedScope.qualifier;
  }

  const fromMin = Math.floor(options.fromMs / 60_000);
  const toMin = Math.floor(options.toMs / 60_000);
  const sig = `${subsetScopeQ.toLowerCase()}|${options.batchPattern.toLowerCase()}|${fromMin}|${toMin}`;

  if (!options.forceRefresh) {
    const cached = getCachedSanitationSubset(sig);
    if (cached) return cached;
  }

  const { specs: bucketSpecs } = buildSanitationBucketGrid(options.fromMs, options.toMs);
  const queries: Record<string, string> = {
    openPrsReal: buildSearchString([subsetScopeQ, 'is:pr', 'is:open', batchExcQ]),
    openIssues: buildSearchString([subsetScopeQ, 'is:issue', 'is:open']),
  };
  if (batchIncQ) {
    queries.openBatches = buildSearchString([subsetScopeQ, 'is:pr', 'is:open', batchIncQ]);
  }

  bucketSpecs.forEach((b, i) => {
    const bFrom = toGitHubSearchISO(b.startMs);
    const bTo = toGitHubSearchISO(b.endMs);
    queries[`b${i}_pc`] = buildSearchString([subsetScopeQ, 'is:pr', batchExcQ, `created:${bFrom}..${bTo}`]);
    queries[`b${i}_pm`] = buildSearchString([
      subsetScopeQ,
      'is:pr',
      'is:merged',
      batchExcQ,
      `merged:${bFrom}..${bTo}`,
    ]);
    queries[`b${i}_pcl`] = buildSearchString([
      subsetScopeQ,
      'is:pr',
      'is:closed',
      batchExcQ,
      `closed:${bFrom}..${bTo}`,
    ]);
    queries[`b${i}_ic`] = buildSearchString([subsetScopeQ, 'is:issue', `created:${bFrom}..${bTo}`]);
    queries[`b${i}_icl`] = buildSearchString([
      subsetScopeQ,
      'is:issue',
      'is:closed',
      `closed:${bFrom}..${bTo}`,
    ]);
    if (batchIncQ) {
      queries[`b${i}_bp`] = buildSearchString([subsetScopeQ, 'is:pr', batchIncQ, `created:${bFrom}..${bTo}`]);
    }
  });

  const nowMs = Date.now();
  const isHistoricalWindow = nowMs - options.toMs > 60 * 60 * 1000;
  if (isHistoricalWindow) {
    const afterFromISO = toGitHubSearchISO(options.toMs + 1000);
    const afterToISO = toGitHubSearchISO(nowMs);
    queries.after_pc = buildSearchString([subsetScopeQ, 'is:pr', batchExcQ, `created:${afterFromISO}..${afterToISO}`]);
    queries.after_pcl = buildSearchString([subsetScopeQ, 'is:pr', 'is:closed', batchExcQ, `closed:${afterFromISO}..${afterToISO}`]);
    queries.after_ic = buildSearchString([subsetScopeQ, 'is:issue', `created:${afterFromISO}..${afterToISO}`]);
    queries.after_icl = buildSearchString([subsetScopeQ, 'is:issue', 'is:closed', `closed:${afterFromISO}..${afterToISO}`]);
  }

  const res = await runGraphQLSearchCounts(token, queries, options.signal);
  const c = res.counts;

  const buckets: SanitationTimeBucket[] = bucketSpecs.map((b, i) => {
    const prsMerged = c[`b${i}_pm`] ?? 0;
    const prsClosed = Math.max(prsMerged, c[`b${i}_pcl`] ?? 0);
    return {
      startMs: b.startMs,
      endMs: b.endMs,
      label: b.label,
      fullRange: b.fullRange,
      prsCreated: c[`b${i}_pc`] ?? 0,
      prsMerged,
      prsClosed,
      issuesCreated: c[`b${i}_ic`] ?? 0,
      issuesClosed: c[`b${i}_icl`] ?? 0,
      batchPrs: batchIncQ ? c[`b${i}_bp`] ?? 0 : 0,
    };
  });

  const rawOpenPrs = c.openPrsReal ?? 0;
  const rawOpenIssues = c.openIssues ?? 0;
  const subset: SanitationSubsetBuckets = {
    signature: sig,
    fetchedAt: Date.now(),
    graphqlCost: res.cost,
    openPrsRealNow: isHistoricalWindow
      ? Math.max(0, rawOpenPrs - (c.after_pc ?? 0) + (c.after_pcl ?? 0))
      : rawOpenPrs,
    openIssuesNow: isHistoricalWindow
      ? Math.max(0, rawOpenIssues - (c.after_ic ?? 0) + (c.after_icl ?? 0))
      : rawOpenIssues,
    openBatchPrsNow: batchIncQ ? c.openBatches ?? 0 : 0,
    buckets,
  };

  setCachedSanitationSubset(sig, subset);
  return subset;
}

// ============================================================================
// Mode 5: Tamaño repos — Recursive Git Tree & Exact Blob Line Fetchers
// ============================================================================

export interface GitHubTreeApiResponse {
  sha?: string;
  truncated?: boolean;
  tree?: Array<{
    path?: string;
    mode?: string;
    type?: string;
    sha?: string;
    size?: number;
  }>;
}

function parseGitTreeEntries(
  rawTree: GitHubTreeApiResponse['tree'],
  pathPrefix = ''
): GitTreeApiEntry[] {
  if (!Array.isArray(rawTree)) return [];
  const prefix = pathPrefix ? `${pathPrefix}/` : '';
  const out: GitTreeApiEntry[] = [];
  for (const item of rawTree) {
    if (
      item.path &&
      item.sha &&
      (item.type === 'blob' || item.type === 'tree' || item.type === 'commit')
    ) {
      out.push({
        path: prefix ? `${prefix}${item.path}` : item.path,
        mode: item.mode ?? (item.type === 'tree' ? '040000' : '100644'),
        type: item.type,
        sha: item.sha,
        size: typeof item.size === 'number' ? item.size : undefined,
      });
    }
  }
  return out;
}

interface TruncatedResponseContext {
  pathIndex: Map<string, number>;
  lastPath: string | null;
  spineDescendantCounts: Map<string, number>;
}

function buildTruncatedContext(
  entries: GitTreeApiEntry[],
  baseDirPath = ''
): TruncatedResponseContext {
  const pathIndex = new Map<string, number>();
  for (let i = 0; i < entries.length; i += 1) {
    pathIndex.set(entries[i].path, i);
  }
  const lastPath = entries.length > 0 ? entries[entries.length - 1].path : null;
  const spineDescendantCounts = new Map<string, number>();

  if (lastPath) {
    const parts = lastPath.split('/');
    const baseDepth = baseDirPath ? baseDirPath.split('/').length : 0;
    const spineDirs: string[] = [];
    for (let len = baseDepth + 1; len < parts.length; len += 1) {
      spineDirs.push(parts.slice(0, len).join('/'));
    }
    if (spineDirs.length > 0) {
      const prefixes = spineDirs.map((d) => `${d}/`);
      for (const e of entries) {
        for (let i = 0; i < spineDirs.length; i += 1) {
          if (e.path.startsWith(prefixes[i])) {
            spineDescendantCounts.set(
              spineDirs[i],
              (spineDescendantCounts.get(spineDirs[i]) ?? 0) + 1
            );
          }
        }
      }
    }
  }

  return { pathIndex, lastPath, spineDescendantCounts };
}

export interface HydrateTruncatedTreeParams {
  rootTreeSha: string;
  rootDirPath?: string;
  initialEntries: GitTreeApiEntry[];
  excludedDirs?: readonly string[];
  maxCalls: number;
  concurrency?: number;
  splitDescendantThreshold?: number;
  signal?: AbortSignal;
  onProgress?: (info: { callsUsed: number; maxCalls: number; completedDirs: number; pendingDirs: number; currentDir: string }) => void;
  fetchTree: (sha: string, recursive: boolean) => Promise<GitHubTreeApiResponse>;
}

export interface HydrateTruncatedTreeResult {
  entries: GitTreeApiEntry[];
  truncated: boolean;
  unexpandedTrees: Record<string, string>;
  callsUsed: number;
}

type HydrationTask =
  | {
      kind: 'split';
      dirPath: string;
      sha: string;
      depth: number;
      context: TruncatedResponseContext;
    }
  | {
      kind: 'recursive';
      dirPath: string;
      sha: string;
      depth: number;
    };

/**
 * Hydrates a truncated GitHub `/git/trees/:sha?recursive=1` response using BFS + spine splitting:
 *
 * 1. Fetches the truncated root (or subtree) **non-recursively** so 100% of direct siblings are
 *    guaranteed to appear (e.g. `preprints/` and `reasoning_traces/` after a huge `lean/` folder).
 * 2. Exploits Git's pre-order DFS tree traversal invariant: any earlier sibling tree `c_i` that
 *    appeared in the truncated response BEFORE a strictly later sibling `c_j` (`j > i`) was
 *    already 100% traversed and is skipped with 0 extra calls.
 * 3. Walks down the single active truncation spine with lightweight non-recursive calls when a
 *    directory already holds many entries (`>= splitDescendantThreshold`), avoiding redundant
 *    multi-MB `?recursive=1` downloads that would just truncate again.
 * 4. Fetches all missing / small sibling subtrees with `?recursive=1` breadth-first (shallowest
 *    first, bounded concurrency, strict `maxCalls` budget). Any directories left unfinished when
 *    budget or rate-limit is reached are returned in `unexpandedTrees` (`dirPath -> treeSha`)
 *    for on-demand hydration when the user opens them.
 */
export async function hydrateTruncatedGitTree(
  params: HydrateTruncatedTreeParams
): Promise<HydrateTruncatedTreeResult> {
  const {
    rootTreeSha,
    rootDirPath = '',
    initialEntries,
    excludedDirs,
    maxCalls,
    concurrency = 3,
    splitDescendantThreshold = 1000,
    signal,
    onProgress,
    fetchTree,
  } = params;

  const cleanExcluded = normalizeExcludedDirsList(excludedDirs);
  const mergedEntries = new Map<string, GitTreeApiEntry>();
  for (const entry of initialEntries) {
    if (!isPathExcluded(entry.path, cleanExcluded)) {
      mergedEntries.set(entry.path, entry);
    }
  }

  const unexpandedTrees: Record<string, string> = {};
  let sawIrreducibleTruncation = false;
  let callsUsed = 0;
  let completedDirs = 0;
  let stopDueToRateLimit = false;

  const baseDepth = rootDirPath ? rootDirPath.split('/').length : 0;
  const queue: HydrationTask[] = [
    {
      kind: 'split',
      dirPath: rootDirPath,
      sha: rootTreeSha,
      depth: baseDepth,
      context: buildTruncatedContext(initialEntries, rootDirPath),
    },
  ];

  const popNextTask = (): HydrationTask | undefined => {
    if (queue.length === 0) return undefined;
    let bestIdx = 0;
    for (let i = 1; i < queue.length; i += 1) {
      const a = queue[i];
      const b = queue[bestIdx];
      if (a.depth !== b.depth) {
        if (a.depth < b.depth) bestIdx = i;
      } else if (a.kind !== b.kind && a.kind === 'recursive') {
        // Hydrate normal sibling folders at the same depth before splitting deep spines
        bestIdx = i;
      }
    }
    const [picked] = queue.splice(bestIdx, 1);
    return picked;
  };

  const reserveCall = (): boolean => {
    if (stopDueToRateLimit || callsUsed >= maxCalls) return false;
    callsUsed += 1;
    return true;
  };

  const processSplitChildren = (
    depth: number,
    directEntries: GitTreeApiEntry[],
    context: TruncatedResponseContext
  ) => {
    // Precompute the max index in `context.pathIndex` seen strictly AFTER position `i`
    const maxIndexAfter = new Array<number>(directEntries.length).fill(-1);
    let runningMax = -1;
    for (let i = directEntries.length - 1; i >= 0; i -= 1) {
      maxIndexAfter[i] = runningMax;
      const idx = context.pathIndex.get(directEntries[i].path);
      if (idx !== undefined && idx > runningMax) {
        runningMax = idx;
      }
    }

    for (let i = 0; i < directEntries.length; i += 1) {
      const entry = directEntries[i];
      if (entry.type !== 'tree') continue;
      if (isPathExcluded(entry.path, cleanExcluded)) continue;

      const myIdx = context.pathIndex.get(entry.path);
      // Proven 100% complete by Git's pre-order DFS traversal: a strictly later sibling appeared after it
      if (myIdx !== undefined && maxIndexAfter[i] > myIdx) {
        continue;
      }

      const isOnTruncationSpine =
        context.lastPath !== null &&
        context.lastPath.startsWith(`${entry.path}/`) &&
        (context.spineDescendantCounts.get(entry.path) ?? 0) >= splitDescendantThreshold;

      if (isOnTruncationSpine) {
        queue.push({
          kind: 'split',
          dirPath: entry.path,
          sha: entry.sha,
          depth: depth + 1,
          context,
        });
      } else {
        queue.push({
          kind: 'recursive',
          dirPath: entry.path,
          sha: entry.sha,
          depth: depth + 1,
        });
      }
    }
  };

  let inFlight = 0;
  let fatalAbortError: unknown = null;

  await new Promise<void>((resolve) => {
    let settled = false;
    const finishIfDone = () => {
      if (settled) return;
      if (inFlight === 0 && (fatalAbortError !== null || stopDueToRateLimit || queue.length === 0 || callsUsed >= maxCalls)) {
        // Any task remaining in queue becomes an on-demand unexpanded subtree
        while (queue.length > 0) {
          const leftover = queue.shift()!;
          unexpandedTrees[leftover.dirPath] = leftover.sha;
        }
        settled = true;
        resolve();
      }
    };

    const schedule = () => {
      if (settled) return;
      while (inFlight < Math.max(1, concurrency) && queue.length > 0 && !stopDueToRateLimit && fatalAbortError === null) {
        if (signal?.aborted) {
          fatalAbortError = Object.assign(new Error('Aborted'), { name: 'AbortError' });
          break;
        }
        if (!reserveCall()) break;

        const task = popNextTask();
        if (!task) break;

        inFlight += 1;
        onProgress?.({
          callsUsed,
          maxCalls,
          completedDirs,
          pendingDirs: queue.length + inFlight,
          currentDir: task.dirPath || '/',
        });

        void (async () => {
          try {
            if (task.kind === 'split') {
              const res = await fetchTree(task.sha, false);
              const directEntries = parseGitTreeEntries(res.tree, task.dirPath);
              for (const entry of directEntries) {
                if (!isPathExcluded(entry.path, cleanExcluded)) {
                  mergedEntries.set(entry.path, entry);
                }
              }
              if (res.truncated) {
                sawIrreducibleTruncation = true;
              }
              processSplitChildren(task.depth, directEntries, task.context);
              completedDirs += 1;
            } else {
              const res = await fetchTree(task.sha, true);
              const subEntries = parseGitTreeEntries(res.tree, task.dirPath);
              for (const entry of subEntries) {
                if (!isPathExcluded(entry.path, cleanExcluded)) {
                  mergedEntries.set(entry.path, entry);
                }
              }
              if (!res.truncated) {
                completedDirs += 1;
              } else {
                // This subtree itself exceeded GitHub's ~7 MB / 100k limit -> split it one level deeper
                queue.push({
                  kind: 'split',
                  dirPath: task.dirPath,
                  sha: res.sha || task.sha,
                  depth: task.depth,
                  context: buildTruncatedContext(subEntries, task.dirPath),
                });
              }
            }
          } catch (err) {
            if ((err as Error)?.name === 'AbortError' || signal?.aborted) {
              fatalAbortError = err;
            } else if (err instanceof GitHubApiError && err.type === 'rate_limit') {
              stopDueToRateLimit = true;
              unexpandedTrees[task.dirPath] = task.sha;
            } else {
              // Keep partial progress and leave only this folder unexpanded for retry on demand
              unexpandedTrees[task.dirPath] = task.sha;
            }
          } finally {
            inFlight -= 1;
            if (fatalAbortError === null) {
              schedule();
            }
            finishIfDone();
          }
        })();
      }
      finishIfDone();
    };

    schedule();
  });

  if (fatalAbortError !== null) {
    throw fatalAbortError;
  }

  return {
    entries: Array.from(mergedEntries.values()),
    truncated: sawIrreducibleTruncation || Object.keys(unexpandedTrees).length > 0,
    unexpandedTrees,
    callsUsed,
  };
}

/**
 * Fetches a single repository subtree on demand (used when the user opens a folder
 * left in `unexpandedTrees` on a massive truncated repository).
 */
export async function fetchRepoSubtree(
  owner: string,
  repo: string,
  dirPath: string,
  treeSha: string,
  options: {
    excludedDirs?: readonly string[];
    signal?: AbortSignal;
    onProgress?: (label: string) => void;
  } = {}
): Promise<HydrateTruncatedTreeResult> {
  const { excludedDirs, signal, onProgress } = options;
  const cleanExcluded = normalizeExcludedDirsList(excludedDirs);
  const fetchTree = (sha: string, recursive: boolean) =>
    githubFetch<GitHubTreeApiResponse>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(sha)}${recursive ? '?recursive=1' : ''}`,
      'core',
      signal
    );

  onProgress?.(tr('Cargando carpeta {0}…', dirPath || `${owner}/${repo}`));
  const initialRes = await fetchTree(treeSha, true);
  const initialEntries = parseGitTreeEntries(initialRes.tree, dirPath);

  if (!initialRes.truncated) {
    return {
      entries:
        cleanExcluded.length > 0
          ? initialEntries.filter((e) => !isPathExcluded(e.path, cleanExcluded))
          : initialEntries,
      truncated: false,
      unexpandedTrees: {},
      callsUsed: 1,
    };
  }

  const token = getStoredToken();
  const defaultMaxCalls = token ? 24 : 8;
  const liveRemaining = currentRateLimit.core.remaining;
  const maxCalls = Number.isFinite(liveRemaining)
    ? Math.max(1, Math.min(defaultMaxCalls, Math.max(1, liveRemaining - 4)))
    : defaultMaxCalls;

  const hydrated = await hydrateTruncatedGitTree({
    rootTreeSha: initialRes.sha || treeSha,
    rootDirPath: dirPath,
    initialEntries,
    excludedDirs: cleanExcluded,
    maxCalls,
    concurrency: 3,
    signal,
    onProgress: ({ callsUsed, maxCalls: cap, currentDir }) => {
      onProgress?.(
        tr('Completando {0} ({1}/{2}): {3}…', dirPath || `${owner}/${repo}`, callsUsed, cap, currentDir)
      );
    },
    fetchTree,
  });

  return {
    ...hydrated,
    callsUsed: hydrated.callsUsed + 1,
  };
}

/**
 * Fetches the full recursive Git tree for a repository (cached 15 min).
 * Resolves the exact immutable `commitSha` and `isPrivate` flag so public repos can read
 * exact file contents via `raw.githubusercontent.com/{owner}/{repo}/{commitSha}/{path}`
 * with 0 API token quota consumption and 100% bit-for-bit fidelity.
 *
 * When GitHub returns `truncated: true` on massive repos, automatically hydrates the root
 * non-recursively and completes missing subtrees breadth-first so top-level folders after
 * a huge alphabetical subtree are never lost. Any folder in `excludedDirs` is skipped
 * before hydrating or counting.
 */
export async function fetchRepoGitTree(
  owner: string,
  repo: string,
  options: {
    ref?: string;
    excludedDirs?: readonly string[];
    forceRefresh?: boolean;
    signal?: AbortSignal;
    onProgress?: (label: string) => void;
  } = {}
): Promise<CachedGitTree> {
  const { ref: explicitRef, excludedDirs, forceRefresh = false, signal, onProgress } = options;
  const cleanExcluded = normalizeExcludedDirsList(excludedDirs);
  const requestedFullName = `${owner}/${repo}`;

  if (!forceRefresh) {
    const cached = getCachedGitTree(requestedFullName, explicitRef, cleanExcluded);
    if (cached) return cached;
  }

  let canonicalOwner = owner;
  let canonicalRepo = repo;
  let resolvedRef = explicitRef?.trim() || '';
  let commitSha: string | undefined;
  let isPrivate = false;

  const token = getStoredToken();

  // Fast 1-call metadata path with Token: fetches canonical owner/name, visibility, default branch AND commit SHA in 1 point
  if (!resolvedRef && token) {
    try {
      const cleanOwner = owner.replace(/"/g, '');
      const cleanRepo = repo.replace(/"/g, '');
      const query = `query {
        repository(owner: "${cleanOwner}", name: "${cleanRepo}") {
          owner { login }
          name
          isPrivate
          defaultBranchRef {
            name
            target { oid }
          }
        }
      }`;
      const gqlRes = await fetch(`${API_BASE}/graphql`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ query }),
        signal,
      });
      updateBucketFromHeaders('core', gqlRes.headers);
      if (gqlRes.ok) {
        const payload = (await gqlRes.json()) as {
          data?: {
            repository?: {
              owner?: { login?: string };
              name?: string;
              isPrivate?: boolean;
              defaultBranchRef?: { name?: string; target?: { oid?: string } } | null;
            } | null;
          };
        };
        const r = payload.data?.repository;
        if (r?.owner?.login && r.name) {
          canonicalOwner = r.owner.login;
          canonicalRepo = r.name;
          isPrivate = Boolean(r.isPrivate);
          resolvedRef = r.defaultBranchRef?.name || 'main';
          commitSha = r.defaultBranchRef?.target?.oid || undefined;
        }
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') throw err;
      // Fall back seamlessly to REST below
    }
  }

  if (!resolvedRef) {
    const repoInfo = await githubFetch<GitHubRepoResponse>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
      'core',
      signal
    );
    canonicalOwner = repoInfo.owner.login;
    canonicalRepo = repoInfo.name;
    isPrivate = Boolean(repoInfo.private);
    resolvedRef = repoInfo.default_branch || 'main';
  }

  const canonicalFullName = `${canonicalOwner}/${canonicalRepo}`;
  if (!forceRefresh && !explicitRef) {
    const cachedCanonical = getCachedGitTree(canonicalFullName, resolvedRef, cleanExcluded);
    if (cachedCanonical) return cachedCanonical;
  }

  // If we don't yet have the immutable commit SHA for a public repo, resolve it in 1 lightweight call
  // so raw.githubusercontent.com reads are locked bit-for-bit to this exact tree snapshot.
  if (!commitSha && !isPrivate) {
    try {
      const shaRes = await fetch(
        `${API_BASE}/repos/${encodeURIComponent(canonicalOwner)}/${encodeURIComponent(canonicalRepo)}/commits/${encodeURIComponent(resolvedRef)}`,
        {
          headers: {
            ...buildHeaders(),
            Accept: 'application/vnd.github.sha',
          },
          signal,
        }
      );
      updateBucketFromHeaders('core', shaRes.headers);
      if (shaRes.ok) {
        const shaText = (await shaRes.text()).trim();
        if (/^[a-fA-F0-9]{40}$/.test(shaText)) {
          commitSha = shaText;
        }
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') throw err;
      // Non-fatal: ref name still works cleanly as fallback
    }
  }

  const fetchTree = (sha: string, recursive: boolean) =>
    githubFetch<GitHubTreeApiResponse>(
      `/repos/${encodeURIComponent(canonicalOwner)}/${encodeURIComponent(canonicalRepo)}/git/trees/${encodeURIComponent(sha)}${recursive ? '?recursive=1' : ''}`,
      'core',
      signal
    );

  const treeTarget = commitSha || resolvedRef;
  const treeRes = await fetchTree(treeTarget, true);

  let entries = parseGitTreeEntries(treeRes.tree);
  let truncated = Boolean(treeRes.truncated);
  let unexpandedTrees: Record<string, string> | undefined;

  if (truncated) {
    const rootTreeSha = treeRes.sha || treeTarget;
    const defaultMaxCalls = token ? 40 : 14;
    const liveRemaining = currentRateLimit.core.remaining;
    const maxCalls = Number.isFinite(liveRemaining)
      ? Math.max(1, Math.min(defaultMaxCalls, Math.max(1, liveRemaining - 4)))
      : defaultMaxCalls;

    onProgress?.(
      cleanExcluded.length > 0
        ? tr('Árbol truncado en {0}: completando carpetas (omitiendo {1})…', canonicalFullName, cleanExcluded.join(', '))
        : tr('Árbol truncado por GitHub en {0}: completando carpetas raíz y subárboles…', canonicalFullName)
    );

    const hydrated = await hydrateTruncatedGitTree({
      rootTreeSha,
      rootDirPath: '',
      initialEntries: entries,
      excludedDirs: cleanExcluded,
      maxCalls,
      concurrency: 3,
      signal,
      onProgress: ({ callsUsed, maxCalls: cap, currentDir }) => {
        onProgress?.(
          tr('Completando árbol de {0} ({1}/{2}): {3}…', canonicalFullName, callsUsed, cap, currentDir)
        );
      },
      fetchTree,
    });

    entries = hydrated.entries;
    truncated = hydrated.truncated;
    if (Object.keys(hydrated.unexpandedTrees).length > 0) {
      unexpandedTrees = hydrated.unexpandedTrees;
    }
  } else if (cleanExcluded.length > 0) {
    entries = entries.filter((e) => !isPathExcluded(e.path, cleanExcluded));
  }

  const result: CachedGitTree = {
    fullName: canonicalFullName,
    owner: canonicalOwner,
    name: canonicalRepo,
    ref: resolvedRef,
    commitSha,
    isPrivate,
    fetchedAt: Date.now(),
    truncated,
    unexpandedTrees,
    excludedDirs: cleanExcluded.length > 0 ? cleanExcluded : undefined,
    entries,
  };

  setCachedGitTree(result, !explicitRef);
  return result;
}

export function buildRawGitHubUrl(
  owner: string,
  repo: string,
  refOrCommitSha: string,
  path: string
): string {
  const encodedPath = path
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(refOrCommitSha)}/${encodedPath}`;
}

export function buildGitHubMediaLfsUrl(
  owner: string,
  repo: string,
  refOrCommitSha: string,
  path: string
): string {
  const encodedPath = path
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `https://media.githubusercontent.com/media/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(refOrCommitSha)}/${encodedPath}`;
}

/**
 * Fetches exact raw text directly from GitHub's public CDN (`raw.githubusercontent.com`)
 * locked to the exact immutable `commitSha` (or `ref`) from the tree snapshot.
 * Consumes ZERO (0) GitHub API token quota and supports browser CORS natively.
 */
export async function fetchBlobRawCDN(
  owner: string,
  repo: string,
  refOrCommitSha: string,
  path: string,
  signal?: AbortSignal
): Promise<string> {
  const url = buildRawGitHubUrl(owner, repo, refOrCommitSha, path);

  let response: Response;
  try {
    response = await fetch(url, { signal });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    throw new GitHubApiError(tr('Error de red al descargar archivo desde raw.githubusercontent.com.'), 0, 'network');
  }

  if (response.status === 429) {
    const retryAfter = response.headers.get('retry-after');
    const resetAt = retryAfter && Number.isFinite(Number(retryAfter))
      ? Date.now() + Number(retryAfter) * 1000
      : Date.now() + 60_000;
    throw new GitHubApiError(
      tr('GitHub CDN aplicó una pausa temporal (HTTP 429).'),
      429,
      'rate_limit',
      resetAt
    );
  }

  if (response.status === 404 || response.status === 403) {
    throw new GitHubApiError(
      tr('Archivo no accesible vía raw CDN (HTTP {0}).', response.status),
      response.status,
      'not_found'
    );
  }

  if (!response.ok) {
    throw new GitHubApiError(
      tr('No se pudo descargar {0} (HTTP {1}).', path, response.status),
      response.status,
      'unknown'
    );
  }

  return response.text();
}

/**
 * Fetches raw blob text directly via Core REST API (`Accept: application/vnd.github.raw`),
 * matching the exact behavior of the userscript.
 */
export async function fetchBlobRawREST(
  owner: string,
  repo: string,
  sha: string,
  signal?: AbortSignal
): Promise<string> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github.raw',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let response: Response;
  try {
    response = await fetch(
      `${API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs/${encodeURIComponent(sha)}`,
      { headers, signal }
    );
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    throw new GitHubApiError(tr('Error de red al descargar contenido de archivo.'), 0, 'network');
  }

  updateBucketFromHeaders('core', response.headers);

  if (response.status === 403 || response.status === 429) {
    const resetHeader = response.headers.get('x-ratelimit-reset');
    const resetAt = resetHeader ? Number(resetHeader) * 1000 : null;
    throw new GitHubApiError(
      tr('Límite de peticiones de GitHub API alcanzado al contar líneas de código.'),
      response.status,
      'rate_limit',
      resetAt,
      'core'
    );
  }

  if (!response.ok) {
    throw new GitHubApiError(
      tr('No se pudo leer el blob {0} (HTTP {1}).', sha.slice(0, 7), response.status),
      response.status,
      response.status === 404 ? 'not_found' : 'unknown'
    );
  }

  return response.text();
}

/**
 * Fetches raw binary blob (e.g., images in private repositories) via Core REST API
 * using `Accept: application/vnd.github.raw`.
 */
export async function fetchBlobBinaryREST(
  owner: string,
  repo: string,
  sha: string,
  mimeType: string,
  signal?: AbortSignal
): Promise<Blob> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github.raw',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let response: Response;
  try {
    response = await fetch(
      `${API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs/${encodeURIComponent(sha)}`,
      { headers, signal }
    );
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    throw new GitHubApiError(tr('Error de red al descargar la imagen desde GitHub.'), 0, 'network');
  }

  updateBucketFromHeaders('core', response.headers);

  if (response.status === 403 || response.status === 429) {
    const resetHeader = response.headers.get('x-ratelimit-reset');
    const resetAt = resetHeader ? Number(resetHeader) * 1000 : null;
    throw new GitHubApiError(
      tr('Límite de peticiones de GitHub API alcanzado al cargar la imagen.'),
      response.status,
      'rate_limit',
      resetAt,
      'core'
    );
  }

  if (!response.ok) {
    throw new GitHubApiError(
      tr('No se pudo cargar el archivo binario {0} (HTTP {1}).', sha.slice(0, 7), response.status),
      response.status,
      response.status === 404 ? 'not_found' : 'unknown'
    );
  }

  const buffer = await response.arrayBuffer();
  return new Blob([buffer], { type: mimeType });
}

export interface GraphQLBlobFetchItem {
  sha: string;
  isBinary: boolean;
  text: string | null;
}

/**
 * Fetches up to 20 Git blobs in a SINGLE GitHub GraphQL request (~1 pt out of 5,000/h)
 * for 20x faster, quota-friendly exact line counting when a GitHub Token is configured.
 */
export async function fetchBlobsBatchGraphQL(
  owner: string,
  repo: string,
  shas: string[],
  signal?: AbortSignal
): Promise<Map<string, GraphQLBlobFetchItem>> {
  const token = getStoredToken();
  if (!token) {
    throw new GitHubApiError(tr('GraphQL requiere un GitHub Token.'), 401, 'unknown');
  }

  const cleanOwner = owner.replace(/"/g, '');
  const cleanRepo = repo.replace(/"/g, '');
  const aliases = shas.map(
    (sha, idx) =>
      `b${idx}: object(oid: "${sha.replace(/[^a-fA-F0-9]/g, '')}") { ... on Blob { isBinary text } }`
  );

  const query = `query {
  repository(owner: "${cleanOwner}", name: "${cleanRepo}") {
    ${aliases.join('\n    ')}
  }
}`;

  let response: Response;
  try {
    response = await fetch(`${API_BASE}/graphql`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query }),
      signal,
    });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    throw new GitHubApiError(tr('Error de red al consultar blobs vía GraphQL.'), 0, 'network');
  }

  updateBucketFromHeaders('core', response.headers);

  if (response.status === 403 || response.status === 429) {
    const retryAfter = response.headers.get('retry-after');
    const resetHeader = response.headers.get('x-ratelimit-reset');
    const resetAt =
      retryAfter && Number.isFinite(Number(retryAfter))
        ? Date.now() + Number(retryAfter) * 1000
        : resetHeader
          ? Number(resetHeader) * 1000
          : Date.now() + 60_000;
    throw new GitHubApiError(
      tr('Límite de cuota (o pausa temporal anti-ráfaga) de GitHub GraphQL alcanzado al contar líneas.'),
      response.status,
      'rate_limit',
      resetAt,
      'core'
    );
  }

  if (!response.ok) {
    throw new GitHubApiError(
      tr('Error al obtener blobs vía GraphQL (HTTP {0}).', response.status),
      response.status,
      'unknown'
    );
  }

  const payload = (await response.json()) as {
    data?: {
      repository?: Record<string, { isBinary?: boolean; text?: string | null } | null>;
    };
    errors?: Array<{ message?: string; type?: string }>;
  };

  if (
    payload.errors?.some(
      (e) =>
        e.type === 'RATE_LIMITED' ||
        /rate limit|secondary rate|abuse/i.test(e.message ?? '')
    )
  ) {
    const retryAfter = response.headers.get('retry-after');
    const resetAt =
      retryAfter && Number.isFinite(Number(retryAfter))
        ? Date.now() + Number(retryAfter) * 1000
        : Date.now() + 60_000;
    throw new GitHubApiError(
      tr('Límite de cuota (o pausa temporal anti-ráfaga) de GitHub GraphQL alcanzado al contar líneas.'),
      403,
      'rate_limit',
      resetAt,
      'core'
    );
  }

  const repoObj = payload.data?.repository;
  if (!repoObj) {
    throw new GitHubApiError(
      payload.errors?.[0]?.message ?? tr('No se pudieron leer blobs vía GraphQL.'),
      422,
      'unknown'
    );
  }

  const out = new Map<string, GraphQLBlobFetchItem>();
  shas.forEach((sha, idx) => {
    const node = repoObj[`b${idx}`];
    if (node) {
      out.set(sha, {
        sha,
        isBinary: Boolean(node.isBinary),
        text: typeof node.text === 'string' ? node.text : null,
      });
    }
  });
  return out;
}

// Keep authentication, rate-limit accounting and GitHub errors in the same client.
// Only page numbers are read from Link. Requests always stay on the configured API.
export async function fetchAtlasPage<T>(
  repo: { owner: string; name: string },
  resource: string,
  signal: AbortSignal
) {
  let last = 1;
  let next = false;
  const path = `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/${resource}`;
  const data = await githubFetch<T>(path, 'core', signal, (headers) => {
    const link = headers.get('link') ?? '';
    next = link.includes('rel="next"');
    const url = link.match(/<([^>]+)>;\s*rel="last"/)?.[1];
    if (url) last = Number(new URL(url).searchParams.get('page')) || 1;
  });
  return { data, next, last };
}
