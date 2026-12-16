import type { AtlasLineCountResult, AtlasRepoModel } from '../types/github';
import {
  MAX_CONCURRENT_BLOBS,
  MAX_TEXT_BYTES,
  ancestors,
  applyBlobLinesToRepo,
  countLines,
} from '../utils/codeAtlas';
import {
  GitHubApiError,
  type GraphQLBlobFetchItem,
  fetchBlobRawCDN,
  fetchBlobRawREST,
  fetchBlobsBatchGraphQL,
  getRateLimitState,
} from './githubApi';
import { flushLocShaCache, getStoredToken, setCachedBlobLinesBatch } from './storage';

export type AtlasTransportMode = 'raw_cdn' | 'graphql' | 'rest';

export interface AtlasLoaderStatus {
  activeRequests: number;
  queuedBlobs: number;
  paused: boolean;
  rateLimited: boolean;
  rateLimitResetAt: number | null;
  transport: AtlasTransportMode;
  /** Number of API REST blobs remaining in unauthenticated auto-budget (Infinity when token is set or public raw CDN is active) */
  unauthBudgetLeft: number;
}

type JobStage = 'raw_cdn' | 'graphql' | 'rest';

interface PendingJob {
  repoKey: string;
  owner: string;
  repoName: string;
  refOrCommitSha: string;
  path: string;
  sha: string;
  size: number;
  depth: number;
  priority: number; // higher = processed first (e.g. currently expanded folder!)
  stage: JobStage;
}

export interface CodeAtlasLoaderDeps {
  fetchBlobRawCDN: (
    owner: string,
    repo: string,
    refOrCommitSha: string,
    path: string,
    signal?: AbortSignal
  ) => Promise<string>;
  fetchBlobRawREST: (
    owner: string,
    repo: string,
    sha: string,
    signal?: AbortSignal
  ) => Promise<string>;
  fetchBlobsBatchGraphQL: (
    owner: string,
    repo: string,
    shas: string[],
    signal?: AbortSignal
  ) => Promise<Map<string, GraphQLBlobFetchItem>>;
  getStoredToken: () => string;
  getRateLimitRemaining: () => { remaining: number; resetAt: number | null };
  setCachedBlobLinesBatch: (entries: Array<{ sha: string; result: AtlasLineCountResult }>) => void;
  flushCachedBlobLines?: () => void;
  graphqlSpacingMs: number;
}

const DEFAULT_DEPS: CodeAtlasLoaderDeps = {
  fetchBlobRawCDN,
  fetchBlobRawREST,
  fetchBlobsBatchGraphQL,
  getStoredToken,
  getRateLimitRemaining: () => {
    const rl = getRateLimitState();
    return { remaining: rl.core.remaining, resetAt: rl.core.resetAt };
  },
  setCachedBlobLinesBatch,
  flushCachedBlobLines: flushLocShaCache,
  graphqlSpacingMs: 140,
};

const MAX_CONCURRENT_RAW = MAX_CONCURRENT_BLOBS; // 6 parallel CDN GETs (0 API token quota!)
const MAX_CONCURRENT_GQL = 1; // Serial GraphQL POSTs obey GitHub's secondary rate-limit guidance
const MAX_CONCURRENT_REST = 2; // Gentle REST concurrency (prevents avalanche fallbacks)
const GQL_BATCH_MAX_BLOBS = 40;
const GQL_BATCH_MAX_BYTES = 750 * 1024;
const GQL_SINGLE_BLOB_LIMIT = 300 * 1024;
const UNAUTH_DEFAULT_BUDGET = 24;

/**
 * Progressive, SHA-deduplicated exact line-count queue with strict anti-loop guarantees:
 *
 * - **Public repos (primary):** reads immutable commit-pinned snapshots via
 *   `raw.githubusercontent.com/{owner}/{repo}/{commitSha}/{path}` — 100% bit-identical fidelity,
 *   ZERO GitHub API token consumption, and works even without a PAT.
 * - **Private repos (or raw CDN fallback):** uses serialized GitHub GraphQL batches (~40 blobs/pt
 *   with spacing to avoid secondary rate limits) when a Token is set, falling back cleanly to
 *   throttled REST `/git/blobs/{sha}`.
 * - **Zero infinite loops:** each unique SHA transitions strictly forward (`raw_cdn` -> `rest` or
 *   `graphql` -> `rest`) and is NEVER re-enqueued into the same failing transport. Non-rate-limit
 *   REST errors permanently settle the SHA as failed until an explicit user reset.
 */
