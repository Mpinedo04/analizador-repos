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
  filterCachedGitTree,
  getLanguageBreakdown,
  getMediaMimeType,
  isGltfModelPath,
  isHdriPath,
  isPathExcluded,
  isPlayableAudioPath,
  isPlayableVideoPath,
  isPreviewableImagePath,
  isRasterImagePath,
  isSvgPath,
  isTextCandidate,
  mergeRepoLanguages,
  mergeSubtreeIntoAtlasRepo,
  parseExcludedDirsInput,
} from './codeAtlas';
import { buildVisibleAtlasGraph } from './codeAtlasPhysics';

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
    expect(detectLanguage('Mathlib/Algebra/Group/Basic.lean').name).toBe('Lean');
    expect(detectLanguage('lakefile.lean').name).toBe('Lean');
    expect(detectLanguage('lean-toolchain').name).toBe('Lean');
    expect(isTextCandidate('Mathlib/Algebra/Group/Basic.lean', 4000)).toBe(true);
    expect(isTextCandidate('.lake/build/lib/Main.olean', 4000)).toBe(false);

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

  it('classifies Unreal, Unity, Godot, 3D models, HDRI, images, SVG and large HTML without collapsing into Binario, and computes file percentages', () => {
    expect(detectLanguage('Game.uproject').name).toBe('Unreal Engine');
    expect(detectLanguage('Content/Maps/Main.umap', { isBinary: true }).name).toBe('Unreal Engine');
    expect(detectLanguage('Content/BP_Hero.uasset', { isBinary: true }).name).toBe('Unreal Engine');
    expect(detectLanguage('Assets/Scenes/Main.unity').name).toBe('Unity');
    expect(detectLanguage('Assets/Prefabs/Player.prefab').name).toBe('Unity');
    expect(detectLanguage('scenes/world.tscn').name).toBe('Godot');
    expect(detectLanguage('dist/collection/SheenChair.glb', { isBinary: true }).name).toBe('Modelos 3D');
    expect(detectLanguage('dist/assets/dikhololo_night.hdr', { isBinary: true }).name).toBe('HDRI / Texturas');
    expect(detectLanguage('renders/02_piscina.jpg', { isBinary: true }).name).toBe('Imágenes');
    expect(detectLanguage('Alzado sur.svg').name).toBe('SVG');
    expect(detectLanguage('Planos.pdf', { isBinary: true }).name).toBe('PDF / Documentos');
    expect(detectLanguage('Abrir.bat').name).toBe('Shell');
    // Large >1 MiB HTML keeps HTML format instead of collapsing to Binario
    expect(detectLanguage('Revisión del modelo 3D.html', { isBinary: true }).name).toBe('HTML');

    // Binary game/3D/HDRI formats skip text counting
    expect(isTextCandidate('dist/Chair.glb', 50_000)).toBe(false);
    expect(isTextCandidate('dist/sky.hdr', 50_000)).toBe(false);
    expect(isTextCandidate('Content/Hero.uasset', 50_000)).toBe(false);
    expect(isTextCandidate('Assets/Main.unity', 50_000)).toBe(true);

    // Previewable image & interactive 3D/HDRI/Audio/Video helpers
    expect(isRasterImagePath('renders/foto.JPG')).toBe(true);
    expect(isRasterImagePath('Alzado.svg')).toBe(false);
    expect(isSvgPath('Alzado.svg')).toBe(true);
    expect(isPreviewableImagePath('Alzado.svg')).toBe(true);
    expect(isPreviewableImagePath('dist/Chair.glb')).toBe(false);
    expect(isGltfModelPath('dist/Chair.glb')).toBe(true);
    expect(isGltfModelPath('scene/villa.gltf')).toBe(true);
    expect(isHdriPath('env/night.hdr')).toBe(true);
    expect(isPlayableAudioPath('sfx/chime.wav')).toBe(true);
    expect(isPlayableAudioPath('music/theme.mp3')).toBe(true);
    expect(isPlayableVideoPath('clips/demo.mp4')).toBe(true);
    expect(isPlayableVideoPath('clips/capture.webm')).toBe(true);
    expect(getMediaMimeType('dist/Chair.glb')).toBe('model/gltf-binary');
    expect(getMediaMimeType('env/night.hdr')).toBe('image/vnd.radiance');
    expect(getMediaMimeType('sfx/chime.wav')).toBe('audio/wav');
    expect(getMediaMimeType('clips/demo.mp4')).toBe('video/mp4');

    // Mixed render + 3D + code repository: verify 'files' metric (% of total elements) and asset-only folder fallback
    const tree: CachedGitTree = {
      fullName: 'studio/chalet-3d',
      owner: 'studio',
      name: 'chalet-3d',
      ref: 'main',
      fetchedAt: Date.now(),
      truncated: false,
      entries: [
        { path: 'renders/r1.jpg', mode: '100644', type: 'blob', sha: 's1', size: 2_000_000 },
        { path: 'renders/r2.png', mode: '100644', type: 'blob', sha: 's2', size: 3_000_000 },
        { path: 'models/chair.glb', mode: '100644', type: 'blob', sha: 's3', size: 4_000_000 },
        { path: 'env/night.hdr', mode: '100644', type: 'blob', sha: 's4', size: 1_000_000 },
        { path: 'src/app.js', mode: '100644', type: 'blob', sha: 's5', size: 500 },
      ],
    };

    const repo = buildAtlasRepoModel(tree, (sha) => (sha === 's5' ? { lines: 20, nonBlank: 16 } : undefined));
    const root = repo.dirs.get('')!;
    expect(root.pending).toBe(0);

    // 'files' metric gives exact % of elements out of 5 total files
    const byFiles = getLanguageBreakdown(root, 'files');
    expect(byFiles.basis).toBe('files');
    expect(byFiles.stats.find((s) => s.language === 'Imágenes')?.percentage).toBeCloseTo(40, 1);
    expect(byFiles.stats.find((s) => s.language === 'Modelos 3D')?.percentage).toBeCloseTo(20, 1);
    expect(byFiles.stats.find((s) => s.language === 'HDRI / Texturas')?.percentage).toBeCloseTo(20, 1);
    expect(byFiles.stats.find((s) => s.language === 'JavaScript')?.percentage).toBeCloseTo(20, 1);

    // In 'lines' mode, Imágenes still exposes filePercentage = 40%
    const byLines = getLanguageBreakdown(root, 'lines');
    expect(byLines.stats.find((s) => s.language === 'Imágenes')?.filePercentage).toBeCloseTo(40, 1);

    // Asset-only folder ('renders') falls back cleanly to bytes_no_text with 100% Imágenes
    const rendersBreakdown = getLanguageBreakdown(repo.dirs.get('renders')!, 'lines');
    expect(rendersBreakdown.basis).toBe('bytes_no_text');
    expect(rendersBreakdown.stats[0]).toMatchObject({ language: 'Imágenes', percentage: 100 });
  });

  it('merges on-demand hydrated subtrees without double-counting existing files and marks unexpanded folders expandable', () => {
    const tree: CachedGitTree = {
      fullName: 'openai/math-sample',
      owner: 'openai',
      name: 'math-sample',
      ref: 'main',
      fetchedAt: Date.now(),
      truncated: true,
      unexpandedTrees: {
        'lean/OAI': 'sha-oai',
        preprints: 'sha-preprints',
      },
      entries: [
        { path: 'lean', mode: '040000', type: 'tree', sha: 'sha-lean' },
        { path: 'lean/OAI', mode: '040000', type: 'tree', sha: 'sha-oai' },
        { path: 'lean/OAI/Analysis.lean', mode: '100644', type: 'blob', sha: 's-ana', size: 1000 },
        { path: 'preprints', mode: '040000', type: 'tree', sha: 'sha-preprints' },
      ],
    };

    const cached = new Map<string, AtlasLineCountResult>([
      ['s-ana', { lines: 50, nonBlank: 40 }],
      ['s-comb', { lines: 120, nonBlank: 95 }],
    ]);
    const repo = buildAtlasRepoModel(tree, (sha) => cached.get(sha));

    // Even though `preprints` has 0 loaded files yet, it is in unexpandedTrees -> must be expandable!
    const rootKey = 'openai/math-sample::dir::';
    const graphBefore = buildVisibleAtlasGraph({
      repos: [repo],
      visibleRepoKeys: new Set(['openai/math-sample']),
      expandedKeys: new Set([rootKey]),
      expandedClusterKeys: new Set(),
      metric: 'lines',
    });
    const preprintsNode = graphBefore.nodeByKey.get('openai/math-sample::dir::preprints');
    expect(preprintsNode?.expandable).toBe(true);

    // Hydrate lean/OAI with both an existing duplicate file and a newly discovered file
    const firstMerge = mergeSubtreeIntoAtlasRepo(
      repo,
      'lean/OAI',
      [
        { path: 'lean/OAI/Analysis.lean', mode: '100644', type: 'blob', sha: 's-ana', size: 1000 },
        { path: 'lean/OAI/Combinatorics', mode: '040000', type: 'tree', sha: 'sha-comb' },
        { path: 'lean/OAI/Combinatorics/Graph.lean', mode: '100644', type: 'blob', sha: 's-comb', size: 2400 },
      ],
      {},
      (sha) => cached.get(sha)
    );

    expect(firstMerge).toEqual({ addedFiles: 1, addedDirs: 1 });
    expect(repo.dirs.get('')!.files).toBe(2); // No duplicate counting!
    expect(repo.dirs.get('')!.lines).toBe(170); // 50 + 120
    expect(repo.dirs.get('lean/OAI')!.size).toBe(3400);
    expect(repo.truncated).toBe(true); // preprints still pending
    expect(repo.unexpandedTrees).toEqual({ preprints: 'sha-preprints' });

    // Hydrate final remaining folder `preprints` -> truncated flips cleanly to false!
    const secondMerge = mergeSubtreeIntoAtlasRepo(
      repo,
      'preprints',
      [{ path: 'preprints/paper.pdf', mode: '100644', type: 'blob', sha: 's-pdf', size: 50_000 }],
      {},
      (sha) => cached.get(sha)
    );
    expect(secondMerge).toEqual({ addedFiles: 1, addedDirs: 0 });
    expect(repo.truncated).toBe(false);
    expect(repo.unexpandedTrees).toBeUndefined();
    expect(repo.dirs.get('preprints')!.files).toBe(1);
    expect(repo.dirs.get('')!.files).toBe(3);
  });

  it('parses excluded folder patterns, matches strictly by segment, and clears truncation when excluded folders own all pending subtrees', () => {
    expect(parseExcludedDirsInput(' lean/ , ./vendor/third_party ; **/node_modules\nLEAN ')).toEqual([
      'lean',
      'vendor/third_party',
      '**/node_modules',
    ]);

    const excluded = ['lean', 'docs/archive', '**/node_modules'];
    expect(isPathExcluded('lean', excluded)).toBe(true);
    expect(isPathExcluded('lean/OAI/Analysis.lean', excluded)).toBe(true);
    // Prefix boundary safety: `lean-utils` must NOT match `lean`
    expect(isPathExcluded('lean-utils/helper.ts', excluded)).toBe(false);
    expect(isPathExcluded('docs/archive/old.md', excluded)).toBe(true);
    expect(isPathExcluded('docs/README.md', excluded)).toBe(false);
    expect(isPathExcluded('packages/web/node_modules/pkg/index.js', excluded)).toBe(true);

    const tree: CachedGitTree = {
      fullName: 'openai/math',
      owner: 'openai',
      name: 'math',
      ref: 'main',
      fetchedAt: Date.now(),
      truncated: true,
      unexpandedTrees: {
        'lean/OAI/GameTheory': 'sha-gt',
        'lean/OAI/Topology': 'sha-top',
      },
      entries: [
        { path: 'lean', mode: '040000', type: 'tree', sha: 's-lean' },
        { path: 'lean/OAI/Analysis.lean', mode: '100644', type: 'blob', sha: 'b-1', size: 10_000 },
        { path: 'preprints', mode: '040000', type: 'tree', sha: 's-pre' },
        { path: 'preprints/paper.pdf', mode: '100644', type: 'blob', sha: 'b-2', size: 50_000 },
        { path: 'README.md', mode: '100644', type: 'blob', sha: 'b-3', size: 500 },
      ],
    };

    const filtered = filterCachedGitTree(tree, ['lean']);
    expect(filtered.excludedDirs).toEqual(['lean']);
    expect(filtered.entries.some((e) => e.path.startsWith('lean'))).toBe(false);
    expect(filtered.entries.map((e) => e.path)).toEqual(['preprints', 'preprints/paper.pdf', 'README.md']);
    expect(filtered.unexpandedTrees).toBeUndefined();
    expect(filtered.truncated).toBe(false);
  });
});
