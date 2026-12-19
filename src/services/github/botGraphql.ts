import { tr } from '../../i18n';
import { API_BASE, GitHubApiError } from './client';
import { buildSearchString } from './search';
import {
  type GraphQLBotPrNode, type GraphQLBotIssueNode, type GraphQLBotTriageNode,
  type GraphQLSearchConnection, BOT_PR_FIELDS_FRAGMENT, BOT_ISSUE_FIELDS_FRAGMENT,
  BOT_CLOSED_ISSUE_FIELDS_FRAGMENT, BOT_TRIAGE_FIELDS_FRAGMENT,
} from './botFields';
import type { BotQuery } from './botContext';

export async function queryBotActivity(context: BotQuery, authorQualifier: string) {
  const { options, parsedScope, hasExplicitRepos, effectiveScopeQualifier, fromISO, toISO, token } = context;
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
  const totalCost = Number(data.rateLimit?.cost ?? 1);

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

  return {
    data, prsCreatedNodes, prsMergedNodes, prsOpenNodes, issuesCreatedNodes, issuesClosedNodes,
    triageNodes, isHighVolume, authorQualifier, scopeQ, totalCost, rawMatchCount,
  };
}

export type BotPage = Awaited<ReturnType<typeof queryBotActivity>>;
