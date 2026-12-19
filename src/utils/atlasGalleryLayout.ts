import { tr, translateLabel } from '../i18n';
import type {
  AtlasDirAgg,
  AtlasFileEntry,
  AtlasLanguageStat,
  AtlasRepoModel,
  AtlasSizeMetric,
} from '../types/github';
import { heatColor, type HeatReport } from './atlasHistory';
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
  /** Compact interior content preview (e.g. "12 cód · 4 img · 2 3D") */
  previewSummary: string;
  accentColor: string;
  languageStrip: AtlasLanguageStat[];
  destination: GalleryLocation;
  /** True when door matches active filter / search (or no filter active) */
  matched: boolean;
  /** 30-day commit touches inside this folder when Heat lens is active */
  heatCount: number;
  heatColor: string | null;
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
  heatCount: number;
  heatColor: string | null;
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
  heatCount: number;
  heatColor: string | null;
  /** True for the #1 largest file exhibit in the current wing */
  isLargestInRoom: boolean;
  /** True for giant files (>= 1,000 lines or >= 1 MiB) */
  isGiantFile: boolean;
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
  heatActive: boolean;
}

export interface WalkSearchEntry {
  id: string;
  kind: 'repo' | 'dir' | 'file';
  repoFullName: string;
  repoName: string;
  path: string;
  name: string;
  subtitle: string;
  accentColor: string;
  location: GalleryLocation;
  targetId: string | null;
  heatCount: number;
  sortWeight: number;
}

export interface WalkTourStop {
  id: string;
  location: GalleryLocation;
  targetId: string;
  repoFullName: string;
  path: string;
  title: string;
  caption: string;
  accentColor: string;
  heatCount: number;
}

export const MAX_DOORS_PER_WING = 8;
export const MAX_FRAMES_PER_WING = 16;
export const MAX_EXHIBITS_PER_WING = 16;

const ENGINE_LANGUAGES = new Set(['Unreal Engine', 'Unity', 'Godot']);
const DOC_LANGUAGES = new Set(['PDF / Documentos', 'CSV / Datos']);
const MEDIA_LANGUAGES = new Set(['Audio', 'Video', 'Tipografías']);
const ASSET_3D_LANGUAGES = new Set(['Modelos 3D', 'HDRI / Texturas', 'Unreal Engine', 'Unity', 'Godot']);
const IMAGE_LANGUAGES = new Set(['Imágenes', 'SVG']);

/** Compact interior content preview for a folder doorway signboard (e.g. "12 cód · 3 img · 2 3D") */
export function buildDoorPreviewSummary(dir: AtlasDirAgg): string {
  let images = 0;
  let assets3d = 0;
  let media = 0;
  let code = 0;
  for (const [lang, acc] of Object.entries(dir.languages)) {
    if (acc.files <= 0) continue;
    if (IMAGE_LANGUAGES.has(lang)) images += acc.files;
    else if (ASSET_3D_LANGUAGES.has(lang)) assets3d += acc.files;
    else if (MEDIA_LANGUAGES.has(lang)) media += acc.files;
    else code += acc.files;
  }
  const parts: string[] = [];
  if (code > 0) parts.push(tr('{0} cód', formatExactInt(code)));
  if (images > 0) parts.push(`${formatExactInt(images)} img`);
  if (assets3d > 0) parts.push(`${formatExactInt(assets3d)} 3D`);
  if (media > 0) parts.push(`${formatExactInt(media)} med`);
  if (parts.length === 0 && dir.files > 0) {
    parts.push(tr('{0} arch', formatExactInt(dir.files)));
  }
  if (dir.childDirs.length > 0 && parts.length < 3) {
    parts.push(`${dir.childDirs.length} ${dir.childDirs.length === 1 ? tr('sala') : tr('salas')}`);
  }
  return parts.slice(0, 3).join(' · ');
}

