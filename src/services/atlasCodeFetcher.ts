import { tr, locale } from '../i18n';
import type { AtlasFileEntry, AtlasRepoModel } from '../types/github';
import {
  MAX_TEXT_BYTES,
  formatBytes,
  getImageMimeType,
  getMediaMimeType,
  isGltfModelPath,
  isHdriPath,
  isPlayableAudioPath,
  isPlayableVideoPath,
  isRasterImagePath,
  isSvgPath,
} from '../utils/codeAtlas';
import {
  buildGitHubMediaLfsUrl,
  buildRawGitHubUrl,
  fetchBlobBinaryREST,
  fetchBlobRawCDN,
  fetchBlobRawREST,
} from './githubApi';

export type AtlasCodeSource = 'cache' | 'raw_cdn' | 'rest' | 'demo';

export type AtlasCodeFetchResult =
  | {
      status: 'ready';
      text: string;
      lines: string[];
      source: AtlasCodeSource;
      isDemo: boolean;
    }
  | {
      status: 'binary' | 'symlink' | 'too_large' | 'error';
      message: string;
    };

export type AtlasImageFetchResult =
  | {
      status: 'ready';
      url: string;
      fallbackUrl?: string;
      source: AtlasCodeSource;
      isDemo: boolean;
      isSvg: boolean;
    }
  | {
      status: 'unsupported' | 'error';
      message: string;
    };

export type AtlasMediaKind = 'gltf' | 'hdr' | 'audio' | 'video';

export type AtlasMediaFetchResult =
  | {
      status: 'ready';
      kind: AtlasMediaKind;
      url: string;
      fallbackUrl?: string;
      mimeType: string;
      source: AtlasCodeSource;
      isDemo: boolean;
    }
  | {
      status: 'too_large' | 'unsupported' | 'error';
      message: string;
    };

export const MAX_PEDESTAL_GLB_BYTES = 15 * 1024 * 1024;
export const MAX_PEDESTAL_HDR_BYTES = 12 * 1024 * 1024;
export const MAX_MODAL_3D_BYTES = 25 * 1024 * 1024;
export const MAX_MODAL_MEDIA_BYTES = 40 * 1024 * 1024;
const MAX_PRIVATE_REST_MEDIA_BYTES = 15 * 1024 * 1024;

const MAX_CACHE_ENTRIES = 60;
const MAX_CACHE_CHARS = 5_500_000;
const MAX_IMAGE_OBJECT_URLS = 24;
const codeCache = new Map<string, { text: string; lines: string[]; isDemo: boolean }>();
const privateImageUrlCache = new Map<string, string>();
let cachedChars = 0;

function cacheKeyFor(repo: AtlasRepoModel, file: AtlasFileEntry): string {
  return `${repo.isDemo ? locale + ":" : ""}${repo.fullName.toLowerCase()}:${file.sha || file.path}`;
}

function storeInCache(key: string, text: string, isDemo: boolean): { text: string; lines: string[]; isDemo: boolean } {
  const lines = text.length === 0 ? [] : text.split(/\r\n|\r|\n/);
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  const entry = { text, lines, isDemo };

  if (codeCache.has(key)) {
    const prev = codeCache.get(key)!;
    cachedChars -= prev.text.length;
    codeCache.delete(key);
  }
  codeCache.set(key, entry);
  cachedChars += text.length;

  while (codeCache.size > MAX_CACHE_ENTRIES || (cachedChars > MAX_CACHE_CHARS && codeCache.size > 1)) {
    const oldestKey = codeCache.keys().next().value;
    if (!oldestKey) break;
    const old = codeCache.get(oldestKey);
    if (old) cachedChars -= old.text.length;
    codeCache.delete(oldestKey);
  }
  return entry;
}

export function getCachedAtlasFileCode(
  repo: AtlasRepoModel,
  file: AtlasFileEntry
): AtlasCodeFetchResult | null {
  const key = cacheKeyFor(repo, file);
  const hit = codeCache.get(key);
  if (!hit) return null;
  // Refresh LRU order
  codeCache.delete(key);
  codeCache.set(key, hit);
  return {
    status: 'ready',
    text: hit.text,
    lines: hit.lines,
    source: hit.isDemo ? 'demo' : 'cache',
    isDemo: hit.isDemo,
  };
}

