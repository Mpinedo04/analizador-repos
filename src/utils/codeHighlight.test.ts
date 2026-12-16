import { describe, expect, it } from 'vitest';
import { tokenizeCodeLine } from './codeHighlight';

describe('codeHighlight', () => {
  it('tokenizes TypeScript keywords, types, strings, numbers and comments cleanly', () => {
    const tokens = tokenizeCodeLine(
      'export const MAX_PASSES: GPUConfig = 16; // render budget',
      'TypeScript'
    );
    expect(tokens.some((t) => t.kind === 'keyword' && t.text === 'export')).toBe(true);
    expect(tokens.some((t) => t.kind === 'type' && t.text === 'GPUConfig')).toBe(true);
    expect(tokens.some((t) => t.kind === 'number' && t.text === '16')).toBe(true);
    expect(tokens.some((t) => t.kind === 'comment' && t.text.includes('render budget'))).toBe(true);
  });

  it('handles Python hash comments and quoted strings without dropping characters', () => {
    const line = 'def convert_cmyk(profile="FOGRA39"): # color space';
    const tokens = tokenizeCodeLine(line, 'Python');
    expect(tokens.map((t) => t.text).join('')).toBe(line);
    expect(tokens.some((t) => t.kind === 'string' && t.text === '"FOGRA39"')).toBe(true);
    expect(tokens.some((t) => t.kind === 'comment' && t.text === '# color space')).toBe(true);
  });

  it('tokenizes Lean keywords, types, -- line comments and /- -/ block comments cleanly', () => {
    const line = 'theorem add_zero (n : Nat) : n + 0 = n := by rfl -- identity';
    const tokens = tokenizeCodeLine(line, 'Lean');
    expect(tokens.map((t) => t.text).join('')).toBe(line);
    expect(tokens.some((t) => t.kind === 'keyword' && t.text === 'theorem')).toBe(true);
    expect(tokens.some((t) => t.kind === 'type' && t.text === 'Nat')).toBe(true);
    expect(tokens.some((t) => t.kind === 'keyword' && t.text === 'rfl')).toBe(true);
    expect(tokens.some((t) => t.kind === 'comment' && t.text === '-- identity')).toBe(true);

    const block = '/- doc -/ def id (x : Alpha) := x';
    const bTokens = tokenizeCodeLine(block, 'Lean');
    expect(bTokens.map((t) => t.text).join('')).toBe(block);
    expect(bTokens[0]).toEqual({ kind: 'comment', text: '/- doc -/' });
  });
});
