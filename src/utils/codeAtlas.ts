import type {
  AtlasDirAgg,
  AtlasFileEntry,
  AtlasLanguageAccum,
  AtlasLanguageStat,
  AtlasLineCountResult,
  AtlasRepoModel,
  AtlasSizeMetric,
  CachedGitTree,
} from '../types/github';

/** Maximum concurrent API requests for blob line counting (matching userscript) */
export const MAX_CONCURRENT_BLOBS = 6;

/** Files larger than 1 MiB are skipped for line counting (matching userscript) */
export const MAX_TEXT_BYTES = 1024 * 1024;

/** Exact binary extensions skipped from line counting (matching userscript) */
export const BINARY_EXT = new Set(
  (
    'png jpg jpeg gif webp avif bmp ico icns tif tiff psd ai heic ' +
    'mp3 wav ogg flac m4a aac mp4 mov avi mkv webm ' +
    'woff woff2 ttf otf eot ' +
    'zip gz tgz bz2 xz 7z rar tar jar war apk ipa dmg iso ' +
    'pdf doc docx xls xlsx ppt pptx odt ' +
    'exe dll so dylib bin o a lib class pyc wasm ' +
    'sqlite db lockb'
  ).split(' ')
);

/** Distinct semantic palette for folder/repo spheres by depth level */
export const DEPTH_LEVEL_PALETTE = [
  { depth: 0, label: 'Nivel 0 · Repo', short: 'Repo', color: '#818cf8', glow: '#6366f1' },
  { depth: 1, label: 'Nivel 1 · Carpeta raíz', short: 'N1', color: '#38bdf8', glow: '#0ea5e9' },
  { depth: 2, label: 'Nivel 2 · Subcarpeta', short: 'N2', color: '#10b981', glow: '#059669' },
  { depth: 3, label: 'Nivel 3', short: 'N3', color: '#f59e0b', glow: '#d97706' },
  { depth: 4, label: 'Nivel 4', short: 'N4', color: '#f43f5e', glow: '#e11d48' },
  { depth: 5, label: 'Nivel 5', short: 'N5', color: '#c084fc', glow: '#9333ea' },
  { depth: 6, label: 'Nivel 6+', short: 'N6+', color: '#2dd4bf', glow: '#0d9488' },
] as const;

export function getDepthPalette(depth: number) {
  const safe = Math.max(0, Math.floor(depth));
  return DEPTH_LEVEL_PALETTE[Math.min(safe, DEPTH_LEVEL_PALETTE.length - 1)];
}

export interface LanguageDefinition {
  name: string;
  color: string;
}

