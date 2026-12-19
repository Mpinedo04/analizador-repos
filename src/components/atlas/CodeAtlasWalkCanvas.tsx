import { tr, translateLabel, locale } from '../../i18n';
import {
  ArrowLeft,
  ChevronRight,
  Compass,
  Crosshair,
  DoorOpen,
  Eye,
  FileCode2,
  Flame,
  Image as ImageIcon,
  Layers,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Moon,
  MousePointerClick,
  PanelRightClose,
  PanelRightOpen,
  Search,
  Sparkles,
  Sun,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { type MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import type { AtlasFileEntry, AtlasRepoModel, AtlasSizeMetric } from '../../types/github';
import {
  MAX_PEDESTAL_GLB_BYTES,
  MAX_PEDESTAL_HDR_BYTES,
  fetchAtlasFileCode,
  fetchAtlasFileImage,
  fetchAtlasFileMedia,
} from '../../services/atlasCodeFetcher';
import type { HeatReport } from '../../utils/atlasHistory';
import {
  buildGalleryRoomPlan,
  buildWalkSearchCatalog,
  buildWalkTourStops,
  computeApproachSpawn,
  computePortalExitSpawn,
  resolveWalkMovement,
  type GalleryDoorPlan,
  type GalleryFloorExhibitPlan,
  type GalleryFramePlan,
  type GalleryLocation,
  type GalleryPedestalEmblem,
  type GalleryRoomPlan,
  type WalkSearchEntry,
  type WalkTourStop,
} from '../../utils/atlasGalleryLayout';
import {
  formatBytes,
  formatExactInt,
  isGltfModelPath,
  isHdriPath,
  isPlayableAudioPath,
  isPlayableVideoPath,
  isPreviewableImagePath,
  isSvgPath,
} from '../../utils/codeAtlas';
import { WalkSoundEngine } from '../../utils/walkAudio';
import { usePanelVisible } from '../ModePanel';
import { WalkAutoTourBar, WalkExpandedMapModal, WalkTeleportModal } from './WalkOverlays';
import {
  buildDemoSculptureGroup,
  createDemoHdriEquirectTexture,
  disposeThreeSubtree,
  normalizeGltfToExtent,
} from './walkThreeMedia';

interface CodeAtlasWalkCanvasProps {
  visibleRepos: AtlasRepoModel[];
  reposByFullName: Map<string, AtlasRepoModel>;
  location: GalleryLocation;
  metric: AtlasSizeMetric;
  languageFilter: string | null;
  searchQuery: string;
  heat?: Map<string, HeatReport>;
  heatActive?: boolean;
  heatLoading?: boolean;
  onToggleHeat?: () => void;
  tourTriggerSignal?: number;
  isFullscreen: boolean;
  inspectorOpen: boolean;
  onNavigateLocation: (next: GalleryLocation) => void;
  onSelectFile?: (repoFullName: string, file: AtlasFileEntry) => void;
  onOpenFile: (
    repo: AtlasRepoModel,
    file: AtlasFileEntry,
    options?: { wasFpsLocked?: boolean }
  ) => void;
  resumeFpsRef?: MutableRefObject<(() => void) | null>;
  onToggleInspector: () => void;
  onEnterFpsFullscreen: () => void;
  onToggleFullscreen: () => void;
  onFallbackTo2D: () => void;
}

type WalkTarget =
  | { kind: 'door'; id: string; door: GalleryDoorPlan }
  | { kind: 'frame'; id: string; frame: GalleryFramePlan }
  | { kind: 'exhibit'; id: string; exhibit: GalleryFloorExhibitPlan };

interface InteractiveEntry {
  target: WalkTarget;
  group: THREE.Group;
  highlightMaterials: THREE.MeshStandardMaterial[];
  baseEmissiveIntensity: number;
}

const EYE_HEIGHT = 1.68;
const CROUCH_HEIGHT = 1.06;
const WALK_SPEED = 4.1;
const SPRINT_SPEED = 7.2;
const JUMP_IMPULSE = 4.55;
const GRAVITY = 13.8;
const MAX_PEDESTAL_GLB_PER_WING = 4;
const WALK_THEME_STORAGE_KEY = 'repopulse_walk_theme_v1';

type GalleryLightMode = 'dark' | 'light';

function readStoredLightMode(): GalleryLightMode {
  try {
    return localStorage.getItem(WALK_THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function galleryLocationKey(loc: GalleryLocation): string {
  return loc.kind === 'lobby'
    ? 'lobby'
    : `${loc.repoFullName.toLowerCase()}::${loc.dirPath}::${loc.wing}`;
}

function wrapAngleDiff(diff: number): number {
  let d = diff;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function clipText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 2 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

function createFloorGridTexture(accentHex: string, lightMode: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = lightMode ? '#dbd7ce' : '#0a0a11';
  ctx.fillRect(0, 0, 256, 256);

  // Subtle architectural tile seams
  ctx.strokeStyle = lightMode ? 'rgba(63, 63, 70, 0.14)' : 'rgba(148, 163, 184, 0.08)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, 254, 254);

  ctx.strokeStyle = lightMode ? 'rgba(63, 63, 70, 0.07)' : 'rgba(148, 163, 184, 0.04)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(128, 0);
  ctx.lineTo(128, 256);
  ctx.moveTo(0, 128);
  ctx.lineTo(256, 128);
  ctx.stroke();

  // Tiny architectural intersection node
  ctx.fillStyle = lightMode ? `${accentHex}88` : `${accentHex}55`;
  ctx.fillRect(126, 126, 4, 4);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createPortalInteriorTexture(accentHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 384;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createRadialGradient(128, 192, 18, 128, 192, 220);
  grad.addColorStop(0, `${accentHex}38`);
  grad.addColorStop(0.55, '#0b0b15');
  grad.addColorStop(1, '#050509');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 384);

  // Recessed futuristic corridor depth rings
  ctx.strokeStyle = `${accentHex}44`;
  ctx.lineWidth = 2;
  for (let i = 1; i <= 5; i += 1) {
    const padX = i * 20;
    const padY = i * 28;
    ctx.globalAlpha = Math.max(0.08, 0.55 - i * 0.09);
    ctx.strokeRect(padX, padY, 256 - padX * 2, 384 - padY * 2);
  }
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createDoorSignTexture(door: GalleryDoorPlan, lightMode: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 196;
  const ctx = canvas.getContext('2d')!;

  const accent = door.heatColor ?? door.accentColor;
  ctx.fillStyle = lightMode ? '#18181f' : '#0c0c15';
  ctx.fillRect(0, 0, 512, 196);

  ctx.strokeStyle = accent;
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, 506, 190);

  // Top glow bar
  ctx.fillStyle = accent;
  ctx.fillRect(14, 14, 484, 6);

  // Optional 30-day Heat badge in top-right corner
  if (door.heatCount > 0) {
    ctx.fillStyle = `${accent}33`;
    ctx.fillRect(360, 26, 134, 28);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.strokeRect(360, 26, 134, 28);
    ctx.fillStyle = '#fef3c7';
    ctx.font = '700 16px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`🔥 ${door.heatCount} · 30d`, 427, 41);
  }

  // Main door label
  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 36px "JetBrains Mono", ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(clipText(ctx, door.label, door.heatCount > 0 ? 330 : 464), 256, 66);

  // Subtitle metrics
  ctx.fillStyle = '#d4d4d8';
  ctx.font = '500 20px "Inter", system-ui, sans-serif';
  ctx.fillText(clipText(ctx, door.subtitle, 464), 256, 108);

  // Interior content preview line (e.g. "12 cód · 4 img · 2 3D")
  if (door.previewSummary) {
    ctx.fillStyle = '#93c5fd';
    ctx.font = '600 17px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(clipText(ctx, door.previewSummary, 464), 256, 138);
  }

  // Language composition strip if available
  if (door.languageStrip.length > 0) {
    const stripX = 36;
    const stripW = 440;
    const stripY = 166;
    const stripH = 12;
    const totalPct = door.languageStrip.reduce((s, l) => s + l.percentage, 0) || 100;
    let cursor = stripX;
    for (const lang of door.languageStrip) {
      const segW = Math.max(8, (lang.percentage / totalPct) * stripW);
      ctx.fillStyle = lang.color;
      ctx.fillRect(cursor, stripY, Math.min(segW, stripX + stripW - cursor), stripH);
      cursor += segW;
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRoomBannerTexture(title: string, subtitle: string, accentHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 144;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0b0b13';
  ctx.fillRect(0, 0, 768, 144);

  ctx.strokeStyle = `${accentHex}99`;
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 764, 140);

  ctx.fillStyle = '#f4f4f5';
  ctx.font = '700 42px "JetBrains Mono", ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(clipText(ctx, title, 720), 384, 56);

  ctx.fillStyle = '#a1a1aa';
  ctx.font = '500 22px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(clipText(ctx, subtitle, 720), 384, 106);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createPlacardTexture(
  title: string,
  badge: string,
  detail: string,
  accentHex: string
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0e0e18';
  ctx.fillRect(0, 0, 512, 128);

  ctx.strokeStyle = `${accentHex}88`;
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 508, 124);

  ctx.fillStyle = accentHex;
  ctx.fillRect(14, 16, 8, 96);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 28px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(clipText(ctx, title, 456), 36, 44);

  ctx.fillStyle = accentHex;
  ctx.font = '600 20px "Inter", system-ui, sans-serif';
  const badgeText = `${badge} · `;
  ctx.fillText(badgeText, 36, 88);
  const badgeW = ctx.measureText(badgeText).width;

  ctx.fillStyle = '#a1a1aa';
  ctx.font = '500 20px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(clipText(ctx, detail, 452 - badgeW), 36 + badgeW, 88);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createArtworkPlaceholderTexture(file: AtlasFileEntry): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 352;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 512, 352);
  grad.addColorStop(0, '#0d101c');
  grad.addColorStop(1, '#14192a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 352);

  ctx.strokeStyle = `${file.languageColor}55`;
  ctx.lineWidth = 2;
  ctx.strokeRect(18, 18, 476, 316);

  ctx.fillStyle = file.languageColor;
  ctx.font = '700 26px "JetBrains Mono", ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(translateLabel(file.language).toUpperCase(), 256, 138);

  ctx.fillStyle = '#e4e4e7';
  ctx.font = '600 22px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(clipText(ctx, file.name, 440), 256, 182);

  ctx.fillStyle = '#71717a';
  ctx.font = '500 18px "Inter", system-ui, sans-serif';
  ctx.fillText(tr('Cargando vista previa · {0}', formatBytes(file.size)), 256, 224);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createMonolithScreenTexture(
  file: AtlasFileEntry,
  metricLabel: string,
  codeLines?: string[],
  meta?: {
    isLargestInRoom?: boolean;
    isGiantFile?: boolean;
    heatCount?: number;
    heatColor?: string | null;
  }
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 448;
  canvas.height = 576;
  const ctx = canvas.getContext('2d')!;

  const barColor = meta?.heatColor ?? file.languageColor;

  // Deep terminal surface
  ctx.fillStyle = '#080910';
  ctx.fillRect(0, 0, 448, 576);

  // Subtle scanline / header chrome
  ctx.fillStyle = '#11121e';
  ctx.fillRect(0, 0, 448, 118);

  ctx.fillStyle = barColor;
  ctx.fillRect(0, 0, 448, 8);

  // Optional status badges (Largest in Room, Giant File, 30d Heat)
  let topOffset = 42;
  if (meta?.isLargestInRoom || meta?.isGiantFile || (meta?.heatCount ?? 0) > 0) {
    topOffset = 58;
    let bx = 22;
    ctx.font = '700 13px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const drawChip = (text: string, bg: string, fg: string) => {
      const w = ctx.measureText(text).width + 14;
      ctx.fillStyle = bg;
      ctx.fillRect(bx, 18, w, 21);
      ctx.fillStyle = fg;
      ctx.fillText(text, bx + 7, 29);
      bx += w + 8;
    };
    if (meta?.isLargestInRoom) drawChip(tr('★ MAYOR DE LA SALA'), 'rgba(251,191,36,0.22)', '#fde68a');
    if (meta?.isGiantFile) drawChip(tr('GIGANTE'), 'rgba(244,63,94,0.22)', '#fda4af');
    if ((meta?.heatCount ?? 0) > 0) {
      drawChip(`🔥 ${meta!.heatCount} commits 30d`, 'rgba(249,115,22,0.25)', '#fed7aa');
    }
  }

  // Filename & language metrics
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 25px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(clipText(ctx, file.name, 404), 22, topOffset);

  ctx.fillStyle = file.languageColor;
  ctx.font = '600 17px "Inter", system-ui, sans-serif';
  ctx.fillText(translateLabel(file.language), 22, 95);
  const langW = ctx.measureText(translateLabel(file.language)).width;

  ctx.fillStyle = '#a1a1aa';
  ctx.font = '500 17px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(clipText(ctx, ` · ${metricLabel} · ${formatBytes(file.size)}`, 396 - langW), 22 + langW, 95);

  ctx.strokeStyle = `${barColor}66`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 118);
  ctx.lineTo(448, 118);
  ctx.stroke();

  // Live syntax-colored code preview lines (or abstract terminal lines while fetching)
  ctx.font = '500 16px "JetBrains Mono", ui-monospace, monospace';
  const linesToDraw =
    codeLines && codeLines.length > 0
      ? codeLines.slice(0, 15)
      : [
          `// ${file.path}`,
          `// ${translateLabel(file.language)} · ${metricLabel}`,
          '',
          tr('Cargando vista previa de código…'),
          '',
          tr('Pulsa Clic o [E] para abrir'),
          tr('el visor completo en página.'),
        ];

  linesToDraw.forEach((raw, idx) => {
    const y = 144 + idx * 25;
    if (y > 532) return;
    ctx.fillStyle = '#3f3f46';
    ctx.fillText(String(idx + 1).padStart(2, ' '), 16, y);

    const trimmed = raw.trim();
    if (
      trimmed.startsWith('//') ||
      trimmed.startsWith('#') ||
      trimmed.startsWith('/*') ||
      trimmed.startsWith('--') ||
      trimmed.startsWith('/-')
    ) {
      ctx.fillStyle = '#71717a';
    } else if (
      /^(import|export|from|const|let|fn|pub|def|class|struct|structure|interface|return|theorem|lemma|inductive|abbrev|instance|namespace|open)\b/.test(
        trimmed
      )
    ) {
      ctx.fillStyle = '#c4b5fd';
    } else {
      ctx.fillStyle = '#e4e4e7';
    }
    ctx.fillText(clipText(ctx, raw.replace(/\t/g, '  '), 380), 50, y);
  });

  // Bottom prompt ribbon
  ctx.fillStyle = `${barColor}24`;
  ctx.fillRect(0, 536, 448, 40);
  ctx.fillStyle = '#e4e4e7';
  ctx.textAlign = 'center';
  ctx.font = '600 16px "Inter", system-ui, sans-serif';
  ctx.fillText(tr('Clic o [E] → Abrir visor completo'), 224, 557);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildEmblemMesh(emblem: GalleryPedestalEmblem, colorHex: string): THREE.Group {
  const grp = new THREE.Group();
  const color = new THREE.Color(colorHex);

  if (emblem === '3d') {
    const core = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.28, 0),
      new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.35,
        roughness: 0.25,
        metalness: 0.5,
      })
    );
    const cage = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(0.36, 0)),
      new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.65 })
    );
    grp.add(core, cage);
    return grp;
  }

  if (emblem === 'hdri') {
    const orb = new THREE.Mesh(
      new THREE.SphereGeometry(0.27, 24, 18),
      new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.55,
        roughness: 0.12,
        metalness: 0.85,
      })
    );
    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(0.38, 0.025, 10, 36),
      new THREE.MeshStandardMaterial({
        color: '#fde68a',
        emissive: color,
        emissiveIntensity: 0.7,
        roughness: 0.2,
      })
    );
    halo.rotation.x = Math.PI * 0.38;
    grp.add(orb, halo);
    return grp;
  }

  if (emblem === 'engine') {
    const oct = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.29, 0),
      new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.42,
        roughness: 0.22,
        metalness: 0.6,
      })
    );
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.39, 0.02, 8, 32),
      new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.65,
      })
    );
    ring.rotation.y = Math.PI * 0.25;
    ring.rotation.x = Math.PI * 0.32;
    grp.add(oct, ring);
    return grp;
  }

  if (emblem === 'doc') {
    for (let i = 0; i < 3; i += 1) {
      const sheet = new THREE.Mesh(
        new THREE.BoxGeometry(0.38, 0.48, 0.03),
        new THREE.MeshStandardMaterial({
          color: i === 0 ? color : '#27273a',
          emissive: color,
          emissiveIntensity: i === 0 ? 0.32 : 0.1,
          roughness: 0.4,
        })
      );
      sheet.position.set((i - 1) * 0.06, (1 - i) * 0.03, -i * 0.06);
      sheet.rotation.y = (i - 1) * 0.14;
      grp.add(sheet);
    }
    return grp;
  }

  if (emblem === 'media') {
    const knot = new THREE.Mesh(
      new THREE.TorusKnotGeometry(0.22, 0.065, 48, 8),
      new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.45,
        roughness: 0.25,
        metalness: 0.45,
      })
    );
    grp.add(knot);
    return grp;
  }

  const cube = new THREE.Mesh(
    new THREE.BoxGeometry(0.38, 0.38, 0.38),
    new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: 0.3,
      roughness: 0.3,
      metalness: 0.5,
    })
  );
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(0.4, 0.4, 0.4)),
    new THREE.LineBasicMaterial({ color: '#e4e4e7', transparent: true, opacity: 0.55 })
  );
  grp.add(cube, edges);
  return grp;
}

