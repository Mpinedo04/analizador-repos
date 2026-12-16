import { countTouches, type AtlasTrack, type HeatReport } from '../utils/atlasHistory';
import type { AtlasLineCountResult, AtlasRepoModel, CachedGitTree, GitTreeApiEntry } from '../types/github';
import { buildAtlasRepoModel } from '../utils/codeAtlas';

interface DemoFileSpec {
  path: string;
  lines: number;
  nonBlank: number;
  size: number;
  binary?: boolean;
}

interface DemoRepoBlueprint {
  fullName: string;
  ref: string;
  files: DemoFileSpec[];
}

const DEMO_BLUEPRINTS: DemoRepoBlueprint[] = [
  {
    fullName: 'storytold/photocraft',
    ref: 'main',
    files: [
      { path: 'package.json', lines: 112, nonBlank: 108, size: 3640 },
      { path: 'tsconfig.json', lines: 38, nonBlank: 35, size: 1020 },
      { path: 'README.md', lines: 260, nonBlank: 214, size: 11800 },
      { path: 'src/main.tsx', lines: 185, nonBlank: 162, size: 6100 },
      { path: 'src/App.tsx', lines: 940, nonBlank: 825, size: 33400 },
      { path: 'src/styles/theme.css', lines: 1420, nonBlank: 1190, size: 42600 },
      { path: 'src/styles/panels.scss', lines: 1180, nonBlank: 990, size: 36800 },
      { path: 'src/components/canvas/ViewportCanvas.tsx', lines: 2480, nonBlank: 2150, size: 88200 },
      { path: 'src/components/canvas/LayerStack.tsx', lines: 1860, nonBlank: 1620, size: 64100 },
      { path: 'src/components/canvas/BrushCursor.tsx', lines: 790, nonBlank: 680, size: 26900 },
      { path: 'src/components/tools/ColorWheel.tsx', lines: 1520, nonBlank: 1310, size: 51400 },
      { path: 'src/components/tools/CurveEditor.tsx', lines: 1940, nonBlank: 1690, size: 67800 },
      { path: 'src/components/tools/HistogramPanel.tsx', lines: 1120, nonBlank: 970, size: 39200 },
      { path: 'src/components/dialogs/ExportDialog.tsx', lines: 1340, nonBlank: 1160, size: 46500 },
      { path: 'src/engine/gpu/WebGPUPipeline.ts', lines: 3650, nonBlank: 3180, size: 134000 },
      { path: 'src/engine/gpu/TextureAtlas.ts', lines: 2140, nonBlank: 1860, size: 78400 },
      { path: 'src/engine/gpu/shaders/colorGrade.wgsl', lines: 1890, nonBlank: 1580, size: 61200 },
      { path: 'src/engine/gpu/shaders/gaussianBlur.wgsl', lines: 1260, nonBlank: 1050, size: 41800 },
      { path: 'src/engine/gpu/shaders/blendModes.glsl', lines: 2120, nonBlank: 1790, size: 69400 },
      { path: 'src/engine/filters/ToneMapping.ts', lines: 2310, nonBlank: 2010, size: 81600 },
      { path: 'src/engine/filters/DenoisePass.ts', lines: 1980, nonBlank: 1730, size: 72100 },
      { path: 'src/engine/filters/RawDecoder.ts', lines: 2840, nonBlank: 2490, size: 106000 },
      { path: 'src/state/documentStore.ts', lines: 2620, nonBlank: 2290, size: 92400 },
      { path: 'src/state/historyCommands.ts', lines: 1840, nonBlank: 1610, size: 63200 },
      { path: 'src/io/psdParser.ts', lines: 3120, nonBlank: 2740, size: 118500 },
      { path: 'src/io/iccProfile.ts', lines: 1410, nonBlank: 1210, size: 48900 },
      { path: 'tests/engine/pipeline.test.ts', lines: 1680, nonBlank: 1450, size: 58300 },
      { path: 'tests/io/psdParser.test.ts', lines: 1320, nonBlank: 1140, size: 44700 },
      { path: 'docs/architecture.md', lines: 680, nonBlank: 540, size: 28400 },
      { path: 'docs/gpu-filters.md', lines: 540, nonBlank: 430, size: 22100 },
      { path: 'assets/brand-mark.svg', lines: 42, nonBlank: 38, size: 4280 },
      { path: 'assets/splash-preview.png', lines: 0, nonBlank: 0, size: 412000, binary: true },
      { path: 'assets/showcase-prism.glb', lines: 0, nonBlank: 0, size: 184000, binary: true },
      { path: 'assets/studio-sky.hdr', lines: 0, nonBlank: 0, size: 326000, binary: true },
      { path: 'assets/ambient-chime.wav', lines: 0, nonBlank: 0, size: 96000, binary: true },
      { path: 'assets/raw-lut.wasm', lines: 0, nonBlank: 0, size: 268000, binary: true },
    ],
  },
  {
    fullName: 'storytold/craft-anything',
    ref: 'main',
    files: [
      { path: 'package.json', lines: 96, nonBlank: 92, size: 3120 },
      { path: 'README.md', lines: 310, nonBlank: 255, size: 13900 },
      { path: 'src/index.ts', lines: 220, nonBlank: 195, size: 7400 },
      { path: 'src/graph/NodeGraphEngine.ts', lines: 3420, nonBlank: 2980, size: 124500 },
      { path: 'src/graph/ExecutionScheduler.ts', lines: 2190, nonBlank: 1920, size: 79400 },
      { path: 'src/graph/CycleValidator.ts', lines: 1180, nonBlank: 1020, size: 41200 },
      { path: 'src/nodes/ai/PromptRouter.ts', lines: 2680, nonBlank: 2340, size: 96800 },
      { path: 'src/nodes/ai/EmbeddingCache.ts', lines: 1540, nonBlank: 1340, size: 54200 },
      { path: 'src/nodes/media/VideoStitchNode.ts', lines: 1960, nonBlank: 1710, size: 68900 },
      { path: 'src/nodes/media/AudioMixerNode.ts', lines: 1620, nonBlank: 1410, size: 57100 },
      { path: 'src/plugins/PluginSandbox.ts', lines: 2450, nonBlank: 2140, size: 88300 },
      { path: 'src/plugins/ManifestSchema.json', lines: 640, nonBlank: 610, size: 19800 },
      { path: 'src/ui/GraphCanvas.tsx', lines: 2790, nonBlank: 2420, size: 99200 },
      { path: 'src/ui/NodeInspector.tsx', lines: 1680, nonBlank: 1460, size: 58900 },
      { path: 'src/ui/styles/graph.css', lines: 980, nonBlank: 820, size: 29400 },
      { path: 'python-sdk/craft_sdk/client.py', lines: 1840, nonBlank: 1560, size: 64200 },
      { path: 'python-sdk/craft_sdk/workflows.py', lines: 1420, nonBlank: 1190, size: 49800 },
      { path: 'python-sdk/tests/test_client.py', lines: 890, nonBlank: 740, size: 30100 },
      { path: 'scripts/release.sh', lines: 240, nonBlank: 195, size: 7800 },
      { path: 'tests/graph.test.ts', lines: 1460, nonBlank: 1270, size: 49400 },
      { path: 'docs/plugin-api.md', lines: 820, nonBlank: 660, size: 34200 },
    ],
  },
  {
    fullName: 'storytold/canvas-engine',
    ref: 'main',
    files: [
      { path: 'Cargo.toml', lines: 84, nonBlank: 76, size: 2480 },
      { path: 'README.md', lines: 195, nonBlank: 160, size: 8900 },
      { path: 'crates/core/src/lib.rs', lines: 620, nonBlank: 540, size: 21400 },
      { path: 'crates/core/src/scene_graph.rs', lines: 3280, nonBlank: 2890, size: 116000 },
      { path: 'crates/core/src/spatial_index.rs', lines: 2460, nonBlank: 2150, size: 87400 },
      { path: 'crates/core/src/tessellator.rs', lines: 2940, nonBlank: 2580, size: 104200 },
      { path: 'crates/renderer/src/wgpu_backend.rs', lines: 3560, nonBlank: 3120, size: 129800 },
      { path: 'crates/renderer/src/glyph_atlas.rs', lines: 2180, nonBlank: 1910, size: 76500 },
      { path: 'crates/renderer/shaders/sdf_paths.wgsl', lines: 1740, nonBlank: 1480, size: 56400 },
      { path: 'crates/renderer/shaders/msaa_resolve.wgsl', lines: 960, nonBlank: 810, size: 31200 },
      { path: 'crates/wasm-bridge/src/bindings.rs', lines: 1480, nonBlank: 1290, size: 51800 },
      { path: 'crates/wasm-bridge/ts/wrapper.ts', lines: 1120, nonBlank: 980, size: 38600 },
      { path: 'benches/render_bench.rs', lines: 1240, nonBlank: 1080, size: 42300 },
      { path: 'tests/tessellation.rs', lines: 1620, nonBlank: 1410, size: 55100 },
      { path: 'fixtures/reference-frame.png', lines: 0, nonBlank: 0, size: 196000, binary: true },
    ],
  },
  {
    fullName: 'storytold/legacy-exporter',
    ref: 'main',
    files: [
      { path: 'pyproject.toml', lines: 62, nonBlank: 56, size: 1840 },
      { path: 'README.md', lines: 145, nonBlank: 118, size: 6100 },
      { path: 'exporter/cli.py', lines: 840, nonBlank: 710, size: 28900 },
      { path: 'exporter/formats/psd_writer.py', lines: 2140, nonBlank: 1820, size: 76200 },
      { path: 'exporter/formats/eps_vector.py', lines: 1680, nonBlank: 1420, size: 58900 },
      { path: 'exporter/formats/pdf_bridge.py', lines: 1520, nonBlank: 1290, size: 53400 },
      { path: 'exporter/color/cmyk_convert.py', lines: 1190, nonBlank: 990, size: 41800 },
      { path: 'native/fast_pack.c', lines: 1640, nonBlank: 1380, size: 54600 },
      { path: 'native/fast_pack.h', lines: 240, nonBlank: 195, size: 7900 },
      { path: 'tests/test_psd.py', lines: 960, nonBlank: 810, size: 33100 },
      { path: 'tests/test_eps.py', lines: 720, nonBlank: 610, size: 24800 },
    ],
  },
  {
    fullName: 'storytold/design-tokens',
    ref: 'main',
    files: [
      { path: 'package.json', lines: 54, nonBlank: 51, size: 1680 },
      { path: 'README.md', lines: 180, nonBlank: 142, size: 7400 },
      { path: 'tokens/colors.json', lines: 680, nonBlank: 660, size: 21400 },
      { path: 'tokens/typography.json', lines: 420, nonBlank: 405, size: 13200 },
      { path: 'tokens/spacing.json', lines: 290, nonBlank: 280, size: 8900 },
      { path: 'src/buildTokens.ts', lines: 760, nonBlank: 650, size: 26400 },
      { path: 'src/contrastAudit.ts', lines: 540, nonBlank: 465, size: 18900 },
      { path: 'dist/variables.css', lines: 920, nonBlank: 860, size: 28600 },
      { path: 'dist/dark-theme.css', lines: 610, nonBlank: 570, size: 19200 },
      { path: 'tests/contrast.test.ts', lines: 340, nonBlank: 290, size: 11400 },
    ],
  },
];