const LANG_BY_EXT: Record<string, LanguageDefinition> = {
  ts: { name: 'TypeScript', color: '#3178c6' },
  tsx: { name: 'TypeScript', color: '#3178c6' },
  mts: { name: 'TypeScript', color: '#3178c6' },
  cts: { name: 'TypeScript', color: '#3178c6' },
  js: { name: 'JavaScript', color: '#f1e05a' },
  jsx: { name: 'JavaScript', color: '#f1e05a' },
  mjs: { name: 'JavaScript', color: '#f1e05a' },
  cjs: { name: 'JavaScript', color: '#f1e05a' },
  py: { name: 'Python', color: '#3572a5' },
  pyi: { name: 'Python', color: '#3572a5' },
  rs: { name: 'Rust', color: '#dea584' },
  cpp: { name: 'C++', color: '#f34b7d' },
  cc: { name: 'C++', color: '#f34b7d' },
  cxx: { name: 'C++', color: '#f34b7d' },
  hpp: { name: 'C++', color: '#f34b7d' },
  hh: { name: 'C++', color: '#f34b7d' },
  c: { name: 'C', color: '#78909c' },
  h: { name: 'C / C++', color: '#78909c' },
  go: { name: 'Go', color: '#00add8' },
  java: { name: 'Java', color: '#b07219' },
  kt: { name: 'Kotlin', color: '#a97bff' },
  kts: { name: 'Kotlin', color: '#a97bff' },
  cs: { name: 'C#', color: '#178600' },
  swift: { name: 'Swift', color: '#f05138' },
  m: { name: 'Objective-C', color: '#438eff' },
  mm: { name: 'Objective-C++', color: '#6866fb' },
  php: { name: 'PHP', color: '#4f5d95' },
  rb: { name: 'Ruby', color: '#cc342d' },
  dart: { name: 'Dart', color: '#00b4ab' },
  zig: { name: 'Zig', color: '#ec915c' },
  lua: { name: 'Lua', color: '#00a2ff' },
  hs: { name: 'Haskell', color: '#5e5086' },
  ex: { name: 'Elixir', color: '#6e4a7e' },
  exs: { name: 'Elixir', color: '#6e4a7e' },
  scala: { name: 'Scala', color: '#c22d40' },
  r: { name: 'R', color: '#198ce7' },
  vue: { name: 'Vue', color: '#41b883' },
  svelte: { name: 'Svelte', color: '#ff3e00' },
  astro: { name: 'Astro', color: '#ff5a03' },
  html: { name: 'HTML', color: '#e34c26' },
  htm: { name: 'HTML', color: '#e34c26' },
  svg: { name: 'SVG', color: '#ffb13b' },
  css: { name: 'CSS', color: '#a855f7' },
  scss: { name: 'SCSS', color: '#c6538c' },
  sass: { name: 'SCSS', color: '#c6538c' },
  less: { name: 'CSS', color: '#a855f7' },
  glsl: { name: 'GLSL / Shader', color: '#5686a5' },
  wgsl: { name: 'WGSL / Shader', color: '#22d3ee' },
  vert: { name: 'GLSL / Shader', color: '#5686a5' },
  frag: { name: 'GLSL / Shader', color: '#5686a5' },
  hlsl: { name: 'HLSL / Shader', color: '#5686a5' },
  sql: { name: 'SQL', color: '#e38c00' },
  graphql: { name: 'GraphQL', color: '#e10098' },
  gql: { name: 'GraphQL', color: '#e10098' },
  proto: { name: 'Protobuf', color: '#64b5f6' },
  sh: { name: 'Shell', color: '#89e051' },
  bash: { name: 'Shell', color: '#89e051' },
  zsh: { name: 'Shell', color: '#89e051' },
  ps1: { name: 'PowerShell', color: '#0178d4' },
  json: { name: 'JSON', color: '#fbbf24' },
  jsonc: { name: 'JSON', color: '#fbbf24' },
  yaml: { name: 'YAML', color: '#cb171e' },
  yml: { name: 'YAML', color: '#cb171e' },
  toml: { name: 'TOML', color: '#9c4221' },
  xml: { name: 'XML', color: '#0060ac' },
  md: { name: 'Markdown', color: '#38bdf8' },
  mdx: { name: 'Markdown', color: '#38bdf8' },
  txt: { name: 'Texto', color: '#94a3b8' },
  ini: { name: 'Config', color: '#9ca3af' },
  env: { name: 'Config', color: '#9ca3af' },
  cmake: { name: 'CMake', color: '#da3434' },
  nix: { name: 'Nix', color: '#7e7eff' },
  tf: { name: 'Terraform', color: '#844fba' },
};

const LANG_BY_BASENAME: Record<string, LanguageDefinition> = {
  dockerfile: { name: 'Docker', color: '#384d54' },
  makefile: { name: 'Makefile', color: '#427819' },
  cmakelists: { name: 'CMake', color: '#da3434' },
  'cmakelists.txt': { name: 'CMake', color: '#da3434' },
  gemfile: { name: 'Ruby', color: '#cc342d' },
  rakefile: { name: 'Ruby', color: '#cc342d' },
  justfile: { name: 'Makefile', color: '#427819' },
  license: { name: 'Texto', color: '#94a3b8' },
  '.gitignore': { name: 'Config', color: '#9ca3af' },
  '.editorconfig': { name: 'Config', color: '#9ca3af' },
  '.npmrc': { name: 'Config', color: '#9ca3af' },
};

export const BINARY_LANGUAGE: LanguageDefinition = {
  name: 'Binario',
  color: '#52525b',
};

export const SYMLINK_LANGUAGE: LanguageDefinition = {
  name: 'Enlace',
  color: '#71717a',
};

export const OTHER_TEXT_LANGUAGE: LanguageDefinition = {
  name: 'Otro texto',
  color: '#a1a1aa',
};

/**
 * Detects programming language & GitHub Linguist color from a repository path.
 */
export function detectLanguage(
  path: string,
  options: { isBinary?: boolean; isSymlink?: boolean } = {}
): LanguageDefinition {
  if (options.isSymlink) return SYMLINK_LANGUAGE;
  if (options.isBinary) return BINARY_LANGUAGE;

  const base = (path.split('/').pop() ?? '').toLowerCase();
  if (LANG_BY_BASENAME[base]) return LANG_BY_BASENAME[base];
  if (base.startsWith('dockerfile.')) return LANG_BY_BASENAME.dockerfile;

  const dot = base.lastIndexOf('.');
  if (dot > 0) {
    const ext = base.slice(dot + 1);
    if (BINARY_EXT.has(ext)) return BINARY_LANGUAGE;
    if (LANG_BY_EXT[ext]) return LANG_BY_EXT[ext];
  }
  return OTHER_TEXT_LANGUAGE;
}