export function clearAtlasCodeCache(): void {
  codeCache.clear();
  cachedChars = 0;
  for (const url of privateImageUrlCache.values()) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore in non-DOM test environments
    }
  }
  privateImageUrlCache.clear();
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Converts SVG source text into an XSS-safe `data:image/svg+xml` URL for `<img>` rendering.
 * Ensures the root `<svg>` declares the SVG XML namespace so browsers always render it.
 */
export function ensureSvgDataUrl(svgText: string): string {
  const trimmed = svgText.trim();
  const normalized =
    /<svg\b[^>]*\bxmlns=/i.test(trimmed)
      ? trimmed
      : trimmed.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(normalized)}`;
}

/**
 * Generates a crisp offline studio preview image for Demo repositories so raster image
 * previews work 100% offline in both hover HUD and the double-click modal.
 */
export function buildDemoImageDataUrl(repo: AtlasRepoModel, file: AtlasFileEntry): string {
  const title = escapeXml(file.name);
  const subtitle = escapeXml(`${repo.fullName}/${file.path} · ${formatBytes(file.size)}`);
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" width="800" height="500">',
    '  <defs>',
    '    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">',
    '      <stop offset="0%" stop-color="#0b1020"/>',
    '      <stop offset="55%" stop-color="#131a34"/>',
    '      <stop offset="100%" stop-color="#0c262d"/>',
    '    </linearGradient>',
    '    <radialGradient id="orb1" cx="35%" cy="32%" r="48%">',
    '      <stop offset="0%" stop-color="#2dd4bf" stop-opacity="0.72"/>',
    '      <stop offset="100%" stop-color="#2dd4bf" stop-opacity="0"/>',
    '    </radialGradient>',
    '    <radialGradient id="orb2" cx="72%" cy="62%" r="46%">',
    '      <stop offset="0%" stop-color="#818cf8" stop-opacity="0.78"/>',
    '      <stop offset="100%" stop-color="#818cf8" stop-opacity="0"/>',
    '    </radialGradient>',
    '  </defs>',
    '  <rect width="800" height="500" rx="20" fill="url(#bg)"/>',
    '  <rect width="800" height="500" rx="20" fill="url(#orb1)"/>',
    '  <rect width="800" height="500" rx="20" fill="url(#orb2)"/>',
    '  <g stroke="rgba(148,163,184,0.14)" stroke-width="1">',
    '    <line x1="0" y1="125" x2="800" y2="125"/>',
    '    <line x1="0" y1="250" x2="800" y2="250"/>',
    '    <line x1="0" y1="375" x2="800" y2="375"/>',
    '    <line x1="200" y1="0" x2="200" y2="500"/>',
    '    <line x1="400" y1="0" x2="400" y2="500"/>',
    '    <line x1="600" y1="0" x2="600" y2="500"/>',
    '  </g>',
    '  <circle cx="400" cy="215" r="92" fill="rgba(15,23,42,0.58)" stroke="#2dd4bf" stroke-width="3"/>',
    '  <polygon points="342,262 392,188 430,236 456,204 494,262" fill="#38bdf8" fill-opacity="0.82"/>',
    '  <circle cx="445" cy="176" r="16" fill="#fbbf24"/>',
    `  <text x="400" y="366" text-anchor="middle" fill="#f4f4f5" font-family="ui-monospace, monospace" font-size="24" font-weight="700">${title}</text>`,
    `  <text x="400" y="400" text-anchor="middle" fill="#94a3b8" font-family="ui-monospace, monospace" font-size="14">${subtitle}</text>`,
    '  <text x="400" y="432" text-anchor="middle" fill="#5eead4" font-family="sans-serif" font-size="13">' + tr('Vista previa demo offline · En repositorios reales se muestra la imagen original') + '</text>',
    '</svg>',
  ].join('\n');
  return ensureSvgDataUrl(svg);
}

/**
 * Generates clean, language-authentic sample source code for offline Demo repositories
 * so hover code peeks and the double-click code viewer work 100% offline.
 */
export function buildDemoFileSource(repo: AtlasRepoModel, file: AtlasFileEntry): string {
  const stem = file.name.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_]/g, '_');
  const pascal = stem
    .split(/[_\-]+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join('') || 'Module';
  const lang = file.language.toLowerCase();

  if (lang === 'svg') {
    const label = escapeXml(repo.name);
    return [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 280" width="480" height="280">',
      '  <defs>',
      '    <linearGradient id="rpGrad" x1="0%" y1="0%" x2="100%" y2="100%">',
      '      <stop offset="0%" stop-color="#818cf8" />',
      '      <stop offset="50%" stop-color="#38bdf8" />',
      '      <stop offset="100%" stop-color="#2dd4bf" />',
      '    </linearGradient>',
      '  </defs>',
      '  <rect width="480" height="280" rx="24" fill="#0d111d" stroke="#27273a" stroke-width="2" />',
      '  <circle cx="150" cy="140" r="64" fill="none" stroke="url(#rpGrad)" stroke-width="8" />',
      '  <path d="M108 144 L132 144 L144 110 L160 172 L172 134 L192 144" fill="none" stroke="#f8fafc" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" />',
      `  <text x="244" y="134" fill="#f8fafc" font-family="ui-monospace, monospace" font-size="28" font-weight="700">${label}</text>`,
      '  <text x="244" y="164" fill="#94a3b8" font-family="ui-monospace, monospace" font-size="14">Vector SVG · ' + tr('Demo offline') + '</text>',
      '</svg>',
    ].join('\n');
  }

  if (lang === 'json') {
    return [
      '{',
      `  "name": "@${repo.owner}/${repo.name}",`,
      '  "version": "2.4.0",',
      '  "private": true,',
      '  "type": "module",',
      tr('  "description": "Configuración demo de {0}",', file.path),
      '  "scripts": {',
      '    "dev": "vite --port 5173",',
      '    "build": "tsc -b && vite build",',
      '    "test": "vitest run"',
      '  },',
      '  "engines": { "node": ">=20.0.0" }',
      '}',
    ].join('\n');
  }

  if (lang === 'markdown') {
    return [
      `# ${repo.name} — ${file.name}`,
      '',
      tr('> Vista previa offline generada para el repositorio demo `{0}`.', repo.fullName),
      '',
      '## ' + tr('Arquitectura del módulo'),
      tr('- Ruta: `{0}`', file.path),
      tr('- Tamaño real del blueprint demo: **{0} líneas** ({1} sin vacías)', file.lines, file.nonBlank),
      '',
      '## ' + tr('Flujo principal'),
      tr('1. Inicializa buffers de memoria compartida y estado determinista.'),
      tr('2. Procesa eventos por lotes manteniendo 60 fps constantes.'),
      tr('3. Expone telemetría limpia sin acoplamiento al renderizador.'),
    ].join('\n');
  }

  if (lang === 'rust') {
    return [
      tr('//! {0}/{1} (demo offline)', repo.fullName, file.path),
      'use std::collections::HashMap;',
      '',
      `pub struct ${pascal} {`,
      '    pub capacity: usize,',
      '    pub frame_index: u64,',
      '    buckets: HashMap<u32, Vec<f32>>,',
      '}',
      '',
      `impl ${pascal} {`,
      '    pub fn new(capacity: usize) -> Self {',
      '        Self {',
      '            capacity,',
      '            frame_index: 0,',
      '            buckets: HashMap::with_capacity(capacity),',
      '        }',
      '    }',
      '',
      '    pub fn step(&mut self, dt_ms: f32) -> usize {',
      '        self.frame_index += 1;',
      '        let active = self.buckets.len();',
      '        if dt_ms > 16.67 && active > 0 {',
      '            return active.min(self.capacity);',
      '        }',
      '        active',
      '    }',
      '}',
    ].join('\n');
  }

  if (lang === 'python') {
    return [
      tr('# {0}/{1} (demo offline)', repo.fullName, file.path),
      'from dataclasses import dataclass',
      'from typing import Iterable, List',
      '',
      '@dataclass(frozen=True)',
      `class ${pascal}Config:`,
      '    profile: str = "FOGRA39"',
      '    batch_size: int = 64',
      '    strict_validation: bool = True',
      '',
      `def run_${stem.toLowerCase()}(items: Iterable[dict], cfg: ${pascal}Config) -> List[dict]:`,
      tr('    """Procesa un lote determinista manteniendo métricas exactas."""'),
      '    results: List[dict] = []',
      '    for idx, entry in enumerate(items):',
      '        if cfg.strict_validation and not entry:',
      '            continue',
      '        results.append({"index": idx, "profile": cfg.profile, **entry})',
      '    return results',
    ].join('\n');
  }

  if (lang === 'css' || lang === 'scss') {
    return [
      tr('/* {0}/{1} (demo offline) */', repo.fullName, file.path),
      ':root {',
      '  --surface-canvas: #09090b;',
      '  --surface-card: #111114;',
      '  --accent-primary: #818cf8;',
      '  --border-subtle: rgba(63, 63, 70, 0.55);',
      '}',
      '',
      `.${stem.toLowerCase()}-panel {`,
      '  display: grid;',
      '  gap: 12px;',
      '  padding: 16px;',
      '  border-radius: 14px;',
      '  background: var(--surface-card);',
      '  border: 1px solid var(--border-subtle);',
      '}',
    ].join('\n');
  }

  if (lang === 'wgsl' || lang === 'glsl') {
    return [
      tr('// {0}/{1} (demo offline)', repo.fullName, file.path),
      'struct Uniforms {',
      '  viewport: vec2<f32>,',
      '  time: f32,',
      '  exposure: f32,',
      '};',
      '',
      '@group(0) @binding(0) var<uniform> u: Uniforms;',
      '',
      '@fragment',
      'fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {',
      '  let pulse = 0.5 + 0.5 * sin(u.time * 2.4 + uv.x * 6.2831);',
      '  let base = vec3<f32>(0.22, 0.34, 0.92) * (0.75 + 0.25 * pulse);',
      '  return vec4<f32>(base * u.exposure, 1.0);',
      '}',
    ].join('\n');
  }

  if (lang === 'c' || lang === 'c/c++ header' || lang === 'c++') {
    return [
      tr('/* {0}/{1} (demo offline) */', repo.fullName, file.path),
      '#include <stdint.h>',
      '#include <stddef.h>',
      '',
      `typedef struct ${pascal}State {`,
      '  uint32_t width;',
      '  uint32_t height;',
      '  size_t stride;',
      `} ${pascal}State;`,
      '',
      `size_t ${stem.toLowerCase()}_pack_row(const ${pascal}State *state, uint8_t *dst) {`,
      '  if (!state || !dst) return 0;',
      '  return state->stride * state->height;',
      '}',
    ].join('\n');
  }

  if (lang === 'shell') {
    return [
      '#!/usr/bin/env bash',
      'set -euo pipefail',
      '',
      tr('# {0}/{1} (demo offline)', repo.fullName, file.path),
      `REPO="${repo.fullName}"`,
      tr('echo "Verificando compilación y tests para $REPO..."'),
      'npm test --silent',
      'npm run build',
      tr('echo "Release validada correctamente."'),
    ].join('\n');
  }

  // Default: TypeScript / TSX / JavaScript
  return [
    tr('// {0}/{1} (demo offline)', repo.fullName, file.path),
    `export interface ${pascal}Options {`,
    '  readonly maxConcurrency: number;',
    '  readonly budgetMs: number;',
    '  readonly strictExact: boolean;',
    '}',
    '',
    `export const DEFAULT_${stem.toUpperCase()}_OPTIONS: ${pascal}Options = {`,
    '  maxConcurrency: 6,',
    '  budgetMs: 16,',
    '  strictExact: true,',
    '};',
    '',
    `export class ${pascal} {`,
    `  private readonly options: ${pascal}Options;`,
    '  private revision = 0;',
    '',
    `  constructor(options: Partial<${pascal}Options> = {}) {`,
    `    this.options = { ...DEFAULT_${stem.toUpperCase()}_OPTIONS, ...options };`,
    '  }',
    '',
    '  public execute(items: readonly string[]): { processed: number; revision: number } {',
    '    const limit = Math.max(1, this.options.maxConcurrency * 32);',
    '    const processed = Math.min(items.length, limit);',
    '    this.revision += 1;',
    '    return { processed, revision: this.revision };',
    '  }',
    '}',
  ].join('\n');
}