function getHeatForPath(
  heat: Map<string, HeatReport> | undefined,
  repoFullName: string,
  path: string
): { count: number; color: string | null } {
  if (!heat || heat.size === 0) return { count: 0, color: null };
  const report = heat.get(repoFullName);
  if (!report) return { count: 0, color: null };
  const count = report.counts.get(path) ?? 0;
  return {
    count,
    color: count > 0 ? heatColor(count, report.more || report.incomplete) : null,
  };
}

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
  heat?: Map<string, HeatReport>;
}): GalleryRoomPlan {
  const { visibleRepos, metric, heat } = params;
  const languageFilter = params.languageFilter ?? null;
  const searchQuery = params.searchQuery ?? '';
  const hasActiveFilter = Boolean(languageFilter || searchQuery.trim());
  const heatActive = Boolean(heat && heat.size > 0);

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
      const h = getHeatForPath(heat, repo.fullName, '');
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
          ? tr('{0} · {1} arch.', formatDirLinesLabel(root, metric), formatExactInt(root.files))
          : repo.fullName,
        previewSummary: root ? buildDoorPreviewSummary(root) : '',
        accentColor: h.color ?? getDepthPalette(0).color,
        languageStrip: breakdown,
        destination: { kind: 'dir', repoFullName: repo.fullName, dirPath: '', wing: 0 },
        matched,
        heatCount: h.count,
        heatColor: h.color,
      };
    });

    return {
      location: { kind: 'lobby' },
      title: tr('Vestíbulo de Repositorios'),
      subtitle: tr('{0} {1} listos para recorrer', sortedRepos.length, sortedRepos.length === 1 ? tr('repositorio') : tr('repositorios')),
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
      breadcrumbs: [{ label: tr('Vestíbulo'), location: { kind: 'lobby' } }],
      languageSummary: [],
      totalFilesInDir: sortedRepos.reduce((sum, r) => sum + (r.dirs.get('')?.files ?? 0), 0),
      totalDirsInDir: sortedRepos.length,
      hasActiveFilter,
      heatActive,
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
    const h = getHeatForPath(heat, repo.fullName, child.path);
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
      subtitle: tr('{0} · {1} arch.', formatDirLinesLabel(child, metric), formatExactInt(child.files)),
      previewSummary: buildDoorPreviewSummary(child),
      accentColor: h.color ?? childPalette.color,
      languageStrip: strip,
      destination: { kind: 'dir', repoFullName: repo.fullName, dirPath: child.path, wing: 0 },
      matched: dirMatchesGalleryFilter(child, repo.fullName, languageFilter, searchQuery),
      heatCount: h.count,
      heatColor: h.color,
    };
  });

  // 2. South wall doors (Return to parent/lobby + optional prev/next wing portals)
  const southZ = halfD - 0.14;
  if (agg.parentPath !== null) {
    const parentAgg = repo.dirs.get(agg.parentPath);
    const parentLabel = agg.parentPath === '' ? repo.name : parentAgg?.name ?? agg.parentPath;
    // Resolve exact wing inside the parent folder where this subfolder's door is located
    let parentWing = 0;
    if (parentAgg && parentAgg.childDirs.length > MAX_DOORS_PER_WING) {
      const sortedParentDirs = parentAgg.childDirs
        .map((p) => repo.dirs.get(p))
        .filter((d): d is AtlasDirAgg => Boolean(d))
        .sort((a, b) => {
          const diff = getDirMetricValue(b, metric, true) - getDirMetricValue(a, metric, true);
          if (diff !== 0) return diff;
          return b.size - a.size;
        });
      const myIdx = sortedParentDirs.findIndex((d) => d.path === dirPath);
      if (myIdx >= 0) parentWing = Math.floor(myIdx / MAX_DOORS_PER_WING);
    }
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
      subtitle: tr('Volver a la carpeta superior'),
      previewSummary: parentAgg ? buildDoorPreviewSummary(parentAgg) : '',
      accentColor: getDepthPalette(Math.max(0, agg.depth - 1)).color,
      languageStrip: [],
      destination: { kind: 'dir', repoFullName: repo.fullName, dirPath: agg.parentPath, wing: parentWing },
      matched: true,
      heatCount: 0,
      heatColor: null,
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
      label: tr('← Vestíbulo'),
      subtitle: tr('Cambiar de repositorio ({0})', visibleRepos.length),
      previewSummary: tr('{0} repositorios cargados', visibleRepos.length),
      accentColor: getDepthPalette(0).color,
      languageStrip: [],
      destination: { kind: 'lobby' },
      matched: true,
      heatCount: 0,
      heatColor: null,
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
      label: tr('← Ala {0}/{1}', wing, totalWings),
      subtitle: tr('Galería anterior de esta carpeta'),
      previewSummary: '',
      accentColor: depthInfo.color,
      languageStrip: [],
      destination: { kind: 'dir', repoFullName: repo.fullName, dirPath, wing: wing - 1 },
      matched: true,
      heatCount: 0,
      heatColor: null,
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
      label: tr('Ala {0}/{1} →', wing + 2, totalWings),
      subtitle: tr('Más archivos de esta carpeta'),
      previewSummary: '',
      accentColor: depthInfo.color,
      languageStrip: [],
      destination: { kind: 'dir', repoFullName: repo.fullName, dirPath, wing: wing + 1 },
      matched: true,
      heatCount: 0,
      heatColor: null,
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
      const h = getHeatForPath(heat, repo.fullName, file.path);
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
        heatCount: h.count,
        heatColor: h.color,
      });
    });
  };
  placeWallFrames(westFiles, 'west');
  placeWallFrames(eastFiles, 'east');

  // 4. Center promenade floor exhibits (height & thickness scaled Code Monoliths + Illuminated Pedestals)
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
    const isLargestInRoom = idx === 0 && wingFloor.length > 1;
    const isGiantFile = item.file.lines >= 1000 || item.file.size >= 1024 * 1024;
    const width = isMonolith ? Math.round((0.96 + ratio * 0.32) * 100) / 100 : 1.0;
    const depth = isMonolith ? Math.round((0.5 + ratio * 0.22) * 100) / 100 : 1.0;
    const height = isMonolith ? Math.round((1.55 + ratio * 2.15) * 100) / 100 : 1.38;
    const h = getHeatForPath(heat, repo.fullName, item.file.path);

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
      heatCount: h.count,
      heatColor: h.color,
      isLargestInRoom,
      isGiantFile,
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
    breadcrumbs.push({ label: tr('Vestíbulo'), location: { kind: 'lobby' } });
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
    subtitle: tr('{0} · {1} arch. · {2}', formatDirLinesLabel(agg, metric), formatExactInt(agg.files), formatBytes(agg.size)),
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
    heatActive,
  };
}

