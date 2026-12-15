import type { AtlasFileEntry, AtlasRepoModel } from '../types/github';
import { MAX_TEXT_BYTES } from '../utils/codeAtlas';
import { fetchBlobRawCDN, fetchBlobRawREST } from './githubApi';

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

const MAX_CACHE_ENTRIES = 60;
const MAX_CACHE_CHARS = 5_500_000;
const codeCache = new Map<string, { text: string; lines: string[]; isDemo: boolean }>();
let cachedChars = 0;

function cacheKeyFor(repo: AtlasRepoModel, file: AtlasFileEntry): string {
  return `${repo.fullName.toLowerCase()}:${file.sha || file.path}`;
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

  if (lang === 'json') {
    return [
      '{',
      `  "name": "@${repo.owner}/${repo.name}",`,
      '  "version": "2.4.0",',
      '  "private": true,',
      '  "type": "module",',
      `  "description": "Configuración demo de ${file.path}",`,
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
      `> Vista previa offline generada para el repositorio demo \`${repo.fullName}\`.`,
      '',
      '## Arquitectura del módulo',
      `- Ruta: \`${file.path}\``,
      `- Tamaño real del blueprint demo: **${file.lines} líneas** (${file.nonBlank} sin vacías)`,
      '',
      '## Flujo principal',
      '1. Inicializa buffers de memoria compartida y estado determinista.',
      '2. Procesa eventos por lotes manteniendo 60 fps constantes.',
      '3. Expone telemetría limpia sin acoplamiento al renderizador.',
    ].join('\n');
  }

  if (lang === 'rust') {
    return [
      `//! ${repo.fullName}/${file.path} (demo offline)`,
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
      `# ${repo.fullName}/${file.path} (demo offline)`,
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
      '    """Procesa un lote determinista manteniendo métricas exactas."""',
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
      `/* ${repo.fullName}/${file.path} (demo offline) */`,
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
      `// ${repo.fullName}/${file.path} (demo offline)`,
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
      `/* ${repo.fullName}/${file.path} (demo offline) */`,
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
      `# ${repo.fullName}/${file.path} (demo offline)`,
      `REPO="${repo.fullName}"`,
      'echo "Verificando compilación y tests para $REPO..."',
      'npm test --silent',
      'npm run build',
      'echo "Release validada correctamente."',
    ].join('\n');
  }

  // Default: TypeScript / TSX / JavaScript
  return [
    `// ${repo.fullName}/${file.path} (demo offline)`,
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
    return { status: 'symlink', message: 'Este archivo es un enlace simbólico (symlink).' };
  }
  if (file.binary || !file.text) {
    return {
      status: 'binary',
      message: 'Archivo binario o multimedia: no tiene código fuente legible en texto plano.',
    };
  }
  if (file.size > MAX_TEXT_BYTES) {
    return {
      status: 'too_large',
      message: 'Archivo superior a 1 MB: ábrelo directamente en GitHub para evitar bloqueos.',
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
        return { status: 'binary', message: 'El contenido contiene bytes binarios (NUL).' };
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
      return { status: 'binary', message: 'El contenido contiene bytes binarios (NUL).' };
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
          : 'No se pudo descargar el contenido del archivo desde GitHub.',
    };
  }
}