export interface FetchAtlasFileCodeDeps {
  fetchBlobRawCDN?: typeof fetchBlobRawCDN;
  fetchBlobRawREST?: typeof fetchBlobRawREST;
  fetchBlobBinaryREST?: typeof fetchBlobBinaryREST;
}

/**
 * Loads exact source code for a file in Tamaño repos with an LRU SHA cache:
 * - Demo repos: returns realistic offline sample source immediately.
 * - Public repos: reads commit-pinned raw text via `raw.githubusercontent.com` (0 API quota!).
 * - Private repos / CDN fallback: reads exact blob via GitHub REST `/git/blobs/{sha}`.
 */
export async function fetchAtlasFileCode(
  repo: AtlasRepoModel,
  file: AtlasFileEntry,
  signal?: AbortSignal,
  deps: FetchAtlasFileCodeDeps = {}
): Promise<AtlasCodeFetchResult> {
  if (file.symlink) {
    return { status: 'symlink', message: tr('Este archivo es un enlace simbólico (symlink).') };
  }
  if (file.binary || !file.text) {
    return {
      status: 'binary',
      message: tr('Archivo binario o multimedia: no tiene código fuente legible en texto plano.'),
    };
  }
  if (file.size > MAX_TEXT_BYTES) {
    return {
      status: 'too_large',
      message: tr('Archivo superior a 1 MB: ábrelo directamente en GitHub para evitar bloqueos.'),
    };
  }

  const cached = getCachedAtlasFileCode(repo, file);
  if (cached) return cached;

  if (repo.isDemo) {
    const text = buildDemoFileSource(repo, file);
    const entry = storeInCache(cacheKeyFor(repo, file), text, true);
    return {
      status: 'ready',
      text: entry.text,
      lines: entry.lines,
      source: 'demo',
      isDemo: true,
    };
  }

  const cdnFetch = deps.fetchBlobRawCDN ?? fetchBlobRawCDN;
  const restFetch = deps.fetchBlobRawREST ?? fetchBlobRawREST;

  // Prefer zero-quota raw CDN for public repos
  if (!repo.isPrivate) {
    try {
      const refOrSha = repo.commitSha || repo.ref;
      const text = await cdnFetch(repo.owner, repo.name, refOrSha, file.path, signal);
      if (text.includes('\u0000')) {
        return { status: 'binary', message: tr('El contenido contiene bytes binarios (NUL).') };
      }
      const entry = storeInCache(cacheKeyFor(repo, file), text, false);
      return {
        status: 'ready',
        text: entry.text,
        lines: entry.lines,
        source: 'raw_cdn',
        isDemo: false,
      };
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') throw err;
      // Fall through cleanly to REST blob fallback
    }
  }

  try {
    const text = await restFetch(repo.owner, repo.name, file.sha, signal);
    if (text.includes('\u0000')) {
      return { status: 'binary', message: tr('El contenido contiene bytes binarios (NUL).') };
    }
    const entry = storeInCache(cacheKeyFor(repo, file), text, false);
    return {
      status: 'ready',
      text: entry.text,
      lines: entry.lines,
      source: 'rest',
      isDemo: false,
    };
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    return {
      status: 'error',
      message:
        err instanceof Error
          ? err.message
          : tr('No se pudo descargar el contenido del archivo desde GitHub.'),
    };
  }
}