/**
 * Computes a spatially coherent spawn pose when entering `room` from `fromLocation`:
 * locates the connecting doorway back to `fromLocation` (or its ancestor corridor when jumping
 * multiple levels up) and spawns the walker emerging right out of that exact doorway facing
 * into the room — never teleporting them to the opposite wall.
 */
export function computePortalExitSpawn(
  room: GalleryRoomPlan,
  fromLocation: GalleryLocation | null | undefined
): { x: number; z: number; yaw: number; pitch: number } {
  const defaultPose = { x: room.spawn.x, z: room.spawn.z, yaw: room.spawn.yaw, pitch: -0.04 };
  if (!fromLocation) return defaultPose;

  let matchingDoor: GalleryDoorPlan | undefined;

  if (fromLocation.kind === 'lobby') {
    matchingDoor = room.doors.find((d) => d.destination.kind === 'lobby');
  } else {
    const fromRepo = fromLocation.repoFullName.toLowerCase();
    const sameDirWingSwitch =
      room.location.kind === 'dir' &&
      room.location.repoFullName.toLowerCase() === fromRepo &&
      room.location.dirPath === fromLocation.dirPath;

    if (sameDirWingSwitch) {
      matchingDoor = room.doors.find(
        (d) =>
          d.destination.kind === 'dir' &&
          d.destination.repoFullName.toLowerCase() === fromRepo &&
          d.destination.dirPath === fromLocation.dirPath &&
          d.destination.wing === fromLocation.wing
      );
    } else {
      // Exact directory match (e.g. exiting subfolder `X` -> parent, or repo root -> Vestíbulo)
      matchingDoor = room.doors.find(
        (d) =>
          d.destination.kind === 'dir' &&
          d.destination.repoFullName.toLowerCase() === fromRepo &&
          d.destination.dirPath === fromLocation.dirPath
      );

      // Ancestor doorway fallback when jumping 2+ levels up via breadcrumb (e.g. `src/engine/gpu` -> `src` emerges from `engine`)
      if (!matchingDoor && fromLocation.dirPath) {
        matchingDoor = room.doors.find(
          (d) =>
            d.role === 'child' &&
            d.destination.kind === 'dir' &&
            d.destination.repoFullName.toLowerCase() === fromRepo &&
            d.destination.dirPath.length > 0 &&
            fromLocation.dirPath.startsWith(`${d.destination.dirPath}/`)
        );
      }
    }
  }

  if (!matchingDoor) return defaultPose;

  const isNorth = matchingDoor.wall === 'north';
  const standX = matchingDoor.x;
  // Step 2.35m into the room (safely past the 1.15m doorway trigger) facing away from the door
  const standZ = isNorth ? matchingDoor.z + 2.35 : matchingDoor.z - 2.35;
  const safe = resolveWalkMovement({ x: 0, z: standZ }, { x: standX, z: standZ }, room);
  return {
    x: safe.x,
    z: safe.z,
    yaw: isNorth ? Math.PI : 0,
    pitch: -0.04,
  };
}

