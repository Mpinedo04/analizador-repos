import { describe, expect, it } from 'vitest';
import { demoMode } from './demoLinks';

describe('public demo links', () => {
  it.each([
    ['health', 'radiography'],
    ['profile', 'profile'],
    ['compare', 'comparator'],
    ['bot', 'bot'],
    ['atlas', 'atlas'],
  ])('opens the %s example even if a repository was supplied', (demo, mode) => {
    expect(demoMode(`?repo=owner/repo&demo=${demo}`)).toBe(mode);
  });

  it.each(['', '?demo=', '?demo=unknown', '?demo=constructor', '?repo=owner/repo'])(
    'leaves ordinary navigation intact for %s',
    search => expect(demoMode(search)).toBeNull()
  );
});