function storePrivateImageUrl(key: string, objectUrl: string): void {
  if (privateImageUrlCache.has(key)) {
    const prev = privateImageUrlCache.get(key)!;
    if (prev !== objectUrl) {
      try {
        URL.revokeObjectURL(prev);
      } catch {
        // Ignore
      }
    }
    privateImageUrlCache.delete(key);
  }
  privateImageUrlCache.set(key, objectUrl);
  while (privateImageUrlCache.size > MAX_IMAGE_OBJECT_URLS) {
    const oldestKey = privateImageUrlCache.keys().next().value;
    if (!oldestKey) break;
    const oldUrl = privateImageUrlCache.get(oldestKey);
    if (oldUrl) {
      try {
        URL.revokeObjectURL(oldUrl);
      } catch {
        // Ignore
      }
    }
    privateImageUrlCache.delete(oldestKey);
  }
}

/**
 * Synchronous lookup for an already-resolvable image/SVG preview URL
 * (public raw CDN, offline demo, or LRU-cached private blob / SVG text).
 */
export function getCachedAtlasFileImage(
  repo: AtlasRepoModel,
  file: AtlasFileEntry
): AtlasImageFetchResult | null {
  if (file.symlink) return null;

  if (isRasterImagePath(file.path)) {
    if (repo.isDemo) {
      return {
        status: 'ready',
        url: buildDemoImageDataUrl(repo, file),
        source: 'demo',
        isDemo: true,
        isSvg: false,
      };
    }
    if (!repo.isPrivate) {
      const refOrSha = repo.commitSha || repo.ref;
      return {
        status: 'ready',
        url: buildRawGitHubUrl(repo.owner, repo.name, refOrSha, file.path),
        fallbackUrl: buildGitHubMediaLfsUrl(repo.owner, repo.name, refOrSha, file.path),
        source: 'raw_cdn',
        isDemo: false,
        isSvg: false,
      };
    }
    const key = cacheKeyFor(repo, file);
    const cachedUrl = privateImageUrlCache.get(key);
    if (cachedUrl) {
      privateImageUrlCache.delete(key);
      privateImageUrlCache.set(key, cachedUrl);
      return {
        status: 'ready',
        url: cachedUrl,
        source: 'cache',
        isDemo: false,
        isSvg: false,
      };
    }
    return null;
  }

  if (isSvgPath(file.path)) {
    const cachedCode = getCachedAtlasFileCode(repo, file);
    if (cachedCode?.status === 'ready') {
      return {
        status: 'ready',
        url: ensureSvgDataUrl(cachedCode.text),
        source: cachedCode.source,
        isDemo: cachedCode.isDemo,
        isSvg: true,
      };
    }
    if (file.size > MAX_TEXT_BYTES && !repo.isPrivate && !repo.isDemo) {
      const refOrSha = repo.commitSha || repo.ref;
      return {
        status: 'ready',
        url: buildRawGitHubUrl(repo.owner, repo.name, refOrSha, file.path),
        fallbackUrl: buildGitHubMediaLfsUrl(repo.owner, repo.name, refOrSha, file.path),
        source: 'raw_cdn',
        isDemo: false,
        isSvg: true,
      };
    }
  }

  return null;
}

