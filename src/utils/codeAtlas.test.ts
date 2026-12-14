import { describe, expect, it } from 'vitest';
import { buildDemoAtlasFamily } from '../data/demoAtlasData';
import type { AtlasLineCountResult, CachedGitTree } from '../types/github';
import {
  MAX_TEXT_BYTES,
  ancestors,
  applyBlobLinesToRepo,
  buildAtlasRepoModel,
  computeSphereRadius,
  countLines,
  detectLanguage,
  getLanguageBreakdown,
  isTextCandidate,
  mergeRepoLanguages,
} from './codeAtlas';

describe('codeAtlas domain engine (userscript exact parity)', () => {
  it('counts lines and nonBlank lines identically to the userscript across LF, CRLF, empty, and NUL binaries', () => {
    expect(countLines('')).toEqual({ lines: 0, nonBlank: 0 });
    expect(countLines('const a = 1;\n\nconst b = 2;\n')).toEqual({ lines: 3, nonBlank: 2 });
    expect(countLines('line1\r\n  \r\nline3\r\n')).toEqual({ lines: 3, nonBlank: 2 });
    expect(countLines('single line no newline')).toEqual({ lines: 1, nonBlank: 1 });
    // Binary detection via NUL byte
    expect(countLines('PNG\u0000binary')).toBeNull();
  });

  it('filters binary extensions and > 1 MiB files accurately', () => {
    expect(isTextCandidate('src/App.tsx', 4200)).toBe(true);
    expect(isTextCandidate('Makefile', 800)).toBe(true);
    expect(isTextCandidate('assets/logo.PNG', 5000)).toBe(false);
    expect(isTextCandidate('dist/module.wasm', 2000)).toBe(false);
    expect(isTextCandidate('data/huge.json', MAX_TEXT_BYTES + 1)).toBe(false);
    expect(isTextCandidate('data/exact1mb.json', MAX_TEXT_BYTES)).toBe(true);
  });

  it('propagates sizes, lines, nonBlank, pending, and languages across ancestors and deduplicates by SHA', () => {
    const tree: CachedGitTree = {
      fullName: 'acme/sample',
      owner: 'acme',
      name: 'sample',
      ref: 'main',
      fetchedAt: Date.now(),
      truncated: false,
      entries: [
        { path: 'src', mode: '040000', type: 'tree', sha: 'tree1' },
        { path: 'src/ui', mode: '040000', type: 'tree', sha: 'tree2' },
        { path: 'src/ui/Button.tsx', mode: '100644', type: 'blob', sha: 'sha-shared', size: 1200 },
        { path: 'src/ButtonCopy.tsx', mode: '100644', type: 'blob', sha: 'sha-shared', size: 1200 },
        { path: 'src/styles.css', mode: '100644', type: 'blob', sha: 'sha-css', size: 800 },
        { path: 'assets/icon.png', mode: '100644', type: 'blob', sha: 'sha-bin', size: 5000 },
        { path: 'link.ts', mode: '120000', type: 'blob', sha: 'sha-link', size: 20 },
      ],
    };

    const cached = new Map<string, AtlasLineCountResult>([
      ['sha-css', { lines: 40, nonBlank: 30 }],
    ]);
    const repo = buildAtlasRepoModel(tree, (sha) => cached.get(sha));

    expect(ancestors('src/ui/Button.tsx')).toEqual(['', 'src', 'src/ui']);

    // css was cached, icon.png is binary, link.ts is symlink -> only the 2 sha-shared copies are pending!
    const root = repo.dirs.get('')!;
    expect(root.files).toBe(5);
    expect(root.pending).toBe(2);
    expect(root.lines).toBe(40);
    expect(root.nonBlank).toBe(30);
    expect(root.binaryFiles).toBe(2); // icon.png + symlink

    // Applying sha-shared ONCE updates BOTH Button.tsx and ButtonCopy.tsx and zeroes pending!
    const changed = applyBlobLinesToRepo(repo, 'sha-shared', { lines: 100, nonBlank: 80 });
    expect(changed).toBe(true);
    expect(root.pending).toBe(0);
    expect(root.lines).toBe(240); // 100 + 100 + 40
    expect(root.nonBlank).toBe(190); // 80 + 80 + 30
    expect(repo.dirs.get('src/ui')!.lines).toBe(100);
    expect(repo.dirs.get('src')!.lines).toBe(240);

    // Language breakdown on exact lines: TypeScript 200/240 (83.3%), CSS 40/240 (16.7%)
    const { stats, basis } = getLanguageBreakdown(root, 'lines');
    expect(basis).toBe('lines');
    const ts = stats.find((s) => s.language === 'TypeScript')!;
    const css = stats.find((s) => s.language === 'CSS')!;
    expect(ts.percentage).toBeCloseTo(83.3, 1);
    expect(css.percentage).toBeCloseTo(16.7, 1);
  });

  it('detects languages and handles offline demo family consistently with 0 pending files', () => {
    expect(detectLanguage('crates/core/scene.rs').name).toBe('Rust');
    expect(detectLanguage('Dockerfile.prod').name).toBe('Docker');
    expect(detectLanguage('shaders/blur.wgsl').name).toBe('WGSL / Shader');

    const demoRepos = buildDemoAtlasFamily();
    expect(demoRepos).toHaveLength(5);

    for (const repo of demoRepos) {
      const root = repo.dirs.get('')!;
      expect(root.pending).toBe(0);
      expect(root.lines).toBeGreaterThan(2000);
      expect(root.nonBlank).toBeLessThanOrEqual(root.lines);
    }

    const merged = mergeRepoLanguages(demoRepos, 'lines');
    expect(merged.totalPending).toBe(0);
    expect(merged.stats.length).toBeGreaterThanOrEqual(5);

    // photocraft is largest -> larger sphere radius than design-tokens on shared scale
    const photoLines = demoRepos[0].dirs.get('')!.lines;
    const tokensLines = demoRepos[4].dirs.get('')!.lines;
    expect(computeSphereRadius(photoLines, photoLines, 0)).toBeGreaterThan(
      computeSphereRadius(tokensLines, photoLines, 0)
    );
  });
});