/**
 * Computes a collision-free standing camera pose facing directly toward any exhibit,
 * wall artwork, or doorway in the room (used by Quick-Teleport `T`, Map `M`, and Auto-Walk Tour).
 */
export function computeApproachSpawn(
  room: GalleryRoomPlan,
  targetId: string | null | undefined
): { x: number; z: number; yaw: number; pitch: number } {
  if (!targetId) {
    return { x: room.spawn.x, z: room.spawn.z, yaw: room.spawn.yaw, pitch: -0.04 };
  }

  const lookAt = (sx: number, sz: number, tx: number, tz: number, ty: number) => {
    const safe = resolveWalkMovement({ x: 0, z: sz }, { x: sx, z: sz }, room);
    const dx = tx - safe.x;
    const dz = tz - safe.z;
    // Camera looks along (-sin(yaw), 0, -cos(yaw)) in Three.js YXZ Euler
    const yaw = Math.atan2(-dx, -dz);
    const horiz = Math.max(0.5, Math.hypot(dx, dz));
    const pitch = Math.max(-0.5, Math.min(0.42, Math.atan2(ty - 1.68, horiz)));
    return { x: safe.x, z: safe.z, yaw, pitch };
  };

  const exhibit = room.exhibits.find((e) => e.id === targetId);
  if (exhibit) {
    // Stand in the central promenade angled cleanly toward the exhibit's front screen
    const standX = exhibit.side === 'left' ? Math.max(0, exhibit.x + 2.35) : Math.min(0, exhibit.x - 2.35);
    const standZ = exhibit.z + 1.55;
    return lookAt(standX, standZ, exhibit.x, exhibit.z, exhibit.kind === 'monolith' ? 1.55 : 1.45);
  }

  const frame = room.frames.find((f) => f.id === targetId);
  if (frame) {
    const standX = frame.wall === 'west' ? frame.x + 2.75 : frame.x - 2.75;
    return lookAt(standX, frame.z, frame.x, frame.z, frame.y);
  }

  const door = room.doors.find((d) => d.id === targetId);
  if (door) {
    const standZ = door.wall === 'north' ? door.z + 3.2 : door.z - 3.2;
    return lookAt(door.x, standZ, door.x, door.z, 1.9);
  }

  return { x: room.spawn.x, z: room.spawn.z, yaw: room.spawn.yaw, pitch: -0.04 };
}

/**
 * Finds the exact wing index containing a direct file inside `dirPath` so teleports and tours
 * always land in the exact wing where the exhibit is physically placed.
 */