/**
 * Resolves a safe preview URL for raster images (JPG, PNG, WebP, GIF, AVIF, BMP, ICO) and SVGs:
 * - Public repos: direct commit-pinned `raw.githubusercontent.com` URL (0 API quota!) + LFS media fallback.
 * - Private repos: authenticated `/git/blobs/{sha}` binary fetch cached as LRU Object URL.
 * - SVG files: reuses exact SHA text cache and encodes safely as `data:image/svg+xml` for `<img>` rendering.
 */
export async function fetchAtlasFileImage(
  repo: AtlasRepoModel,
  file: AtlasFileEntry,
  signal?: AbortSignal,
  deps: FetchAtlasFileCodeDeps = {}
): Promise<AtlasImageFetchResult> {
  if (file.symlink) {
    return { status: 'unsupported', message: tr('Este archivo es un enlace simbólico (symlink).') };
  }

  const instant = getCachedAtlasFileImage(repo, file);
  if (instant) return instant;

  if (isSvgPath(file.path)) {
    const codeRes = await fetchAtlasFileCode(repo, file, signal, deps);
    if (codeRes.status === 'ready') {
      return {
        status: 'ready',
        url: ensureSvgDataUrl(codeRes.text),
        source: codeRes.source,
        isDemo: codeRes.isDemo,
        isSvg: true,
      };
    }
    if (!repo.isPrivate && !repo.isDemo) {
      const refOrSha = repo.commitSha || repo.ref;
      return {
        status: 'ready',
        url: buildRawGitHubUrl(repo.owner, repo.name, refOrSha, file.path),
        fallbackUrl: buildGitHubMediaLfsUrl(repo.owner, repo.name, refOrSha, file.path),
        source: 'raw_cdn',
        isDemo: false,
        isSvg: true,
      };
    }
    return {
      status: 'error',
      message: codeRes.message,
    };
  }

  if (isRasterImagePath(file.path)) {
    const binaryFetch = deps.fetchBlobBinaryREST ?? fetchBlobBinaryREST;
    try {
      const blob = await binaryFetch(
        repo.owner,
        repo.name,
        file.sha,
        getImageMimeType(file.path),
        signal
      );
      const objectUrl = URL.createObjectURL(blob);
      storePrivateImageUrl(cacheKeyFor(repo, file), objectUrl);
      return {
        status: 'ready',
        url: objectUrl,
        source: 'rest',
        isDemo: false,
        isSvg: false,
      };
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') throw err;
      return {
        status: 'error',
        message:
          err instanceof Error
            ? err.message
            : tr('No se pudo descargar la imagen desde GitHub.'),
      };
    }
  }

  return {
    status: 'unsupported',
    message: tr('Este formato no admite vista previa de imagen en el navegador.'),
  };
}

