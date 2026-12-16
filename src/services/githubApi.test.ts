import { describe, expect, it } from 'vitest';
import type { GitTreeApiEntry } from '../types/github';
import {
  GitHubApiError,
  type GitHubTreeApiResponse,
  computeBusFactorFromGraphQLCommits,
  hydrateTruncatedGitTree,
} from './githubApi';

describe('computeBusFactorFromGraphQLCommits', () => {
  it('computes accurate top1, top2, top3 concentrations from GraphQL commit nodes', () => {
    const nodes = [
      ...Array.from({ length: 6 }, () => ({
        author: { name: 'Alice', user: { login: 'alice-dev', avatarUrl: 'https://img/a' } },
      })),
      ...Array.from({ length: 3 }, () => ({
        author: { name: 'Bob', user: { login: 'bob-dev', avatarUrl: null } },
      })),
      // Unlinked commit author falls back to author.name
      { author: { name: 'Charlie Local', user: null } },
    ];

    const bf = computeBusFactorFromGraphQLCommits(nodes);

    expect(bf.totalSampled).toBe(10);
    expect(bf.uniqueAuthors).toBe(3);
    expect(bf.top1Pct).toBe(60);
    expect(bf.top2Pct).toBe(90);
    expect(bf.top3Pct).toBe(100);
    expect(bf.topContributors[0].login).toBe('alice-dev');
    expect(bf.topContributors[2].login).toBe('Charlie Local');
  });

  it('handles empty commit history gracefully', () => {
    const bf = computeBusFactorFromGraphQLCommits([]);
    expect(bf.totalSampled).toBe(0);
    expect(bf.top1Pct).toBe(0);
    expect(bf.topContributors).toEqual([]);
  });

  it('merges same author logins regardless of letter casing', () => {
    const bf = computeBusFactorFromGraphQLCommits([
      { author: { name: 'Alice', user: { login: 'AliceDev', avatarUrl: 'https://img/a' } } },
      { author: { name: 'alice', user: { login: 'alicedev', avatarUrl: null } } },
      { author: { name: 'Bob', user: { login: 'bob', avatarUrl: null } } },
    ]);
    expect(bf.uniqueAuthors).toBe(2);
    expect(bf.topContributors[0].login).toBe('AliceDev');
    expect(bf.topContributors[0].commits).toBe(2);
    expect(bf.top1Pct).toBeCloseTo(66.7, 1);
  });
});

