import {
  ArrowLeft,
  ChevronRight,
  Compass,
  Crosshair,
  DoorOpen,
  FileCode2,
  Image as ImageIcon,
  Layers,
  Maximize2,
  Minimize2,
  MousePointerClick,
  PanelRightClose,
  PanelRightOpen,
} from 'lucide-react';
import { type MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import type { AtlasFileEntry, AtlasRepoModel, AtlasSizeMetric } from '../../types/github';
import { fetchAtlasFileCode, fetchAtlasFileImage } from '../../services/atlasCodeFetcher';
import {
  buildGalleryRoomPlan,
  resolveWalkMovement,
  type GalleryDoorPlan,
  type GalleryFloorExhibitPlan,
  type GalleryFramePlan,
  type GalleryLocation,
  type GalleryPedestalEmblem,
  type GalleryRoomPlan,
} from '../../utils/atlasGalleryLayout';
import { formatBytes, formatExactInt, isPreviewableImagePath, isSvgPath } from '../../utils/codeAtlas';
import { usePanelVisible } from '../ModePanel';

interface CodeAtlasWalkCanvasProps {
  visibleRepos: AtlasRepoModel[];
  reposByFullName: Map<string, AtlasRepoModel>;
  location: GalleryLocation;
  metric: AtlasSizeMetric;
  languageFilter: string | null;
  searchQuery: string;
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
const WALK_SPEED = 4.1;
const SPRINT_SPEED = 7.2;

function clipText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 2 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

function createFloorGridTexture(accentHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0a0a11';
  ctx.fillRect(0, 0, 256, 256);

  // Subtle architectural tile seams
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, 254, 254);

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.04)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(128, 0);
  ctx.lineTo(128, 256);
  ctx.moveTo(0, 128);
  ctx.lineTo(256, 128);
  ctx.stroke();

  // Tiny luminous node cross at intersection
  ctx.fillStyle = `${accentHex}55`;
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

function createDoorSignTexture(door: GalleryDoorPlan): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 176;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0c0c15';
  ctx.fillRect(0, 0, 512, 176);

  ctx.strokeStyle = door.accentColor;
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, 506, 170);

  // Top glow bar
  ctx.fillStyle = door.accentColor;
  ctx.fillRect(14, 14, 484, 6);

  // Main door label
  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 38px "JetBrains Mono", ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(clipText(ctx, door.label, 468), 256, 72);

  // Subtitle metrics
  ctx.fillStyle = '#a1a1aa';
  ctx.font = '500 22px "Inter", system-ui, sans-serif';
  ctx.fillText(clipText(ctx, door.subtitle, 468), 256, 118);

  // Language composition strip if available
  if (door.languageStrip.length > 0) {
    const stripX = 36;
    const stripW = 440;
    const stripY = 148;
    const stripH = 10;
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
  ctx.fillText(file.language.toUpperCase(), 256, 138);

  ctx.fillStyle = '#e4e4e7';
  ctx.font = '600 22px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(clipText(ctx, file.name, 440), 256, 182);

  ctx.fillStyle = '#71717a';
  ctx.font = '500 18px "Inter", system-ui, sans-serif';
  ctx.fillText(`Cargando vista previa · ${formatBytes(file.size)}`, 256, 224);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createMonolithScreenTexture(
  file: AtlasFileEntry,
  metricLabel: string,
  codeLines?: string[]
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 448;
  canvas.height = 576;
  const ctx = canvas.getContext('2d')!;

  // Deep terminal surface
  ctx.fillStyle = '#080910';
  ctx.fillRect(0, 0, 448, 576);

  // Subtle scanline / header chrome
  ctx.fillStyle = '#11121e';
  ctx.fillRect(0, 0, 448, 108);

  ctx.fillStyle = file.languageColor;
  ctx.fillRect(0, 0, 448, 8);

  // Filename & language metrics
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 26px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(clipText(ctx, file.name, 404), 22, 46);

  ctx.fillStyle = file.languageColor;
  ctx.font = '600 18px "Inter", system-ui, sans-serif';
  ctx.fillText(file.language, 22, 82);
  const langW = ctx.measureText(file.language).width;

  ctx.fillStyle = '#a1a1aa';
  ctx.font = '500 18px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(clipText(ctx, ` · ${metricLabel} · ${formatBytes(file.size)}`, 396 - langW), 22 + langW, 82);

  ctx.strokeStyle = `${file.languageColor}66`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 108);
  ctx.lineTo(448, 108);
  ctx.stroke();

  // Live syntax-colored code preview lines (or abstract terminal lines while fetching)
  ctx.font = '500 16px "JetBrains Mono", ui-monospace, monospace';
  const linesToDraw =
    codeLines && codeLines.length > 0
      ? codeLines.slice(0, 16)
      : [
          `// ${file.path}`,
          `// ${file.language} · ${metricLabel}`,
          '',
          'Cargando vista previa de código…',
          '',
          'Pulsa Clic o [E] para abrir',
          'el visor completo en página.',
        ];

  linesToDraw.forEach((raw, idx) => {
    const y = 136 + idx * 25;
    if (y > 545) return;
    ctx.fillStyle = '#3f3f46';
    ctx.fillText(String(idx + 1).padStart(2, ' '), 16, y);

    const trimmed = raw.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('/*')) {
      ctx.fillStyle = '#71717a';
    } else if (/^(import|export|from|const|let|fn|pub|def|class|struct|interface|return)\b/.test(trimmed)) {
      ctx.fillStyle = '#c4b5fd';
    } else {
      ctx.fillStyle = '#e4e4e7';
    }
    ctx.fillText(clipText(ctx, raw.replace(/\t/g, '  '), 380), 50, y);
  });

  // Bottom prompt ribbon
  ctx.fillStyle = `${file.languageColor}22`;
  ctx.fillRect(0, 536, 448, 40);
  ctx.fillStyle = '#e4e4e7';
  ctx.textAlign = 'center';
  ctx.font = '600 16px "Inter", system-ui, sans-serif';
  ctx.fillText('Clic o [E] → Abrir visor completo', 224, 557);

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

