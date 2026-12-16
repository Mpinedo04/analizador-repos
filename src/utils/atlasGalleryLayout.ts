import type {
  AtlasDirAgg,
  AtlasFileEntry,
  AtlasLanguageStat,
  AtlasRepoModel,
  AtlasSizeMetric,
} from '../types/github';
import {
  formatBytes,
  formatDirLinesLabel,
  formatExactInt,
  formatFileLinesLabel,
  getDepthPalette,
  getDirMetricValue,
  getFileMetricValue,
  getLanguageBreakdown,
  isPreviewableImagePath,
} from './codeAtlas';

export type GalleryLocation =
  | { kind: 'lobby' }
  | { kind: 'dir'; repoFullName: string; dirPath: string; wing: number };

export type GalleryDoorRole = 'repo' | 'child' | 'parent' | 'lobby' | 'prevWing' | 'nextWing';

export type GalleryPedestalEmblem = '3d' | 'hdri' | 'engine' | 'doc' | 'media' | 'binary';

export interface GalleryColliderBox {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface GalleryDoorPlan {
  id: string;
  role: GalleryDoorRole;
  wall: 'north' | 'south';
  x: number;
  z: number;
  /** Facing yaw in radians (0 = faces +Z / South, Math.PI = faces -Z / North) */
  yaw: number;
  width: number;
  height: number;
  label: string;
  subtitle: string;
  accentColor: string;
  languageStrip: AtlasLanguageStat[];
  destination: GalleryLocation;
  /** True when door matches active filter / search (or no filter active) */
  matched: boolean;
}

export interface GalleryFramePlan {
  id: string;
  wall: 'west' | 'east';
  x: number;
  y: number;
  z: number;
  /** Wall normal yaw: +Math.PI/2 for West wall facing +X, -Math.PI/2 for East wall facing -X */
  yaw: number;
  width: number;
  height: number;
  repoFullName: string;
  file: AtlasFileEntry;
  metricLabel: string;
  matched: boolean;
}

export interface GalleryFloorExhibitPlan {
  id: string;
  kind: 'monolith' | 'pedestal';
  emblem: GalleryPedestalEmblem | null;
  side: 'left' | 'right';
  x: number;
  z: number;
  /** Slight inward angle toward central promenade */
  yaw: number;
  width: number;
  depth: number;
  height: number;
  repoFullName: string;
  file: AtlasFileEntry;
  metricLabel: string;
  matched: boolean;
}

export interface GalleryBreadcrumb {
  label: string;
  location: GalleryLocation;
}

export interface GalleryRoomPlan {
  location: GalleryLocation;
  title: string;
  subtitle: string;
  depth: number;
  accentColor: string;
  roomWidth: number;
  roomDepth: number;
  roomHeight: number;
  spawn: { x: number; z: number; yaw: number };
  wing: number;
  totalWings: number;
  doors: GalleryDoorPlan[];
  frames: GalleryFramePlan[];
  exhibits: GalleryFloorExhibitPlan[];
  colliders: GalleryColliderBox[];
  breadcrumbs: GalleryBreadcrumb[];
  languageSummary: AtlasLanguageStat[];
  totalFilesInDir: number;
  totalDirsInDir: number;
  hasActiveFilter: boolean;
}

export const MAX_DOORS_PER_WING = 8;
export const MAX_FRAMES_PER_WING = 16;
export const MAX_EXHIBITS_PER_WING = 16;

const ENGINE_LANGUAGES = new Set(['Unreal Engine', 'Unity', 'Godot']);
const DOC_LANGUAGES = new Set(['PDF / Documentos', 'CSV / Datos']);
const MEDIA_LANGUAGES = new Set(['Audio', 'Video', 'Tipografías']);

/**
 * Classifies a repository file into its physical 3D museum presentation:
 * - Previewable images (.jpg, .png, .webp, .gif, .avif, .bmp, .ico) & .svg -> framed wall artwork
 * - Text / source code files -> height-scaled glowing monolith / terminal
 * - Other binary / 3D / HDRI / engine / PDF / media files -> illuminated pedestal with floating 3D emblem
 */
export function classifyGalleryExhibit(file: AtlasFileEntry): {
  kind: 'frame' | 'monolith' | 'pedestal';
  emblem: GalleryPedestalEmblem | null;
} {
  if (!file.symlink && isPreviewableImagePath(file.path)) {
    return { kind: 'frame', emblem: null };
  }
  if (!file.symlink && file.text && !file.binary) {
    return { kind: 'monolith', emblem: null };
  }
  if (file.language === 'Modelos 3D') return { kind: 'pedestal', emblem: '3d' };
  if (file.language === 'HDRI / Texturas') return { kind: 'pedestal', emblem: 'hdri' };
  if (ENGINE_LANGUAGES.has(file.language)) return { kind: 'pedestal', emblem: 'engine' };
  if (DOC_LANGUAGES.has(file.language)) return { kind: 'pedestal', emblem: 'doc' };
  if (MEDIA_LANGUAGES.has(file.language)) return { kind: 'pedestal', emblem: 'media' };
  return { kind: 'pedestal', emblem: 'binary' };
}

function fileMatchesGalleryFilter(
  file: AtlasFileEntry,
  repoFullName: string,
  languageFilter: string | null,
  searchQuery: string
): boolean {
  const q = searchQuery.trim().toLowerCase();
  if (
    q &&
    !file.name.toLowerCase().includes(q) &&
    !file.path.toLowerCase().includes(q) &&
    !repoFullName.toLowerCase().includes(q)
  ) {
    return false;
  }
  if (languageFilter && file.language !== languageFilter) {
    return false;
  }
  return true;
}

function dirMatchesGalleryFilter(
  dir: AtlasDirAgg,
  repoFullName: string,
  languageFilter: string | null,
  searchQuery: string
): boolean {
  const q = searchQuery.trim().toLowerCase();
  if (
    q &&
    !dir.name.toLowerCase().includes(q) &&
    !dir.path.toLowerCase().includes(q) &&
    !repoFullName.toLowerCase().includes(q)
  ) {
    return false;
  }
  if (languageFilter && !dir.languages[languageFilter]?.files) {
    return false;
  }
  return true;
}

/**
 * Picks a clean initial gallery room when switching into Walk Mode:
 * - If a specific repo/dir is already selected in the Inspector, open directly inside that room.
 * - If only 1 visible repo is loaded, open straight into that repo's root room.
 * - Otherwise open the Multi-Repo Lobby so the user can walk into any loaded repository.
 */
export function resolveInitialGalleryLocation(
  visibleRepos: AtlasRepoModel[],
  selectedRepoFullName?: string | null,
  selectedDirPath?: string | null
): GalleryLocation {
  if (visibleRepos.length === 0) return { kind: 'lobby' };

  if (selectedRepoFullName) {
    const found = visibleRepos.find(
      (r) => r.fullName.toLowerCase() === selectedRepoFullName.toLowerCase()
    );
    if (found) {
      const targetDir = selectedDirPath && found.dirs.has(selectedDirPath) ? selectedDirPath : '';
      return { kind: 'dir', repoFullName: found.fullName, dirPath: targetDir, wing: 0 };
    }
  }

  if (visibleRepos.length === 1) {
    return { kind: 'dir', repoFullName: visibleRepos[0].fullName, dirPath: '', wing: 0 };
  }

  return { kind: 'lobby' };
}

/**
 * Builds the complete deterministic 3D architectural room plan for either the Multi-Repo Lobby
 * or a specific repository folder (automatically paginated into smooth wings for massive folders).
 */
export function buildGalleryRoomPlan(params: {
  visibleRepos: AtlasRepoModel[];
  location: GalleryLocation;
  metric: AtlasSizeMetric;
  languageFilter?: string | null;
  searchQuery?: string;
}): GalleryRoomPlan {
  const { visibleRepos, metric } = params;
  const languageFilter = params.languageFilter ?? null;
  const searchQuery = params.searchQuery ?? '';
  const hasActiveFilter = Boolean(languageFilter || searchQuery.trim());

  // Multi-repo Lobby Hub
  if (params.location.kind === 'lobby' || visibleRepos.length === 0) {
    const sortedRepos = [...visibleRepos].sort((a, b) => {
      const va = a.dirs.get('') ? getDirMetricValue(a.dirs.get('')!, metric, true) : 0;
      const vb = b.dirs.get('') ? getDirMetricValue(b.dirs.get('')!, metric, true) : 0;
      return vb - va;
    });

    const doorCount = sortedRepos.length;
    const doorPitch = 3.15;
    const roomWidth = Math.max(15.6, doorCount * doorPitch + 4.4);
    const roomDepth = 15.6;
    const roomHeight = 6.2;
    const halfD = roomDepth / 2;
    const doorZ = -halfD + 0.14;

    const doors: GalleryDoorPlan[] = sortedRepos.map((repo, idx) => {
      const root = repo.dirs.get('');
      const x = (idx - (doorCount - 1) / 2) * doorPitch;
      const breakdown = root ? getLanguageBreakdown(root, metric).stats.filter((s) => s.percentage > 0).slice(0, 5) : [];
      const matched = root
        ? dirMatchesGalleryFilter(root, repo.fullName, languageFilter, searchQuery)
        : true;
      return {
        id: `door-repo-${repo.fullName.toLowerCase()}`,
        role: 'repo',
        wall: 'north',
        x,
        z: doorZ,
        yaw: 0,
        width: 2.25,
        height: 3.35,
        label: repo.name,
        subtitle: root
          ? `${formatDirLinesLabel(root, metric)} · ${formatExactInt(root.files)} arch.`
          : repo.fullName,
        accentColor: getDepthPalette(0).color,
        languageStrip: breakdown,
        destination: { kind: 'dir', repoFullName: repo.fullName, dirPath: '', wing: 0 },
        matched,
      };
    });

    return {
      location: { kind: 'lobby' },
      title: 'Vestíbulo de Repositorios',
      subtitle: `${sortedRepos.length} ${sortedRepos.length === 1 ? 'repositorio' : 'repositorios'} listos para recorrer`,
      depth: 0,
      accentColor: getDepthPalette(0).color,
      roomWidth,
      roomDepth,
      roomHeight,
      spawn: { x: 0, z: halfD - 2.6, yaw: 0 },
      wing: 0,
      totalWings: 1,
      doors,
      frames: [],
      exhibits: [],
      colliders: [],
      breadcrumbs: [{ label: 'Vestíbulo', location: { kind: 'lobby' } }],
      languageSummary: [],
      totalFilesInDir: sortedRepos.reduce((sum, r) => sum + (r.dirs.get('')?.files ?? 0), 0),
      totalDirsInDir: sortedRepos.length,
      hasActiveFilter,
    };
  }

  // Locate requested repository & directory (fallback cleanly if repo was removed/hidden)
  const dirLoc = params.location;
  const repo =
    visibleRepos.find(
      (r) => r.fullName.toLowerCase() === dirLoc.repoFullName.toLowerCase()
    ) ?? visibleRepos[0];
  const dirPath = repo.dirs.has(dirLoc.dirPath) ? dirLoc.dirPath : '';
  const agg = repo.dirs.get(dirPath) ?? repo.dirs.get('')!;
  const depthInfo = getDepthPalette(agg.depth);

  // Collect & sort child directories (largest first)
  const childDirs = agg.childDirs
    .map((p) => repo.dirs.get(p))
    .filter((d): d is AtlasDirAgg => Boolean(d))
    .sort((a, b) => {
      const diff = getDirMetricValue(b, metric, true) - getDirMetricValue(a, metric, true);
      if (diff !== 0) return diff;
      return b.size - a.size;
    });

  // Collect & sort direct files into wall frames (images/SVG) vs floor exhibits (code monoliths + pedestals)
  const directFiles = agg.childFiles
    .map((p) => repo.files.get(p))
    .filter((f): f is AtlasFileEntry => Boolean(f))
    .sort((a, b) => {
      const diff = getFileMetricValue(b, metric, true) - getFileMetricValue(a, metric, true);
      if (diff !== 0) return diff;
      if (b.size !== a.size) return b.size - a.size;
      return a.name.localeCompare(b.name);
    });

  const allFrames: AtlasFileEntry[] = [];
  const allFloorFiles: Array<{ file: AtlasFileEntry; kind: 'monolith' | 'pedestal'; emblem: GalleryPedestalEmblem | null }> = [];
  for (const file of directFiles) {
    const cls = classifyGalleryExhibit(file);
    if (cls.kind === 'frame') {
      allFrames.push(file);
    } else {
      allFloorFiles.push({ file, kind: cls.kind, emblem: cls.emblem });
    }
  }

  // Paginate huge folders smoothly into wings (guarantees constant 60 fps and bounded texture loads!)
  const wingsByFrames = Math.ceil(allFrames.length / MAX_FRAMES_PER_WING);
  const wingsByExhibits = Math.ceil(allFloorFiles.length / MAX_EXHIBITS_PER_WING);
  const wingsByDoors = Math.ceil(childDirs.length / MAX_DOORS_PER_WING);
  const totalWings = Math.max(1, wingsByFrames, wingsByExhibits, wingsByDoors);
  const wing = Math.max(0, Math.min(totalWings - 1, params.location.wing));

  const wingDirs = childDirs.slice(wing * MAX_DOORS_PER_WING, (wing + 1) * MAX_DOORS_PER_WING);
  const wingFrames = allFrames.slice(wing * MAX_FRAMES_PER_WING, (wing + 1) * MAX_FRAMES_PER_WING);
  const wingFloor = allFloorFiles.slice(
    wing * MAX_EXHIBITS_PER_WING,
    (wing + 1) * MAX_EXHIBITS_PER_WING
  );

  // Compute comfortable room dimensions based on this wing's contents
  const framesPerSide = Math.ceil(wingFrames.length / 2);
  const exhibitRows = Math.ceil(wingFloor.length / 2);
  const northDoorPitch = 3.05;
  const southDoorSlots = 1 + (wing > 0 ? 1 : 0) + (wing < totalWings - 1 ? 1 : 0);

  const minWidthForNorth = wingDirs.length * northDoorPitch + 4.2;
  const minWidthForSouth = southDoorSlots * 3.4 + 4.0;
  const roomWidth = Math.max(15.2, minWidthForNorth, minWidthForSouth);

  const framesRun = framesPerSide > 0 ? (framesPerSide - 1) * 3.45 + 3.2 : 0;
  const exhibitsRun = exhibitRows > 0 ? (exhibitRows - 1) * 3.5 + 3.0 : 0;
  const promenadeLen = Math.max(7.6, framesRun, exhibitsRun);
  const roomDepth = Math.min(38, Math.max(14.6, promenadeLen + 7.4));
  const roomHeight = wingFloor.length > 0 ? 5.8 : 5.2;

  const halfW = roomWidth / 2;
  const halfD = roomDepth / 2;

  // 1. North wall doors (subfolders)
  const doors: GalleryDoorPlan[] = wingDirs.map((child, idx) => {
    const childPalette = getDepthPalette(child.depth);
    const x = (idx - (wingDirs.length - 1) / 2) * northDoorPitch;
    const strip = getLanguageBreakdown(child, metric).stats.filter((s) => s.percentage > 0).slice(0, 5);
    return {
      id: `door-dir-${repo.fullName.toLowerCase()}::${child.path}`,
      role: 'child',
      wall: 'north',
      x,
      z: -halfD + 0.14,
      yaw: 0,
      width: 2.15,
      height: 3.25,
      label: child.name,
      subtitle: `${formatDirLinesLabel(child, metric)} · ${formatExactInt(child.files)} arch.`,
      accentColor: childPalette.color,
      languageStrip: strip,
      destination: { kind: 'dir', repoFullName: repo.fullName, dirPath: child.path, wing: 0 },
      matched: dirMatchesGalleryFilter(child, repo.fullName, languageFilter, searchQuery),
    };
  });

  // 2. South wall doors (Return to parent/lobby + optional prev/next wing portals)
  const southZ = halfD - 0.14;
  if (agg.parentPath !== null) {
    const parentAgg = repo.dirs.get(agg.parentPath);
    const parentLabel = agg.parentPath === '' ? repo.name : parentAgg?.name ?? agg.parentPath;
    doors.push({
      id: `door-parent-${agg.parentPath}`,
      role: 'parent',
      wall: 'south',
      x: 0,
      z: southZ,
      yaw: Math.PI,
      width: 2.2,
      height: 3.15,
      label: `← ${parentLabel}`,
      subtitle: 'Volver a la carpeta superior',
      accentColor: getDepthPalette(Math.max(0, agg.depth - 1)).color,
      languageStrip: [],
      destination: { kind: 'dir', repoFullName: repo.fullName, dirPath: agg.parentPath, wing: 0 },
      matched: true,
    });
  } else if (visibleRepos.length > 1) {
    doors.push({
      id: 'door-lobby',
      role: 'lobby',
      wall: 'south',
      x: 0,
      z: southZ,
      yaw: Math.PI,
      width: 2.3,
      height: 3.15,
      label: '← Vestíbulo',
      subtitle: `Cambiar de repositorio (${visibleRepos.length})`,
      accentColor: getDepthPalette(0).color,
      languageStrip: [],
      destination: { kind: 'lobby' },
      matched: true,
    });
  }

  if (wing > 0) {
    doors.push({
      id: `door-wing-prev-${wing - 1}`,
      role: 'prevWing',
      wall: 'south',
      x: -3.9,
      z: southZ,
      yaw: Math.PI,
      width: 2.0,
      height: 3.05,
      label: `← Ala ${wing}/${totalWings}`,
      subtitle: 'Galería anterior de esta carpeta',
      accentColor: depthInfo.color,
      languageStrip: [],
      destination: { kind: 'dir', repoFullName: repo.fullName, dirPath, wing: wing - 1 },
      matched: true,
    });
  }

  if (wing < totalWings - 1) {
    doors.push({
      id: `door-wing-next-${wing + 1}`,
      role: 'nextWing',
      wall: 'south',
      x: 3.9,
      z: southZ,
      yaw: Math.PI,
      width: 2.0,
      height: 3.05,
      label: `Ala ${wing + 2}/${totalWings} →`,
      subtitle: 'Más archivos de esta carpeta',
      accentColor: depthInfo.color,
      languageStrip: [],
      destination: { kind: 'dir', repoFullName: repo.fullName, dirPath, wing: wing + 1 },
      matched: true,
    });
  }

  // 3. West & East wall framed artworks (Images & SVGs)
  const frames: GalleryFramePlan[] = [];
  const westFiles: AtlasFileEntry[] = [];
  const eastFiles: AtlasFileEntry[] = [];
  wingFrames.forEach((f, idx) => {
    if (idx % 2 === 0) westFiles.push(f);
    else eastFiles.push(f);
  });

  const placeWallFrames = (files: AtlasFileEntry[], wall: 'west' | 'east') => {
    if (files.length === 0) return;
    const span = (files.length - 1) * 3.45;
    const startZ = -span / 2 - 0.35;
    const wallX = wall === 'west' ? -halfW + 0.14 : halfW - 0.14;
    const yaw = wall === 'west' ? Math.PI / 2 : -Math.PI / 2;

    files.forEach((file, idx) => {
      frames.push({
        id: `frame-${repo.fullName.toLowerCase()}::${file.path}`,
        wall,
        x: wallX,
        y: 2.15,
        z: startZ + idx * 3.45,
        yaw,
        width: 2.25,
        height: 1.55,
        repoFullName: repo.fullName,
        file,
        metricLabel: formatBytes(file.size),
        matched: fileMatchesGalleryFilter(file, repo.fullName, languageFilter, searchQuery),
      });
    });
  };
  placeWallFrames(westFiles, 'west');
  placeWallFrames(eastFiles, 'east');

  // 4. Center promenade floor exhibits (height-scaled Code Monoliths & Illuminated Pedestals)
  const maxFloorMetric = Math.max(
    1,
    ...wingFloor.map((item) => {
      const val = getFileMetricValue(item.file, metric, true);
      return metric === 'files' ? item.file.size : val;
    })
  );

  const exhibits: GalleryFloorExhibitPlan[] = [];
  const colliders: GalleryColliderBox[] = [];
  const rows = Math.ceil(wingFloor.length / 2);
  const exhibitSpan = rows > 0 ? (rows - 1) * 3.5 : 0;
  const exhibitStartZ = -exhibitSpan / 2 - 0.35;
  const aisleX = Math.min(3.15, halfW - 3.6);

  wingFloor.forEach((item, idx) => {
    const row = Math.floor(idx / 2);
    const isLeft = idx % 2 === 0;
    const isSingleLast = idx === wingFloor.length - 1 && wingFloor.length % 2 === 1;
    const x = isSingleLast ? (isLeft ? -aisleX : aisleX) : isLeft ? -aisleX : aisleX;
    const z = exhibitStartZ + row * 3.5;
    // Angle slightly inward toward the central walkway so front screens face the walker
    const yaw = isLeft ? 0.32 : -0.32;

    const rawMetric =
      metric === 'files' ? item.file.size : getFileMetricValue(item.file, metric, true);
    const ratio = Math.sqrt(Math.max(0, rawMetric) / maxFloorMetric);

    const isMonolith = item.kind === 'monolith';
    const width = isMonolith ? 1.05 : 1.0;
    const depth = isMonolith ? 0.56 : 1.0;
    const height = isMonolith ? Math.round((1.55 + ratio * 2.15) * 100) / 100 : 1.38;

    const id = `exhibit-${repo.fullName.toLowerCase()}::${item.file.path}`;
    exhibits.push({
      id,
      kind: item.kind,
      emblem: item.emblem,
      side: isLeft ? 'left' : 'right',
      x,
      z,
      yaw,
      width,
      depth,
      height,
      repoFullName: repo.fullName,
      file: item.file,
      metricLabel: formatFileLinesLabel(item.file, metric),
      matched: fileMatchesGalleryFilter(item.file, repo.fullName, languageFilter, searchQuery),
    });

    const padX = width * 0.58;
    const padZ = Math.max(depth, 0.72) * 0.58;
    colliders.push({
      id,
      minX: x - padX,
      maxX: x + padX,
      minZ: z - padZ,
      maxZ: z + padZ,
    });
  });

  // 5. Clickable Breadcrumb Trail (Lobby -> Repo -> ... -> Current Dir)
  const breadcrumbs: GalleryBreadcrumb[] = [];
  if (visibleRepos.length > 1) {
    breadcrumbs.push({ label: 'Vestíbulo', location: { kind: 'lobby' } });
  }
  breadcrumbs.push({
    label: repo.name,
    location: { kind: 'dir', repoFullName: repo.fullName, dirPath: '', wing: 0 },
  });
  if (dirPath) {
    const segs = dirPath.split('/');
    for (let i = 0; i < segs.length; i += 1) {
      const sub = segs.slice(0, i + 1).join('/');
      breadcrumbs.push({
        label: segs[i],
        location: { kind: 'dir', repoFullName: repo.fullName, dirPath: sub, wing: 0 },
      });
    }
  }

  const languageSummary = getLanguageBreakdown(agg, metric).stats.slice(0, 6);

  return {
    location: { kind: 'dir', repoFullName: repo.fullName, dirPath, wing },
    title: dirPath ? agg.name : repo.fullName,
    subtitle: `${formatDirLinesLabel(agg, metric)} · ${formatExactInt(agg.files)} arch. · ${formatBytes(agg.size)}`,
    depth: agg.depth,
    accentColor: depthInfo.color,
    roomWidth,
    roomDepth,
    roomHeight,
    spawn: { x: 0, z: halfD - 2.35, yaw: 0 },
    wing,
    totalWings,
    doors,
    frames,
    exhibits,
    colliders,
    breadcrumbs,
    languageSummary,
    totalFilesInDir: directFiles.length,
    totalDirsInDir: childDirs.length,
    hasActiveFilter,
  };
}

/**
 * Resolves player movement against room walls and floor exhibit colliders using axis-separated
 * sliding so walking along walls or monolith edges stays buttery smooth without snagging.
 */
export function resolveWalkMovement(
  current: { x: number; z: number },
  target: { x: number; z: number },
  room: Pick<GalleryRoomPlan, 'roomWidth' | 'roomDepth' | 'colliders'>,
  playerRadius = 0.55
): { x: number; z: number } {
  const limitX = Math.max(0.5, room.roomWidth / 2 - playerRadius - 0.15);
  const limitZ = Math.max(0.5, room.roomDepth / 2 - playerRadius - 0.15);

  const hitsAny = (x: number, z: number): boolean => {
    for (let i = 0; i < room.colliders.length; i += 1) {
      const c = room.colliders[i];
      if (
        x > c.minX - playerRadius &&
        x < c.maxX + playerRadius &&
        z > c.minZ - playerRadius &&
        z < c.maxZ + playerRadius
      ) {
        return true;
      }
    }
    return false;
  };

  let nextX = Math.max(-limitX, Math.min(limitX, target.x));
  let nextZ = Math.max(-limitZ, Math.min(limitZ, target.z));

  if (!hitsAny(nextX, nextZ)) {
    return { x: nextX, z: nextZ };
  }

  // Axis-separated slide: try X only, then Z only
  const curX = Math.max(-limitX, Math.min(limitX, current.x));
  const curZ = Math.max(-limitZ, Math.min(limitZ, current.z));

  if (!hitsAny(nextX, curZ)) {
    return { x: nextX, z: curZ };
  }
  if (!hitsAny(curX, nextZ)) {
    return { x: curX, z: nextZ };
  }
  return { x: curX, z: curZ };
}