function resolveFileWingAndTargetId(
  repo: AtlasRepoModel,
  file: AtlasFileEntry,
  metric: AtlasSizeMetric
): { wing: number; targetId: string } {
  const agg = repo.dirs.get(file.dir);
  const cls = classifyGalleryExhibit(file);
  const targetId =
    cls.kind === 'frame'
      ? `frame-${repo.fullName.toLowerCase()}::${file.path}`
      : `exhibit-${repo.fullName.toLowerCase()}::${file.path}`;
  if (!agg) return { wing: 0, targetId };

  const sortedDirect = agg.childFiles
    .map((p) => repo.files.get(p))
    .filter((f): f is AtlasFileEntry => Boolean(f))
    .sort((a, b) => {
      const diff = getFileMetricValue(b, metric, true) - getFileMetricValue(a, metric, true);
      if (diff !== 0) return diff;
      if (b.size !== a.size) return b.size - a.size;
      return a.name.localeCompare(b.name);
    });

  if (cls.kind === 'frame') {
    const framesOnly = sortedDirect.filter((f) => classifyGalleryExhibit(f).kind === 'frame');
    const idx = framesOnly.findIndex((f) => f.path === file.path);
    return { wing: idx >= 0 ? Math.floor(idx / MAX_FRAMES_PER_WING) : 0, targetId };
  }

  const floorOnly = sortedDirect.filter((f) => classifyGalleryExhibit(f).kind !== 'frame');
  const idx = floorOnly.findIndex((f) => f.path === file.path);
  return { wing: idx >= 0 ? Math.floor(idx / MAX_EXHIBITS_PER_WING) : 0, targetId };
}

/**
 * Builds a complete searchable teleport catalog of all visible repos, folders, and files
 * (for the `T` Quick-Teleport palette and `M` expanded Tree Map).
 */
export function buildWalkSearchCatalog(
  visibleRepos: AtlasRepoModel[],
  metric: AtlasSizeMetric,
  heat?: Map<string, HeatReport>
): WalkSearchEntry[] {
  const entries: WalkSearchEntry[] = [];

  for (const repo of visibleRepos) {
    const root = repo.dirs.get('');
    if (root) {
      const h = getHeatForPath(heat, repo.fullName, '');
      entries.push({
        id: `repo:${repo.fullName.toLowerCase()}`,
        kind: 'repo',
        repoFullName: repo.fullName,
        repoName: repo.name,
        path: '',
        name: repo.name,
        subtitle: tr('{0} · {1} · {2} arch.', repo.fullName, formatDirLinesLabel(root, metric), formatExactInt(root.files)),
        accentColor: h.color ?? getDepthPalette(0).color,
        location: { kind: 'dir', repoFullName: repo.fullName, dirPath: '', wing: 0 },
        targetId: null,
        heatCount: h.count,
        sortWeight: getDirMetricValue(root, metric, true) + 1e12,
      });
    }

    for (const dir of repo.dirs.values()) {
      if (dir.path === '') continue;
      const h = getHeatForPath(heat, repo.fullName, dir.path);
      entries.push({
        id: `dir:${repo.fullName.toLowerCase()}::${dir.path}`,
        kind: 'dir',
        repoFullName: repo.fullName,
        repoName: repo.name,
        path: dir.path,
        name: dir.name,
        subtitle: `${repo.name}/${dir.path} · ${buildDoorPreviewSummary(dir) || formatDirLinesLabel(dir, metric)}`,
        accentColor: h.color ?? getDepthPalette(dir.depth).color,
        location: { kind: 'dir', repoFullName: repo.fullName, dirPath: dir.path, wing: 0 },
        targetId: null,
        heatCount: h.count,
        sortWeight: getDirMetricValue(dir, metric, true) + 1e9,
      });
    }

    for (const file of repo.files.values()) {
      const h = getHeatForPath(heat, repo.fullName, file.path);
      const { wing, targetId } = resolveFileWingAndTargetId(repo, file, metric);
      entries.push({
        id: `file:${repo.fullName.toLowerCase()}::${file.path}`,
        kind: 'file',
        repoFullName: repo.fullName,
        repoName: repo.name,
        path: file.path,
        name: file.name,
        subtitle: `${repo.name}/${file.path} · ${translateLabel(file.language)} · ${formatFileLinesLabel(file, metric)}`,
        accentColor: h.color ?? file.languageColor,
        location: { kind: 'dir', repoFullName: repo.fullName, dirPath: file.dir, wing },
        targetId,
        heatCount: h.count,
        sortWeight: getFileMetricValue(file, metric, true),
      });
    }
  }

  entries.sort((a, b) => b.sortWeight - a.sortWeight);
  return entries;
}