/**
 * Exact port of userscript `ancestors(path)`:
 * Returns `['', 'src', 'src/components']` for `'src/components/App.tsx'`.
 */
export function ancestors(path: string): string[] {
  const out = [''];
  if (!path) return out;
  const parts = path.split('/');
  for (let i = 1; i < parts.length; i += 1) {
    out.push(parts.slice(0, i).join('/'));
  }
  return out;
}

/**
 * Exact port of userscript `isTextCandidate(path, size)`:
 * Skips files > 1 MiB and known binary extensions.
 */
export function isTextCandidate(path: string, size: number): boolean {
  if (size > MAX_TEXT_BYTES) return false;
  const name = (path.split('/').pop() ?? '').toLowerCase();
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1) : '';
  return !BINARY_EXT.has(ext);
}

/**
 * Exact port of userscript `countLines(text)`:
 * - Detects binary payloads containing NUL (`\u0000`) -> returns `null`.
 * - Empty text -> `{ lines: 0, nonBlank: 0 }`.
 * - Splits by CRLF / CR / LF, trims final empty slot after trailing newline,
 *   and counts both total `lines` and `nonBlank` (`l.trim()`).
 */
export function countLines(text: string): AtlasLineCountResult {
  if (text.includes('\u0000')) return null;
  if (!text.length) return { lines: 0, nonBlank: 0 };
  const arr = text.split(/\r\n|\r|\n/);
  if (arr[arr.length - 1] === '') arr.pop();
  let nonBlank = 0;
  for (const line of arr) {
    if (line.trim()) nonBlank += 1;
  }
  return { lines: arr.length, nonBlank };
}

function createDirAgg(path: string, rootName: string): AtlasDirAgg {
  const parts = path ? path.split('/') : [];
  const depth = parts.length;
  const name = depth === 0 ? rootName : parts[parts.length - 1];
  const parentPath = depth === 0 ? null : depth === 1 ? '' : parts.slice(0, -1).join('/');
  return {
    path,
    name,
    parentPath,
    depth,
    size: 0,
    files: 0,
    lines: 0,
    nonBlank: 0,
    pending: 0,
    textFiles: 0,
    binaryFiles: 0,
    childDirs: [],
    childFiles: [],
    languages: {},
  };
}

function addLanguageRecord(
  map: Record<string, AtlasLanguageAccum>,
  language: string,
  color: string,
  delta: { lines?: number; nonBlank?: number; bytes?: number; files?: number; countedFiles?: number }
): void {
  let entry = map[language];
  if (!entry) {
    entry = {
      language,
      color,
      lines: 0,
      nonBlank: 0,
      bytes: 0,
      files: 0,
      countedFiles: 0,
    };
    map[language] = entry;
  }
  entry.lines += delta.lines ?? 0;
  entry.nonBlank += delta.nonBlank ?? 0;
  entry.bytes += delta.bytes ?? 0;
  entry.files += delta.files ?? 0;
  entry.countedFiles += delta.countedFiles ?? 0;
}

/**
 * Applies a completed blob line count (or `null` for binary) to a specific file path
 * and propagates exact deltas up through all `ancestors(path)` (matching userscript `applyLines`).
 */
