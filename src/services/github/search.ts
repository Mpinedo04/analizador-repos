import { tr } from '../../i18n';
import { API_BASE, GitHubApiError } from './client';

export function toGitHubISOTimestamp(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function toGitHubISORange(startMs: number, endMs: number): string {
  return `${toGitHubISOTimestamp(startMs)}..${toGitHubISOTimestamp(endMs)}`;
}

export function toGitHubSearchISO(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function repoShortFromFullName(fullName: string): string {
  const parts = fullName.split('/');
  return parts[1] ?? fullName;
}

export function buildSearchString(parts: Array<string | null | undefined>): string {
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
export async function runGraphQLSearchCounts(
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
