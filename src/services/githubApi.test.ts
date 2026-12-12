import { describe, expect, it } from 'vitest';
import { computeBusFactorFromGraphQLCommits } from './githubApi';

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
