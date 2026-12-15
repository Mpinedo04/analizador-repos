import { describe, expect, it, vi } from 'vitest';
import { buildCommandItems, filterCommandItems } from './commandPalette';

describe('commandPalette', () => {
  const baseParams = () => ({
    activeMode: 'radiography' as const,
    recentRepos: ['vitejs/vite', 'facebook/react'],
    openRepos: ['storytold/photocraft'],
    atlasHasRepos: true,
    atlasDimension: '2d' as const,
    atlasItems: [
      {
        nodeKey: 'storytold/photocraft::file::src/gpu/WebGPUPipeline.ts',
        repoFullName: 'storytold/photocraft',
        kind: 'file' as const,
        path: 'src/gpu/WebGPUPipeline.ts',
        name: 'WebGPUPipeline.ts',
        detail: 'photocraft/src/gpu/WebGPUPipeline.ts · TypeScript',
      },
      {
        nodeKey: 'storytold/photocraft::dir::crates/engine',
        repoFullName: 'storytold/photocraft',
        kind: 'dir' as const,
        path: 'crates/engine',
        name: 'photocraft/crates/engine',
        detail: '120 archivos · 4.2 MB',
      },
    ],
    canExportShareCard: true,
    onNavigate: vi.fn(),
    onOpenRepo: vi.fn(),
    onOpenToken: vi.fn(),
    onToggleGuide: vi.fn(),
    onOpenShareCard: vi.fn(),
    onLoadDemoRadiography: vi.fn(),
    onLoadDemoAtlas: vi.fn(),
    onToggleAtlasDimension: vi.fn(),
    onOpenAtlasLens: vi.fn(),
    onStartAtlasTour: vi.fn(),
    onFocusAtlasItem: vi.fn(),
  });

  it('hides raw Atlas file list on empty query and surfaces exact file hits when typing', () => {
    const params = baseParams();
    const all = buildCommandItems(params);

    const initial = filterCommandItems(all, '');
    expect(initial.some((i) => i.category === 'Modos')).toBe(true);
    expect(initial.some((i) => i.category === 'Archivos del Atlas')).toBe(false);

    const fileMatches = filterCommandItems(all, 'webgpu');
    expect(fileMatches.length).toBe(1);
    expect(fileMatches[0].label).toBe('WebGPUPipeline.ts');
    fileMatches[0].run();
    expect(params.onNavigate).toHaveBeenCalledWith('atlas');
    expect(params.onFocusAtlasItem).toHaveBeenCalledTimes(1);
  });

  it('matches accent-insensitive Spanish queries like "tamano" or "evolucion"', () => {
    const params = baseParams();
    const all = buildCommandItems(params);

    expect(filterCommandItems(all, 'tamano').some((i) => i.id === 'mode-atlas')).toBe(true);
    expect(filterCommandItems(all, 'evolucion').some((i) => i.id === 'action-atlas-history')).toBe(true);
    expect(filterCommandItems(all, '3d').some((i) => i.id === 'action-atlas-dim')).toBe(true);
  });
});
