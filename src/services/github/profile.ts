import type { GitHubProfile, ProfileRepoItem } from '../../types/github';
import { GitHubApiError, githubFetch } from './client';
import type { GitHubRepoResponse } from './repository';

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