export function applyLinesToFile(
  repo: AtlasRepoModel,
  path: string,
  res: AtlasLineCountResult
): boolean {
  const f = repo.files.get(path);
  if (!f || f.done) return false;
  f.done = true;

  const prevLang = f.language;
  const prevColor = f.languageColor;

  if (res) {
    f.lines = res.lines;
    f.nonBlank = res.nonBlank;
    f.binary = false;
  } else {
    f.binary = !f.symlink;
    f.lines = 0;
    f.nonBlank = 0;
    if (!f.symlink && prevLang !== BINARY_LANGUAGE.name) {
      f.language = BINARY_LANGUAGE.name;
      f.languageColor = BINARY_LANGUAGE.color;
    }
  }

  for (const dirPath of ancestors(path)) {
    const agg = repo.dirs.get(dirPath);
    if (!agg) continue;
    agg.pending = Math.max(0, agg.pending - 1);

    if (res) {
      agg.lines += res.lines;
      agg.nonBlank += res.nonBlank;
      agg.textFiles += 1;
      addLanguageRecord(agg.languages, f.language, f.languageColor, {
        lines: res.lines,
        nonBlank: res.nonBlank,
        countedFiles: 1,
      });
    } else {
      agg.binaryFiles += 1;
      // If a file initially classified as text turned out to contain NUL bytes, move its bytes/file count to Binario
      if (!f.symlink && prevLang !== f.language) {
        const prevAcc = agg.languages[prevLang];
        if (prevAcc) {
          prevAcc.bytes = Math.max(0, prevAcc.bytes - f.size);
          prevAcc.files = Math.max(0, prevAcc.files - 1);
          if (prevAcc.files === 0 && prevAcc.lines === 0) {
            delete agg.languages[prevLang];
          }
        }
        addLanguageRecord(agg.languages, f.language, f.languageColor, {
          bytes: f.size,
          files: 1,
          countedFiles: 1,
        });
      } else {
        addLanguageRecord(agg.languages, prevLang, prevColor, { countedFiles: 1 });
      }
    }
  }

  return true;
}

/**
 * Applies a blob result across EVERY path sharing the same SHA (deduplication across copies).
 */
export function applyBlobLinesToRepo(
  repo: AtlasRepoModel,
  sha: string,
  res: AtlasLineCountResult
): boolean {
  const paths = repo.bySha.get(sha);
  if (!paths || paths.length === 0) return false;
  let changed = false;
  for (const p of paths) {
    if (applyLinesToFile(repo, p, res)) {
      changed = true;
    }
  }
  if (changed) {
    repo.revision += 1;
  }
  return changed;
}

/**
 * Builds an `AtlasRepoModel` directly from a recursive GitHub tree response,
 * applying any SHA counts already present in the persistent cache immediately.
 */
export function buildAtlasRepoModel(
  tree: CachedGitTree,
  lookupCachedLines: (sha: string) => AtlasLineCountResult | undefined,
  isDemo = false
): AtlasRepoModel {
  const repo: AtlasRepoModel = {
    fullName: tree.fullName,
    owner: tree.owner,
    name: tree.name,
    ref: tree.ref,
    commitSha: tree.commitSha,
    isPrivate: tree.isPrivate,
    fetchedAt: tree.fetchedAt,
    truncated: tree.truncated,
    isDemo,
    files: new Map(),
    dirs: new Map([['', createDirAgg('', tree.name)]]),
    bySha: new Map(),
    revision: 1,
  };

  const childDirsSet = new Map<string, Set<string>>([['', new Set()]]);

  const ensureDir = (dirPath: string): AtlasDirAgg => {
    let existing = repo.dirs.get(dirPath);
    if (existing) return existing;

    // Ensure all ancestors exist so parent -> childDirs links stay intact
    const chain = ancestors(dirPath);
    for (let i = 1; i < chain.length; i += 1) {
      ensureDir(chain[i]);
    }
    existing = createDirAgg(dirPath, tree.name);
    repo.dirs.set(dirPath, existing);
    childDirsSet.set(dirPath, new Set());
    if (existing.parentPath !== null) {
      let parentChildren = childDirsSet.get(existing.parentPath);
      if (!parentChildren) {
        parentChildren = new Set();
        childDirsSet.set(existing.parentPath, parentChildren);
      }
      parentChildren.add(dirPath);
    }
    return existing;
  };

  // Register explicit tree directories first
  for (const entry of tree.entries) {
    if (entry.type === 'tree') {
      ensureDir(entry.path);
    }
  }

  // Register every blob file and propagate base bytes/files/pending/language up to root
  for (const entry of tree.entries) {
    if (entry.type !== 'blob') continue;
    const size = Math.max(0, entry.size ?? 0);
    const symlink = entry.mode === '120000';
    const text = !symlink && isTextCandidate(entry.path, size);
    const lang = detectLanguage(entry.path, { isBinary: !text && !symlink, isSymlink: symlink });

    const parts = entry.path.split('/');
    const name = parts[parts.length - 1];
    const dir = parts.length > 1 ? parts.slice(0, -1).join('/') : '';
    const depth = parts.length;

    const file: AtlasFileEntry = {
      path: entry.path,
      name,
      dir,
      depth,
      size,
      sha: entry.sha,
      text,
      symlink,
      binary: !text && !symlink,
      done: false,
      lines: 0,
      nonBlank: 0,
      language: lang.name,
      languageColor: lang.color,
    };

    repo.files.set(entry.path, file);

    const shaList = repo.bySha.get(entry.sha);
    if (shaList) shaList.push(entry.path);
    else repo.bySha.set(entry.sha, [entry.path]);

    const parentAgg = ensureDir(dir);
    parentAgg.childFiles.push(entry.path);

    for (const d of ancestors(entry.path)) {
      const agg = ensureDir(d);
      agg.size += size;
      agg.files += 1;
      agg.pending += 1;
      addLanguageRecord(agg.languages, lang.name, lang.color, {
        bytes: size,
        files: 1,
      });
    }
  }

  // Hydrate childDirs arrays cleanly
  for (const [dirPath, set] of childDirsSet.entries()) {
    const agg = repo.dirs.get(dirPath);
    if (agg) {
      agg.childDirs = Array.from(set);
    }
  }

  // Apply non-text files & cached SHAs right away (matching userscript)
  for (const [path, file] of repo.files) {
    if (!file.text) {
      applyLinesToFile(repo, path, null);
      continue;
    }
    const cached = lookupCachedLines(file.sha);
    if (cached !== undefined) {
      applyLinesToFile(repo, path, cached);
    }
  }

  return repo;
}