/**
 * Selects up to `maxStops` guided Walk Mode tour stops across visible repos:
 * - When `Calor · 30 d` is active: spotlights the hottest modified files.
 * - Otherwise: spotlights the largest exhibits (balancing across folders for architectural variety).
 */
export function buildWalkTourStops(params: {
  visibleRepos: AtlasRepoModel[];
  metric: AtlasSizeMetric;
  heat?: Map<string, HeatReport>;
  maxStops?: number;
}): WalkTourStop[] {
  const { visibleRepos, metric, heat, maxStops = 5 } = params;
  if (visibleRepos.length === 0) return [];

  if (heat && heat.size > 0) {
    const hot: Array<{ score: number; touches: number; color: string; repo: AtlasRepoModel; file: AtlasFileEntry }> = [];
    for (const repo of visibleRepos) {
      for (const file of repo.files.values()) {
        const h = getHeatForPath(heat, repo.fullName, file.path);
        if (h.count <= 0) continue;
        hot.push({
          score: h.count * Math.max(1024, file.size),
          touches: h.count,
          color: h.color ?? '#f97316',
          repo,
          file,
        });
      }
    }
    hot.sort((a, b) => b.score - a.score);
    const stops: WalkTourStop[] = [];
    for (const item of hot.slice(0, maxStops)) {
      const { wing, targetId } = resolveFileWingAndTargetId(item.repo, item.file, metric);
      stops.push({
        id: `walk-tour-heat-${stops.length}`,
        location: { kind: 'dir', repoFullName: item.repo.fullName, dirPath: item.file.dir, wing },
        targetId,
        repoFullName: item.repo.fullName,
        path: item.file.path,
        title: `${item.repo.name}/${item.file.name}`,
        caption: tr('🔥 {0} {1} en 30d · {2} · {3}', item.touches, item.touches === 1 ? 'commit' : 'commits', translateLabel(item.file.language), formatFileLinesLabel(item.file, metric)),
        accentColor: item.color,
        heatCount: item.touches,
      });
    }
    if (stops.length > 0) return stops;
  }

  const candidates: Array<{ score: number; repo: AtlasRepoModel; file: AtlasFileEntry }> = [];
  for (const repo of visibleRepos) {
    for (const file of repo.files.values()) {
      const score = metric === 'files' ? file.size : getFileMetricValue(file, metric, true);
      candidates.push({ score, repo, file });
    }
  }
  candidates.sort((a, b) => b.score - a.score || b.file.size - a.file.size);

  // Pick diverse top files across distinct rooms first so the tour walks through multiple rooms
  const picked: typeof candidates = [];
  const seenDirs = new Set<string>();
  for (const cand of candidates) {
    if (picked.length >= maxStops) break;
    const dirKey = `${cand.repo.fullName.toLowerCase()}::${cand.file.dir}`;
    if (!seenDirs.has(dirKey)) {
      seenDirs.add(dirKey);
      picked.push(cand);
    }
  }
  if (picked.length < maxStops) {
    for (const cand of candidates) {
      if (picked.length >= maxStops) break;
      if (!picked.includes(cand)) picked.push(cand);
    }
  }

  return picked.map((item, idx) => {
    const { wing, targetId } = resolveFileWingAndTargetId(item.repo, item.file, metric);
    return {
      id: `walk-tour-size-${idx}`,
      location: { kind: 'dir', repoFullName: item.repo.fullName, dirPath: item.file.dir, wing },
      targetId,
      repoFullName: item.repo.fullName,
      path: item.file.path,
      title: `${item.repo.name}/${item.file.name}`,
      caption: `${item.file.dir || tr('Raíz')} · ${translateLabel(item.file.language)} · ${formatFileLinesLabel(item.file, metric)} · ${formatBytes(item.file.size)}`,
      accentColor: item.file.languageColor,
      heatCount: 0,
    };
  });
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
