import type { AtlasLineCountResult, AtlasRepoModel } from '../types/github';
import {
  MAX_CONCURRENT_BLOBS,
  applyBlobLinesToRepo,
  countLines,
} from '../utils/codeAtlas';
import {
  GitHubApiError,
  fetchBlobRawREST,
  fetchBlobsBatchGraphQL,
  getRateLimitState,
} from './githubApi';
import { getStoredToken, setCachedBlobLinesBatch } from './storage';

export interface AtlasLoaderStatus {
  activeRequests: number;
  queuedBlobs: number;
  paused: boolean;
  rateLimited: boolean;
  rateLimitResetAt: number | null;
  transport: 'graphql' | 'rest';
  /** Number of blobs remaining in the unauthenticated auto-budget (Infinity when token is set) */
  unauthBudgetLeft: number;
}

interface PendingJob {
  repoKey: string;
  owner: string;
  repoName: string;
  sha: string;
  size: number;
  depth: number;
  priority: number; // higher = processed first (e.g. currently expanded folder!)
}

const GQL_BATCH_MAX_BLOBS = 20;
const GQL_BATCH_MAX_BYTES = 480 * 1024;
const GQL_SINGLE_BLOB_LIMIT = 240 * 1024;
const UNAUTH_DEFAULT_BUDGET = 24;

/**
 * Progressive, SHA-deduplicated exact line-count queue faithfully modeled after
 * the user's Tampermonkey script:
 * - `MAX_CONCURRENT = 6`
 * - Deduplicates SHAs across every loaded repo (`bySha`)
 * - Prioritizes newly expanded folders (`enqueue(repo, prefix)`) sorted by shallowest depth first
 * - Uses batched GitHub GraphQL (~20 blobs/point) when a Token is active with automatic REST raw fallback
 * - Persists immutable SHA results in `localStorage` (`repopulse_loc_sha_v1`)
 */
export class CodeAtlasLoader {
  private repos = new Map<string, AtlasRepoModel>();
  private queuedShas = new Set<string>();
  private queue: PendingJob[] = [];
  private active = 0;
  private paused = false;
  private rateLimited = false;
  private rateLimitResetAt: number | null = null;
  private unauthBudgetLeft = UNAUTH_DEFAULT_BUDGET;
  private abortController = new AbortController();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingCacheWrites: Array<{ sha: string; result: AtlasLineCountResult }> = [];
  private onNotify: () => void;

  constructor(onNotify: () => void) {
    this.onNotify = onNotify;
  }

  registerRepo(repo: AtlasRepoModel): void {
    this.repos.set(repo.fullName.toLowerCase(), repo);
  }

  unregisterRepo(fullName: string): void {
    const key = fullName.toLowerCase();
    this.repos.delete(key);
    this.queue = this.queue.filter((j) => j.repoKey !== key);
    this.scheduleNotify();
  }

  clearAll(): void {
    this.abortController.abort();
    this.abortController = new AbortController();
    this.repos.clear();
    this.queuedShas.clear();
    this.queue = [];
    this.active = 0;
    this.rateLimited = false;
    this.rateLimitResetAt = null;
    this.flushCacheNow();
  }

  dispose(): void {
    this.abortController.abort();
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.flushCacheNow();
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (!paused) {
      this.rateLimited = false;
      this.pump();
    }
    this.scheduleNotify();
  }

  /** Grants extra unauthenticated REST budget when the user explicitly clicks "Contar más" */
  grantExtraUnauthBudget(extra = 20): void {
    this.unauthBudgetLeft += extra;
    this.paused = false;
    this.rateLimited = false;
    this.pump();
    this.scheduleNotify();
  }

  resetFailedState(): void {
    this.rateLimited = false;
    this.rateLimitResetAt = null;
    // Allow re-enqueuing any unfinished SHAs across loaded repos
    for (const repo of this.repos.values()) {
      for (const f of repo.files.values()) {
        if (!f.done && f.text) {
          this.queuedShas.delete(f.sha);
        }
      }
    }
  }

  getStatus(): AtlasLoaderStatus {
    const hasToken = Boolean(getStoredToken());
    return {
      activeRequests: this.active,
      queuedBlobs: this.queue.length,
      paused: this.paused,
      rateLimited: this.rateLimited,
      rateLimitResetAt: this.rateLimitResetAt,
      transport: hasToken ? 'graphql' : 'rest',
      unauthBudgetLeft: hasToken ? Infinity : this.unauthBudgetLeft,
    };
  }