let cachedDemoWavDataUrl: string | null = null;

/**
 * Generates a gentle, deterministic 2.2-second 16-bit PCM WAV ambient chime data URL
 * so offline Demo audio files play smoothly inside `<audio controls>` with zero external assets.
 */
export function buildDemoWavDataUrl(): string {
  if (cachedDemoWavDataUrl) return cachedDemoWavDataUrl;
  const sampleRate = 22050;
  const durationSec = 2.2;
  const numSamples = Math.floor(sampleRate * durationSec);
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  // Soft Cmaj9 ambient synth chime (261.63, 329.63, 392.0, 493.88, 587.33 Hz)
  const notes = [
    { freq: 261.63, start: 0.0, amp: 0.22 },
    { freq: 329.63, start: 0.18, amp: 0.2 },
    { freq: 392.0, start: 0.36, amp: 0.2 },
    { freq: 493.88, start: 0.56, amp: 0.16 },
    { freq: 587.33, start: 0.78, amp: 0.14 },
  ];

  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    let sample = 0;
    for (const n of notes) {
      if (t < n.start) continue;
      const dt = t - n.start;
      const attack = Math.min(1, dt / 0.03);
      const decay = Math.exp(-dt * 2.1);
      sample +=
        n.amp *
        attack *
        decay *
        (Math.sin(2 * Math.PI * n.freq * dt) + 0.25 * Math.sin(4 * Math.PI * n.freq * dt));
    }
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  const base64 = btoa(binary);
  cachedDemoWavDataUrl = `data:audio/wav;base64,${base64}`;
  return cachedDemoWavDataUrl;
}

