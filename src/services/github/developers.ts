import { actorKind, commitAccount, type ActorKind } from '../../utils/attribution';
import { tr } from '../../i18n';
import type {
  DeveloperRangeKey, PortfolioDevelopersBundle, RepoContributorWindowData,
} from '../../types/github';
import { getCachedDevelopersBundle, getStoredToken, setCachedDevelopersBundle } from '../storage';
import {
  API_BASE, GitHubApiError, updateBucketFromHeaders, buildHeaders, githubFetch,
} from './client';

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