describe('hydrateTruncatedGitTree (BFS + spine splitting)', () => {
  it('recovers top-level folders after a massive truncated alphabetical subtree (openai/math shape) and skips already-complete earlier siblings', async () => {
    // Initial truncated ?recursive=1 cut off mid-way inside lean/OAI/Analysis/
    const initialEntries: GitTreeApiEntry[] = [
      { path: '.github', mode: '040000', type: 'tree', sha: 'sha-gh' },
      { path: '.github/ci.yml', mode: '100644', type: 'blob', sha: 'b-ci', size: 100 },
      { path: 'README.md', mode: '100644', type: 'blob', sha: 'b-readme', size: 500 },
      { path: 'lean', mode: '040000', type: 'tree', sha: 'sha-lean' },
      { path: 'lean/OAI', mode: '040000', type: 'tree', sha: 'sha-oai' },
      { path: 'lean/OAI/Algebra', mode: '040000', type: 'tree', sha: 'sha-alg' },
      { path: 'lean/OAI/Algebra/Group.lean', mode: '100644', type: 'blob', sha: 'b-grp', size: 900 },
      { path: 'lean/OAI/Analysis', mode: '040000', type: 'tree', sha: 'sha-ana' },
      { path: 'lean/OAI/Analysis/Part1.lean', mode: '100644', type: 'blob', sha: 'b-p1', size: 800 },
    ];

    const calls: Array<{ sha: string; recursive: boolean }> = [];
    const mockTrees: Record<string, { nonRec?: GitHubTreeApiResponse; rec?: GitHubTreeApiResponse }> = {
      'sha-root': {
        nonRec: {
          sha: 'sha-root',
          truncated: false,
          tree: [
            { path: '.github', mode: '040000', type: 'tree', sha: 'sha-gh' },
            { path: 'README.md', mode: '100644', type: 'blob', sha: 'b-readme', size: 500 },
            { path: 'lean', mode: '040000', type: 'tree', sha: 'sha-lean' },
            { path: 'overview.pdf', mode: '100644', type: 'blob', sha: 'b-pdf', size: 2048 },
            { path: 'preprints', mode: '040000', type: 'tree', sha: 'sha-preprints' },
            { path: 'reasoning_traces', mode: '040000', type: 'tree', sha: 'sha-traces' },
          ],
        },
      },
      'sha-preprints': {
        rec: {
          sha: 'sha-preprints',
          truncated: false,
          tree: [
            { path: 'paper1.pdf', mode: '100644', type: 'blob', sha: 'b-paper1', size: 4096 },
            { path: 'tex', mode: '040000', type: 'tree', sha: 'sha-tex' },
            { path: 'tex/main.tex', mode: '100644', type: 'blob', sha: 'b-tex', size: 1200 },
          ],
        },
      },
      'sha-traces': {
        rec: {
          sha: 'sha-traces',
          truncated: false,
          tree: [{ path: 'trace01.json', mode: '100644', type: 'blob', sha: 'b-trace', size: 3000 }],
        },
      },
      'sha-lean': {
        nonRec: {
          sha: 'sha-lean',
          truncated: false,
          tree: [
            { path: 'OAI', mode: '040000', type: 'tree', sha: 'sha-oai' },
            { path: 'lakefile.toml', mode: '100644', type: 'blob', sha: 'b-lake', size: 120 },
          ],
        },
      },
      'sha-oai': {
        nonRec: {
          sha: 'sha-oai',
          truncated: false,
          tree: [
            { path: 'Algebra', mode: '040000', type: 'tree', sha: 'sha-alg' },
            { path: 'Analysis', mode: '040000', type: 'tree', sha: 'sha-ana' },
            { path: 'NumberTheory', mode: '040000', type: 'tree', sha: 'sha-nt' },
          ],
        },
      },
      'sha-ana': {
        rec: {
          sha: 'sha-ana',
          truncated: false,
          tree: [
            { path: 'Part1.lean', mode: '100644', type: 'blob', sha: 'b-p1', size: 800 },
            { path: 'Part2.lean', mode: '100644', type: 'blob', sha: 'b-p2', size: 850 },
          ],
        },
      },
      'sha-nt': {
        rec: {
          sha: 'sha-nt',
          truncated: false,
          tree: [{ path: 'Prime.lean', mode: '100644', type: 'blob', sha: 'b-prime', size: 600 }],
        },
      },
    };

    const result = await hydrateTruncatedGitTree({
      rootTreeSha: 'sha-root',
      initialEntries,
      maxCalls: 20,
      concurrency: 2,
      splitDescendantThreshold: 2,
      fetchTree: async (sha, recursive) => {
        calls.push({ sha, recursive });
        const slot = mockTrees[sha];
        const res = recursive ? slot?.rec : slot?.nonRec;
        if (!res) throw new Error(`Unexpected fetchTree(${sha}, recursive=${recursive})`);
        return res;
      },
    });

    const paths = new Set(result.entries.map((e) => e.path));
    expect(result.truncated).toBe(false);
    expect(result.unexpandedTrees).toEqual({});

    // All previously cut-off root & sibling items must now be present with exact prefixes
    expect(paths.has('overview.pdf')).toBe(true);
    expect(paths.has('preprints/paper1.pdf')).toBe(true);
    expect(paths.has('preprints/tex/main.tex')).toBe(true);
    expect(paths.has('reasoning_traces/trace01.json')).toBe(true);
    expect(paths.has('lean/lakefile.toml')).toBe(true);
    expect(paths.has('lean/OAI/Analysis/Part2.lean')).toBe(true);
    expect(paths.has('lean/OAI/NumberTheory/Prime.lean')).toBe(true);

    // Already-complete earlier siblings (.github and lean/OAI/Algebra) must NEVER be re-fetched
    expect(calls.some((c) => c.sha === 'sha-gh')).toBe(false);
    expect(calls.some((c) => c.sha === 'sha-alg')).toBe(false);
    // Huge spine folders (lean and lean/OAI) were split non-recursively directly
    expect(calls).toContainEqual({ sha: 'sha-lean', recursive: false });
    expect(calls).toContainEqual({ sha: 'sha-oai', recursive: false });
  });

  it('respects strict maxCalls budget, keeps all root folders visible, and records remaining subtrees in unexpandedTrees', async () => {
    const result = await hydrateTruncatedGitTree({
      rootTreeSha: 'sha-root',
      initialEntries: [],
      maxCalls: 2,
      concurrency: 1,
      fetchTree: async (sha, recursive) => {
        if (sha === 'sha-root' && !recursive) {
          return {
            sha: 'sha-root',
            truncated: false,
            tree: [
              { path: 'alpha', mode: '040000', type: 'tree', sha: 'sha-a' },
              { path: 'beta', mode: '040000', type: 'tree', sha: 'sha-b' },
              { path: 'gamma', mode: '040000', type: 'tree', sha: 'sha-g' },
            ],
          };
        }
        if (sha === 'sha-a' && recursive) {
          return {
            sha: 'sha-a',
            truncated: false,
            tree: [{ path: 'a.ts', mode: '100644', type: 'blob', sha: 'b-a', size: 50 }],
          };
        }
        throw new Error(`Budget exceeded: unexpected call (${sha}, ${recursive})`);
      },
    });

    expect(result.callsUsed).toBe(2);
    expect(result.truncated).toBe(true);
    const paths = new Set(result.entries.map((e) => e.path));
    expect(paths.has('alpha')).toBe(true);
    expect(paths.has('alpha/a.ts')).toBe(true);
    expect(paths.has('beta')).toBe(true);
    expect(paths.has('gamma')).toBe(true);
    expect(result.unexpandedTrees).toEqual({
      beta: 'sha-b',
      gamma: 'sha-g',
    });
  });

  it('splits a nested recursive subtree when that subtree also returns truncated: true', async () => {
    const result = await hydrateTruncatedGitTree({
      rootTreeSha: 'sha-root',
      initialEntries: [],
      maxCalls: 10,
      concurrency: 1,
      fetchTree: async (sha, recursive) => {
        if (sha === 'sha-root' && !recursive) {
          return {
            sha: 'sha-root',
            truncated: false,
            tree: [{ path: 'huge', mode: '040000', type: 'tree', sha: 'sha-huge' }],
          };
        }
        if (sha === 'sha-huge' && recursive) {
          return {
            sha: 'sha-huge',
            truncated: true,
            tree: [
              { path: 'sub1', mode: '040000', type: 'tree', sha: 'sha-s1' },
              { path: 'sub1/f1.ts', mode: '100644', type: 'blob', sha: 'b-f1', size: 10 },
            ],
          };
        }
        if (sha === 'sha-huge' && !recursive) {
          return {
            sha: 'sha-huge',
            truncated: false,
            tree: [
              { path: 'sub1', mode: '040000', type: 'tree', sha: 'sha-s1' },
              { path: 'sub2', mode: '040000', type: 'tree', sha: 'sha-s2' },
            ],
          };
        }
        if (sha === 'sha-s1' && recursive) {
          return {
            sha: 'sha-s1',
            truncated: false,
            tree: [
              { path: 'f1.ts', mode: '100644', type: 'blob', sha: 'b-f1', size: 10 },
              { path: 'f2.ts', mode: '100644', type: 'blob', sha: 'b-f2', size: 20 },
            ],
          };
        }
        if (sha === 'sha-s2' && recursive) {
          return {
            sha: 'sha-s2',
            truncated: false,
            tree: [{ path: 'g1.ts', mode: '100644', type: 'blob', sha: 'b-g1', size: 30 }],
          };
        }
        throw new Error(`Unexpected call (${sha}, ${recursive})`);
      },
    });

    expect(result.truncated).toBe(false);
    expect(result.unexpandedTrees).toEqual({});
    const paths = new Set(result.entries.map((e) => e.path));
    expect(paths.has('huge/sub1/f1.ts')).toBe(true);
    expect(paths.has('huge/sub1/f2.ts')).toBe(true);
    expect(paths.has('huge/sub2/g1.ts')).toBe(true);
  });

  it('preserves partial progress cleanly when GitHub returns rate_limit mid-hydration', async () => {
    const result = await hydrateTruncatedGitTree({
      rootTreeSha: 'sha-root',
      initialEntries: [],
      maxCalls: 10,
      concurrency: 1,
      fetchTree: async (sha, recursive) => {
        if (sha === 'sha-root' && !recursive) {
          return {
            sha: 'sha-root',
            truncated: false,
            tree: [
              { path: 'docs', mode: '040000', type: 'tree', sha: 'sha-docs' },
              { path: 'preprints', mode: '040000', type: 'tree', sha: 'sha-pre' },
            ],
          };
        }
        if (sha === 'sha-docs' && recursive) {
          return {
            sha: 'sha-docs',
            truncated: false,
            tree: [{ path: 'intro.md', mode: '100644', type: 'blob', sha: 'b-intro', size: 40 }],
          };
        }
        throw new GitHubApiError('Rate limited', 403, 'rate_limit', Date.now() + 60_000, 'core');
      },
    });

    expect(result.truncated).toBe(true);
    expect(result.entries.some((e) => e.path === 'docs/intro.md')).toBe(true);
    expect(result.entries.some((e) => e.path === 'preprints')).toBe(true);
    expect(result.unexpandedTrees).toEqual({ preprints: 'sha-pre' });
  });

  it('skips excluded folders completely during truncated hydration without making API calls for them', async () => {
    const initialEntries: GitTreeApiEntry[] = [
      { path: 'README.md', mode: '100644', type: 'blob', sha: 'b-readme', size: 300 },
      { path: 'lean', mode: '040000', type: 'tree', sha: 'sha-lean' },
      { path: 'lean/OAI/Huge.lean', mode: '100644', type: 'blob', sha: 'b-huge', size: 9000 },
    ];

    const fetchedShas: string[] = [];
    const result = await hydrateTruncatedGitTree({
      rootTreeSha: 'sha-root',
      initialEntries,
      excludedDirs: ['lean'],
      maxCalls: 10,
      concurrency: 2,
      fetchTree: async (sha, recursive) => {
        fetchedShas.push(sha);
        if (sha === 'sha-root' && !recursive) {
          return {
            sha: 'sha-root',
            truncated: false,
            tree: [
              { path: 'README.md', mode: '100644', type: 'blob', sha: 'b-readme', size: 300 },
              { path: 'lean', mode: '040000', type: 'tree', sha: 'sha-lean' },
              { path: 'preprints', mode: '040000', type: 'tree', sha: 'sha-pre' },
              { path: 'reasoning_traces', mode: '040000', type: 'tree', sha: 'sha-rt' },
            ],
          };
        }
        if (sha === 'sha-pre' && recursive) {
          return {
            sha: 'sha-pre',
            truncated: false,
            tree: [{ path: 'paper.pdf', mode: '100644', type: 'blob', sha: 'b-paper', size: 4000 }],
          };
        }
        if (sha === 'sha-rt' && recursive) {
          return {
            sha: 'sha-rt',
            truncated: false,
            tree: [{ path: 'trace.tex', mode: '100644', type: 'blob', sha: 'b-trace', size: 800 }],
          };
        }
        throw new Error(`Unexpected fetch for excluded or unknown sha: ${sha}`);
      },
    });

    expect(result.truncated).toBe(false);
    expect(result.unexpandedTrees).toEqual({});
    expect(fetchedShas).not.toContain('sha-lean');
    const paths = new Set(result.entries.map((e) => e.path));
    expect(paths.has('lean')).toBe(false);
    expect(paths.has('lean/OAI/Huge.lean')).toBe(false);
    expect(paths.has('README.md')).toBe(true);
    expect(paths.has('preprints/paper.pdf')).toBe(true);
    expect(paths.has('reasoning_traces/trace.tex')).toBe(true);
  });
});
