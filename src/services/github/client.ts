import { tr } from '../../i18n';
import type { RateLimitState } from '../../types/github';
import { getStoredToken } from '../storage';

export const API_BASE = 'https://api.github.com';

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

export function updateBucketFromHeaders(bucket: 'core' | 'search', headers: Headers): void {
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

export function buildHeaders(): HeadersInit {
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

export const searchQueue = new SearchRequestQueue();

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

export async function githubFetch<T>(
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

interface GitHubSearchIssuesResponse {
  total_count: number;
  incomplete_results?: boolean;
}

export async function searchIssuesCount(query: string, signal?: AbortSignal, onPartial?: () => void): Promise<number> {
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