/**
 * Returns the primary numeric metric value for a directory aggregate:
 * - `'lines'`: exact counted lines (falls back to bytes ONLY when `lines === 0 && pending > 0` for visual radius)
 * - `'nonBlank'`: exact non-blank lines
 * - `'bytes'`: exact Git byte size
 */
export function getDirMetricValue(
  agg: AtlasDirAgg,
  metric: AtlasSizeMetric,
  allowVisualByteFallback = false
): number {
  if (metric === 'bytes') return agg.size;
  const val = metric === 'nonBlank' ? agg.nonBlank : agg.lines;
  if (val > 0 || !allowVisualByteFallback) return val;
  // Temporary sizing placeholder ONLY while pending > 0 and 0 lines have arrived yet (never shown as exact LOC!)
  if (agg.pending > 0 && agg.size > 0) {
    return Math.max(1, Math.round(agg.size / 36));
  }
  return 0;
}

export function getFileMetricValue(
  file: AtlasFileEntry,
  metric: AtlasSizeMetric,
  allowVisualByteFallback = false
): number {
  if (metric === 'bytes') return file.size;
  const val = metric === 'nonBlank' ? file.nonBlank : file.lines;
  if (file.done || !allowVisualByteFallback) return val;
  if (file.text && file.size > 0) {
    return Math.max(1, Math.round(file.size / 36));
  }
  return 0;
}

/**
 * Computes sorted language percentage breakdown for a directory/repo aggregate.
 * Strict precision rule:
 * - For `'lines'` / `'nonBlank'`: uses exact counted lines when available (`totalCounted > 0`).
 *   If no text blobs have finished yet (`totalCounted === 0` & `pending > 0`), falls back to bytes
 *   and sets `basis: 'bytes_while_counting'` so the UI explicitly labels it!
 * - For `'bytes'`: always uses 100% exact Git byte sizes (`basis: 'bytes'`).
 */
export function getLanguageBreakdown(
  agg: AtlasDirAgg,
  metric: AtlasSizeMetric
): {
  stats: AtlasLanguageStat[];
  basis: 'lines' | 'nonBlank' | 'bytes' | 'bytes_while_counting';
} {
  const entries = Object.values(agg.languages).filter((l) => l.files > 0);
  if (entries.length === 0) {
    return { stats: [], basis: metric };
  }

  let effectiveBasis: 'lines' | 'nonBlank' | 'bytes' | 'bytes_while_counting' = metric;
  let total = 0;

  if (metric === 'bytes') {
    total = entries.reduce((sum, e) => sum + e.bytes, 0);
  } else {
    const field = metric === 'nonBlank' ? 'nonBlank' : 'lines';
    const textEntries = entries.filter(
      (e) => e.language !== BINARY_LANGUAGE.name && e.language !== SYMLINK_LANGUAGE.name
    );
    total = textEntries.reduce((sum, e) => sum + e[field], 0);
    if (total === 0 && agg.pending > 0) {
      effectiveBasis = 'bytes_while_counting';
      total = entries.reduce((sum, e) => sum + e.bytes, 0);
    }
  }

  const stats: AtlasLanguageStat[] = entries
    .map((e) => {
      const value =
        effectiveBasis === 'bytes' || effectiveBasis === 'bytes_while_counting'
          ? e.bytes
          : effectiveBasis === 'nonBlank'
            ? e.nonBlank
            : e.lines;
      const pct = total > 0 ? Math.round((value / total) * 1000) / 10 : 0;
      return {
        ...e,
        percentage: pct,
      };
    })
    .filter((s) => s.percentage > 0 || s.files > 0)
    .sort((a, b) => {
      if (b.percentage !== a.percentage) return b.percentage - a.percentage;
      return b.bytes - a.bytes;
    });

  return { stats, basis: effectiveBasis };
}

