import { tr } from '../../i18n';
import { getStoredToken } from '../storage';
import { API_BASE, GitHubApiError, updateBucketFromHeaders, githubFetch } from './client';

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
