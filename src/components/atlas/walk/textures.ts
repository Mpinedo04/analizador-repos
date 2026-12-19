import { tr, translateLabel } from '../../../i18n';
import * as THREE from 'three';
import type { AtlasFileEntry } from '../../../types/github';
import type { GalleryDoorPlan } from '../../../utils/atlasGalleryLayout';
import { formatBytes } from '../../../utils/codeAtlas';

function clipText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 2 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

export function createFloorGridTexture(accentHex: string, lightMode: boolean): THREE.CanvasTexture {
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

export function createPortalInteriorTexture(accentHex: string): THREE.CanvasTexture {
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

export function createDoorSignTexture(door: GalleryDoorPlan, lightMode: boolean): THREE.CanvasTexture {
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

export function createRoomBannerTexture(title: string, subtitle: string, accentHex: string): THREE.CanvasTexture {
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

export function createPlacardTexture(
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

export function createArtworkPlaceholderTexture(file: AtlasFileEntry): THREE.CanvasTexture {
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

export function createMonolithScreenTexture(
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
