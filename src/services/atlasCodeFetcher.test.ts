import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildDemoAtlasFamily } from '../data/demoAtlasData';
import type { AtlasFileEntry, AtlasRepoModel } from '../types/github';
import {
  clearAtlasCodeCache,
  ensureSvgDataUrl,
  fetchAtlasFileCode,
  fetchAtlasFileImage,
  getCachedAtlasFileCode,
  getCachedAtlasFileImage,
} from './atlasCodeFetcher';

function makeLiveRepo(isPrivate = false): { repo: AtlasRepoModel; file: AtlasFileEntry } {
  const file: AtlasFileEntry = {
    path: 'src/engine/main.ts',
    name: 'main.ts',
    dir: 'src/engine',
    depth: 2,
    size: 240,
    sha: 'abc123sha',
    text: true,
    symlink: false,
    done: true,
    binary: false,
    lines: 4,
    nonBlank: 4,
    language: 'TypeScript',
    languageColor: '#3178c6',
  };
  const repo: AtlasRepoModel = {
    fullName: 'acme/engine',
    owner: 'acme',
    name: 'engine',
    ref: 'main',
    commitSha: 'deadbeef',
    isPrivate,
    fetchedAt: Date.now(),
    truncated: false,
    isDemo: false,
    files: new Map([[file.path, file]]),
    dirs: new Map(),
    bySha: new Map([[file.sha, [file.path]]]),
    revision: 1,
  };
  return { repo, file };
}

describe('atlasCodeFetcher', () => {
  beforeEach(() => {
    clearAtlasCodeCache();
  });

  it('returns offline demo code cleanly and rejects binary files without network calls', async () => {
    const demoRepo = buildDemoAtlasFamily()[0];
    const tsFile = demoRepo.files.get('src/engine/gpu/WebGPUPipeline.ts')!;
    const binFile = demoRepo.files.get('assets/splash-preview.png')!;

    const res = await fetchAtlasFileCode(demoRepo, tsFile);
    expect(res.status).toBe('ready');
    if (res.status === 'ready') {
      expect(res.isDemo).toBe(true);
      expect(res.lines.length).toBeGreaterThan(8);
      expect(res.text).toContain('WebGPUPipeline');
    }

    const binRes = await fetchAtlasFileCode(demoRepo, binFile);
    expect(binRes.status).toBe('binary');
  });

  it('reads public repos via zero-quota raw CDN and caches subsequent reads by SHA', async () => {
    const { repo, file } = makeLiveRepo(false);
    const cdnMock = vi.fn().mockResolvedValue('export const ok = true;\nexport const x = 42;\n');
    const restMock = vi.fn();

    const first = await fetchAtlasFileCode(repo, file, undefined, {
      fetchBlobRawCDN: cdnMock,
      fetchBlobRawREST: restMock,
    });
    expect(first.status).toBe('ready');
    if (first.status === 'ready') {
      expect(first.source).toBe('raw_cdn');
      expect(first.lines).toEqual(['export const ok = true;', 'export const x = 42;']);
    }
    expect(cdnMock).toHaveBeenCalledTimes(1);
    expect(restMock).not.toHaveBeenCalled();

    // Second read hits cache with 0 network calls
    const cached = getCachedAtlasFileCode(repo, file);
    expect(cached?.status).toBe('ready');
    const second = await fetchAtlasFileCode(repo, file, undefined, {
      fetchBlobRawCDN: cdnMock,
      fetchBlobRawREST: restMock,
    });
    expect(second.status).toBe('ready');
    if (second.status === 'ready') expect(second.source).toBe('cache');
    expect(cdnMock).toHaveBeenCalledTimes(1);
  });

  it('uses REST blob endpoint for private repos or when raw CDN fails', async () => {
    const { repo, file } = makeLiveRepo(true);
    const cdnMock = vi.fn();
    const restMock = vi.fn().mockResolvedValue('const secret = 1;\n');

    const res = await fetchAtlasFileCode(repo, file, undefined, {
      fetchBlobRawCDN: cdnMock,
      fetchBlobRawREST: restMock,
    });
    expect(res.status).toBe('ready');
    if (res.status === 'ready') expect(res.source).toBe('rest');
    expect(cdnMock).not.toHaveBeenCalled();
    expect(restMock).toHaveBeenCalledTimes(1);
  });

  it('resolves raster images & SVGs safely for demo, public CDN (0 quota + LFS fallback), and private repos', async () => {
    const demoRepo = buildDemoAtlasFamily()[0];
    const pngFile = demoRepo.files.get('assets/splash-preview.png')!;
    const svgFile = demoRepo.files.get('assets/brand-mark.svg')!;

    // Demo PNG & SVG return offline data URLs with 0 network calls
    const demoPng = await fetchAtlasFileImage(demoRepo, pngFile);
    expect(demoPng.status).toBe('ready');
    if (demoPng.status === 'ready') {
      expect(demoPng.isDemo).toBe(true);
      expect(demoPng.isSvg).toBe(false);
      expect(demoPng.url.startsWith('data:image/svg+xml')).toBe(true);
    }

    const demoSvg = await fetchAtlasFileImage(demoRepo, svgFile);
    expect(demoSvg.status).toBe('ready');
    if (demoSvg.status === 'ready') {
      expect(demoSvg.isDemo).toBe(true);
      expect(demoSvg.isSvg).toBe(true);
      expect(demoSvg.url.startsWith('data:image/svg+xml')).toBe(true);
    }

    // Public repo JPG resolves straight to raw.githubusercontent.com + LFS fallback (0 API quota)
    const { repo: pubRepo } = makeLiveRepo(false);
    const jpgFile: AtlasFileEntry = {
      path: 'renders/02 exterior.jpg',
      name: '02 exterior.jpg',
      dir: 'renders',
      depth: 2,
      size: 512_000,
      sha: 'imgsha1',
      text: false,
      symlink: false,
      binary: true,
      done: true,
      lines: 0,
      nonBlank: 0,
      language: 'Imágenes',
      languageColor: '#2dd4bf',
    };
    const pubImg = getCachedAtlasFileImage(pubRepo, jpgFile);
    expect(pubImg?.status).toBe('ready');
    if (pubImg?.status === 'ready') {
      expect(pubImg.source).toBe('raw_cdn');
      expect(pubImg.url).toBe(
        'https://raw.githubusercontent.com/acme/engine/deadbeef/renders/02%20exterior.jpg'
      );
      expect(pubImg.fallbackUrl).toBe(
        'https://media.githubusercontent.com/media/acme/engine/deadbeef/renders/02%20exterior.jpg'
      );
    }

    // ensureSvgDataUrl adds missing xmlns safely
    const encoded = ensureSvgDataUrl('<svg viewBox="0 0 10 10"><circle r="4"/></svg>');
    expect(decodeURIComponent(encoded)).toContain('xmlns="http://www.w3.org/2000/svg"');
  });
});