export class CodeAtlasLoader {
  private deps: CodeAtlasLoaderDeps;
  private repos = new Map<string, AtlasRepoModel>();
  private queuedShas = new Set<string>();
  private rawDisabledRepos = new Set<string>();
  private rawConfirmedRepos = new Set<string>();

  private rawQueue: PendingJob[] = [];
  private gqlQueue: PendingJob[] = [];
  private restQueue: PendingJob[] = [];

  private activeRaw = 0;
  private activeGql = 0;
  private activeRest = 0;

  private paused = false;
  private rateLimited = false;
  private rateLimitResetAt: number | null = null;
  private unauthBudgetLeft = UNAUTH_DEFAULT_BUDGET;
  private abortController = new AbortController();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private gqlSpacingTimer: ReturnType<typeof setTimeout> | null = null;
  private lastGqlFinishedAt = 0;
  private pendingCacheWrites: Array<{ sha: string; result: AtlasLineCountResult }> = [];
  private onNotify: () => void;

  constructor(onNotify: () => void, deps?: Partial<CodeAtlasLoaderDeps>) {
    this.onNotify = onNotify;
    this.deps = { ...DEFAULT_DEPS, ...deps };
  }

  private canUseRawCDN(repoKey: string, isPrivate?: boolean): boolean {
    return !isPrivate && !this.rawDisabledRepos.has(repoKey);
  }