export function detectAtlasMediaKind(path: string): AtlasMediaKind | null {
  if (isGltfModelPath(path)) return 'gltf';
  if (isHdriPath(path)) return 'hdr';
  if (isPlayableAudioPath(path)) return 'audio';
  if (isPlayableVideoPath(path)) return 'video';
  return null;
}

/**
 * Synchronous lookup for interactive 3D (.glb/.gltf), HDRI (.hdr), Audio, or Video URLs:
 * - Public repos use commit-pinned `raw.githubusercontent.com` (0 API quota) + Git LFS fallback.
 * - Demo repos resolve immediately with procedural offline preview metadata / audio WAV data URL.
 */
export function getCachedAtlasFileMedia(
  repo: AtlasRepoModel,
  file: AtlasFileEntry,
  maxBytes?: number
): AtlasMediaFetchResult | null {
  if (file.symlink) {
    return { status: 'unsupported', message: tr('Este archivo es un enlace simbólico (symlink).') };
  }
  const kind = detectAtlasMediaKind(file.path);
  if (!kind) return null;

  const limit =
    maxBytes ?? (kind === 'gltf' || kind === 'hdr' ? MAX_MODAL_3D_BYTES : MAX_MODAL_MEDIA_BYTES);
  if (file.size > limit && !repo.isDemo) {
    return {
      status: 'too_large',
      message: tr('El archivo pesa {0} (límite seguro del visor: {1}). Puedes descargarlo o abrirlo directamente en GitHub.', formatBytes(file.size), formatBytes(limit)),
    };
  }

  const mimeType = getMediaMimeType(file.path);
  if (repo.isDemo) {
    return {
      status: 'ready',
      kind,
      url: kind === 'audio' ? buildDemoWavDataUrl() : `demo://${kind}/${encodeURIComponent(file.path)}`,
      mimeType,
      source: 'demo',
      isDemo: true,
    };
  }

  if (!repo.isPrivate) {
    const refOrSha = repo.commitSha || repo.ref;
    return {
      status: 'ready',
      kind,
      url: buildRawGitHubUrl(repo.owner, repo.name, refOrSha, file.path),
      fallbackUrl: buildGitHubMediaLfsUrl(repo.owner, repo.name, refOrSha, file.path),
      mimeType,
      source: 'raw_cdn',
      isDemo: false,
    };
  }

  const key = `media:${cacheKeyFor(repo, file)}`;
  const cachedUrl = privateImageUrlCache.get(key);
  if (cachedUrl) {
    privateImageUrlCache.delete(key);
    privateImageUrlCache.set(key, cachedUrl);
    return {
      status: 'ready',
      kind,
      url: cachedUrl,
      mimeType,
      source: 'cache',
      isDemo: false,
    };
  }

  return null;
}