function buildDemoRepo(bp: DemoRepoBlueprint): AtlasRepoModel {
  const [owner, name] = bp.fullName.split('/');
  const shaCounts = new Map<string, AtlasLineCountResult>();
  const entries: GitTreeApiEntry[] = [];

  bp.files.forEach((f, idx) => {
    const sha = `demo${name.slice(0, 6)}${String(idx).padStart(4, '0')}abcdef1234567890`;
    entries.push({
      path: f.path,
      mode: '100644',
      type: 'blob',
      sha,
      size: f.size,
    });
    shaCounts.set(sha, f.binary ? null : { lines: f.lines, nonBlank: f.nonBlank });
  });

  const tree: CachedGitTree = {
    fullName: bp.fullName,
    owner,
    name,
    ref: bp.ref,
    fetchedAt: Date.now(),
    truncated: false,
    entries,
  };

  return buildAtlasRepoModel(tree, (sha) => shaCounts.get(sha), true);
}

/**
 * Returns the full offline 5-repo Craft family universe (`storytold`) with 100% exact line counts,
 * multi-level folder hierarchies, and diverse languages ready for 2D & 3D dissection.
 */
export function buildDemoAtlasFamily(): AtlasRepoModel[] {
  return DEMO_BLUEPRINTS.map(buildDemoRepo);
}