  private sortQueue(q: PendingJob[]): void {
    q.sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      if (a.depth !== b.depth) return a.depth - b.depth;
      return a.size - b.size;
    });
  }

  registerRepo(repo: AtlasRepoModel): void {
    const key = repo.fullName.toLowerCase();
    this.repos.set(key, repo);
    if (repo.isPrivate) {
      this.rawDisabledRepos.add(key);
    }
  }

  unregisterRepo(fullName: string): void {
    const key = fullName.toLowerCase();
    this.repos.delete(key);
    const removedShas = new Set<string>();
    this.rawQueue = this.rawQueue.filter((j) => {
      if (j.repoKey === key) {
        removedShas.add(j.sha);
        return false;
      }
      return true;
    });
    this.gqlQueue = this.gqlQueue.filter((j) => {
      if (j.repoKey === key) {
        removedShas.add(j.sha);
        return false;
      }
      return true;
    });
    this.restQueue = this.restQueue.filter((j) => {
      if (j.repoKey === key) {
        removedShas.add(j.sha);
        return false;
      }
      return true;
    });
    if (removedShas.size > 0) {
      const stillQueued = new Set<string>();
      for (const j of this.rawQueue) stillQueued.add(j.sha);
      for (const j of this.gqlQueue) stillQueued.add(j.sha);
      for (const j of this.restQueue) stillQueued.add(j.sha);
      for (const sha of removedShas) {
        if (!stillQueued.has(sha)) {
          this.queuedShas.delete(sha);
        }
      }
    }
    this.scheduleNotify();
  }

  clearAll(): void {
    this.abortController.abort();
    this.abortController = new AbortController();
    if (this.gqlSpacingTimer) {
      clearTimeout(this.gqlSpacingTimer);
      this.gqlSpacingTimer = null;
    }
    this.repos.clear();
    this.queuedShas.clear();
    this.rawDisabledRepos.clear();
    this.rawConfirmedRepos.clear();
    this.rawQueue = [];
    this.gqlQueue = [];
    this.restQueue = [];
    this.activeRaw = 0;
    this.activeGql = 0;
    this.activeRest = 0;
    this.rateLimited = false;
    this.rateLimitResetAt = null;
    this.flushCacheNow(true);
  }

  dispose(): void {
    this.abortController.abort();
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.gqlSpacingTimer) {
      clearTimeout(this.gqlSpacingTimer);
      this.gqlSpacingTimer = null;
    }
    this.flushCacheNow(true);
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) {
      this.flushCacheNow(true);
    } else {
      this.rateLimited = false;
      this.pump();
    }
    this.scheduleNotify();
  }

  /** Grants extra unauthenticated REST budget when the user explicitly clicks "Contar +20 archivos" */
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
    const stillQueued = new Set<string>();
    for (const j of this.rawQueue) stillQueued.add(j.sha);
    for (const j of this.gqlQueue) stillQueued.add(j.sha);
    for (const j of this.restQueue) stillQueued.add(j.sha);

    for (const repo of this.repos.values()) {
      for (const f of repo.files.values()) {
        if (!f.done && f.text && !stillQueued.has(f.sha)) {
          this.queuedShas.delete(f.sha);
        }
      }
    }
  }

  getStatus(): AtlasLoaderStatus {
    const hasToken = Boolean(this.deps.getStoredToken());
    const activeRequests = this.activeRaw + this.activeGql + this.activeRest;
    const queuedBlobs = this.rawQueue.length + this.gqlQueue.length + this.restQueue.length;

    let transport: AtlasTransportMode;
    if (this.activeRaw > 0 || this.rawQueue.length > 0) {
      transport = 'raw_cdn';
    } else if (this.activeGql > 0 || this.gqlQueue.length > 0) {
      transport = 'graphql';
    } else if (this.activeRest > 0 || this.restQueue.length > 0) {
      transport = 'rest';
    } else {
      const liveRepos = Array.from(this.repos.values()).filter((r) => !r.isDemo);
      const anyRawEligible = liveRepos.some((r) =>
        this.canUseRawCDN(r.fullName.toLowerCase(), r.isPrivate)
      );
      if (anyRawEligible) transport = 'raw_cdn';
      else transport = hasToken ? 'graphql' : 'rest';
    }

    const needsRestBudget = !hasToken && this.restQueue.length > 0 && this.rawQueue.length === 0;
    return {
      activeRequests,
      queuedBlobs,
      paused: this.paused,
      rateLimited: this.rateLimited,
      rateLimitResetAt: this.rateLimitResetAt,
      transport,
      unauthBudgetLeft: hasToken || !needsRestBudget ? Infinity : this.unauthBudgetLeft,
    };
  }

  /**
   * Enqueues uncounted text blobs for a repository (optionally prioritizing a specific folder `prefix`).
   * Public repos route to `raw.githubusercontent.com` (0 API quota); private repos route to
   * serialized GraphQL batches (with token) or REST.
   */
  enqueue(repo: AtlasRepoModel, prefix: string | ReadonlySet<string> = '', highPriority = false): void {
    if (repo.isDemo) return;
    const repoKey = repo.fullName.toLowerCase();
    this.registerRepo(repo);

    const hasToken = Boolean(this.deps.getStoredToken());
    const useRaw = this.canUseRawCDN(repoKey, repo.isPrivate);
    const refOrCommitSha = repo.commitSha || repo.ref;
    const priorityBoost = highPriority ? 10 : 1;

    const prefixes = typeof prefix === 'string' ? new Set([prefix]) : prefix;
    const all = prefixes.has('');
    const promote = new Set<string>();
    const changed = new Set<PendingJob[]>();

    for (const [path, file] of repo.files) {
      if (file.done || !file.text) continue;
      if (!all && !prefixes.has(path) && !ancestors(path).some((dir) => prefixes.has(dir))) continue;

      if (this.queuedShas.has(file.sha)) {
        if (highPriority) promote.add(file.sha);
        continue;
      }

      this.queuedShas.add(file.sha);
      const stage: JobStage = useRaw
        ? 'raw_cdn'
        : hasToken && file.size <= GQL_SINGLE_BLOB_LIMIT
          ? 'graphql'
          : 'rest';

      const job: PendingJob = {
        repoKey,
        owner: repo.owner,
        repoName: repo.name,
        refOrCommitSha,
        path,
        sha: file.sha,
        size: file.size,
        depth: file.depth,
        priority: priorityBoost,
        stage,
      };

      const queue = stage === 'raw_cdn' ? this.rawQueue : stage === 'graphql' ? this.gqlQueue : this.restQueue;
      queue.push(job);
      changed.add(queue);
    }

    // One scan per transport even when a whole level of folders opens at once.
    if (promote.size) {
      for (const queue of [this.rawQueue, this.gqlQueue, this.restQueue]) {
        for (const job of queue) {
          if (job.priority < priorityBoost && promote.has(job.sha)) {
            job.priority = priorityBoost;
            changed.add(queue);
          }
        }
      }
    }
    for (const queue of changed) this.sortQueue(queue);

    this.pump();
    this.scheduleNotify();
  }

  private demoteRepoFromRawCDN(repoKey: string): void {
    this.rawDisabledRepos.add(repoKey);
    const hasToken = Boolean(this.deps.getStoredToken());
    const remainingRaw: PendingJob[] = [];

    for (const job of this.rawQueue) {
      if (job.repoKey !== repoKey) {
        remainingRaw.push(job);
        continue;
      }
      if (hasToken && job.size <= GQL_SINGLE_BLOB_LIMIT) {
        this.gqlQueue.push({ ...job, stage: 'graphql' });
      } else {
        this.restQueue.push({ ...job, stage: 'rest' });
      }
    }

    this.rawQueue = remainingRaw;
    this.sortQueue(this.gqlQueue);
    this.sortQueue(this.restQueue);
  }

  private applyResultAcrossRepos(sha: string, result: AtlasLineCountResult): void {
    this.pendingCacheWrites.push({ sha, result });
    for (const repo of this.repos.values()) {
      applyBlobLinesToRepo(repo, sha, result);
    }
  }

  private flushCacheNow(forceDisk = false): void {
    if (this.pendingCacheWrites.length > 0) {
      const batch = this.pendingCacheWrites.splice(0, this.pendingCacheWrites.length);
      this.deps.setCachedBlobLinesBatch(batch);
    }
    if (forceDisk) {
      this.deps.flushCachedBlobLines?.();
    }
  }

  private scheduleNotify(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      const idle =
        this.activeRaw + this.activeGql + this.activeRest === 0 &&
        this.rawQueue.length + this.gqlQueue.length + this.restQueue.length === 0;
      this.flushCacheNow(idle);
      this.onNotify();
    }, 220);
  }

  private pullGraphQLBatch(): PendingJob[] {
    const first = this.gqlQueue[0];
    if (!first) return [];

    const batch: PendingJob[] = [];
    let bytesSum = 0;
    const remaining: PendingJob[] = [];

    for (const job of this.gqlQueue) {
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
    this.gqlQueue = remaining;
    return batch;
  }

  private pump(): void {
    if (this.paused || this.rateLimited) return;
    const hasToken = Boolean(this.deps.getStoredToken());

    // 1. Public Raw CDN lane (0 API quota consumed, up to 6 concurrent GETs)
    while (this.activeRaw < MAX_CONCURRENT_RAW && this.rawQueue.length > 0 && !this.paused && !this.rateLimited) {
      const job = this.rawQueue.shift()!;
      if (this.rawDisabledRepos.has(job.repoKey)) {
        if (hasToken && job.size <= GQL_SINGLE_BLOB_LIMIT) {
          this.gqlQueue.push({ ...job, stage: 'graphql' });
        } else {
          this.restQueue.push({ ...job, stage: 'rest' });
        }
        continue;
      }
      this.runRawCDN(job);
    }

    // 2. Private / Fallback Serial GraphQL lane (strictly 1 batch in flight + spacing to avoid secondary limits)
    if (this.gqlQueue.length > 0 && this.activeGql < MAX_CONCURRENT_GQL && !this.paused && !this.rateLimited) {
      if (!hasToken) {
        // Token was cleared mid-run -> move remaining GraphQL jobs to REST
        while (this.gqlQueue.length > 0) {
          this.restQueue.push({ ...this.gqlQueue.shift()!, stage: 'rest' });
        }
      } else {
        const elapsed = Date.now() - this.lastGqlFinishedAt;
        const waitMs = this.deps.graphqlSpacingMs - elapsed;
        if (waitMs > 0 && this.lastGqlFinishedAt > 0) {
          if (!this.gqlSpacingTimer) {
            this.gqlSpacingTimer = setTimeout(() => {
              this.gqlSpacingTimer = null;
              this.pump();
            }, waitMs);
          }
        } else {
          const batch = this.pullGraphQLBatch();
          if (batch.length > 0) {
            this.runGraphQLBatch(batch);
          }
        }
      }
    }

    // 3. Throttled REST API lane (max 2 concurrent; protects unauth 60 req/h budget cleanly)
    while (this.activeRest < MAX_CONCURRENT_REST && this.restQueue.length > 0 && !this.paused && !this.rateLimited) {
      if (!hasToken) {
        const rl = this.deps.getRateLimitRemaining();
        if (this.unauthBudgetLeft <= 0 || (rl.resetAt !== null && rl.remaining <= 8)) {
          // Only pause the whole loader if no free raw_cdn jobs remain
          if (this.rawQueue.length === 0 && this.activeRaw === 0) {
            this.paused = true;
            this.scheduleNotify();
          }
          break;
        }
        this.unauthBudgetLeft -= 1;
      }
      const job = this.restQueue.shift()!;
      this.runRestSingle(job);
    }
  }

  private runRawCDN(job: PendingJob): void {
    this.activeRaw += 1;
    const signal = this.abortController.signal;

    this.deps
      .fetchBlobRawCDN(job.owner, job.repoName, job.refOrCommitSha, job.path, signal)
      .then((text) => {
        if (signal.aborted) return;
        this.rawConfirmedRepos.add(job.repoKey);
        // Guard against unexpected >1MB payload (matching userscript MAX_TEXT_BYTES)
        const res = text.length > MAX_TEXT_BYTES * 1.1 ? null : countLines(text);
        this.applyResultAcrossRepos(job.sha, res);
      })
      .catch((err) => {
        if ((err as Error)?.name === 'AbortError') return;

        if (err instanceof GitHubApiError && err.type === 'rate_limit') {
          this.rateLimited = true;
          this.rateLimitResetAt = err.resetAt;
          this.rawQueue.unshift(job);
          return;
        }

        const hasToken = Boolean(this.deps.getStoredToken());
        if (
          err instanceof GitHubApiError &&
          err.type === 'not_found' &&
          !this.rawConfirmedRepos.has(job.repoKey)
        ) {
          // First raw CDN probe returned 404/403 -> repo is likely private or ref unavailable on raw CDN.
          // Switch this repo once to GraphQL (with token) or REST (without token), never back to raw CDN.
          this.demoteRepoFromRawCDN(job.repoKey);
          if (hasToken && job.size <= GQL_SINGLE_BLOB_LIMIT) {
            this.gqlQueue.unshift({ ...job, stage: 'graphql' });
          } else {
            this.restQueue.unshift({ ...job, stage: 'rest' });
          }
          return;
        }

        // Single-file raw miss (e.g. unusual path chars): fall back ONCE to REST `/git/blobs/{sha}`
        // Never back to raw_cdn, so zero loops possible!
        this.restQueue.push({ ...job, stage: 'rest' });
      })
      .finally(() => {
        this.activeRaw = Math.max(0, this.activeRaw - 1);
        this.scheduleNotify();
        this.pump();
      });
  }

  private runGraphQLBatch(batch: PendingJob[]): void {
    this.activeGql += 1;
    const signal = this.abortController.signal;
    const { owner, repoName } = batch[0];
    const shas = batch.map((b) => b.sha);

    this.deps
      .fetchBlobsBatchGraphQL(owner, repoName, shas, signal)
      .then((map) => {
        if (signal.aborted) return;
        for (const job of batch) {
          const item = map.get(job.sha);
          if (!item) {
            // CRITICAL FIX: never push back into GraphQL queue!
            // Fall back strictly ONCE to throttled REST `/git/blobs/{sha}`.
            this.restQueue.push({ ...job, stage: 'rest' });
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
          this.gqlQueue.unshift(...batch);
          return;
        }
        // GraphQL batch failed (non-rate-limit): enqueue ONCE into throttled REST lane (never 20 parallel calls!)
        for (const job of batch) {
          this.restQueue.push({ ...job, stage: 'rest' });
        }
      })
      .finally(() => {
        this.activeGql = Math.max(0, this.activeGql - 1);
        this.lastGqlFinishedAt = Date.now();
        this.scheduleNotify();
        this.pump();
      });
  }

  private runRestSingle(job: PendingJob): void {
    this.activeRest += 1;
    const signal = this.abortController.signal;

    this.deps
      .fetchBlobRawREST(job.owner, job.repoName, job.sha, signal)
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
          this.restQueue.unshift(job);
        }
        // Non-rate REST errors: SHA stays in queuedShas and is NEVER retried again (strictly finite!)
      })
      .finally(() => {
        this.activeRest = Math.max(0, this.activeRest - 1);
        this.scheduleNotify();
        this.pump();
      });
  }
}