/**
 * Merges language breakdowns across multiple visible repos for global legend & portfolio comparison.
 */
export function mergeRepoLanguages(
  repos: AtlasRepoModel[],
  metric: AtlasSizeMetric
): {
  stats: AtlasLanguageStat[];
  totalLines: number;
  totalNonBlank: number;
  totalBytes: number;
  totalFiles: number;
  totalPending: number;
} {
  const combined: Record<string, AtlasLanguageAccum> = {};
  let totalLines = 0;
  let totalNonBlank = 0;
  let totalBytes = 0;
  let totalFiles = 0;
  let totalPending = 0;

  for (const repo of repos) {
    const root = repo.dirs.get('');
    if (!root) continue;
    totalLines += root.lines;
    totalNonBlank += root.nonBlank;
    totalBytes += root.size;
    totalFiles += root.files;
    totalPending += root.pending;

    for (const lang of Object.values(root.languages)) {
      addLanguageRecord(combined, lang.language, lang.color, {
        lines: lang.lines,
        nonBlank: lang.nonBlank,
        bytes: lang.bytes,
        files: lang.files,
        countedFiles: lang.countedFiles,
      });
    }
  }

  const fakeRoot: AtlasDirAgg = {
    ...createDirAgg('', 'all'),
    size: totalBytes,
    files: totalFiles,
    lines: totalLines,
    nonBlank: totalNonBlank,
    pending: totalPending,
    languages: combined,
  };
  const { stats } = getLanguageBreakdown(fakeRoot, metric);
  return { stats, totalLines, totalNonBlank, totalBytes, totalFiles, totalPending };
}

/**
 * Computes consistent visual radius across all loaded repos on a shared global scale.
 * Uses square-root scaling so area is visually proportional to LOC without collapsing small items.
 */
export function computeSphereRadius(
  value: number,
  globalMax: number,
  depth: number
): number {
  const safeMax = Math.max(1, globalMax);
  const ratio = Math.sqrt(Math.max(0, value) / safeMax);
  if (depth === 0) {
    return Math.round(24 + ratio * 42); // 24..66px for repo spheres
  }
  const minR = depth === 1 ? 13 : 10;
  const maxR = depth === 1 ? 42 : depth === 2 ? 32 : 25;
  return Math.round(minR + ratio * (maxR - minR));
}

export function computeFileSquareSize(value: number, globalMaxFile: number): number {
  const safeMax = Math.max(1, globalMaxFile);
  const ratio = Math.sqrt(Math.max(0, value) / safeMax);
  return Math.round(8 + ratio * 18); // 8..26px square / cube edge
}

export function formatExactInt(n: number): string {
  return String(Math.max(0, Math.round(n))).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export function formatDirLinesLabel(agg: AtlasDirAgg, metric: AtlasSizeMetric): string {
  if (metric === 'bytes') return formatBytes(agg.size);
  const value = metric === 'nonBlank' ? agg.nonBlank : agg.lines;
  const suffix = metric === 'nonBlank' ? ' sin vacías' : ' líneas';
  if (agg.pending > 0) {
    return `${formatExactInt(value)}+${suffix}…`;
  }
  return `${formatExactInt(value)}${value === 1 && metric === 'lines' ? ' línea' : suffix}`;
}

export function formatFileLinesLabel(file: AtlasFileEntry, metric: AtlasSizeMetric): string {
  if (metric === 'bytes') return formatBytes(file.size);
  if (file.symlink) return 'enlace';
  if (file.binary || !file.text) return 'binario';
  if (!file.done) return '… contando';
  const value = metric === 'nonBlank' ? file.nonBlank : file.lines;
  if (metric === 'nonBlank') return `${formatExactInt(value)} sin vacías`;
  return `${formatExactInt(value)} ${value === 1 ? 'línea' : 'líneas'}`;
}

export function makeNodeKey(repoFullName: string, kind: 'dir' | 'file' | 'cluster', path: string): string {
  return `${repoFullName.toLowerCase()}::${kind}::${path}`;
}
