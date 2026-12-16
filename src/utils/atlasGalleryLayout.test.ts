import { describe, expect, it } from 'vitest';
import { buildDemoAtlasFamily, demoHeat } from '../data/demoAtlasData';
import type { CachedGitTree } from '../types/github';
import { buildAtlasRepoModel } from './codeAtlas';
import {
  MAX_EXHIBITS_PER_WING,
  MAX_FRAMES_PER_WING,
  buildDoorPreviewSummary,
  buildGalleryRoomPlan,
  buildWalkSearchCatalog,
  buildWalkTourStops,
  classifyGalleryExhibit,
  computeApproachSpawn,
  computePortalExitSpawn,
  resolveInitialGalleryLocation,
  resolveWalkMovement,
} from './atlasGalleryLayout';

describe('atlasGalleryLayout (3D Walk Mode procedural rooms)', () => {
  it('generates a Multi-Repo Lobby with sorted repo portals and chooses single-repo root directly', () => {
    const demoRepos = buildDemoAtlasFamily();
    expect(resolveInitialGalleryLocation(demoRepos)).toEqual({ kind: 'lobby' });
    expect(resolveInitialGalleryLocation([demoRepos[0]])).toEqual({
      kind: 'dir',
      repoFullName: 'storytold/photocraft',
      dirPath: '',
      wing: 0,
    });
    expect(resolveInitialGalleryLocation(demoRepos, 'storytold/photocraft', 'assets')).toEqual({
      kind: 'dir',
      repoFullName: 'storytold/photocraft',
      dirPath: 'assets',
      wing: 0,
    });

    const lobby = buildGalleryRoomPlan({
      visibleRepos: demoRepos,
      location: { kind: 'lobby' },
      metric: 'lines',
    });
    expect(lobby.doors).toHaveLength(5);
    expect(lobby.doors[0].label).toBe('photocraft');
    expect(lobby.doors[0].role).toBe('repo');
    expect(lobby.frames).toHaveLength(0);
    expect(lobby.exhibits).toHaveLength(0);
    expect(lobby.breadcrumbs).toHaveLength(1);
  });

  it('classifies images/SVG as wall frames, code as height-scaled monoliths, and 3D/HDRI/Unreal/PDF as pedestals', () => {
    const tree: CachedGitTree = {
      fullName: 'studio/villa-3d',
      owner: 'studio',
      name: 'villa-3d',
      ref: 'main',
      fetchedAt: Date.now(),
      truncated: false,
      entries: [
        { path: 'gallery/render.jpg', mode: '100644', type: 'blob', sha: 's1', size: 800_000 },
        { path: 'gallery/plan.svg', mode: '100644', type: 'blob', sha: 's2', size: 12_000 },
        { path: 'gallery/bigEngine.ts', mode: '100644', type: 'blob', sha: 's3', size: 90_000 },
        { path: 'gallery/tinyUtil.ts', mode: '100644', type: 'blob', sha: 's4', size: 600 },
        { path: 'gallery/chair.glb', mode: '100644', type: 'blob', sha: 's5', size: 2_400_000 },
        { path: 'gallery/night.hdr', mode: '100644', type: 'blob', sha: 's6', size: 5_200_000 },
        { path: 'gallery/Level.umap', mode: '100644', type: 'blob', sha: 's7', size: 1_800_000 },
        { path: 'gallery/planos.pdf', mode: '100644', type: 'blob', sha: 's8', size: 950_000 },
        { path: 'gallery/sub/nested.ts', mode: '100644', type: 'blob', sha: 's9', size: 400 },
      ],
    };

    const counts = new Map([
      ['s2', { lines: 80, nonBlank: 70 }],
      ['s3', { lines: 2400, nonBlank: 2100 }],
      ['s4', { lines: 18, nonBlank: 14 }],
      ['s9', { lines: 12, nonBlank: 10 }],
    ]);
    const repo = buildAtlasRepoModel(tree, (sha) => counts.get(sha));

    expect(classifyGalleryExhibit(repo.files.get('gallery/render.jpg')!)).toEqual({
      kind: 'frame',
      emblem: null,
    });
    expect(classifyGalleryExhibit(repo.files.get('gallery/plan.svg')!)).toEqual({
      kind: 'frame',
      emblem: null,
    });
    expect(classifyGalleryExhibit(repo.files.get('gallery/bigEngine.ts')!)).toEqual({
      kind: 'monolith',
      emblem: null,
    });
    expect(classifyGalleryExhibit(repo.files.get('gallery/chair.glb')!)).toEqual({
      kind: 'pedestal',
      emblem: '3d',
    });
    expect(classifyGalleryExhibit(repo.files.get('gallery/night.hdr')!)).toEqual({
      kind: 'pedestal',
      emblem: 'hdri',
    });
    expect(classifyGalleryExhibit(repo.files.get('gallery/Level.umap')!)).toEqual({
      kind: 'pedestal',
      emblem: 'engine',
    });
    expect(classifyGalleryExhibit(repo.files.get('gallery/planos.pdf')!)).toEqual({
      kind: 'pedestal',
      emblem: 'doc',
    });

    const room = buildGalleryRoomPlan({
      visibleRepos: [repo],
      location: { kind: 'dir', repoFullName: repo.fullName, dirPath: 'gallery', wing: 0 },
      metric: 'lines',
    });

    // 2 wall artworks (JPG + SVG)
    expect(room.frames).toHaveLength(2);
    expect(room.frames.map((f) => f.file.name).sort()).toEqual(['plan.svg', 'render.jpg']);

    // 6 floor exhibits (2 code monoliths + 4 pedestals), larger code file has taller monolith
    expect(room.exhibits).toHaveLength(6);
    const bigMonolith = room.exhibits.find((e) => e.file.name === 'bigEngine.ts')!;
    const tinyMonolith = room.exhibits.find((e) => e.file.name === 'tinyUtil.ts')!;
    expect(bigMonolith.kind).toBe('monolith');
    expect(bigMonolith.height).toBeGreaterThan(tinyMonolith.height + 1.0);

    // Doors: 1 child subfolder ('sub') on north + 1 parent exit on south
    expect(room.doors.find((d) => d.role === 'child')?.label).toBe('sub');
    expect(room.doors.find((d) => d.role === 'parent')?.destination).toEqual({
      kind: 'dir',
      repoFullName: repo.fullName,
      dirPath: '',
      wing: 0,
    });
  });

  it('paginates massive folders into smooth bounded wings and prevents overlapping or wall clipping', () => {
    const entries = [
      ...Array.from({ length: 40 }, (_, i) => ({
        path: `renders/img_${String(i).padStart(2, '0')}.jpg`,
        mode: '100644',
        type: 'blob' as const,
        sha: `img${i}`,
        size: 300_000 + i * 1000,
      })),
      ...Array.from({ length: 24 }, (_, i) => ({
        path: `renders/script_${i}.ts`,
        mode: '100644',
        type: 'blob' as const,
        sha: `ts${i}`,
        size: 2000 + i * 200,
      })),
    ];

    const repo = buildAtlasRepoModel(
      {
        fullName: 'studio/massive',
        owner: 'studio',
        name: 'massive',
        ref: 'main',
        fetchedAt: Date.now(),
        truncated: false,
        entries,
      },
      (sha) => (sha.startsWith('ts') ? { lines: 120, nonBlank: 100 } : undefined)
    );

    const wing0 = buildGalleryRoomPlan({
      visibleRepos: [repo],
      location: { kind: 'dir', repoFullName: repo.fullName, dirPath: 'renders', wing: 0 },
      metric: 'bytes',
    });

    expect(wing0.totalWings).toBe(Math.ceil(40 / MAX_FRAMES_PER_WING));
    expect(wing0.frames.length).toBeLessThanOrEqual(MAX_FRAMES_PER_WING);
    expect(wing0.exhibits.length).toBeLessThanOrEqual(MAX_EXHIBITS_PER_WING);
    expect(wing0.doors.some((d) => d.role === 'nextWing')).toBe(true);
    expect(wing0.doors.some((d) => d.role === 'prevWing')).toBe(false);

    const wing1 = buildGalleryRoomPlan({
      visibleRepos: [repo],
      location: { kind: 'dir', repoFullName: repo.fullName, dirPath: 'renders', wing: 1 },
      metric: 'bytes',
    });
    expect(wing1.doors.some((d) => d.role === 'prevWing')).toBe(true);
    expect(wing1.doors.some((d) => d.role === 'nextWing')).toBe(true);

    // Zero pairwise exhibit collider overlaps
    for (let i = 0; i < wing0.colliders.length; i += 1) {
      const a = wing0.colliders[i];
      for (let j = i + 1; j < wing0.colliders.length; j += 1) {
        const b = wing0.colliders[j];
        const overlaps = a.minX < b.maxX && a.maxX > b.minX && a.minZ < b.maxZ && a.maxZ > b.minZ;
        expect(overlaps).toBe(false);
      }
    }

    // Wall clamping keeps player strictly inside the room
    const clampedWall = resolveWalkMovement({ x: 0, z: 0 }, { x: 999, z: -999 }, wing0);
    expect(clampedWall.x).toBeLessThan(wing0.roomWidth / 2);
    expect(clampedWall.z).toBeGreaterThan(-wing0.roomDepth / 2);

    // Collider sliding blocks walking straight into an exhibit center
    const ex = wing0.exhibits[0];
    const blocked = resolveWalkMovement({ x: 0, z: ex.z }, { x: ex.x, z: ex.z }, wing0);
    expect(Math.abs(blocked.x - ex.x)).toBeGreaterThan(0.5);
  });

  it('propagates 30-day Heat, doorway content previews, giant/leader flags, approach spawns, teleport catalog, and tour stops', () => {
    const demoRepos = buildDemoAtlasFamily();
    const photo = demoRepos[0];
    const heat = new Map([[photo.fullName, demoHeat(photo)]]);

    const assetsDir = photo.dirs.get('assets')!;
    const preview = buildDoorPreviewSummary(assetsDir);
    expect(preview).toContain('img');
    expect(preview).toContain('3D');

    const rootRoom = buildGalleryRoomPlan({
      visibleRepos: demoRepos,
      location: { kind: 'dir', repoFullName: photo.fullName, dirPath: '', wing: 0 },
      metric: 'lines',
      heat,
    });
    expect(rootRoom.heatActive).toBe(true);
    const srcDoor = rootRoom.doors.find((d) => d.label === 'src')!;
    expect(srcDoor.previewSummary.length).toBeGreaterThan(0);
    expect(srcDoor.heatCount).toBeGreaterThan(0);
    expect(srcDoor.heatColor).toBeTruthy();

    // Check largest-in-room & giant flags + thickness scaling inside src/engine/gpu
    const gpuRoom = buildGalleryRoomPlan({
      visibleRepos: demoRepos,
      location: { kind: 'dir', repoFullName: photo.fullName, dirPath: 'src/engine/gpu', wing: 0 },
      metric: 'lines',
      heat,
    });
    expect(gpuRoom.exhibits[0].isLargestInRoom).toBe(true);
    expect(gpuRoom.exhibits[0].isGiantFile).toBe(true);
    expect(gpuRoom.exhibits[0].width).toBeGreaterThanOrEqual(gpuRoom.exhibits[1].width);

    // computeApproachSpawn lands cleanly outside colliders and inside walls
    const pose = computeApproachSpawn(gpuRoom, gpuRoom.exhibits[0].id);
    expect(Math.abs(pose.x)).toBeLessThan(gpuRoom.roomWidth / 2);
    expect(Math.abs(pose.z)).toBeLessThan(gpuRoom.roomDepth / 2);
    for (const c of gpuRoom.colliders) {
      const insideCollider = pose.x > c.minX && pose.x < c.maxX && pose.z > c.minZ && pose.z < c.maxZ;
      expect(insideCollider).toBe(false);
    }

    // Search catalog contains repos, folders, and deep files with exact room locations
    const catalog = buildWalkSearchCatalog(demoRepos, 'lines', heat);
    const pipelineEntry = catalog.find((e) => e.name === 'WebGPUPipeline.ts');
    expect(pipelineEntry).toBeDefined();
    expect(pipelineEntry?.location).toEqual({
      kind: 'dir',
      repoFullName: 'storytold/photocraft',
      dirPath: 'src/engine/gpu',
      wing: 0,
    });
    expect(pipelineEntry?.targetId).toContain('WebGPUPipeline.ts');

    // Guided Walk Tour works in both Size mode and Heat mode
    const sizeStops = buildWalkTourStops({ visibleRepos: demoRepos, metric: 'lines', maxStops: 5 });
    expect(sizeStops.length).toBe(5);
    const heatStops = buildWalkTourStops({ visibleRepos: demoRepos, metric: 'lines', heat, maxStops: 5 });
    expect(heatStops.length).toBeGreaterThan(0);
    expect(heatStops[0].heatCount).toBeGreaterThan(0);
  });

  it('spawns the walker coherently emerging from the exact doorway they exited (subfolder, lobby, wings, and multi-wing parents)', () => {
    const demoRepos = buildDemoAtlasFamily();
    const photo = demoRepos[0];

    // 1. Exiting `assets` -> `photocraft` root emerges from the `assets` North door facing South (yaw = Math.PI)
    const rootRoom = buildGalleryRoomPlan({
      visibleRepos: demoRepos,
      location: { kind: 'dir', repoFullName: photo.fullName, dirPath: '', wing: 0 },
      metric: 'lines',
    });
    const assetsDoor = rootRoom.doors.find((d) => d.label === 'assets')!;
    const exitAssetsPose = computePortalExitSpawn(rootRoom, {
      kind: 'dir',
      repoFullName: photo.fullName,
      dirPath: 'assets',
      wing: 0,
    });
    expect(exitAssetsPose.x).toBeCloseTo(assetsDoor.x, 1);
    expect(exitAssetsPose.z).toBeCloseTo(assetsDoor.z + 2.35, 1);
    expect(exitAssetsPose.yaw).toBeCloseTo(Math.PI, 4);

    // 2. Exiting `photocraft` root -> Vestíbulo emerges from `photocraft`'s North door facing South
    const lobbyRoom = buildGalleryRoomPlan({
      visibleRepos: demoRepos,
      location: { kind: 'lobby' },
      metric: 'lines',
    });
    const photoLobbyDoor = lobbyRoom.doors.find((d) => d.label === 'photocraft')!;
    const exitRepoPose = computePortalExitSpawn(lobbyRoom, {
      kind: 'dir',
      repoFullName: photo.fullName,
      dirPath: '',
      wing: 0,
    });
    expect(exitRepoPose.x).toBeCloseTo(photoLobbyDoor.x, 1);
    expect(exitRepoPose.z).toBeCloseTo(photoLobbyDoor.z + 2.35, 1);
    expect(exitRepoPose.yaw).toBeCloseTo(Math.PI, 4);

    // 3. Jumping up 2+ levels via breadcrumb (`src/engine/gpu` -> `src`) emerges from ancestor `engine` door
    const srcRoom = buildGalleryRoomPlan({
      visibleRepos: demoRepos,
      location: { kind: 'dir', repoFullName: photo.fullName, dirPath: 'src', wing: 0 },
      metric: 'lines',
    });
    const engineDoor = srcRoom.doors.find((d) => d.label === 'engine')!;
    const jumpUpPose = computePortalExitSpawn(srcRoom, {
      kind: 'dir',
      repoFullName: photo.fullName,
      dirPath: 'src/engine/gpu',
      wing: 0,
    });
    expect(jumpUpPose.x).toBeCloseTo(engineDoor.x, 1);
    expect(jumpUpPose.yaw).toBeCloseTo(Math.PI, 4);

    // 4. Multi-wing parent folder (>8 subfolders): exiting subfolder #10 routes back to wing 1 and emerges from its exact door
    const manySubdirs = Array.from({ length: 12 }, (_, i) => ({
      path: `dir_${String(i).padStart(2, '0')}/file.ts`,
      mode: '100644',
      type: 'blob' as const,
      sha: `s_${i}`,
      size: 10000 - i * 400,
    }));
    const bigRepo = buildAtlasRepoModel(
      {
        fullName: 'acme/many-rooms',
        owner: 'acme',
        name: 'many-rooms',
        ref: 'main',
        fetchedAt: Date.now(),
        truncated: false,
        entries: manySubdirs,
      },
      () => ({ lines: 100, nonBlank: 90 })
    );
    const sub10Room = buildGalleryRoomPlan({
      visibleRepos: [bigRepo],
      location: { kind: 'dir', repoFullName: bigRepo.fullName, dirPath: 'dir_10', wing: 0 },
      metric: 'bytes',
    });
    const parentDoor = sub10Room.doors.find((d) => d.role === 'parent')!;
    expect(parentDoor.destination).toEqual({
      kind: 'dir',
      repoFullName: bigRepo.fullName,
      dirPath: '',
      wing: 1,
    });

    const parentWing1 = buildGalleryRoomPlan({
      visibleRepos: [bigRepo],
      location: parentDoor.destination,
      metric: 'bytes',
    });
    const dir10Door = parentWing1.doors.find((d) => d.label === 'dir_10')!;
    expect(dir10Door).toBeDefined();
    const exitSub10 = computePortalExitSpawn(parentWing1, sub10Room.location);
    expect(exitSub10.x).toBeCloseTo(dir10Door.x, 1);
    expect(exitSub10.yaw).toBeCloseTo(Math.PI, 4);
  });
});