export default function CodeAtlasWalkCanvas({
  visibleRepos,
  reposByFullName,
  location,
  metric,
  languageFilter,
  searchQuery,
  heat,
  heatActive = false,
  heatLoading = false,
  onToggleHeat,
  tourTriggerSignal = 0,
  isFullscreen,
  inspectorOpen,
  onNavigateLocation,
  onSelectFile,
  onOpenFile,
  resumeFpsRef,
  onToggleInspector,
  onEnterFpsFullscreen,
  onToggleFullscreen,
  onFallbackTo2D,
}: CodeAtlasWalkCanvasProps) {
  const panelVisible = usePanelVisible();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const roomGroupRef = useRef<THREE.Group | null>(null);
  const minimapPlayerRef = useRef<SVGGElement | null>(null);
  const soundRef = useRef<WalkSoundEngine | null>(null);
  if (!soundRef.current) {
    soundRef.current = new WalkSoundEngine();
  }

  const [webglError, setWebglError] = useState<string | null>(null);
  const [pointerLocked, setPointerLocked] = useState(false);
  const [pendingFpsResume, setPendingFpsResume] = useState(false);
  const pendingFpsResumeRef = useRef(false);
  const [aimedTarget, setAimedTarget] = useState<WalkTarget | null>(null);
  const [fading, setFading] = useState(false);
  const [lightMode, setLightMode] = useState<GalleryLightMode>(() => readStoredLightMode());
  const [soundMuted, setSoundMuted] = useState(() => soundRef.current?.isMuted() ?? true);
  const [aerialMode, setAerialMode] = useState(false);
  const aerialModeRef = useRef(false);
  aerialModeRef.current = aerialMode;

  const [teleportOpen, setTeleportOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const overlaysOpenRef = useRef(false);
  overlaysOpenRef.current = teleportOpen || mapOpen;

  // Guided Auto-Walk Tour state
  const [tourStops, setTourStops] = useState<WalkTourStop[]>([]);
  const [tourIndex, setTourIndex] = useState(-1);
  const [tourPlaying, setTourPlaying] = useState(false);
  const tourPlayingRef = useRef(false);
  tourPlayingRef.current = tourPlaying;

  const pendingFocusTargetIdRef = useRef<string | null>(null);
  const previousLocationRef = useRef<GalleryLocation | null>(null);
  const lastLocationKeyRef = useRef<string | null>(null);
  const glideTargetRef = useRef<{ x: number; z: number; yaw: number; pitch: number } | null>(null);
  const pulsingHeatRef = useRef<Array<{ material: THREE.MeshStandardMaterial; base: number; phase: number }>>([]);

  const roomPlan: GalleryRoomPlan = useMemo(
    () =>
      buildGalleryRoomPlan({
        visibleRepos,
        location,
        metric,
        languageFilter,
        searchQuery,
        heat,
      }),
    [locale, visibleRepos, location, metric, languageFilter, searchQuery, heat]
  );

  const searchCatalog = useMemo(
    () => (teleportOpen ? buildWalkSearchCatalog(visibleRepos, metric, heat) : []),
    [locale, teleportOpen, visibleRepos, metric, heat]
  );

  const roomPlanRef = useRef(roomPlan);
  roomPlanRef.current = roomPlan;

  const propsRef = useRef({
    reposByFullName,
    onNavigateLocation,
    onSelectFile,
    onOpenFile,
    onToggleInspector,
    onEnterFpsFullscreen,
  });
  propsRef.current = {
    reposByFullName,
    onNavigateLocation,
    onSelectFile,
    onOpenFile,
    onToggleInspector,
    onEnterFpsFullscreen,
  };

  useEffect(() => {
    const engine = soundRef.current;
    return () => {
      engine?.dispose();
    };
  }, []);

  const toggleLightMode = useCallback(() => {
    setLightMode((prev) => {
      const next: GalleryLightMode = prev === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem(WALK_THEME_STORAGE_KEY, next);
      } catch {
        // Ignore storage failures
      }
      return next;
    });
  }, []);

  const toggleSound = useCallback(() => {
    const engine = soundRef.current;
    if (!engine) return;
    const nextMuted = !engine.isMuted();
    engine.setMuted(nextMuted);
    setSoundMuted(nextMuted);
    if (!nextMuted) {
      engine.playModalCue(true);
    }
  }, []);

  const stopAutoTour = useCallback(() => {
    setTourPlaying(false);
    setTourIndex(-1);
    setTourStops([]);
    glideTargetRef.current = null;
  }, []);

  const clearPendingFpsResume = useCallback(() => {
    pendingFpsResumeRef.current = false;
    setPendingFpsResume(false);
  }, []);

  const attemptPointerLock = useCallback((markPendingOnFail: boolean) => {
    const el = rendererRef.current?.domElement;
    if (!el || !panelVisibleRef.current) return;
    if (document.pointerLockElement === el) {
      pendingFpsResumeRef.current = false;
      setPendingFpsResume(false);
      return;
    }
    const markPending = () => {
      if (!markPendingOnFail) return;
      pendingFpsResumeRef.current = true;
      setPendingFpsResume(true);
    };
    try {
      const res = el.requestPointerLock?.() as unknown as Promise<void> | undefined;
      if (res && typeof res.then === 'function') {
        void res
          .then(() => {
            pendingFpsResumeRef.current = false;
            setPendingFpsResume(false);
          })
          .catch(() => {
            markPending();
          });
      } else if (markPendingOnFail) {
        window.setTimeout(() => {
          if (document.pointerLockElement !== el && !document.querySelector('dialog[open]')) {
            markPending();
          }
        }, 90);
      }
    } catch {
      markPending();
    }
  }, []);

  useEffect(() => {
    if (!resumeFpsRef) return;
    resumeFpsRef.current = () => {
      soundRef.current?.playModalCue(false);
      attemptPointerLock(true);
    };
    return () => {
      resumeFpsRef.current = null;
    };
  }, [resumeFpsRef, attemptPointerLock]);

  useEffect(() => {
    if (!isFullscreen) {
      clearPendingFpsResume();
      if (document.pointerLockElement && document.pointerLockElement === rendererRef.current?.domElement) {
        document.exitPointerLock?.();
      }
    }
  }, [isFullscreen, clearPendingFpsResume]);

  // Player kinematic state (mutated inside rAF at 60 fps, zero React churn)
  const playerRef = useRef({
    x: 0,
    z: 4,
    yaw: 0,
    pitch: -0.04,
    eyeY: EYE_HEIGHT,
    jumpY: 0,
    jumpVy: 0,
    bobPhase: 0,
    lastStrideIdx: 0,
    aerialSavedPitch: -0.04,
    spawnAtMs: 0,
  });
  const keysRef = useRef<Set<string>>(new Set());
  const dragLookRef = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
  }>({ active: false, moved: false, startX: 0, startY: 0, lastX: 0, lastY: 0 });
  const pointerNdcRef = useRef<{ x: number; y: number; inside: boolean }>({
    x: 0,
    y: 0,
    inside: false,
  });

  const interactiveMapRef = useRef<Map<string, InteractiveEntry>>(new Map());
  const animatedEmblemsRef = useRef<Array<{ mesh: THREE.Object3D; baseY: number; phase: number }>>([]);
  const aimedIdRef = useRef<string | null>(null);
  const transitioningRef = useRef(false);
  const panelVisibleRef = useRef(panelVisible);
  panelVisibleRef.current = panelVisible;

  const triggerRoomTransition = useCallback(
    (destination: GalleryLocation, focusTargetId?: string | null) => {
      if (transitioningRef.current) return;
      const sameRoom = galleryLocationKey(destination) === galleryLocationKey(roomPlanRef.current.location);
      if (sameRoom) {
        if (focusTargetId) {
          glideTargetRef.current = computeApproachSpawn(roomPlanRef.current, focusTargetId);
        }
        return;
      }
      pendingFocusTargetIdRef.current = focusTargetId ?? null;
      glideTargetRef.current = null;
      setAerialMode(false);
      soundRef.current?.playPortalWhoosh();
      transitioningRef.current = true;
      setFading(true);
      window.setTimeout(() => {
        propsRef.current.onNavigateLocation(destination);
        window.setTimeout(() => {
          setFading(false);
          transitioningRef.current = false;
        }, 110);
      }, 130);
    },
    []
  );

  const toggleAerialMode = useCallback(() => {
    setAerialMode((prev) => {
      const next = !prev;
      const p = playerRef.current;
      if (next) {
        p.aerialSavedPitch = p.pitch;
      } else {
        p.pitch = Math.max(-0.5, Math.min(0.4, p.aerialSavedPitch));
      }
      soundRef.current?.playLiftCue(next);
      return next;
    });
  }, []);

  const openTeleportOverlay = useCallback(() => {
    clearPendingFpsResume();
    setMapOpen(false);
    if (document.pointerLockElement) document.exitPointerLock?.();
    setTeleportOpen(true);
  }, [clearPendingFpsResume]);

  const toggleMapOverlay = useCallback(() => {
    clearPendingFpsResume();
    setTeleportOpen(false);
    if (document.pointerLockElement) document.exitPointerLock?.();
    setMapOpen((v) => !v);
  }, [clearPendingFpsResume]);

  const applyWalkTourStop = useCallback(
    (stop: WalkTourStop) => {
      const sameRoom = galleryLocationKey(stop.location) === galleryLocationKey(roomPlanRef.current.location);
      if (sameRoom) {
        glideTargetRef.current = computeApproachSpawn(roomPlanRef.current, stop.targetId);
      } else {
        triggerRoomTransition(stop.location, stop.targetId);
      }
    },
    [triggerRoomTransition]
  );

  const startAutoTour = useCallback(() => {
    const stops = buildWalkTourStops({ visibleRepos, metric, heat, maxStops: 5 });
    if (stops.length === 0) return;
    setAerialMode(false);
    setTeleportOpen(false);
    setMapOpen(false);
    setTourStops(stops);
    setTourIndex(0);
    setTourPlaying(true);
    applyWalkTourStop(stops[0]);
  }, [visibleRepos, metric, heat, applyWalkTourStop]);

  const stepAutoTour = useCallback(
    (delta: number) => {
      if (tourStops.length === 0) return;
      const nextIdx = (tourIndex + delta + tourStops.length) % tourStops.length;
      setTourIndex(nextIdx);
      applyWalkTourStop(tourStops[nextIdx]);
    },
    [tourStops, tourIndex, applyWalkTourStop]
  );

  // Sync top-bar Tour button click from CodeAtlasView when in Walk Mode
  const lastTourTriggerRef = useRef(tourTriggerSignal);
  useEffect(() => {
    if (tourTriggerSignal === lastTourTriggerRef.current) return;
    lastTourTriggerRef.current = tourTriggerSignal;
    if (tourIndex >= 0) {
      stopAutoTour();
    } else {
      startAutoTour();
    }
  }, [tourTriggerSignal, tourIndex, stopAutoTour, startAutoTour]);

  // Auto-advance guided tour stops smoothly
  useEffect(() => {
    if (!tourPlaying || tourStops.length === 0 || tourIndex < 0) return;
    const timer = window.setTimeout(() => {
      if (tourIndex + 1 >= tourStops.length) {
        setTourPlaying(false);
      } else {
        const nextIdx = tourIndex + 1;
        setTourIndex(nextIdx);
        applyWalkTourStop(tourStops[nextIdx]);
      }
    }, 3800);
    return () => window.clearTimeout(timer);
  }, [tourPlaying, tourStops, tourIndex, applyWalkTourStop]);

  const activateTarget = useCallback(
    (target: WalkTarget) => {
      if (target.kind === 'door') {
        stopAutoTour();
        triggerRoomTransition(target.door.destination);
        return;
      }
      const repoFullName =
        target.kind === 'frame' ? target.frame.repoFullName : target.exhibit.repoFullName;
      const file = target.kind === 'frame' ? target.frame.file : target.exhibit.file;
      const repo = propsRef.current.reposByFullName.get(repoFullName.toLowerCase());
      if (!repo) return;
      keysRef.current.clear();
      const wasFpsLocked = document.pointerLockElement === rendererRef.current?.domElement;
      if (wasFpsLocked) {
        document.exitPointerLock?.();
      }
      soundRef.current?.playModalCue(true);
      propsRef.current.onSelectFile?.(repo.fullName, file);
      propsRef.current.onOpenFile(repo, file, { wasFpsLocked });
    },
    [triggerRoomTransition, stopAutoTour]
  );

  // Initialize Three.js WebGLRenderer, Scene, Camera & Event Listeners once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError(tr('Tu navegador no pudo iniciar WebGL para el modo Recorrer 3D.'));
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth || 800, container.clientHeight || 540);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.outline = 'none';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#07070d');
    scene.fog = new THREE.FogExp2('#07070d', 0.018);

    const camera = new THREE.PerspectiveCamera(
      62,
      (container.clientWidth || 800) / Math.max(1, container.clientHeight || 540),
      0.1,
      90
    );
    camera.rotation.order = 'YXZ';

    const roomGroup = new THREE.Group();
    scene.add(roomGroup);

    rendererRef.current = renderer;
    sceneRef.current = scene;
    cameraRef.current = camera;
    roomGroupRef.current = roomGroup;

    const raycaster = new THREE.Raycaster();
    raycaster.far = 18;
    const ndcVec = new THREE.Vector2();
    const forwardVec = new THREE.Vector3();
    const rightVec = new THREE.Vector3();
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const findInteractiveEntry = (obj: THREE.Object3D | null): InteractiveEntry | null => {
      let cur: THREE.Object3D | null = obj;
      while (cur) {
        const id = cur.userData?.walkTargetId as string | undefined;
        if (id) {
          return interactiveMapRef.current.get(id) ?? null;
        }
        cur = cur.parent;
      }
      return null;
    };

    const pickTargetAt = (nx: number, ny: number): InteractiveEntry | null => {
      const grp = roomGroupRef.current;
      if (!grp) return null;
      ndcVec.set(nx, ny);
      raycaster.setFromCamera(ndcVec, camera);
      const hits = raycaster.intersectObjects(grp.children, true);
      for (const hit of hits) {
        const entry = findInteractiveEntry(hit.object);
        if (entry) return entry;
        // Stop raycast through opaque walls/floor
        if (hit.object.userData?.blocksRaycast) break;
      }
      return null;
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      if (document.pointerLockElement === renderer.domElement) {
        const hit = pickTargetAt(0, 0);
        if (hit) activateTarget(hit.target);
        return;
      }
      if (pendingFpsResumeRef.current) {
        attemptPointerLock(false);
        return;
      }
      dragLookRef.current = {
        active: true,
        moved: false,
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
      };
      try {
        renderer.domElement.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (document.pointerLockElement === renderer.domElement) {
        const p = playerRef.current;
        p.yaw -= e.movementX * 0.0022;
        p.pitch = Math.max(-1.18, Math.min(1.18, p.pitch - e.movementY * 0.0022));
        return;
      }

      const bounds = renderer.domElement.getBoundingClientRect();
      if (bounds.width > 0 && bounds.height > 0) {
        pointerNdcRef.current.x = ((e.clientX - bounds.left) / bounds.width) * 2 - 1;
        pointerNdcRef.current.y = -((e.clientY - bounds.top) / bounds.height) * 2 + 1;
        pointerNdcRef.current.inside = true;
      }

      if (dragLookRef.current.active) {
        const dx = e.clientX - dragLookRef.current.lastX;
        const dy = e.clientY - dragLookRef.current.lastY;
        if (Math.hypot(e.clientX - dragLookRef.current.startX, e.clientY - dragLookRef.current.startY) > 5) {
          dragLookRef.current.moved = true;
          glideTargetRef.current = null;
          if (tourPlayingRef.current) stopAutoTour();
        }
        dragLookRef.current.lastX = e.clientX;
        dragLookRef.current.lastY = e.clientY;
        const p = playerRef.current;
        p.yaw -= dx * 0.0042;
        p.pitch = Math.max(-1.22, Math.min(1.18, p.pitch - dy * 0.0038));
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!dragLookRef.current.active) return;
      const wasMoved = dragLookRef.current.moved;
      dragLookRef.current.active = false;
      try {
        renderer.domElement.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      if (!wasMoved) {
        const bounds = renderer.domElement.getBoundingClientRect();
        const nx = ((e.clientX - bounds.left) / bounds.width) * 2 - 1;
        const ny = -((e.clientY - bounds.top) / bounds.height) * 2 + 1;
        const hit = pickTargetAt(nx, ny);
        if (hit) activateTarget(hit.target);
      }
    };

    const onPointerLeave = () => {
      pointerNdcRef.current.inside = false;
    };

    const isInputFocused = () => {
      const el = document.activeElement;
      if (!el) return false;
      if (document.querySelector('dialog[open]')) return true;
      const tag = el.tagName.toLowerCase();
      return tag === 'input' || tag === 'textarea' || tag === 'select' || (el as HTMLElement).isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (!panelVisibleRef.current || isInputFocused()) return;
      const code = e.code;

      if (overlaysOpenRef.current) {
        if (code === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setTeleportOpen(false);
          setMapOpen(false);
        }
        return;
      }

      if (
        code === 'KeyW' ||
        code === 'KeyA' ||
        code === 'KeyS' ||
        code === 'KeyD' ||
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'ArrowLeft' ||
        code === 'ArrowRight' ||
        code === 'ShiftLeft' ||
        code === 'ShiftRight' ||
        code === 'KeyC'
      ) {
        keysRef.current.add(code);
        if (code !== 'ShiftLeft' && code !== 'ShiftRight' && code !== 'KeyC') {
          glideTargetRef.current = null;
          if (tourPlayingRef.current) stopAutoTour();
        }
        if (code.startsWith('Arrow')) e.preventDefault();
        return;
      }

      if (code === 'Space' && !e.repeat) {
        const p = playerRef.current;
        if (!aerialModeRef.current && p.jumpY <= 0.01) {
          e.preventDefault();
          p.jumpVy = JUMP_IMPULSE;
          soundRef.current?.playLiftCue(true);
        }
        return;
      }

      if (code === 'Tab' && !e.repeat) {
        e.preventDefault();
        glideTargetRef.current = null;
        toggleAerialMode();
        return;
      }

      if (code === 'KeyT' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        openTeleportOverlay();
        return;
      }

      if (code === 'KeyM' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        toggleMapOverlay();
        return;
      }

      if (code === 'KeyL' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        toggleLightMode();
        return;
      }

      if ((code === 'KeyE' || code === 'Enter') && !e.repeat) {
        const activeId = aimedIdRef.current;
        if (activeId) {
          const entry = interactiveMapRef.current.get(activeId);
          if (entry) {
            e.preventDefault();
            activateTarget(entry.target);
          }
        }
        return;
      }

      if (code === 'KeyI' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        clearPendingFpsResume();
        if (document.pointerLockElement) {
          document.exitPointerLock?.();
        }
        propsRef.current.onToggleInspector();
        return;
      }

      if (code === 'KeyB' || code === 'Backspace') {
        const parentDoor = roomPlanRef.current.doors.find(
          (d) => d.role === 'parent' || d.role === 'lobby'
        );
        if (parentDoor) {
          e.preventDefault();
          stopAutoTour();
          triggerRoomTransition(parentDoor.destination);
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
    };

    const onBlur = () => {
      keysRef.current.clear();
      dragLookRef.current.active = false;
    };

    const onPointerLockChange = () => {
      const locked = document.pointerLockElement === renderer.domElement;
      setPointerLocked(locked);
      if (locked) {
        pendingFpsResumeRef.current = false;
        setPendingFpsResume(false);
      }
    };

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError(tr('Se perdió el contexto WebGL.'));
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    document.addEventListener('pointerlockchange', onPointerLockChange);
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    const resizeObserver = new ResizeObserver(() => {
      const w = container.clientWidth || 800;
      const h = container.clientHeight || 540;
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    let rafId = 0;
    let lastTs = performance.now();

    const animate = (ts: number) => {
      rafId = requestAnimationFrame(animate);
      if (!panelVisibleRef.current) {
        lastTs = ts;
        return;
      }

      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;
      const p = playerRef.current;
      const plan = roomPlanRef.current;

      // 1A. Smooth automatic glide (Auto-Walk Tour or in-room Map approach)
      const glide = glideTargetRef.current;
      let moving = false;
      if (glide && !transitioningRef.current) {
        const k = 1 - Math.exp(-dt * 4.8);
        p.x += (glide.x - p.x) * k;
        p.z += (glide.z - p.z) * k;
        p.yaw += wrapAngleDiff(glide.yaw - p.yaw) * k;
        p.pitch += (glide.pitch - p.pitch) * k;
        const dist = Math.hypot(glide.x - p.x, glide.z - p.z);
        const aDiff = Math.abs(wrapAngleDiff(glide.yaw - p.yaw)) + Math.abs(glide.pitch - p.pitch);
        if (dist > 0.14) {
          moving = true;
          p.bobPhase += dt * 7.5;
        }
        if (dist < 0.04 && aDiff < 0.025) {
          p.x = glide.x;
          p.z = glide.z;
          p.yaw = glide.yaw;
          p.pitch = glide.pitch;
          glideTargetRef.current = null;
        }
      }

      // 1B. Manual Walk / Sprint / Crouch / Jump / Aerial movement
      const keys = keysRef.current;
      let moveF = 0;
      let moveR = 0;
      if (!overlaysOpenRef.current) {
        if (keys.has('KeyW') || keys.has('ArrowUp')) moveF += 1;
        if (keys.has('KeyS') || keys.has('ArrowDown')) moveF -= 1;
        if (keys.has('KeyD') || keys.has('ArrowRight')) moveR += 1;
        if (keys.has('KeyA') || keys.has('ArrowLeft')) moveR -= 1;
      }

      const manualMoving = moveF !== 0 || moveR !== 0;
      if (manualMoving && !transitioningRef.current) {
        moving = true;
        const len = Math.hypot(moveF, moveR);
        moveF /= len;
        moveR /= len;
        const crouching = keys.has('KeyC') && !aerialModeRef.current;
        const sprinting = !crouching && (keys.has('ShiftLeft') || keys.has('ShiftRight'));
        const speed = crouching ? WALK_SPEED * 0.58 : sprinting ? SPRINT_SPEED : WALK_SPEED;

        // Forward vector in XZ plane for YXZ Euler yaw (yaw=0 looks along -Z)
        forwardVec.set(-Math.sin(p.yaw), 0, -Math.cos(p.yaw));
        rightVec.set(Math.cos(p.yaw), 0, -Math.sin(p.yaw));

        const targetX = p.x + (forwardVec.x * moveF + rightVec.x * moveR) * speed * dt;
        const targetZ = p.z + (forwardVec.z * moveF + rightVec.z * moveR) * speed * dt;
        const resolved = resolveWalkMovement({ x: p.x, z: p.z }, { x: targetX, z: targetZ }, plan);
        p.x = resolved.x;
        p.z = resolved.z;
        p.bobPhase += dt * (sprinting ? 11.5 : crouching ? 5.6 : 8.2);

        // Stride-synced subtle footsteps when grounded
        if (!aerialModeRef.current && p.jumpY <= 0.02) {
          const strideIdx = Math.floor(p.bobPhase / Math.PI);
          if (strideIdx !== p.lastStrideIdx) {
            p.lastStrideIdx = strideIdx;
            soundRef.current?.playFootstep(sprinting);
          }
        }

        // Automatic walk-through doorway trigger (disabled in aerial overview)
        if (!aerialModeRef.current && ts - p.spawnAtMs > 850) {
          for (const door of plan.doors) {
            const dx = p.x - door.x;
            const dz = p.z - door.z;
            if (Math.abs(dx) < door.width * 0.44 && Math.abs(dz) < 1.15) {
              triggerRoomTransition(door.destination);
              break;
            }
          }
        }
      }

      // Vertical physics: jump gravity + smooth crouch + Tab aerial overview
      if (p.jumpY > 0 || p.jumpVy > 0) {
        p.jumpY += p.jumpVy * dt;
        p.jumpVy -= GRAVITY * dt;
        if (p.jumpY <= 0) {
          p.jumpY = 0;
          p.jumpVy = 0;
        }
      }

      const targetEyeY = aerialModeRef.current
        ? Math.max(EYE_HEIGHT + 1.4, plan.roomHeight - 0.58)
        : keys.has('KeyC')
          ? CROUCH_HEIGHT
          : EYE_HEIGHT;
      p.eyeY += (targetEyeY - p.eyeY) * (1 - Math.exp(-dt * 9.5));

      if (aerialModeRef.current && !dragLookRef.current.active && document.pointerLockElement !== renderer.domElement) {
        p.pitch += (-1.12 - p.pitch) * (1 - Math.exp(-dt * 7.5));
      }

      const bobOffset = !reducedMotion && moving && !aerialModeRef.current && p.jumpY <= 0.01
        ? Math.sin(p.bobPhase) * 0.032
        : 0;
      camera.position.set(p.x, p.eyeY + p.jumpY + bobOffset, p.z);
      camera.rotation.y = p.yaw;
      camera.rotation.x = p.pitch;

      // 2. Gentle levitation & rotation for pedestal emblems + 30-day Heat thermal pulsing
      const tSec = ts * 0.001;
      for (const item of animatedEmblemsRef.current) {
        if (!reducedMotion) {
          item.mesh.rotation.y = tSec * 0.85 + item.phase;
          item.mesh.position.y = item.baseY + Math.sin(tSec * 2.0 + item.phase) * 0.055;
        }
      }
      if (!reducedMotion) {
        for (const h of pulsingHeatRef.current) {
          h.material.emissiveIntensity = h.base + Math.sin(tSec * 3.1 + h.phase) * 0.28;
        }
      }

      // 3. Interactive raycast highlight (center reticle in Pointer Lock, cursor otherwise)
      const isLocked = document.pointerLockElement === renderer.domElement;
      const hitEntry = overlaysOpenRef.current
        ? null
        : isLocked
          ? pickTargetAt(0, 0)
          : pointerNdcRef.current.inside && !dragLookRef.current.active
            ? pickTargetAt(pointerNdcRef.current.x, pointerNdcRef.current.y)
            : null;

      const nextAimId = hitEntry?.target.id ?? null;
      if (nextAimId !== aimedIdRef.current) {
        if (aimedIdRef.current) {
          const prev = interactiveMapRef.current.get(aimedIdRef.current);
          if (prev) {
            for (const m of prev.highlightMaterials) m.emissiveIntensity = prev.baseEmissiveIntensity;
          }
        }
        aimedIdRef.current = nextAimId;
        if (hitEntry) {
          for (const m of hitEntry.highlightMaterials) {
            m.emissiveIntensity = Math.max(0.95, hitEntry.baseEmissiveIntensity * 2.1);
          }
          soundRef.current?.playHoverTick();
        }
        setAimedTarget(hitEntry?.target ?? null);
        renderer.domElement.style.cursor = hitEntry
          ? 'pointer'
          : dragLookRef.current.active
            ? 'grabbing'
            : 'grab';
      }

      // 4. Live overhead minimap player arrow update (zero React state churn!)
      const playerSvg = minimapPlayerRef.current;
      if (playerSvg) {
        const mx = 70 + (p.x / Math.max(1, plan.roomWidth)) * 108;
        const my = 70 + (p.z / Math.max(1, plan.roomDepth)) * 108;
        const deg = (-p.yaw * 180) / Math.PI;
        playerSvg.setAttribute('transform', `translate(${mx.toFixed(1)}, ${my.toFixed(1)}) rotate(${deg.toFixed(1)})`);
      }

      renderer.render(scene, camera);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      if (document.pointerLockElement === renderer.domElement) {
        document.exitPointerLock?.();
      }
      if (roomGroupRef.current) {
        disposeThreeSubtree(roomGroupRef.current);
      }
      renderer.dispose();
      if (renderer.domElement.parentNode) {
        renderer.domElement.parentNode.removeChild(renderer.domElement);
      }
      rendererRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      roomGroupRef.current = null;
    };
  }, [
    activateTarget,
    triggerRoomTransition,
    attemptPointerLock,
    clearPendingFpsResume,
    toggleAerialMode,
    openTeleportOverlay,
    toggleMapOverlay,
    toggleLightMode,
    stopAutoTour,
  ]);

  // Rebuild 3D architectural room whenever roomPlan or lightMode changes (disposing previous room cleanly!)
  useEffect(() => {
    const roomGroup = roomGroupRef.current;
    const scene = sceneRef.current;
    if (!roomGroup || !scene) return;

    const controller = new AbortController();
    const extraTextures: THREE.Texture[] = [];
    const isLight = lightMode === 'light';

    // Update scene backdrop & fog to match Day/Night museum lighting
    scene.background = new THREE.Color(isLight ? '#e4e0d8' : '#07070d');
    scene.fog = new THREE.FogExp2(isLight ? '#e4e0d8' : '#07070d', isLight ? 0.008 : 0.018);

    // Dispose old room GPU assets completely
    disposeThreeSubtree(roomGroup);
    roomGroup.clear();
    interactiveMapRef.current.clear();
    animatedEmblemsRef.current = [];
    pulsingHeatRef.current = [];
    aimedIdRef.current = null;
    setAimedTarget(null);

    // Preserve standing pose if rebuilding the SAME room (e.g. toggling Light/Dark or Calor 30d)
    const nextLocKey = galleryLocationKey(roomPlan.location);
    const sameRoom = lastLocationKeyRef.current === nextLocKey;
    const prevLocation = sameRoom ? null : previousLocationRef.current;
    lastLocationKeyRef.current = nextLocKey;
    previousLocationRef.current = roomPlan.location;
    const pendingFocus = pendingFocusTargetIdRef.current;
    pendingFocusTargetIdRef.current = null;

    if (!sameRoom || pendingFocus) {
      const pose = pendingFocus
        ? computeApproachSpawn(roomPlan, pendingFocus)
        : computePortalExitSpawn(roomPlan, prevLocation);
      playerRef.current = {
        x: pose.x,
        z: pose.z,
        yaw: pose.yaw,
        pitch: pose.pitch,
        eyeY: EYE_HEIGHT,
        jumpY: 0,
        jumpVy: 0,
        bobPhase: 0,
        lastStrideIdx: 0,
        aerialSavedPitch: pose.pitch,
        spawnAtMs: performance.now(),
      };
    }

    const { roomWidth: W, roomDepth: D, roomHeight: H, accentColor } = roomPlan;
    const halfW = W / 2;
    const halfD = D / 2;
    const accent = new THREE.Color(accentColor);

    // ---- Lighting ----
    const hemi = isLight
      ? new THREE.HemisphereLight('#ffffff', '#d6d3cb', 1.65)
      : new THREE.HemisphereLight('#dbeafe', '#13131f', 1.25);
    const dirLight = isLight
      ? new THREE.DirectionalLight('#fffdf8', 1.15)
      : new THREE.DirectionalLight('#f8fafc', 0.85);
    dirLight.position.set(4, H + 4, 5);
    roomGroup.add(hemi, dirLight);

    // Overhead spine point lights for crisp gallery depth & reflection
    const lightCount = Math.max(2, Math.min(4, Math.ceil(D / 8)));
    for (let i = 0; i < lightCount; i += 1) {
      const lz = -halfD + ((i + 0.5) / lightCount) * D;
      const pt = new THREE.PointLight(isLight ? '#ffffff' : '#eef2ff', isLight ? 11.5 : 8.5, 24, 1.4);
      pt.position.set(0, H - 0.65, lz);
      roomGroup.add(pt);
    }

    // ---- Architectural Shell (Floor, Ceiling, Walls, Pilasters & LED Strips) ----
    const floorTex = createFloorGridTexture(accentColor, isLight);
    floorTex.repeat.set(Math.max(4, Math.round(W / 1.6)), Math.max(4, Math.round(D / 1.6)));
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(W, D),
      new THREE.MeshStandardMaterial({
        map: floorTex,
        roughness: isLight ? 0.68 : 0.42,
        metalness: isLight ? 0.06 : 0.22,
      })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.userData.blocksRaycast = true;
    roomGroup.add(floor);

    // Central promenade guide rails on the floor
    const railMat = new THREE.MeshStandardMaterial({
      color: accent,
      emissive: accent,
      emissiveIntensity: isLight ? 0.35 : 0.72,
      roughness: 0.3,
    });
    for (const rx of [-1.25, 1.25]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.012, Math.max(4, D - 3.6)), railMat);
      rail.position.set(rx, 0.008, 0);
      roomGroup.add(rail);
    }

    // Ceiling + luminous skylight coves
    const ceiling = new THREE.Mesh(
      new THREE.PlaneGeometry(W, D),
      new THREE.MeshStandardMaterial({
        color: isLight ? '#f4f2ec' : '#0b0b12',
        roughness: 0.9,
        metalness: 0.05,
      })
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.y = H;
    roomGroup.add(ceiling);

    const skylightMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      emissive: isLight ? '#fffdf8' : '#c7d2fe',
      emissiveIntensity: isLight ? 1.15 : 0.95,
      roughness: 0.2,
    });
    const skylightStrip = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.06, Math.max(4, D - 3.2)), skylightMat);
    skylightStrip.position.set(0, H - 0.04, 0);
    roomGroup.add(skylightStrip);

    // Four matte museum walls
    const wallMat = new THREE.MeshStandardMaterial({
      color: isLight ? '#ece9e1' : '#12121c',
      roughness: isLight ? 0.9 : 0.82,
      metalness: isLight ? 0.04 : 0.14,
    });
    const northWall = new THREE.Mesh(new THREE.PlaneGeometry(W, H), wallMat);
    northWall.position.set(0, H / 2, -halfD);
    northWall.userData.blocksRaycast = true;

    const southWall = new THREE.Mesh(new THREE.PlaneGeometry(W, H), wallMat);
    southWall.position.set(0, H / 2, halfD);
    southWall.rotation.y = Math.PI;
    southWall.userData.blocksRaycast = true;

    const westWall = new THREE.Mesh(new THREE.PlaneGeometry(D, H), wallMat);
    westWall.position.set(-halfW, H / 2, 0);
    westWall.rotation.y = Math.PI / 2;
    westWall.userData.blocksRaycast = true;

    const eastWall = new THREE.Mesh(new THREE.PlaneGeometry(D, H), wallMat);
    eastWall.position.set(halfW, H / 2, 0);
    eastWall.rotation.y = -Math.PI / 2;
    eastWall.userData.blocksRaycast = true;

    roomGroup.add(northWall, southWall, westWall, eastWall);

    // Baseboard & upper cornice architectural strips
    const ledMat = new THREE.MeshStandardMaterial({
      color: accent,
      emissive: accent,
      emissiveIntensity: isLight ? 0.32 : 0.85,
      roughness: 0.25,
    });
    const addPerimeterStrips = (y: number, thickness: number) => {
      const nStrip = new THREE.Mesh(new THREE.BoxGeometry(W - 0.2, thickness, 0.05), ledMat);
      nStrip.position.set(0, y, -halfD + 0.03);
      const sStrip = new THREE.Mesh(new THREE.BoxGeometry(W - 0.2, thickness, 0.05), ledMat);
      sStrip.position.set(0, y, halfD - 0.03);
      const wStrip = new THREE.Mesh(new THREE.BoxGeometry(0.05, thickness, D - 0.2), ledMat);
      wStrip.position.set(-halfW + 0.03, y, 0);
      const eStrip = new THREE.Mesh(new THREE.BoxGeometry(0.05, thickness, D - 0.2), ledMat);
      eStrip.position.set(halfW - 0.03, y, 0);
      roomGroup.add(nStrip, sStrip, wStrip, eStrip);
    };
    addPerimeterStrips(0.07, 0.05);
    addPerimeterStrips(H - 0.14, 0.045);

    // Architectural pilasters along West & East walls
    const pilasterMat = new THREE.MeshStandardMaterial({
      color: isLight ? '#d8d4ca' : '#181825',
      roughness: 0.72,
      metalness: isLight ? 0.06 : 0.25,
    });
    const pilasterCount = Math.max(2, Math.floor(D / 5.5));
    for (let i = 0; i <= pilasterCount; i += 1) {
      const pz = -halfD + 1.2 + (i / pilasterCount) * (D - 2.4);
      for (const sx of [-1, 1]) {
        const pil = new THREE.Mesh(new THREE.BoxGeometry(0.18, H, 0.24), pilasterMat);
        pil.position.set(sx * (halfW - 0.09), H / 2, pz);
        roomGroup.add(pil);
      }
    }

    // Room Header Banner mounted high on the North wall
    const bannerTex = createRoomBannerTexture(
      roomPlan.totalWings > 1 ? tr('{0} · Ala {1}/{2}', roomPlan.title, roomPlan.wing + 1, roomPlan.totalWings) : roomPlan.title,
      roomPlan.subtitle,
      accentColor
    );
    const banner = new THREE.Mesh(
      new THREE.PlaneGeometry(Math.min(7.2, W - 2.4), 1.15),
      new THREE.MeshBasicMaterial({ map: bannerTex })
    );
    banner.position.set(0, H - 0.92, -halfD + 0.08);
    roomGroup.add(banner);

    // ---- 1. Doors / Glowing Portals (Subfolders, Repos, Parent Exit & Wings) ----
    const frameDarkMat = new THREE.MeshStandardMaterial({
      color: isLight ? '#2c2d38' : '#171723',
      roughness: 0.45,
      metalness: 0.4,
    });

    for (let dIdx = 0; dIdx < roomPlan.doors.length; dIdx += 1) {
      const door = roomPlan.doors[dIdx];
      const doorGrp = new THREE.Group();
      doorGrp.position.set(door.x, 0, door.z);
      doorGrp.rotation.y = door.yaw;
      doorGrp.userData.walkTargetId = door.id;

      const dimmed = roomPlan.hasActiveFilter && !door.matched;
      const doorAccentHex = door.heatColor ?? door.accentColor;
      const dColor = new THREE.Color(doorAccentHex);
      const baseEmissive = dimmed ? 0.14 : door.heatCount > 0 ? 0.95 : 0.78;
      const rimMat = new THREE.MeshStandardMaterial({
        color: dColor,
        emissive: dColor,
        emissiveIntensity: baseEmissive,
        roughness: 0.25,
        metalness: 0.35,
      });

      if (door.heatCount > 0 && !dimmed) {
        pulsingHeatRef.current.push({ material: rimMat, base: baseEmissive, phase: dIdx * 0.8 });
      }

      const dw = door.width;
      const dh = door.height;

      const leftPost = new THREE.Mesh(new THREE.BoxGeometry(0.16, dh, 0.24), frameDarkMat);
      leftPost.position.set(-dw / 2, dh / 2, 0.06);
      const rightPost = new THREE.Mesh(new THREE.BoxGeometry(0.16, dh, 0.24), frameDarkMat);
      rightPost.position.set(dw / 2, dh / 2, 0.06);
      const topBeam = new THREE.Mesh(new THREE.BoxGeometry(dw + 0.16, 0.18, 0.26), frameDarkMat);
      topBeam.position.set(0, dh + 0.06, 0.06);

      const leftNeon = new THREE.Mesh(new THREE.BoxGeometry(0.045, dh - 0.04, 0.06), rimMat);
      leftNeon.position.set(-dw / 2 + 0.09, dh / 2, 0.16);
      const rightNeon = new THREE.Mesh(new THREE.BoxGeometry(0.045, dh - 0.04, 0.06), rimMat);
      rightNeon.position.set(dw / 2 - 0.09, dh / 2, 0.16);
      const topNeon = new THREE.Mesh(new THREE.BoxGeometry(dw - 0.14, 0.05, 0.06), rimMat);
      topNeon.position.set(0, dh - 0.02, 0.16);

      const portalTex = createPortalInteriorTexture(doorAccentHex);
      const portalPane = new THREE.Mesh(
        new THREE.PlaneGeometry(dw - 0.2, dh - 0.06),
        new THREE.MeshBasicMaterial({
          map: portalTex,
          transparent: dimmed,
          opacity: dimmed ? 0.35 : 1,
        })
      );
      portalPane.position.set(0, dh / 2, 0.08);

      const signTex = createDoorSignTexture(door, isLight);
      const signMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(dw + 0.42, 0.92),
        new THREE.MeshBasicMaterial({
          map: signTex,
          transparent: dimmed,
          opacity: dimmed ? 0.35 : 1,
        })
      );
      signMesh.position.set(0, dh + 0.62, 0.16);

      const threshold = new THREE.Mesh(new THREE.BoxGeometry(dw - 0.18, 0.015, 0.65), rimMat);
      threshold.position.set(0, 0.009, 0.42);

      doorGrp.add(
        leftPost,
        rightPost,
        topBeam,
        leftNeon,
        rightNeon,
        topNeon,
        portalPane,
        signMesh,
        threshold
      );
      roomGroup.add(doorGrp);

      interactiveMapRef.current.set(door.id, {
        target: { kind: 'door', id: door.id, door },
        group: doorGrp,
        highlightMaterials: [rimMat],
        baseEmissiveIntensity: baseEmissive,
      });
    }

    // ---- 2. Wall Framed Artworks (Images & SVGs with live zero-quota textures) ----
    for (const frame of roomPlan.frames) {
      const fGrp = new THREE.Group();
      fGrp.position.set(frame.x, frame.y, frame.z);
      fGrp.rotation.y = frame.yaw;
      fGrp.userData.walkTargetId = frame.id;

      const dimmed = roomPlan.hasActiveFilter && !frame.matched;
      const frameAccentHex = frame.heatColor ?? frame.file.languageColor;
      const fColor = new THREE.Color(frameAccentHex);
      const baseEmissive = dimmed ? 0.1 : frame.heatCount > 0 ? 0.92 : 0.62;
      const trimMat = new THREE.MeshStandardMaterial({
        color: fColor,
        emissive: fColor,
        emissiveIntensity: baseEmissive,
        roughness: 0.25,
      });

      const fw = frame.width;
      const fh = frame.height;

      const backing = new THREE.Mesh(new THREE.BoxGeometry(fw + 0.18, fh + 0.18, 0.1), frameDarkMat);
      backing.position.set(0, 0, 0.04);

      const topTrim = new THREE.Mesh(new THREE.BoxGeometry(fw + 0.2, 0.035, 0.12), trimMat);
      topTrim.position.set(0, fh / 2 + 0.095, 0.05);
      const botTrim = new THREE.Mesh(new THREE.BoxGeometry(fw + 0.2, 0.035, 0.12), trimMat);
      botTrim.position.set(0, -fh / 2 - 0.095, 0.05);

      const lamp = new THREE.Mesh(
        new THREE.BoxGeometry(fw * 0.55, 0.04, 0.22),
        new THREE.MeshStandardMaterial({
          color: '#27273a',
          emissive: '#f8fafc',
          emissiveIntensity: dimmed ? 0.12 : 0.55,
        })
      );
      lamp.position.set(0, fh / 2 + 0.24, 0.18);

      const placeholderTex = createArtworkPlaceholderTexture(frame.file);
      const artMat = new THREE.MeshBasicMaterial({
        map: placeholderTex,
        transparent: dimmed,
        opacity: dimmed ? 0.25 : 1,
      });
      const artMesh = new THREE.Mesh(new THREE.PlaneGeometry(fw, fh), artMat);
      artMesh.position.set(0, 0, 0.105);

      const placardTex = createPlacardTexture(
        frame.file.name,
        frame.file.language,
        frame.heatCount > 0 ? `${frame.metricLabel} · 🔥 ${frame.heatCount}` : frame.metricLabel,
        frameAccentHex
      );
      const placard = new THREE.Mesh(
        new THREE.PlaneGeometry(1.55, 0.38),
        new THREE.MeshBasicMaterial({
          map: placardTex,
          transparent: dimmed,
          opacity: dimmed ? 0.3 : 1,
        })
      );
      placard.position.set(0, -fh / 2 - 0.36, 0.08);

      fGrp.add(backing, topTrim, botTrim, lamp, artMesh, placard);
      roomGroup.add(fGrp);

      interactiveMapRef.current.set(frame.id, {
        target: { kind: 'frame', id: frame.id, frame },
        group: fGrp,
        highlightMaterials: [trimMat],
        baseEmissiveIntensity: baseEmissive,
      });

      const repo = propsRef.current.reposByFullName.get(frame.repoFullName.toLowerCase());
      if (repo) {
        void fetchAtlasFileImage(repo, frame.file, controller.signal)
          .then((res) => {
            if (controller.signal.aborted || res.status !== 'ready') return;

            const loadUrl = (url: string, allowFallback: boolean) => {
              const img = new Image();
              img.crossOrigin = 'anonymous';
              img.onload = () => {
                if (controller.signal.aborted) return;
                const tex = new THREE.Texture(img);
                tex.colorSpace = THREE.SRGBColorSpace;
                tex.anisotropy = 4;
                tex.needsUpdate = true;
                extraTextures.push(tex);

                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  const imgAspect = img.naturalWidth / img.naturalHeight;
                  const frameAspect = fw / fh;
                  if (imgAspect > frameAspect) {
                    artMesh.scale.set(1, frameAspect / imgAspect, 1);
                  } else {
                    artMesh.scale.set(imgAspect / frameAspect, 1, 1);
                  }
                }
                artMat.map = tex;
                artMat.needsUpdate = true;
              };
              img.onerror = () => {
                if (!controller.signal.aborted && allowFallback && res.fallbackUrl) {
                  loadUrl(res.fallbackUrl, false);
                }
              };
              img.src = url;
            };
            loadUrl(res.url, true);
          })
          .catch(() => {});
      }
    }

    // ---- 3. Floor Exhibits (Monoliths with Heat/Giant/Leader cues & Live GLB/HDRI Pedestals) ----
    let glbPedestalsLoaded = 0;

    for (let idx = 0; idx < roomPlan.exhibits.length; idx += 1) {
      const ex = roomPlan.exhibits[idx];
      const exGrp = new THREE.Group();
      exGrp.position.set(ex.x, 0, ex.z);
      exGrp.rotation.y = ex.yaw;
      exGrp.userData.walkTargetId = ex.id;

      const dimmed = roomPlan.hasActiveFilter && !ex.matched;
      const exAccentHex = ex.heatColor ?? ex.file.languageColor;
      const eColor = new THREE.Color(exAccentHex);
      const baseEmissive = dimmed ? 0.1 : ex.heatCount > 0 ? 0.92 : 0.58;
      const glowMat = new THREE.MeshStandardMaterial({
        color: eColor,
        emissive: eColor,
        emissiveIntensity: baseEmissive,
        roughness: 0.25,
        metalness: 0.35,
      });

      // Warm thermal floor aura ring when 30-day Heat is active on this file
      if (ex.heatCount > 0 && !dimmed) {
        const heatRingMat = new THREE.MeshStandardMaterial({
          color: eColor,
          emissive: eColor,
          emissiveIntensity: 0.95,
          transparent: true,
          opacity: 0.72,
          side: THREE.DoubleSide,
        });
        const heatRing = new THREE.Mesh(
          new THREE.RingGeometry(Math.max(ex.width, ex.depth) * 0.62, Math.max(ex.width, ex.depth) * 0.82, 32),
          heatRingMat
        );
        heatRing.rotation.x = -Math.PI / 2;
        heatRing.position.y = 0.014;
        exGrp.add(heatRing);
        pulsingHeatRef.current.push({ material: heatRingMat, base: 0.95, phase: idx * 0.65 });
      }

      if (ex.kind === 'monolith') {
        const mw = ex.width;
        const md = ex.depth;
        const mh = ex.height;

        const plinth = new THREE.Mesh(
          new THREE.BoxGeometry(mw + 0.24, 0.24, md + 0.24),
          frameDarkMat
        );
        plinth.position.set(0, 0.12, 0);

        const collar = new THREE.Mesh(new THREE.BoxGeometry(mw + 0.12, 0.04, md + 0.12), glowMat);
        collar.position.set(0, 0.26, 0);

        const bodyMat = new THREE.MeshStandardMaterial({
          color: isLight ? '#161824' : '#10111c',
          emissive: eColor,
          emissiveIntensity: dimmed ? 0.03 : isLight ? 0.06 : ex.heatCount > 0 ? 0.22 : 0.12,
          roughness: isLight ? 0.42 : 0.3,
          metalness: isLight ? 0.38 : 0.45,
          transparent: dimmed,
          opacity: dimmed ? 0.3 : 0.96,
        });
        const body = new THREE.Mesh(new THREE.BoxGeometry(mw, mh - 0.28, md), bodyMat);
        body.position.set(0, 0.28 + (mh - 0.28) / 2, 0);

        const edges = new THREE.LineSegments(
          new THREE.EdgesGeometry(new THREE.BoxGeometry(mw + 0.01, mh - 0.27, md + 0.01)),
          new THREE.LineBasicMaterial({
            color: eColor,
            transparent: true,
            opacity: dimmed ? 0.2 : 0.85,
          })
        );
        edges.position.copy(body.position);

        // Giant file vertical luminous corner ribs (>= 1,000 lines or >= 1 MiB)
        if (ex.isGiantFile && !dimmed) {
          const ribGeo = new THREE.BoxGeometry(0.032, mh - 0.34, 0.032);
          for (const sx of [-1, 1]) {
            for (const sz of [-1, 1]) {
              const rib = new THREE.Mesh(ribGeo, glowMat);
              rib.position.set(sx * (mw / 2 + 0.016), 0.28 + (mh - 0.28) / 2, sz * (md / 2 + 0.016));
              exGrp.add(rib);
            }
          }
        }

        // Largest-in-room golden floating crown ring
        if (ex.isLargestInRoom && !dimmed) {
          const crownMat = new THREE.MeshStandardMaterial({
            color: '#fbbf24',
            emissive: '#f59e0b',
            emissiveIntensity: 0.9,
            roughness: 0.2,
            metalness: 0.8,
          });
          const crown = new THREE.Mesh(new THREE.TorusGeometry(Math.max(mw, md) * 0.42, 0.025, 12, 36), crownMat);
          crown.rotation.x = Math.PI / 2;
          crown.position.set(0, mh + 0.24, 0);
          exGrp.add(crown);
          animatedEmblemsRef.current.push({ mesh: crown, baseY: mh + 0.24, phase: idx * 0.7 });
        }

        const screenMeta = {
          isLargestInRoom: ex.isLargestInRoom,
          isGiantFile: ex.isGiantFile,
          heatCount: ex.heatCount,
          heatColor: ex.heatColor,
        };
        const screenH = Math.min(1.42, Math.max(0.95, mh - 0.55));
        const screenW = mw - 0.12;
        const screenTex = createMonolithScreenTexture(ex.file, ex.metricLabel, undefined, screenMeta);
        const screenMat = new THREE.MeshBasicMaterial({
          map: screenTex,
          transparent: dimmed,
          opacity: dimmed ? 0.25 : 1,
        });
        const screen = new THREE.Mesh(new THREE.PlaneGeometry(screenW, screenH), screenMat);
        screen.position.set(0, Math.min(mh - screenH / 2 - 0.14, 1.58), md / 2 + 0.012);

        const cap = new THREE.Mesh(new THREE.BoxGeometry(mw + 0.04, 0.045, md + 0.04), glowMat);
        cap.position.set(0, mh + 0.02, 0);

        exGrp.add(plinth, collar, body, edges, screen, cap);
        roomGroup.add(exGrp);

        interactiveMapRef.current.set(ex.id, {
          target: { kind: 'exhibit', id: ex.id, exhibit: ex },
          group: exGrp,
          highlightMaterials: [glowMat],
          baseEmissiveIntensity: baseEmissive,
        });

        const repo = propsRef.current.reposByFullName.get(ex.repoFullName.toLowerCase());
        if (repo && idx < 12) {
          void fetchAtlasFileCode(repo, ex.file, controller.signal)
            .then((res) => {
              if (controller.signal.aborted || res.status !== 'ready') return;
              const liveTex = createMonolithScreenTexture(ex.file, ex.metricLabel, res.lines, screenMeta);
              extraTextures.push(liveTex);
              screenMat.map = liveTex;
              screenMat.needsUpdate = true;
            })
            .catch(() => {});
        }
      } else {
        // Illuminated Museum Pedestal + Vitrine + Live 3D Model / HDRI Orb / Floating Emblem
        const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.04, 0.92), frameDarkMat);
        plinth.position.set(0, 0.52, 0);

        const collar = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.045, 0.96), glowMat);
        collar.position.set(0, 1.05, 0);

        const vitrine = new THREE.Mesh(
          new THREE.BoxGeometry(0.84, 0.96, 0.84),
          new THREE.MeshPhysicalMaterial({
            color: isLight ? '#ffffff' : '#e2e8f0',
            transparent: true,
            opacity: dimmed ? 0.06 : isLight ? 0.18 : 0.14,
            roughness: 0.08,
            metalness: 0.1,
          })
        );
        vitrine.position.set(0, 1.56, 0);

        const vitrineEdges = new THREE.LineSegments(
          new THREE.EdgesGeometry(new THREE.BoxGeometry(0.84, 0.96, 0.84)),
          new THREE.LineBasicMaterial({
            color: eColor,
            transparent: true,
            opacity: dimmed ? 0.18 : 0.72,
          })
        );
        vitrineEdges.position.copy(vitrine.position);

        const emblemHolder = new THREE.Group();
        emblemHolder.position.set(0, 1.56, 0);
        const initialEmblem = buildEmblemMesh(ex.emblem ?? 'binary', ex.file.languageColor);
        emblemHolder.add(initialEmblem);
        animatedEmblemsRef.current.push({
          mesh: emblemHolder,
          baseY: 1.56,
          phase: idx * 0.9,
        });

        const placardTex = createPlacardTexture(
          ex.file.name,
          ex.file.language,
          ex.heatCount > 0 ? `${formatBytes(ex.file.size)} · 🔥 ${ex.heatCount}` : formatBytes(ex.file.size),
          exAccentHex
        );
        const placard = new THREE.Mesh(
          new THREE.PlaneGeometry(0.84, 0.24),
          new THREE.MeshBasicMaterial({
            map: placardTex,
            transparent: dimmed,
            opacity: dimmed ? 0.3 : 1,
          })
        );
        placard.position.set(0, 0.72, 0.468);

        exGrp.add(plinth, collar, vitrine, vitrineEdges, emblemHolder, placard);
        roomGroup.add(exGrp);

        interactiveMapRef.current.set(ex.id, {
          target: { kind: 'exhibit', id: ex.id, exhibit: ex },
          group: exGrp,
          highlightMaterials: [glowMat],
          baseEmissiveIntensity: baseEmissive,
        });

        const repo = propsRef.current.reposByFullName.get(ex.repoFullName.toLowerCase());
        // Live real .glb / .gltf 3D model inside the vitrine (capped at 4/wing & <=15 MB)
        if (repo && isGltfModelPath(ex.file.path) && glbPedestalsLoaded < MAX_PEDESTAL_GLB_PER_WING) {
          glbPedestalsLoaded += 1;
          if (repo.isDemo) {
            disposeThreeSubtree(emblemHolder);
            emblemHolder.clear();
            emblemHolder.add(buildDemoSculptureGroup(ex.file.languageColor, 0.68).group);
          } else if (ex.file.size <= MAX_PEDESTAL_GLB_BYTES) {
            void fetchAtlasFileMedia(repo, ex.file, controller.signal, {}, MAX_PEDESTAL_GLB_BYTES)
              .then((res) => {
                if (controller.signal.aborted || res.status !== 'ready') return;
                const tryLoad = (targetUrl: string, allowFallback: boolean) => {
                  const loader = new GLTFLoader();
                  loader.setCrossOrigin('anonymous');
                  loader.load(
                    targetUrl,
                    (gltf) => {
                      if (controller.signal.aborted) {
                        disposeThreeSubtree(gltf.scene);
                        return;
                      }
                      const { group } = normalizeGltfToExtent(gltf.scene, 0.68);
                      disposeThreeSubtree(emblemHolder);
                      emblemHolder.clear();
                      emblemHolder.add(group);
                    },
                    undefined,
                    () => {
                      if (!controller.signal.aborted && allowFallback && res.fallbackUrl) {
                        tryLoad(res.fallbackUrl, false);
                      }
                    }
                  );
                };
                tryLoad(res.url, true);
              })
              .catch(() => {});
          }
        } else if (repo && isHdriPath(ex.file.path)) {
          // Live .hdr equirectangular preview orb inside the vitrine
          const mountHdrOrb = (tex: THREE.Texture) => {
            if (controller.signal.aborted) {
              tex.dispose();
              return;
            }
            extraTextures.push(tex);
            disposeThreeSubtree(emblemHolder);
            emblemHolder.clear();
            const orb = new THREE.Mesh(
              new THREE.SphereGeometry(0.32, 32, 24),
              new THREE.MeshBasicMaterial({ map: tex })
            );
            emblemHolder.add(orb);
          };

          if (repo.isDemo) {
            mountHdrOrb(createDemoHdriEquirectTexture());
          } else if (ex.file.size <= MAX_PEDESTAL_HDR_BYTES) {
            void fetchAtlasFileMedia(repo, ex.file, controller.signal, {}, MAX_PEDESTAL_HDR_BYTES)
              .then((res) => {
                if (controller.signal.aborted || res.status !== 'ready') return;
                const tryHdr = (targetUrl: string, allowFallback: boolean) => {
                  const loader = new HDRLoader();
                  loader.setCrossOrigin('anonymous');
                  loader.load(
                    targetUrl,
                    (tex) => mountHdrOrb(tex),
                    undefined,
                    () => {
                      if (!controller.signal.aborted && allowFallback && res.fallbackUrl) {
                        tryHdr(res.fallbackUrl, false);
                      }
                    }
                  );
                };
                tryHdr(res.url, true);
              })
              .catch(() => {});
          }
        }
      }
    }

    return () => {
      controller.abort();
      for (const tex of extraTextures) tex.dispose();
    };
  }, [roomPlan, lightMode]);

  const requestFpsLock = () => {
    const el = rendererRef.current?.domElement;
    if (!el) return;
    clearPendingFpsResume();
    if (document.pointerLockElement === el) {
      document.exitPointerLock?.();
    } else {
      propsRef.current.onEnterFpsFullscreen();
      attemptPointerLock(false);
    }
  };

  const handleToggleInspectorClick = () => {
    clearPendingFpsResume();
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    onToggleInspector();
  };

  if (webglError) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-[#08080e] p-6 text-center text-xs text-zinc-300">
        <p>{webglError}</p>
        <button
          type="button"
          onClick={onFallbackTo2D}
          className="rounded-lg border border-indigo-500/50 bg-indigo-500/20 px-3 py-1.5 font-medium text-indigo-100 hover:bg-indigo-500/30"
        >
          {tr('Volver a 2D')}
        </button>
      </div>
    );
  }

  const parentDoor = roomPlan.doors.find((d) => d.role === 'parent' || d.role === 'lobby') ?? null;

  return (
    <div className="relative h-full w-full select-none overflow-hidden bg-[#07070d]">
      {/* Live Three.js First-Person Canvas Container */}
      <div ref={containerRef} className="h-full w-full" aria-label={tr('Galería 3D en primera persona')} />

      {/* Smooth 130ms fade overlay during doorway room transitions */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 z-30 bg-[#05050a] transition-opacity duration-150 ${
          fading ? 'opacity-90' : 'opacity-0'
        }`}
      />

      {/* Minimal Center Reticle (visible when FPS Pointer Lock is active) */}
      {pointerLocked && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2"
        >
          <span
            className={`block rounded-full border transition-all ${
              aimedTarget
                ? 'h-3.5 w-3.5 border-indigo-300 bg-indigo-400/40 shadow-[0_0_10px_rgba(129,140,248,0.9)]'
                : 'h-2 w-2 border-white/75 bg-white/40'
            }`}
          />
        </div>
      )}

      {/* Subtle one-click fallback if the browser blocked instant Pointer Lock resume (e.g. after Esc or <1.2s cooldown) */}
      {pendingFpsResume && !pointerLocked && (
        <button
          type="button"
          onClick={() => attemptPointerLock(false)}
          className="pointer-events-auto absolute left-1/2 top-14 z-20 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-indigo-400/50 bg-[#0d0d17]/95 px-3 py-1.5 text-[11px] font-medium text-indigo-100 shadow-xl backdrop-blur-md transition-colors hover:bg-indigo-500/25"
        >
          <Crosshair className="h-3.5 w-3.5 text-indigo-300" />
          {tr('Haz clic en la escena para retomar cámara FPS')}
        </button>
      )}

      {/* Top-Left: Interactive Breadcrumb Navigation & Wing Switcher */}
      <div className="pointer-events-auto absolute left-3 top-3 z-20 flex max-w-[calc(100%-520px)] flex-wrap items-center gap-1.5">
        {parentDoor && (
          <button
            type="button"
            onClick={() => {
              stopAutoTour();
              triggerRoomTransition(parentDoor.destination);
            }}
            title={tr('Subir a la sala anterior (tecla B)')}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-700/90 bg-[#0d0d16]/90 px-2 py-1 text-[11px] font-medium text-zinc-200 backdrop-blur-md hover:border-indigo-400/60 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {tr('Subir')}
          </button>
        )}

        <nav
          aria-label={tr('Ruta actual en la galería 3D')}
          className="flex flex-wrap items-center gap-0.5 rounded-lg border border-zinc-800/90 bg-[#0d0d16]/90 px-2.5 py-1 font-mono text-[11px] text-zinc-300 shadow-lg backdrop-blur-md"
        >
          <span
            className="mr-1.5 h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: roomPlan.accentColor }}
          />
          {roomPlan.breadcrumbs.map((crumb, idx) => {
            const isCurrent = idx === roomPlan.breadcrumbs.length - 1;
            return (
              <span key={`${crumb.label}-${idx}`} className="inline-flex items-center gap-0.5">
                {idx > 0 && <ChevronRight className="h-3 w-3 text-zinc-600" />}
                <button
                  type="button"
                  onClick={() => {
                    if (!isCurrent) {
                      stopAutoTour();
                      triggerRoomTransition(crumb.location);
                    }
                  }}
                  disabled={isCurrent}
                  className={`rounded px-1 py-0.5 transition-colors ${
                    isCurrent
                      ? 'font-semibold text-white'
                      : 'text-zinc-400 hover:bg-zinc-800 hover:text-indigo-200'
                  }`}
                >
                  {crumb.label}
                </button>
              </span>
            );
          })}
        </nav>

        {aerialMode && (
          <button
            type="button"
            onClick={toggleAerialMode}
            title={tr('Volver a la altura de ojos (Tab)')}
            className="inline-flex items-center gap-1 rounded-lg border border-sky-400/50 bg-sky-500/20 px-2 py-1 font-mono text-[10px] font-medium text-sky-100 backdrop-blur-md hover:bg-sky-500/30"
          >
            <Eye className="h-3 w-3" />
            {tr('Vista aérea · Tab')}
          </button>
        )}

        {roomPlan.totalWings > 1 && roomPlan.location.kind === 'dir' && (
          <div className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/40 bg-[#0e0e19]/90 px-2 py-1 font-mono text-[10px] text-indigo-200 backdrop-blur-md">
            <Layers className="h-3 w-3" />
            <button
              type="button"
              disabled={roomPlan.wing === 0}
              onClick={() =>
                roomPlan.location.kind === 'dir' &&
                triggerRoomTransition({ ...roomPlan.location, wing: roomPlan.wing - 1 })
              }
              className="rounded px-1 hover:bg-zinc-800 disabled:opacity-35"
              title={tr('Ala anterior')}
            >
              ‹
            </button>
            <span>
              {tr('Ala')} {roomPlan.wing + 1}/{roomPlan.totalWings}
            </span>
            <button
              type="button"
              disabled={roomPlan.wing >= roomPlan.totalWings - 1}
              onClick={() =>
                roomPlan.location.kind === 'dir' &&
                triggerRoomTransition({ ...roomPlan.location, wing: roomPlan.wing + 1 })
              }
              className="rounded px-1 hover:bg-zinc-800 disabled:opacity-35"
              title={tr('Siguiente ala')}
            >
              ›
            </button>
          </div>
        )}
      </div>

      {/* Top-Right: Compact Walk Controls + Live Overhead Room Minimap */}
      <div className="pointer-events-auto absolute right-3 top-3 z-20 flex flex-col items-end gap-2">
        <div className="flex flex-wrap items-center justify-end gap-1 rounded-xl border border-zinc-800/90 bg-[#0b0b13]/90 p-1 shadow-xl backdrop-blur-md">
          <button
            type="button"
            onClick={requestFpsLock}
            aria-pressed={pointerLocked}
            title={
              pointerLocked
                ? tr('Soltar ratón de cámara FPS (Esc)')
                : tr('Activar cámara libre FPS a pantalla completa (Esc para soltar)')
            }
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
              pointerLocked
                ? 'bg-indigo-500/25 text-indigo-100'
                : 'text-zinc-300 hover:bg-zinc-800 hover:text-white'
            }`}
          >
            <Crosshair className="h-3.5 w-3.5" />
            {pointerLocked ? tr('FPS activo') : tr('Cámara FPS')}
          </button>

          <button
            type="button"
            onClick={openTeleportOverlay}
            title={tr('Teletransporte rápido a cualquier archivo o sala (tecla T)')}
            aria-label={tr('Teletransporte rápido (T)')}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
          >
            <Search className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">{tr('Ir a')}</span>
            <kbd className="rounded bg-zinc-800/90 px-1 font-mono text-[9px] text-zinc-400">T</kbd>
          </button>

          <button
            type="button"
            onClick={toggleMapOverlay}
            aria-pressed={mapOpen}
            title={tr('Abrir mapa ampliado de la sala y árbol del repo (tecla M)')}
            aria-label={tr('Mapa ampliado (M)')}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
              mapOpen
                ? 'bg-indigo-500/25 text-indigo-100'
                : 'text-zinc-300 hover:bg-zinc-800 hover:text-white'
            }`}
          >
            <MapIcon className="h-3.5 w-3.5" />
            <kbd className="rounded bg-zinc-800/90 px-1 font-mono text-[9px] text-zinc-400">M</kbd>
          </button>

          <button
            type="button"
            onClick={() => (tourIndex >= 0 ? stopAutoTour() : startAutoTour())}
            aria-pressed={tourIndex >= 0}
            title={tr('Piloto automático: recorrido guiado por los archivos más grandes o calientes')}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
              tourIndex >= 0
                ? 'bg-violet-500/25 text-violet-100'
                : 'text-zinc-300 hover:bg-zinc-800 hover:text-white'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Tour</span>
          </button>

          {onToggleHeat && (
            <button
              type="button"
              onClick={onToggleHeat}
              disabled={heatLoading}
              aria-pressed={heatActive}
              title={tr('Activar/desactivar Calor · 30 días en monolitos y puertas')}
              aria-label={tr('Calor 30 días')}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                heatActive
                  ? 'bg-orange-500/25 text-orange-100'
                  : 'text-zinc-300 hover:bg-zinc-800 hover:text-white'
              }`}
            >
              <Flame className="h-3.5 w-3.5" />
              <span className="hidden 2xl:inline">{tr('Calor')}</span>
            </button>
          )}

          <button
            type="button"
            onClick={toggleAerialMode}
            aria-pressed={aerialMode}
            title={tr('Vista aérea rápida de la sala (tecla Tab)')}
            aria-label={tr('Vista aérea (Tab)')}
            className={`rounded-lg p-1.5 transition-colors ${
              aerialMode
                ? 'bg-sky-500/25 text-sky-100'
                : 'text-zinc-300 hover:bg-zinc-800 hover:text-white'
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={toggleLightMode}
            aria-pressed={lightMode === 'light'}
            title={
              lightMode === 'light'
                ? tr('Cambiar a Noche neón (tecla L)')
                : tr('Cambiar a Galería clara de museo (tecla L)')
            }
            aria-label={tr('Cambiar iluminación de galería (L)')}
            className={`rounded-lg p-1.5 transition-colors ${
              lightMode === 'light'
                ? 'bg-amber-400/25 text-amber-100'
                : 'text-zinc-300 hover:bg-zinc-800 hover:text-white'
            }`}
          >
            {lightMode === 'light' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={toggleSound}
            aria-pressed={!soundMuted}
            title={soundMuted ? tr('Activar sonido ambiental (pasos y portales)') : tr('Silenciar sonido ambiental')}
            aria-label={soundMuted ? tr('Activar sonido') : tr('Silenciar sonido')}
            className={`rounded-lg p-1.5 transition-colors ${
              !soundMuted
                ? 'bg-emerald-500/25 text-emerald-100'
                : 'text-zinc-400 hover:bg-zinc-800 hover:text-white'
            }`}
          >
            {soundMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={handleToggleInspectorClick}
            aria-pressed={inspectorOpen}
            title={
              inspectorOpen
                ? tr('Ocultar panel Inspector (tecla I)')
                : tr('Mostrar panel Inspector (tecla I)')
            }
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
              inspectorOpen
                ? 'bg-indigo-500/25 text-indigo-100'
                : 'text-zinc-300 hover:bg-zinc-800 hover:text-white'
            }`}
          >
            {inspectorOpen ? (
              <PanelRightClose className="h-3.5 w-3.5" />
            ) : (
              <PanelRightOpen className="h-3.5 w-3.5" />
            )}
            <span className="hidden lg:inline">Inspector</span>
          </button>

          <button
            type="button"
            onClick={onToggleFullscreen}
            title={isFullscreen ? tr('Salir de pantalla completa (Esc)') : tr('Pantalla completa')}
            aria-label={isFullscreen ? tr('Salir de pantalla completa') : tr('Abrir pantalla completa')}
            className={`inline-flex items-center gap-1 rounded-lg transition-colors ${
              isFullscreen
                ? 'bg-zinc-800/90 px-2 py-1 text-[11px] font-medium text-zinc-100 hover:bg-zinc-700 hover:text-white'
                : 'p-1.5 text-zinc-300 hover:bg-zinc-800 hover:text-white'
            }`}
          >
            {isFullscreen ? (
              <>
                <Minimize2 className="h-3.5 w-3.5" />
                <span>{tr('Salir')}</span>
              </>
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {/* Live 2D Overhead Architectural Minimap (clickable to open Expanded Map M) */}
        <div className="overflow-hidden rounded-xl border border-zinc-800/90 bg-[#0b0b13]/90 p-1.5 shadow-xl backdrop-blur-md">
          <button
            type="button"
            onClick={toggleMapOverlay}
            title={tr('Ampliar mapa y árbol del repositorio (tecla M)')}
            className="mb-1 flex w-full items-center justify-between gap-2 rounded px-1 py-0.5 font-mono text-[9px] text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-100"
          >
            <span className="inline-flex items-center gap-1">
              <Compass className="h-2.5 w-2.5 text-indigo-400" />
              <span>{tr('PLANO')}</span>
              <kbd className="rounded bg-zinc-800 px-1 text-[8px] text-zinc-300">M</kbd>
            </span>
            <span className="shrink-0">
              {roomPlan.frames.length + roomPlan.exhibits.length} obj · {roomPlan.doors.length} {tr('pta')}
            </span>
          </button>
          <svg width="140" height="140" viewBox="0 0 140 140" className="block rounded-lg bg-[#07070d]">
            <rect
              x="16"
              y="16"
              width="108"
              height="108"
              rx="4"
              fill="#0e0e18"
              stroke={roomPlan.accentColor}
              strokeOpacity="0.45"
              strokeWidth="1.5"
            />
            <line
              x1="70"
              y1="22"
              x2="70"
              y2="118"
              stroke={roomPlan.accentColor}
              strokeOpacity="0.18"
              strokeDasharray="3 3"
              strokeWidth="1"
            />
            {roomPlan.frames.map((f) => {
              const mx = f.wall === 'west' ? 18 : 122;
              const my = 70 + (f.z / Math.max(1, roomPlan.roomDepth)) * 108;
              return (
                <rect
                  key={`mm-${f.id}`}
                  x={mx - 1.5}
                  y={my - 4}
                  width="3"
                  height="8"
                  rx="1"
                  fill={f.heatColor ?? f.file.languageColor}
                  opacity={roomPlan.hasActiveFilter && !f.matched ? 0.2 : 0.95}
                />
              );
            })}
            {roomPlan.exhibits.map((ex) => {
              const mx = 70 + (ex.x / Math.max(1, roomPlan.roomWidth)) * 108;
              const my = 70 + (ex.z / Math.max(1, roomPlan.roomDepth)) * 108;
              return (
                <rect
                  key={`mm-${ex.id}`}
                  x={mx - 3}
                  y={my - 3}
                  width="6"
                  height="6"
                  rx={ex.kind === 'pedestal' ? 3 : 1}
                  fill={ex.heatColor ?? ex.file.languageColor}
                  opacity={roomPlan.hasActiveFilter && !ex.matched ? 0.2 : 0.95}
                />
              );
            })}
            {roomPlan.doors.map((d) => {
              const mx = 70 + (d.x / Math.max(1, roomPlan.roomWidth)) * 108;
              const my = d.wall === 'north' ? 16 : 124;
              return (
                <rect
                  key={`mm-${d.id}`}
                  x={mx - 6}
                  y={my - 2.5}
                  width="12"
                  height="5"
                  rx="1.5"
                  fill={d.heatColor ?? d.accentColor}
                  className="cursor-pointer"
                  onClick={() => {
                    stopAutoTour();
                    triggerRoomTransition(d.destination);
                  }}
                >
                  <title>{tr('{0} — Clic para ir', d.label)}</title>
                </rect>
              );
            })}
            <g ref={minimapPlayerRef} transform="translate(70, 108) rotate(0)">
              <path d="M 0 0 L -8 -16 L 8 -16 Z" fill="#818cf8" fillOpacity="0.28" />
              <circle cx="0" cy="0" r="3.5" fill="#ffffff" stroke="#818cf8" strokeWidth="1.5" />
            </g>
          </svg>
        </div>
      </div>

      {/* Center-Bottom: Dynamic Aimed Object Inspection Prompt */}
      {aimedTarget && tourIndex < 0 && (
        <div
          className={`pointer-events-none absolute left-1/2 z-20 flex -translate-x-1/2 items-center gap-2.5 rounded-xl border border-indigo-400/45 bg-[#0e0e18]/95 px-3.5 py-2 text-xs shadow-2xl backdrop-blur-md ${
            isFullscreen ? 'bottom-11' : 'bottom-14'
          }`}
        >
          {aimedTarget.kind === 'door' ? (
            <>
              <DoorOpen className="h-4 w-4 shrink-0" style={{ color: aimedTarget.door.heatColor ?? aimedTarget.door.accentColor }} />
              <div>
                <div className="font-mono font-semibold text-white">
                  {aimedTarget.door.label}
                  {aimedTarget.door.heatCount > 0 && (
                    <span className="ml-1.5 text-[10px] text-orange-300">
                      🔥 {aimedTarget.door.heatCount}
                    </span>
                  )}
                </div>
                <div className="text-[10px] text-zinc-400">
                  {aimedTarget.door.previewSummary || aimedTarget.door.subtitle}
                </div>
              </div>
              <span className="ml-1 rounded-md border border-indigo-400/40 bg-indigo-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-indigo-100">
                {tr('Clic / E → Entrar')}
              </span>
            </>
          ) : aimedTarget.kind === 'frame' ? (
            <>
              <ImageIcon className="h-4 w-4 shrink-0" style={{ color: aimedTarget.frame.file.languageColor }} />
              <div>
                <div className="font-mono font-semibold text-white">{aimedTarget.frame.file.name}</div>
                <div className="text-[10px] text-zinc-400">
                  {translateLabel(aimedTarget.frame.file.language)} · {aimedTarget.frame.metricLabel}
                </div>
              </div>
              <span className="ml-1 rounded-md border border-teal-400/40 bg-teal-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-teal-100">
                {isSvgPath(aimedTarget.frame.file.path) ? tr('Clic / E → Ver SVG') : tr('Clic / E → Ver imagen')}
              </span>
            </>
          ) : (
            <>
              <FileCode2 className="h-4 w-4 shrink-0" style={{ color: aimedTarget.exhibit.heatColor ?? aimedTarget.exhibit.file.languageColor }} />
              <div>
                <div className="font-mono font-semibold text-white">
                  {aimedTarget.exhibit.file.name}
                  {aimedTarget.exhibit.isLargestInRoom && (
                    <span className="ml-1.5 text-[10px] text-amber-300">{tr('★ Mayor')}</span>
                  )}
                  {aimedTarget.exhibit.heatCount > 0 && (
                    <span className="ml-1.5 text-[10px] text-orange-300">
                      🔥 {aimedTarget.exhibit.heatCount}
                    </span>
                  )}
                </div>
                <div className="text-[10px] text-zinc-400">
                  {translateLabel(aimedTarget.exhibit.file.language)} · {aimedTarget.exhibit.metricLabel} ·{' '}
                  {formatBytes(aimedTarget.exhibit.file.size)}
                </div>
              </div>
              <span className="ml-1 rounded-md border border-indigo-400/40 bg-indigo-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-indigo-100">
                {isGltfModelPath(aimedTarget.exhibit.file.path)
                  ? tr('Clic / E → Inspeccionar 3D')
                  : isHdriPath(aimedTarget.exhibit.file.path)
                    ? tr('Clic / E → Ver entorno 360°')
                    : isPlayableAudioPath(aimedTarget.exhibit.file.path)
                      ? tr('Clic / E → Reproducir audio')
                      : isPlayableVideoPath(aimedTarget.exhibit.file.path)
                        ? tr('Clic / E → Reproducir vídeo')
                        : isPreviewableImagePath(aimedTarget.exhibit.file.path)
                          ? tr('Clic / E → Ver imagen')
                          : tr('Clic / E → Abrir')}
              </span>
            </>
          )}
        </div>
      )}

      {/* Guided Auto-Walk Tour Control Bar */}
      {tourIndex >= 0 && tourStops[tourIndex] && (
        <WalkAutoTourBar
          stop={tourStops[tourIndex]}
          index={tourIndex}
          total={tourStops.length}
          playing={tourPlaying}
          isFullscreen={isFullscreen}
          onStep={stepAutoTour}
          onTogglePlay={() => setTourPlaying((p) => !p)}
          onStop={stopAutoTour}
        />
      )}

      {/* Bottom-Left: Subtle Controls Legend */}
      <div
        className={`pointer-events-none absolute left-3 z-10 hidden items-center gap-1.5 rounded-lg border border-zinc-800/80 bg-[#0b0b12]/90 px-2.5 py-1 font-mono text-[10px] text-zinc-300 backdrop-blur-sm md:inline-flex ${
          isFullscreen ? 'bottom-3' : 'bottom-14'
        }`}
      >
        <MousePointerClick className="h-3 w-3 text-indigo-400" />
        <span>
          {tr('WASD: caminar · Espacio/C: saltar/agachar · Tab: aérea · T: buscar · M: mapa · L: luz · E: abrir · I: inspector')}
        </span>
      </div>

      {/* Quick-Teleport Search Modal (`T`) */}
      {teleportOpen && (
        <WalkTeleportModal
          entries={searchCatalog}
          onSelect={(entry: WalkSearchEntry) => {
            setTeleportOpen(false);
            stopAutoTour();
            triggerRoomTransition(entry.location, entry.targetId);
          }}
          onClose={() => setTeleportOpen(false)}
        />
      )}

      {/* Expanded Room Floorplan & Repo Tree Map Modal (`M`) */}
      {mapOpen && (
        <WalkExpandedMapModal
          roomPlan={roomPlan}
          visibleRepos={visibleRepos}
          heat={heat}
          playerPos={{ x: playerRef.current.x, z: playerRef.current.z, yaw: playerRef.current.yaw }}
          onTeleportLocation={(dest) => {
            stopAutoTour();
            triggerRoomTransition(dest);
          }}
          onApproachInRoom={(targetId) => {
            stopAutoTour();
            setAerialMode(false);
            glideTargetRef.current = computeApproachSpawn(roomPlan, targetId);
          }}
          onClose={() => setMapOpen(false)}
        />
      )}

      {/* Empty Room Friendly Notice */}
      {roomPlan.doors.filter((d) => d.role === 'child' || d.role === 'repo').length === 0 &&
        roomPlan.frames.length === 0 &&
        roomPlan.exhibits.length === 0 && (
          <div className="pointer-events-none absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 rounded-xl border border-zinc-800 bg-[#0e0e17]/90 px-4 py-3 text-center text-xs text-zinc-300 backdrop-blur-md">
            {tr('Esta carpeta no contiene archivos directos ni subcarpetas (')}{formatExactInt(roomPlan.totalFilesInDir)}).
          </div>
        )}
    </div>
  );
}
