import type { BotActivityLabel, BotLinkedIssue } from '../../types/github';

export interface GraphQLBotPrNode {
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

export interface GraphQLBotIssueNode {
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

export interface GraphQLBotTriageNode {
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

export interface GraphQLSearchConnection<T> {
  issueCount?: number;
  pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
  nodes?: Array<T | null>;
}

export const BOT_PR_FIELDS_FRAGMENT = `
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

export const BOT_ISSUE_FIELDS_FRAGMENT = `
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

export const BOT_CLOSED_ISSUE_FIELDS_FRAGMENT = `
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

export const BOT_TRIAGE_FIELDS_FRAGMENT = `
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

export function normalizeGqlLabels(
  nodes?: Array<{ name?: string; color?: string } | null> | null
): BotActivityLabel[] {
  if (!Array.isArray(nodes)) return [];
  return nodes
    .filter((n): n is { name: string; color?: string } => Boolean(n && n.name))
    .map((n) => ({ name: n.name, color: n.color }));
}

export function normalizeGqlLinkedIssues(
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