  /**
   * Enqueues uncounted text blobs for a repository (optionally prioritizing a specific folder `prefix`).
   * Exact port of the userscript's `enqueue(owner, repoName, repo, prefix)`.
   */
  enqueue(repo: AtlasRepoModel, prefix = '', highPriority = false): void {
    if (repo.isDemo) return;
    const repoKey = repo.fullName.toLowerCase();
    this.repos.set(repoKey, repo);

    const priorityBoost = highPriority ? 10 : 1;
    const newJobs: PendingJob[] = [];

    for (const [path, file] of repo.files) {
      if (file.done || !file.text) continue;
      const matchesPrefix = !prefix || path === prefix || path.startsWith(`${prefix}/`);
      if (!matchesPrefix) continue;

      if (this.queuedShas.has(file.sha)) {
        // If already queued at lower priority, bump it so expanded folder counts first!
        if (highPriority) {
          const existing = this.queue.find((j) => j.sha === file.sha);
          if (existing && existing.priority < priorityBoost) {
            existing.priority = priorityBoost;
          }
        }
        continue;
      }

      this.queuedShas.add(file.sha);
      newJobs.push({
        repoKey,
        owner: repo.owner,
        repoName: repo.name,
        sha: file.sha,
        size: file.size,
        depth: file.depth,
        priority: priorityBoost,
      });
    }

    if (newJobs.length > 0) {
      this.queue.push(...newJobs);
    }

    // Sort highest priority first, then shallowest path first (matching userscript)
    this.queue.sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      if (a.depth !== b.depth) return a.depth - b.depth;
      return a.size - b.size;
    });

    this.pump();
    this.scheduleNotify();
  }

  private applyResultAcrossRepos(sha: string, result: AtlasLineCountResult): void {
    this.pendingCacheWrites.push({ sha, result });
    for (const repo of this.repos.values()) {
      applyBlobLinesToRepo(repo, sha, result);
    }
  }

  private flushCacheNow(): void {
    if (this.pendingCacheWrites.length === 0) return;
    const batch = this.pendingCacheWrites.splice(0, this.pendingCacheWrites.length);
    setCachedBlobLinesBatch(batch);
  }

  private scheduleNotify(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flushCacheNow();
      this.onNotify();
    }, 180);
  }

  private pullGraphQLBatch(): PendingJob[] {
    const first = this.queue[0];
    if (!first) return [];

    // Large single blob -> send directly via REST raw
    if (first.size > GQL_SINGLE_BLOB_LIMIT) {
      return [this.queue.shift()!];
    }

    const batch: PendingJob[] = [];
    let bytesSum = 0;
    const remaining: PendingJob[] = [];

    for (const job of this.queue) {
      if (
        batch.length < GQL_BATCH_MAX_BLOBS &&
        job.repoKey === first.repoKey &&
        job.size <= GQL_SINGLE_BLOB_LIMIT &&
        (batch.length === 0 || bytesSum + job.size <= GQL_BATCH_MAX_BYTES)
      ) {
        batch.push(job);
        bytesSum += job.size;
      } else {
        remaining.push(job);
      }
    }
    this.queue = remaining;
    return batch;
  }

  private pump(): void {
    const hasToken = Boolean(getStoredToken());

    while (this.active < MAX_CONCURRENT_BLOBS && this.queue.length > 0 && !this.paused && !this.rateLimited) {
      // Without token, protect the user's 60 req/h free quota cleanly
      if (!hasToken) {
        const rl = getRateLimitState();
        if (this.unauthBudgetLeft <= 0 || (rl.core.resetAt !== null && rl.core.remaining <= 8)) {
          this.paused = true;
          this.scheduleNotify();
          return;
        }
        this.unauthBudgetLeft -= 1;
        const job = this.queue.shift()!;
        this.runRestSingle(job);
        continue;
      }

      // With token: batched GraphQL for small/medium text blobs, REST raw for >240KB files
      const batch = this.pullGraphQLBatch();
      if (batch.length === 0) break;
      if (batch.length === 1 && batch[0].size > GQL_SINGLE_BLOB_LIMIT) {
        this.runRestSingle(batch[0]);
      } else {
        this.runGraphQLBatch(batch);
      }
    }
  }

  private runRestSingle(job: PendingJob): void {
    this.active += 1;
    const signal = this.abortController.signal;

    fetchBlobRawREST(job.owner, job.repoName, job.sha, signal)
      .then((text) => {
        if (signal.aborted) return;
        const res = countLines(text);
        this.applyResultAcrossRepos(job.sha, res);
      })
      .catch((err) => {
        if ((err as Error)?.name === 'AbortError') return;
        if (err instanceof GitHubApiError && err.type === 'rate_limit') {
          this.rateLimited = true;
          this.rateLimitResetAt = err.resetAt;
          // Put job back so user can resume after reset/token
          this.queuedShas.delete(job.sha);
          this.queue.unshift(job);
        }
        // Non-rate errors leave SHA in queuedShas so we never spin in an infinite retry loop
      })
      .finally(() => {
        this.active = Math.max(0, this.active - 1);
        this.scheduleNotify();
        this.pump();
      });
  }

  private runGraphQLBatch(batch: PendingJob[]): void {
    this.active += 1;
    const signal = this.abortController.signal;
    const { owner, repoName } = batch[0];
    const shas = batch.map((b) => b.sha);

    fetchBlobsBatchGraphQL(owner, repoName, shas, signal)
      .then((map) => {
        if (signal.aborted) return;
        for (const job of batch) {
          const item = map.get(job.sha);
          if (!item) {
            // Rare GraphQL miss: fall back to REST raw single blob cleanly
            this.queue.push(job);
            continue;
          }
          if (item.isBinary || item.text === null) {
            this.applyResultAcrossRepos(job.sha, null);
          } else {
            this.applyResultAcrossRepos(job.sha, countLines(item.text));
          }
        }
      })
      .catch((err) => {
        if ((err as Error)?.name === 'AbortError') return;
        if (err instanceof GitHubApiError && err.type === 'rate_limit') {
          this.rateLimited = true;
          this.rateLimitResetAt = err.resetAt;
          for (const job of batch) {
            this.queuedShas.delete(job.sha);
          }
          this.queue.unshift(...batch);
          return;
        }
        // GraphQL failed (e.g. token scope or oversized response): gracefully fall back to REST raw
        for (const job of batch) {
          this.runRestSingle(job);
        }
      })
      .finally(() => {
        this.active = Math.max(0, this.active - 1);
        this.scheduleNotify();
        this.pump();
      });
  }
}