export function buildDemoAtlasSingle(fullName = 'storytold/photocraft'): AtlasRepoModel {
  const found =
    DEMO_BLUEPRINTS.find((b) => b.fullName.toLowerCase() === fullName.toLowerCase()) ??
    DEMO_BLUEPRINTS[0];
  return buildDemoRepo(found);
}

// Demonstration only. The final state is the exact same five-repo portfolio.
export function demoTrack(repo: AtlasRepoModel): AtlasTrack {
  const offset = [0, 3, 1, 2, 5][DEMO_BLUEPRINTS.findIndex((b) => b.fullName === repo.fullName)] ?? 0;
  const samples = [];
  for (let i = offset; i <= 12; i++) {
    const at = Date.UTC(2025, 11 + i, 1);
    const sha = 'demo-' + i;
    const fraction = (i - offset + 1) / (13 - offset);
    const entries: GitTreeApiEntry[] = Array.from(repo.files.values())
      .slice(0, Math.ceil(repo.files.size * fraction))
      .map((file) => ({
        path: file.path, mode: '100644', type: 'blob', sha: sha + file.sha,
        size: Math.round(file.size * (0.25 + 0.75 * fraction)),
      }));
    if (i < 8) entries.push({ path: 'prototype.js', type: 'blob', mode: '100644', sha, size: 12500 });
    samples.push({ at, sha, tree: i === 12 ? undefined : {
      fullName: repo.fullName, name: repo.name, owner: repo.owner, ref: sha,
      entries, fetchedAt: at, truncated: false,
    } });
  }
  return { repo, samples };
}

export function demoHeat(repo: AtlasRepoModel): HeatReport {
  const total = [12, 8, 4, 0, 2][DEMO_BLUEPRINTS.findIndex((b) => b.fullName === repo.fullName)] ?? 0;
  const files = Array.from(repo.files.values()).filter((f) => f.text).sort((a, b) => b.size - a.size);
  const changes = Array.from({ length: total }, (_, i) =>
    [files[i % 3 === 0 ? 1 : 0].path, files[(i * 3 + 2) % files.length].path]);
  return { counts: countTouches(changes), commits: total, more: false, incomplete: false };
}