function disposeObject3D(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) geometries.add(mesh.geometry);
    const mat = mesh.material;
    if (Array.isArray(mat)) {
      for (const m of mat) materials.add(m);
    } else if (mat) {
      materials.add(mat);
    }
  });

  for (const m of materials) {
    const std = m as THREE.MeshStandardMaterial;
    if (std.map) textures.add(std.map);
    if (std.emissiveMap) textures.add(std.emissiveMap);
    m.dispose();
  }
  for (const t of textures) t.dispose();
  for (const g of geometries) g.dispose();
}

export default function CodeAtlasWalkCanvas({
  visibleRepos,
  reposByFullName,
  location,
  metric,
  languageFilter,
  searchQuery,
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

  const [webglError, setWebglError] = useState<string | null>(null);
  const [pointerLocked, setPointerLocked] = useState(false);
  const [pendingFpsResume, setPendingFpsResume] = useState(false);
  const pendingFpsResumeRef = useRef(false);
  const [aimedTarget, setAimedTarget] = useState<WalkTarget | null>(null);
  const [fading, setFading] = useState(false);

  const roomPlan: GalleryRoomPlan = useMemo(
    () =>
      buildGalleryRoomPlan({
        visibleRepos,
        location,
        metric,
        languageFilter,
        searchQuery,
      }),
    [visibleRepos, location, metric, languageFilter, searchQuery]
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
    resumeFpsRef.current = () => attemptPointerLock(true);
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
    bobPhase: 0,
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

  const triggerRoomTransition = useCallback((destination: GalleryLocation) => {
    if (transitioningRef.current) return;
    transitioningRef.current = true;
    setFading(true);
    window.setTimeout(() => {
      propsRef.current.onNavigateLocation(destination);
      window.setTimeout(() => {
        setFading(false);
        transitioningRef.current = false;
      }, 110);
    }, 130);
  }, []);

  const activateTarget = useCallback(
    (target: WalkTarget) => {
      if (target.kind === 'door') {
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
      propsRef.current.onSelectFile?.(repo.fullName, file);
      propsRef.current.onOpenFile(repo, file, { wasFpsLocked });
    },
    [triggerRoomTransition]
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
      setWebglError('Tu navegador no pudo iniciar WebGL para el modo Recorrer 3D.');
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
        }
        dragLookRef.current.lastX = e.clientX;
        dragLookRef.current.lastY = e.clientY;
        const p = playerRef.current;
        p.yaw -= dx * 0.0042;
        p.pitch = Math.max(-1.18, Math.min(1.18, p.pitch - dy * 0.0038));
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
        code === 'ShiftRight'
      ) {
        keysRef.current.add(code);
        if (code.startsWith('Arrow')) e.preventDefault();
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
      setWebglError('Se perdió el contexto WebGL.');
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

      // 1. Walk movement with axis-separated wall & exhibit sliding
      const keys = keysRef.current;
      let moveF = 0;
      let moveR = 0;
      if (keys.has('KeyW') || keys.has('ArrowUp')) moveF += 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) moveF -= 1;
      if (keys.has('KeyD') || keys.has('ArrowRight')) moveR += 1;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) moveR -= 1;

      const moving = moveF !== 0 || moveR !== 0;
      if (moving && !transitioningRef.current) {
        const len = Math.hypot(moveF, moveR);
        moveF /= len;
        moveR /= len;
        const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? SPRINT_SPEED : WALK_SPEED;

        // Forward vector in XZ plane for YXZ Euler yaw (yaw=0 looks along -Z)
        forwardVec.set(-Math.sin(p.yaw), 0, -Math.cos(p.yaw));
        rightVec.set(Math.cos(p.yaw), 0, -Math.sin(p.yaw));

        const targetX = p.x + (forwardVec.x * moveF + rightVec.x * moveR) * speed * dt;
        const targetZ = p.z + (forwardVec.z * moveF + rightVec.z * moveR) * speed * dt;
        const resolved = resolveWalkMovement({ x: p.x, z: p.z }, { x: targetX, z: targetZ }, plan);
        p.x = resolved.x;
        p.z = resolved.z;
        p.bobPhase += dt * (speed > 5 ? 11.5 : 8.2);

        // Automatic walk-through doorway trigger after brief spawn grace period
        if (ts - p.spawnAtMs > 850) {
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

      const bobOffset = !reducedMotion && moving ? Math.sin(p.bobPhase) * 0.032 : 0;
      camera.position.set(p.x, EYE_HEIGHT + bobOffset, p.z);
      camera.rotation.y = p.yaw;
      camera.rotation.x = p.pitch;

      // 2. Gentle levitation & rotation for pedestal emblems
      const tSec = ts * 0.001;
      for (const item of animatedEmblemsRef.current) {
        if (!reducedMotion) {
          item.mesh.rotation.y = tSec * 0.85 + item.phase;
          item.mesh.position.y = item.baseY + Math.sin(tSec * 2.0 + item.phase) * 0.055;
        }
      }

      // 3. Interactive raycast highlight (center reticle in Pointer Lock, cursor otherwise)
      const isLocked = document.pointerLockElement === renderer.domElement;
      const hitEntry = isLocked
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
        disposeObject3D(roomGroupRef.current);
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
  }, [activateTarget, triggerRoomTransition, attemptPointerLock, clearPendingFpsResume]);

  // Rebuild 3D architectural room whenever roomPlan changes (disposing previous room cleanly!)
  useEffect(() => {
    const roomGroup = roomGroupRef.current;
    if (!roomGroup) return;

    const controller = new AbortController();
    const extraTextures: THREE.Texture[] = [];

    // Dispose old room GPU assets completely
    disposeObject3D(roomGroup);
    roomGroup.clear();
    interactiveMapRef.current.clear();
    animatedEmblemsRef.current = [];
    aimedIdRef.current = null;
    setAimedTarget(null);

    // Position player cleanly at South spawn facing North into the gallery
    playerRef.current = {
      x: roomPlan.spawn.x,
      z: roomPlan.spawn.z,
      yaw: roomPlan.spawn.yaw,
      pitch: -0.04,
      bobPhase: 0,
      spawnAtMs: performance.now(),
    };

    const { roomWidth: W, roomDepth: D, roomHeight: H, accentColor } = roomPlan;
    const halfW = W / 2;
    const halfD = D / 2;
    const accent = new THREE.Color(accentColor);

    // ---- Lighting ----
    const hemi = new THREE.HemisphereLight('#dbeafe', '#13131f', 1.25);
    const dirLight = new THREE.DirectionalLight('#f8fafc', 0.85);
    dirLight.position.set(4, H + 4, 5);
    roomGroup.add(hemi, dirLight);

    // Overhead spine point lights for crisp gallery depth & reflection
    const lightCount = Math.max(2, Math.min(4, Math.ceil(D / 8)));
    for (let i = 0; i < lightCount; i += 1) {
      const lz = -halfD + ((i + 0.5) / lightCount) * D;
      const pt = new THREE.PointLight('#eef2ff', 8.5, 22, 1.5);
      pt.position.set(0, H - 0.65, lz);
      roomGroup.add(pt);
    }

    // ---- Architectural Shell (Floor, Ceiling, Walls, Pilasters & LED Strips) ----
    const floorTex = createFloorGridTexture(accentColor);
    floorTex.repeat.set(Math.max(4, Math.round(W / 1.6)), Math.max(4, Math.round(D / 1.6)));
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(W, D),
      new THREE.MeshStandardMaterial({
        map: floorTex,
        roughness: 0.42,
        metalness: 0.22,
      })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.userData.blocksRaycast = true;
    roomGroup.add(floor);

    // Glowing central promenade guide rails on the floor
    const railMat = new THREE.MeshStandardMaterial({
      color: accent,
      emissive: accent,
      emissiveIntensity: 0.72,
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
      new THREE.MeshStandardMaterial({ color: '#0b0b12', roughness: 0.9, metalness: 0.08 })
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.y = H;
    roomGroup.add(ceiling);

    const skylightMat = new THREE.MeshStandardMaterial({
      color: '#e2e8f0',
      emissive: '#c7d2fe',
      emissiveIntensity: 0.95,
      roughness: 0.2,
    });
    const skylightStrip = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.06, Math.max(4, D - 3.2)), skylightMat);
    skylightStrip.position.set(0, H - 0.04, 0);
    roomGroup.add(skylightStrip);

    // Four matte obsidian walls
    const wallMat = new THREE.MeshStandardMaterial({
      color: '#12121c',
      roughness: 0.82,
      metalness: 0.14,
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

    // Baseboard & upper cornice LED strips tinted in room depth level color
    const ledMat = new THREE.MeshStandardMaterial({
      color: accent,
      emissive: accent,
      emissiveIntensity: 0.85,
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
      color: '#181825',
      roughness: 0.65,
      metalness: 0.25,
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
      roomPlan.totalWings > 1 ? `${roomPlan.title} · Ala ${roomPlan.wing + 1}/${roomPlan.totalWings}` : roomPlan.title,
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
      color: '#171723',
      roughness: 0.45,
      metalness: 0.45,
    });

    for (const door of roomPlan.doors) {
      const doorGrp = new THREE.Group();
      doorGrp.position.set(door.x, 0, door.z);
      doorGrp.rotation.y = door.yaw;
      doorGrp.userData.walkTargetId = door.id;

      const dimmed = roomPlan.hasActiveFilter && !door.matched;
      const dColor = new THREE.Color(door.accentColor);
      const baseEmissive = dimmed ? 0.14 : 0.78;
      const rimMat = new THREE.MeshStandardMaterial({
        color: dColor,
        emissive: dColor,
        emissiveIntensity: baseEmissive,
        roughness: 0.25,
        metalness: 0.35,
      });

      const dw = door.width;
      const dh = door.height;

      // Dark outer casing
      const leftPost = new THREE.Mesh(new THREE.BoxGeometry(0.16, dh, 0.24), frameDarkMat);
      leftPost.position.set(-dw / 2, dh / 2, 0.06);
      const rightPost = new THREE.Mesh(new THREE.BoxGeometry(0.16, dh, 0.24), frameDarkMat);
      rightPost.position.set(dw / 2, dh / 2, 0.06);
      const topBeam = new THREE.Mesh(new THREE.BoxGeometry(dw + 0.16, 0.18, 0.26), frameDarkMat);
      topBeam.position.set(0, dh + 0.06, 0.06);

      // Luminous inner arch strips
      const leftNeon = new THREE.Mesh(new THREE.BoxGeometry(0.045, dh - 0.04, 0.06), rimMat);
      leftNeon.position.set(-dw / 2 + 0.09, dh / 2, 0.16);
      const rightNeon = new THREE.Mesh(new THREE.BoxGeometry(0.045, dh - 0.04, 0.06), rimMat);
      rightNeon.position.set(dw / 2 - 0.09, dh / 2, 0.16);
      const topNeon = new THREE.Mesh(new THREE.BoxGeometry(dw - 0.14, 0.05, 0.06), rimMat);
      topNeon.position.set(0, dh - 0.02, 0.16);

      // Recessed depth portal panel
      const portalTex = createPortalInteriorTexture(door.accentColor);
      const portalPane = new THREE.Mesh(
        new THREE.PlaneGeometry(dw - 0.2, dh - 0.06),
        new THREE.MeshBasicMaterial({
          map: portalTex,
          transparent: dimmed,
          opacity: dimmed ? 0.35 : 1,
        })
      );
      portalPane.position.set(0, dh / 2, 0.08);

      // Overhead luminous door signboard
      const signTex = createDoorSignTexture(door);
      const signMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(dw + 0.36, 0.82),
        new THREE.MeshBasicMaterial({
          map: signTex,
          transparent: dimmed,
          opacity: dimmed ? 0.35 : 1,
        })
      );
      signMesh.position.set(0, dh + 0.58, 0.16);

      // Floor welcome threshold strip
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
      const fColor = new THREE.Color(frame.file.languageColor);
      const baseEmissive = dimmed ? 0.1 : 0.62;
      const trimMat = new THREE.MeshStandardMaterial({
        color: fColor,
        emissive: fColor,
        emissiveIntensity: baseEmissive,
        roughness: 0.25,
      });

      const fw = frame.width;
      const fh = frame.height;

      // Gallery dark beveled frame backing
      const backing = new THREE.Mesh(new THREE.BoxGeometry(fw + 0.18, fh + 0.18, 0.1), frameDarkMat);
      backing.position.set(0, 0, 0.04);

      // Glowing outer accent border
      const topTrim = new THREE.Mesh(new THREE.BoxGeometry(fw + 0.2, 0.035, 0.12), trimMat);
      topTrim.position.set(0, fh / 2 + 0.095, 0.05);
      const botTrim = new THREE.Mesh(new THREE.BoxGeometry(fw + 0.2, 0.035, 0.12), trimMat);
      botTrim.position.set(0, -fh / 2 - 0.095, 0.05);

      // Gallery lamp bar above the painting
      const lamp = new THREE.Mesh(
        new THREE.BoxGeometry(fw * 0.55, 0.04, 0.22),
        new THREE.MeshStandardMaterial({
          color: '#27273a',
          emissive: '#f8fafc',
          emissiveIntensity: dimmed ? 0.12 : 0.55,
        })
      );
      lamp.position.set(0, fh / 2 + 0.24, 0.18);

      // Artwork canvas plane (starts with crisp placeholder, upgrades asynchronously with real image!)
      const placeholderTex = createArtworkPlaceholderTexture(frame.file);
      const artMat = new THREE.MeshBasicMaterial({
        map: placeholderTex,
        transparent: dimmed,
        opacity: dimmed ? 0.25 : 1,
      });
      const artMesh = new THREE.Mesh(new THREE.PlaneGeometry(fw, fh), artMat);
      artMesh.position.set(0, 0, 0.105);

      // Museum placard underneath
      const placardTex = createPlacardTexture(
        frame.file.name,
        frame.file.language,
        frame.metricLabel,
        frame.file.languageColor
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

      // Progressive lazy texture fetch ONLY for frames in this current wing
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

                // Fit image cleanly inside frame preserving exact aspect ratio (never stretched!)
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
          .catch(() => {
            // Keep clean placeholder silently
          });
      }
    }

    // ---- 3. Floor Exhibits (Height-Scaled Code Monoliths & Illuminated Pedestals) ----
    for (let idx = 0; idx < roomPlan.exhibits.length; idx += 1) {
      const ex = roomPlan.exhibits[idx];
      const exGrp = new THREE.Group();
      exGrp.position.set(ex.x, 0, ex.z);
      exGrp.rotation.y = ex.yaw;
      exGrp.userData.walkTargetId = ex.id;

      const dimmed = roomPlan.hasActiveFilter && !ex.matched;
      const eColor = new THREE.Color(ex.file.languageColor);
      const baseEmissive = dimmed ? 0.1 : 0.58;
      const glowMat = new THREE.MeshStandardMaterial({
        color: eColor,
        emissive: eColor,
        emissiveIntensity: baseEmissive,
        roughness: 0.25,
        metalness: 0.35,
      });

      if (ex.kind === 'monolith') {
        const mw = ex.width;
        const md = ex.depth;
        const mh = ex.height;

        // Stepped obsidian base
        const plinth = new THREE.Mesh(
          new THREE.BoxGeometry(mw + 0.24, 0.24, md + 0.24),
          frameDarkMat
        );
        plinth.position.set(0, 0.12, 0);

        const collar = new THREE.Mesh(new THREE.BoxGeometry(mw + 0.12, 0.04, md + 0.12), glowMat);
        collar.position.set(0, 0.26, 0);

        // Tall luminous prism stele (height encodes LOC / bytes!)
        const bodyMat = new THREE.MeshStandardMaterial({
          color: '#10111c',
          emissive: eColor,
          emissiveIntensity: dimmed ? 0.04 : 0.14,
          roughness: 0.3,
          metalness: 0.45,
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

        // Front holographic terminal screen
        const screenH = Math.min(1.38, Math.max(0.95, mh - 0.55));
        const screenW = mw - 0.12;
        const screenTex = createMonolithScreenTexture(ex.file, ex.metricLabel);
        const screenMat = new THREE.MeshBasicMaterial({
          map: screenTex,
          transparent: dimmed,
          opacity: dimmed ? 0.25 : 1,
        });
        const screen = new THREE.Mesh(new THREE.PlaneGeometry(screenW, screenH), screenMat);
        screen.position.set(0, Math.min(mh - screenH / 2 - 0.14, 1.58), md / 2 + 0.012);

        // Top glowing beacon cap
        const cap = new THREE.Mesh(new THREE.BoxGeometry(mw + 0.04, 0.045, md + 0.04), glowMat);
        cap.position.set(0, mh + 0.02, 0);

        exGrp.add(plinth, collar, body, edges, screen, cap);
        roomGroup.add(exGrp);

        interactiveMapRef.current.set(ex.id, {
          target: { kind: 'exhibit', id: ex.id, exhibit: ex },
          group: exGrp,
          highlightMaterials: [glowMat, bodyMat],
          baseEmissiveIntensity: baseEmissive,
        });

        // Lazily hydrate monolith terminal screen with actual source lines (0 quota CDN / demo!)
        const repo = propsRef.current.reposByFullName.get(ex.repoFullName.toLowerCase());
        if (repo && idx < 12) {
          void fetchAtlasFileCode(repo, ex.file, controller.signal)
            .then((res) => {
              if (controller.signal.aborted || res.status !== 'ready') return;
              const liveTex = createMonolithScreenTexture(ex.file, ex.metricLabel, res.lines);
              extraTextures.push(liveTex);
              screenMat.map = liveTex;
              screenMat.needsUpdate = true;
            })
            .catch(() => {
              // Keep base monolith telemetry screen
            });
        }
      } else {
        // Illuminated Museum Pedestal + Vitrine + Floating 3D Emblem
        const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.04, 0.92), frameDarkMat);
        plinth.position.set(0, 0.52, 0);

        const collar = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.045, 0.96), glowMat);
        collar.position.set(0, 1.05, 0);

        const vitrine = new THREE.Mesh(
          new THREE.BoxGeometry(0.84, 0.96, 0.84),
          new THREE.MeshPhysicalMaterial({
            color: '#e2e8f0',
            transparent: true,
            opacity: dimmed ? 0.06 : 0.14,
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
            opacity: dimmed ? 0.18 : 0.7,
          })
        );
        vitrineEdges.position.copy(vitrine.position);

        const emblem = buildEmblemMesh(ex.emblem ?? 'binary', ex.file.languageColor);
        emblem.position.set(0, 1.56, 0);
        animatedEmblemsRef.current.push({
          mesh: emblem,
          baseY: 1.56,
          phase: idx * 0.9,
        });

        const placardTex = createPlacardTexture(
          ex.file.name,
          ex.file.language,
          formatBytes(ex.file.size),
          ex.file.languageColor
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

        exGrp.add(plinth, collar, vitrine, vitrineEdges, emblem, placard);
        roomGroup.add(exGrp);

        interactiveMapRef.current.set(ex.id, {
          target: { kind: 'exhibit', id: ex.id, exhibit: ex },
          group: exGrp,
          highlightMaterials: [glowMat],
          baseEmissiveIntensity: baseEmissive,
        });
      }
    }

    return () => {
      controller.abort();
      for (const tex of extraTextures) tex.dispose();
    };
  }, [roomPlan]);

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
          Volver a 2D
        </button>
      </div>
    );
  }

  const parentDoor = roomPlan.doors.find((d) => d.role === 'parent' || d.role === 'lobby') ?? null;

  return (
    <div className="relative h-full w-full select-none overflow-hidden bg-[#07070d]">
      {/* Live Three.js First-Person Canvas Container */}
      <div ref={containerRef} className="h-full w-full" aria-label="Galería 3D en primera persona" />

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
          className="pointer-events-auto absolute left-1/2 top-14 z-20 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-indigo-400/50 bg-[#0d0d17]/92 px-3 py-1.5 text-[11px] font-medium text-indigo-100 shadow-xl backdrop-blur-md transition-colors hover:bg-indigo-500/25"
        >
          <Crosshair className="h-3.5 w-3.5 text-indigo-300" />
          Haz clic en la escena para retomar cámara FPS
        </button>
      )}

      {/* Top-Left: Interactive Breadcrumb Navigation & Wing Switcher */}
      <div className="pointer-events-auto absolute left-3 top-3 z-20 flex max-w-[calc(100%-290px)] flex-wrap items-center gap-1.5">
        {parentDoor && (
          <button
            type="button"
            onClick={() => triggerRoomTransition(parentDoor.destination)}
            title="Subir a la sala anterior (tecla B)"
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-700/90 bg-[#0d0d16]/90 px-2 py-1 text-[11px] font-medium text-zinc-200 backdrop-blur-md hover:border-indigo-400/60 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Subir
          </button>
        )}

        <nav
          aria-label="Ruta actual en la galería 3D"
          className="flex flex-wrap items-center gap-0.5 rounded-lg border border-zinc-800/90 bg-[#0d0d16]/88 px-2.5 py-1 font-mono text-[11px] text-zinc-300 shadow-lg backdrop-blur-md"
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
                  onClick={() => !isCurrent && triggerRoomTransition(crumb.location)}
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

        {roomPlan.totalWings > 1 && roomPlan.location.kind === 'dir' && (
          <div className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/40 bg-[#0e0e19]/92 px-2 py-1 font-mono text-[10px] text-indigo-200 backdrop-blur-md">
            <Layers className="h-3 w-3" />
            <button
              type="button"
              disabled={roomPlan.wing === 0}
              onClick={() =>
                roomPlan.location.kind === 'dir' &&
                triggerRoomTransition({ ...roomPlan.location, wing: roomPlan.wing - 1 })
              }
              className="rounded px-1 hover:bg-zinc-800 disabled:opacity-35"
              title="Ala anterior"
            >
              ‹
            </button>
            <span>
              Ala {roomPlan.wing + 1}/{roomPlan.totalWings}
            </span>
            <button
              type="button"
              disabled={roomPlan.wing >= roomPlan.totalWings - 1}
              onClick={() =>
                roomPlan.location.kind === 'dir' &&
                triggerRoomTransition({ ...roomPlan.location, wing: roomPlan.wing + 1 })
              }
              className="rounded px-1 hover:bg-zinc-800 disabled:opacity-35"
              title="Siguiente ala"
            >
              ›
            </button>
          </div>
        )}
      </div>

      {/* Top-Right: Live Overhead Room Minimap + FPS Lock + Inspector + Fullscreen */}
      <div className="pointer-events-auto absolute right-3 top-3 z-20 flex flex-col items-end gap-2">
        <div className="flex items-center gap-1 rounded-xl border border-zinc-800/90 bg-zinc-950/88 p-1 backdrop-blur-md">
          <button
            type="button"
            onClick={requestFpsLock}
            aria-pressed={pointerLocked}
            title={
              pointerLocked
                ? 'Soltar ratón de cámara FPS (Esc)'
                : 'Activar cámara libre FPS a pantalla completa (Esc para soltar)'
            }
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
              pointerLocked
                ? 'bg-indigo-500/25 text-indigo-100'
                : 'text-zinc-300 hover:bg-zinc-800 hover:text-white'
            }`}
          >
            <Crosshair className="h-3.5 w-3.5" />
            {pointerLocked ? 'FPS activo' : 'Cámara FPS'}
          </button>
          <button
            type="button"
            onClick={handleToggleInspectorClick}
            aria-pressed={inspectorOpen}
            title={
              inspectorOpen
                ? 'Ocultar panel Inspector (tecla I)'
                : 'Mostrar panel Inspector (tecla I)'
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
            <span>Inspector</span>
          </button>
          <button
            type="button"
            onClick={onToggleFullscreen}
            title={isFullscreen ? 'Salir de pantalla completa (Esc)' : 'Pantalla completa'}
            aria-label={isFullscreen ? 'Salir de pantalla completa' : 'Abrir pantalla completa'}
            className={`inline-flex items-center gap-1 rounded-lg transition-colors ${
              isFullscreen
                ? 'bg-zinc-800/90 px-2 py-1 text-[11px] font-medium text-zinc-100 hover:bg-zinc-700 hover:text-white'
                : 'p-1.5 text-zinc-300 hover:bg-zinc-800 hover:text-white'
            }`}
          >
            {isFullscreen ? (
              <>
                <Minimize2 className="h-3.5 w-3.5" />
                <span>Salir</span>
              </>
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {/* Live 2D Overhead Architectural Minimap */}
        <div className="overflow-hidden rounded-xl border border-zinc-800/90 bg-[#0b0b13]/90 p-1.5 shadow-xl backdrop-blur-md">
          <div className="mb-1 flex items-center justify-between px-1 font-mono text-[9px] text-zinc-400">
            <span className="inline-flex items-center gap-1">
              <Compass className="h-2.5 w-2.5 text-indigo-400" />
              PLANO
            </span>
            <span>
              {roomPlan.frames.length + roomPlan.exhibits.length} obj · {roomPlan.doors.length} pta
            </span>
          </div>
          <svg width="140" height="140" viewBox="0 0 140 140" className="block rounded-lg bg-[#07070d]">
            {/* Room outline */}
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
            {/* Central promenade lane */}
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
            {/* Wall paintings */}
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
                  fill={f.file.languageColor}
                  opacity={roomPlan.hasActiveFilter && !f.matched ? 0.2 : 0.95}
                />
              );
            })}
            {/* Floor monoliths & pedestals */}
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
                  fill={ex.file.languageColor}
                  opacity={roomPlan.hasActiveFilter && !ex.matched ? 0.2 : 0.95}
                />
              );
            })}
            {/* Doors (clickable teleport right from the minimap!) */}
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
                  fill={d.accentColor}
                  className="cursor-pointer"
                  onClick={() => triggerRoomTransition(d.destination)}
                >
                  <title>{`${d.label} — Clic para ir`}</title>
                </rect>
              );
            })}
            {/* Live Player Position + View Cone */}
            <g ref={minimapPlayerRef} transform="translate(70, 108) rotate(0)">
              <path d="M 0 0 L -8 -16 L 8 -16 Z" fill="#818cf8" fillOpacity="0.28" />
              <circle cx="0" cy="0" r="3.5" fill="#ffffff" stroke="#818cf8" strokeWidth="1.5" />
            </g>
          </svg>
        </div>
      </div>

      {/* Center-Bottom: Dynamic Aimed Object Inspection Prompt */}
      {aimedTarget && (
        <div
          className={`pointer-events-none absolute left-1/2 z-20 flex -translate-x-1/2 items-center gap-2.5 rounded-xl border border-indigo-400/45 bg-[#0e0e18]/94 px-3.5 py-2 text-xs shadow-2xl backdrop-blur-md ${
            isFullscreen ? 'bottom-5' : 'bottom-14'
          }`}
        >
          {aimedTarget.kind === 'door' ? (
            <>
              <DoorOpen className="h-4 w-4 shrink-0" style={{ color: aimedTarget.door.accentColor }} />
              <div>
                <div className="font-mono font-semibold text-white">{aimedTarget.door.label}</div>
                <div className="text-[10px] text-zinc-400">{aimedTarget.door.subtitle}</div>
              </div>
              <span className="ml-1 rounded-md border border-indigo-400/40 bg-indigo-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-indigo-100">
                Clic / E → Entrar
              </span>
            </>
          ) : aimedTarget.kind === 'frame' ? (
            <>
              <ImageIcon className="h-4 w-4 shrink-0" style={{ color: aimedTarget.frame.file.languageColor }} />
              <div>
                <div className="font-mono font-semibold text-white">{aimedTarget.frame.file.name}</div>
                <div className="text-[10px] text-zinc-400">
                  {aimedTarget.frame.file.language} · {aimedTarget.frame.metricLabel}
                </div>
              </div>
              <span className="ml-1 rounded-md border border-teal-400/40 bg-teal-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-teal-100">
                {isSvgPath(aimedTarget.frame.file.path) ? 'Clic / E → Ver SVG' : 'Clic / E → Ver imagen'}
              </span>
            </>
          ) : (
            <>
              <FileCode2 className="h-4 w-4 shrink-0" style={{ color: aimedTarget.exhibit.file.languageColor }} />
              <div>
                <div className="font-mono font-semibold text-white">{aimedTarget.exhibit.file.name}</div>
                <div className="text-[10px] text-zinc-400">
                  {aimedTarget.exhibit.file.language} · {aimedTarget.exhibit.metricLabel} ·{' '}
                  {formatBytes(aimedTarget.exhibit.file.size)}
                </div>
              </div>
              <span className="ml-1 rounded-md border border-indigo-400/40 bg-indigo-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-indigo-100">
                {isPreviewableImagePath(aimedTarget.exhibit.file.path)
                  ? 'Clic / E → Ver imagen'
                  : 'Clic / E → Abrir'}
              </span>
            </>
          )}
        </div>
      )}

      {/* Bottom-Left: Subtle Controls Legend */}
      <div
        className={`pointer-events-none absolute left-3 z-10 hidden items-center gap-1.5 rounded-lg border border-zinc-800/80 bg-[#0b0b12]/80 px-2.5 py-1 font-mono text-[10px] text-zinc-400 backdrop-blur-sm md:inline-flex ${
          isFullscreen ? 'bottom-3' : 'bottom-14'
        }`}
      >
        <MousePointerClick className="h-3 w-3 text-indigo-400" />
        <span>
          WASD / Flechas: caminar · Shift: correr · Arrastrar: mirar · Clic / E: abrir · B: subir · I: inspector
        </span>
      </div>

      {/* Empty Room Friendly Notice */}
      {roomPlan.doors.filter((d) => d.role === 'child' || d.role === 'repo').length === 0 &&
        roomPlan.frames.length === 0 &&
        roomPlan.exhibits.length === 0 && (
          <div className="pointer-events-none absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 rounded-xl border border-zinc-800 bg-[#0e0e17]/90 px-4 py-3 text-center text-xs text-zinc-300 backdrop-blur-md">
            Esta carpeta no contiene archivos directos ni subcarpetas ({formatExactInt(roomPlan.totalFilesInDir)}).
          </div>
        )}
    </div>
  );
}