/**
 * Resolves a playable/renderable URL for 3D (.glb/.gltf), HDRI (.hdr), Audio & Video files.
 * Public repos consume 0 GitHub API quota via raw CDN + Git LFS fallback.
 */
export async function fetchAtlasFileMedia(
  repo: AtlasRepoModel,
  file: AtlasFileEntry,
  signal?: AbortSignal,
  deps: FetchAtlasFileCodeDeps = {},
  maxBytes?: number
): Promise<AtlasMediaFetchResult> {
  const kind = detectAtlasMediaKind(file.path);
  if (!kind || file.symlink) {
    return {
      status: 'unsupported',
      message: tr('Este formato no admite vista previa multimedia interactiva en el navegador.'),
    };
  }

  const instant = getCachedAtlasFileMedia(repo, file, maxBytes);
  if (instant) return instant;

  const restLimit = Math.min(
    maxBytes ?? (kind === 'gltf' || kind === 'hdr' ? MAX_MODAL_3D_BYTES : MAX_MODAL_MEDIA_BYTES),
    MAX_PRIVATE_REST_MEDIA_BYTES
  );
  if (file.size > restLimit) {
    return {
      status: 'too_large',
      message: tr('El archivo privado pesa {0} (límite seguro vía REST: {1}).', formatBytes(file.size), formatBytes(restLimit)),
    };
  }

  const mimeType = getMediaMimeType(file.path);
  const binaryFetch = deps.fetchBlobBinaryREST ?? fetchBlobBinaryREST;
  try {
    const blob = await binaryFetch(repo.owner, repo.name, file.sha, mimeType, signal);
    const objectUrl = URL.createObjectURL(blob);
    storePrivateImageUrl(`media:${cacheKeyFor(repo, file)}`, objectUrl);
    return {
      status: 'ready',
      kind,
      url: objectUrl,
      mimeType,
      source: 'rest',
      isDemo: false,
    };
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    return {
      status: 'error',
      message:
        err instanceof Error
          ? err.message
          : tr('No se pudo descargar el recurso multimedia desde GitHub.'),
    };
  }
}
