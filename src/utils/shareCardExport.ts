import { tr, translateLabel, locale } from '../i18n';
import type {
  AtlasLanguageStat,
  AtlasRepoModel,
  AtlasSizeMetric,
  RepoAnalysis,
} from '../types/github';
import { formatBytes, formatExactInt } from './codeAtlas';
import { formatCompactNumber } from './format';
import { getScoreTone } from './healthScore';
import {
  buildRepoEcgProfile,
  sampleEcgWaveform,
  type RepoEcgProfile,
} from './repoPulseEcg';

export type ShareCardTheme = 'telemetry' | 'neon' | 'minimal';
export type ShareCardTone = 'emerald' | 'amber' | 'rose' | 'indigo';

export interface ShareCardBar {
  label: string;
  valueLabel: string;
  pct: number;
  color: string;
}

export interface ShareCardPayload {
  kind: 'radiography' | 'comparator' | 'atlas';
  eyebrow: string;
  title: string;
  subtitle: string;
  badge: string;
  badgeTone: ShareCardTone;
  score?: number;
  kpis: Array<{ label: string; value: string; tone?: ShareCardTone }>;
  bars: ShareCardBar[];
  languages?: Array<{ language: string; color: string; percentage: number }>;
  ecgProfile?: RepoEcgProfile;
  dateLabel: string;
  filename: string;
}

const TONE_HEX: Record<ShareCardTone, string> = {
  emerald: '#34d399',
  amber: '#fbbf24',
  rose: '#fb7185',
  indigo: '#a5b4fc',
};

function todayLabel(): string {
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date());
}

function safeFileSlug(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'repopulse';
}

export function buildRadiographyShareCard(analysis: RepoAnalysis): ShareCardPayload | null {
  const { metadata, metrics, health } = analysis;
  if (!metadata || !metrics || !health) return null;
  const tone = getScoreTone(health.globalScore);
  const ecgProfile = buildRepoEcgProfile({ health, metrics, metadata });

  const bars: ShareCardBar[] = [
    {
      label: tr('Absorción (30d)'),
      valueLabel: `${Math.round(health.pillars.scoreAbsorcion)}/100`,
      pct: health.pillars.scoreAbsorcion,
      color: TONE_HEX[getScoreTone(Math.round(health.pillars.scoreAbsorcion))],
    },
    {
      label: tr('Carga PRs'),
      valueLabel: `${Math.round(health.pillars.scorePRs)}/100`,
      pct: health.pillars.scorePRs,
      color: TONE_HEX[getScoreTone(Math.round(health.pillars.scorePRs))],
    },
    {
      label: tr('Carga Issues'),
      valueLabel: `${Math.round(health.pillars.scoreIssues)}/100`,
      pct: health.pillars.scoreIssues,
      color: TONE_HEX[getScoreTone(Math.round(health.pillars.scoreIssues))],
    },
    {
      label: tr('Equilibrio PR/Issue'),
      valueLabel: `${Math.round(health.pillars.scoreEquilibrio)}/100`,
      pct: health.pillars.scoreEquilibrio,
      color: TONE_HEX[getScoreTone(Math.round(health.pillars.scoreEquilibrio))],
    },
    {
      label: tr('Frescura (+60d)'),
      valueLabel: `${Math.round(health.pillars.scoreFrescura)}/100`,
      pct: health.pillars.scoreFrescura,
      color: TONE_HEX[getScoreTone(Math.round(health.pillars.scoreFrescura))],
    },
  ];

  return {
    kind: 'radiography',
    eyebrow: tr('RepoPulse · Radiografía'),
    title: metadata.fullName,
    subtitle: translateLabel(health.diagnosis.description),
    badge: translateLabel(health.diagnosis.label),
    badgeTone: tone,
    score: health.globalScore,
    kpis: [
      {
        label: tr('Absorción 30d'),
        value: `${Math.round(health.derived.absorptionRate30d)}%`,
        tone: getScoreTone(Math.round(health.pillars.scoreAbsorcion)),
      },
      {
        label: 'PRs / Issues',
        value: `${formatCompactNumber(metrics.openPrs)} / ${formatCompactNumber(metrics.openIssues)}`,
        tone: 'indigo',
      },
      {
        label: tr('Estrellas'),
        value: formatCompactNumber(metadata.stars),
        tone: 'amber',
      },
    ],
    bars,
    ecgProfile,
    dateLabel: todayLabel(),
    filename: `repopulse-${safeFileSlug(metadata.fullName)}.png`,
  };
}

export function buildComparatorShareCard(items: RepoAnalysis[]): ShareCardPayload | null {
  const ready = items.filter((r) => r.loadingPhase === 'complete' && r.health && r.metrics && r.metadata);
  if (ready.length === 0) return null;
  const sorted = [...ready].sort((a, b) => (b.health?.globalScore ?? 0) - (a.health?.globalScore ?? 0));
  const avgScore = Math.round(
    sorted.reduce((sum, r) => sum + (r.health?.globalScore ?? 0), 0) / sorted.length
  );
  const totalPrs = sorted.reduce((sum, r) => sum + (r.metrics?.openPrs ?? 0), 0);
  const totalIssues = sorted.reduce((sum, r) => sum + (r.metrics?.openIssues ?? 0), 0);
  const tone = getScoreTone(avgScore);

  return {
    kind: 'comparator',
    eyebrow: tr('RepoPulse · Comparador ({0} repos)', sorted.length),
    title: sorted.length === 1 ? sorted[0].fullName : tr('Ranking de salud · {0} proyectos', sorted.length),
    subtitle: tr('Líder: {0} ({1}/100) · Atención prioritaria: {2} ({3}/100)', sorted[0].metadata!.name, sorted[0].health!.globalScore, sorted[sorted.length - 1].metadata!.name, sorted[sorted.length - 1].health!.globalScore),
    badge: tr('Salud media {0}/100', avgScore),
    badgeTone: tone,
    score: avgScore,
    kpis: [
      { label: tr('Repos analizados'), value: String(sorted.length), tone: 'indigo' },
      { label: tr('PRs abiertos'), value: formatCompactNumber(totalPrs), tone: 'amber' },
      { label: tr('Issues abiertos'), value: formatCompactNumber(totalIssues), tone: 'emerald' },
    ],
    bars: sorted.slice(0, 5).map((r) => {
      const s = r.health!.globalScore;
      return {
        label: r.metadata!.name,
        valueLabel: `${s}/100`,
        pct: s,
        color: TONE_HEX[getScoreTone(s)],
      };
    }),
    dateLabel: todayLabel(),
    filename: `repopulse-comparador-${sorted.length}-repos.png`,
  };
}

export function buildAtlasShareCard(
  visibleRepos: AtlasRepoModel[],
  merged: {
    stats: AtlasLanguageStat[];
    totalLines: number;
    totalNonBlank: number;
    totalBytes: number;
    totalFiles: number;
    totalPending: number;
  },
  metric: AtlasSizeMetric
): ShareCardPayload | null {
  if (visibleRepos.length === 0) return null;
  const metricValue = (r: AtlasRepoModel) => {
    const root = r.dirs.get('');
    if (!root) return 0;
    if (metric === 'bytes') return root.size;
    if (metric === 'files') return root.files;
    return metric === 'nonBlank' ? root.nonBlank : root.lines;
  };
  const sorted = [...visibleRepos].sort((a, b) => metricValue(b) - metricValue(a));
  const totalMetric = Math.max(1, sorted.reduce((s, r) => s + metricValue(r), 0));
  const exactBadge =
    merged.totalPending === 0 ? tr('100% conteo exacto') : tr('Contando ({0} pend.)', formatExactInt(merged.totalPending));

  const mainValue =
    metric === 'bytes'
      ? formatBytes(merged.totalBytes)
      : metric === 'files'
        ? formatExactInt(merged.totalFiles)
        : `${formatExactInt(metric === 'nonBlank' ? merged.totalNonBlank : merged.totalLines)}${merged.totalPending > 0 ? '+' : ''}`;

  return {
    kind: 'atlas',
    eyebrow: tr('RepoPulse · Tamaño repos ({0})', sorted.length),
    title: sorted.length === 1 ? sorted[0].fullName : tr('Mapa de código · {0} repositorios', sorted.length),
    subtitle: tr('{0} archivos · {1} reales', formatExactInt(merged.totalFiles), formatBytes(merged.totalBytes)),
    badge: exactBadge,
    badgeTone: merged.totalPending === 0 ? 'emerald' : 'indigo',
    kpis: [
      {
        label:
          metric === 'bytes'
            ? tr('Tamaño real')
            : metric === 'files'
              ? tr('Elementos totales')
              : metric === 'nonBlank'
                ? tr('Sin vacías')
                : tr('Líneas exactas'),
        value: mainValue,
        tone: 'indigo',
      },
      { label: tr('Archivos totales'), value: formatExactInt(merged.totalFiles), tone: 'emerald' },
      { label: tr('Tamaño en disco'), value: formatBytes(merged.totalBytes), tone: 'amber' },
    ],
    bars: sorted.slice(0, 5).map((r, idx) => {
      const val = metricValue(r);
      const pct = Math.min(100, (val / totalMetric) * 100);
      const colors = ['#818cf8', '#38bdf8', '#34d399', '#fbbf24', '#f472b6'];
      return {
        label: r.name,
        valueLabel:
          metric === 'bytes'
            ? formatBytes(val)
            : metric === 'files'
              ? tr('{0} arch.', formatCompactNumber(val))
              : tr('{0} lín.', formatCompactNumber(val)),
        pct,
        color: colors[idx % colors.length],
      };
    }),
    languages: merged.stats.slice(0, 5).map((s) => ({
      language: s.language,
      color: s.color,
      percentage: s.percentage,
    })),
    dateLabel: todayLabel(),
    filename: `repopulse-atlas-${safeFileSlug(sorted[0].name)}.png`,
  };
}

const THEME_STYLES: Record<
  ShareCardTheme,
  { bg0: string; bg1: string; glow: string; border: string; accent: string; panelBg: string }
> = {
  telemetry: {
    bg0: '#141326',
    bg1: '#09090f',
    glow: 'rgba(129, 140, 248, 0.24)',
    border: 'rgba(139, 92, 246, 0.36)',
    accent: '#a78bfa',
    panelBg: 'rgba(17, 17, 26, 0.78)',
  },
  neon: {
    bg0: '#0f172a',
    bg1: '#150d26',
    glow: 'rgba(56, 189, 248, 0.26)',
    border: 'rgba(56, 189, 248, 0.45)',
    accent: '#38bdf8',
    panelBg: 'rgba(12, 18, 32, 0.78)',
  },
  minimal: {
    bg0: '#18181b',
    bg1: '#09090b',
    glow: 'rgba(161, 161, 170, 0.14)',
    border: 'rgba(82, 82, 91, 0.55)',
    accent: '#e4e4e7',
    panelBg: 'rgba(24, 24, 27, 0.8)',
  },
};

function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/**
 * Renders a crisp 1200×630 (2× HiDPI) PNG-ready Canvas 2D telemetry poster 100% client-side.
 */
export function renderShareCardCanvas(
  payload: ShareCardPayload,
  theme: ShareCardTheme
): HTMLCanvasElement {
  const W = 1200;
  const H = 630;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const st = THEME_STYLES[theme];

  // 1. Background gradient + subtle atmospheric glow
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, st.bg0);
  bg.addColorStop(1, st.bg1);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const aura = ctx.createRadialGradient(W * 0.84, H * 0.18, 20, W * 0.84, H * 0.18, 460);
  aura.addColorStop(0, st.glow);
  aura.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = aura;
  ctx.fillRect(0, 0, W, H);

  // Subtle dot grid
  ctx.fillStyle = 'rgba(148, 163, 184, 0.08)';
  for (let gx = 32; gx < W; gx += 36) {
    for (let gy = 32; gy < H; gy += 36) {
      ctx.fillRect(gx, gy, 1.5, 1.5);
    }
  }

  // Outer sleek frame border
  drawRoundRect(ctx, 20, 20, W - 40, H - 40, 28);
  ctx.strokeStyle = st.border;
  ctx.lineWidth = 2;
  ctx.stroke();

  // 2. Top Header: Eyebrow + Title + Subtitle + Badge
  const padX = 64;
  ctx.font = '600 18px "JetBrains Mono", monospace';
  ctx.fillStyle = st.accent;
  ctx.fillText(`${payload.eyebrow}  •  ${payload.dateLabel}`, padX, 78);

  ctx.font = '700 40px "Inter", system-ui, sans-serif';
  ctx.fillStyle = '#fafafa';
  const maxTitleW = payload.score !== undefined ? 820 : 1040;
  let titleText = payload.title;
  while (titleText.length > 8 && ctx.measureText(titleText).width > maxTitleW) {
    titleText = titleText.slice(0, -2) + '…';
  }
  ctx.fillText(titleText, padX, 132);

  // Badge pill
  const badgeColor = TONE_HEX[payload.badgeTone];
  ctx.font = '600 17px "JetBrains Mono", monospace';
  const badgeW = ctx.measureText(payload.badge).width + 32;
  drawRoundRect(ctx, padX, 152, badgeW, 34, 17);
  ctx.fillStyle = `${badgeColor}24`;
  ctx.fill();
  ctx.strokeStyle = `${badgeColor}77`;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = badgeColor;
  ctx.fillText(payload.badge, padX + 16, 175);

  ctx.font = '400 18px "Inter", system-ui, sans-serif';
  ctx.fillStyle = '#a1a1aa';
  const subMaxW = payload.score !== undefined ? 820 : 1040;
  let subText = payload.subtitle;
  while (subText.length > 10 && ctx.measureText(subText).width > subMaxW) {
    subText = subText.slice(0, -2) + '…';
  }
  ctx.fillText(subText, padX, 218);

  // 3. Optional ScoreDial on top-right
  if (payload.score !== undefined) {
    const cx = W - 154;
    const cy = 148;
    const r = 74;
    const scoreColor = TONE_HEX[getScoreTone(payload.score)];
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = '#27273a';
    ctx.lineWidth = 12;
    ctx.stroke();

    const startA = -Math.PI / 2;
    const endA = startA + (Math.max(0, Math.min(100, payload.score)) / 100) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, startA, endA);
    ctx.strokeStyle = scoreColor;
    ctx.lineWidth = 12;
    ctx.lineCap = 'round';
    ctx.shadowColor = scoreColor;
    ctx.shadowBlur = 14;
    ctx.stroke();
    ctx.shadowBlur = 0;

    ctx.textAlign = 'center';
    ctx.font = '700 44px "JetBrains Mono", monospace';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(String(payload.score), cx, cy + 10);
    ctx.font = '500 15px "JetBrains Mono", monospace';
    ctx.fillStyle = '#a1a1aa';
    ctx.fillText('/ 100', cx, cy + 36);
    ctx.textAlign = 'left';
  }

  // 4. Three KPI Cards Row
  const kpiY = 248;
  const kpiGap = 20;
  const kpiW = (W - padX * 2 - kpiGap * 2) / 3;
  payload.kpis.slice(0, 3).forEach((kpi, idx) => {
    const x = padX + idx * (kpiW + kpiGap);
    drawRoundRect(ctx, x, kpiY, kpiW, 92, 16);
    ctx.fillStyle = st.panelBg;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.09)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.font = '500 15px "Inter", system-ui, sans-serif';
    ctx.fillStyle = '#a1a1aa';
    ctx.fillText(kpi.label, x + 20, kpiY + 32);

    ctx.font = '700 28px "JetBrains Mono", monospace';
    ctx.fillStyle = kpi.tone ? TONE_HEX[kpi.tone] : '#fafafa';
    ctx.fillText(kpi.value, x + 20, kpiY + 72);
  });

  // 5. Bottom Half: Pillar / Ranking Bars (left) + ECG or Languages Panel (right)
  const botY = 366;
  const leftW = 630;
  drawRoundRect(ctx, padX, botY, leftW, 198, 16);
  ctx.fillStyle = st.panelBg;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.stroke();

  payload.bars.slice(0, 5).forEach((bar, idx) => {
    const rowY = botY + 28 + idx * 34;
    ctx.font = '500 15px "Inter", system-ui, sans-serif';
    ctx.fillStyle = '#e4e4e7';
    ctx.fillText(bar.label, padX + 20, rowY + 4);

    const trackX = padX + 225;
    const trackW = 290;
    drawRoundRect(ctx, trackX, rowY - 8, trackW, 12, 6);
    ctx.fillStyle = '#27272f';
    ctx.fill();

    const fillW = Math.max(8, (Math.min(100, Math.max(0, bar.pct)) / 100) * trackW);
    drawRoundRect(ctx, trackX, rowY - 8, fillW, 12, 6);
    ctx.fillStyle = bar.color;
    ctx.fill();

    ctx.textAlign = 'right';
    ctx.font = '600 15px "JetBrains Mono", monospace';
    ctx.fillStyle = '#d4d4d8';
    ctx.fillText(bar.valueLabel, padX + leftW - 20, rowY + 4);
    ctx.textAlign = 'left';
  });

  // Right visual telemetry panel: ECG waveform OR Language composition
  const rightX = padX + leftW + 22;
  const rightW = W - padX - rightX;
  drawRoundRect(ctx, rightX, botY, rightW, 198, 16);
  ctx.fillStyle = st.panelBg;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.stroke();

  if (payload.ecgProfile) {
    const prof = payload.ecgProfile;
    ctx.font = '600 15px "JetBrains Mono", monospace';
    ctx.fillStyle = prof.color;
    ctx.fillText(prof.label, rightX + 20, botY + 34);

    ctx.font = '400 14px "JetBrains Mono", monospace';
    ctx.fillStyle = '#a1a1aa';
    ctx.fillText(prof.summary.slice(0, 44), rightX + 20, botY + 58);

    // Draw crisp ECG waveform trace
    ctx.beginPath();
    const ox = rightX + 20;
    const ow = rightW - 40;
    const midY = botY + 132;
    const steps = 160;
    for (let i = 0; i < steps; i += 1) {
      const px = ox + (i / (steps - 1)) * ow;
      const val = sampleEcgWaveform(i * prof.speed * 1.15, prof);
      const py = midY - val * 44;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = prof.color;
    ctx.lineWidth = 3;
    ctx.shadowColor = prof.color;
    ctx.shadowBlur = 10;
    ctx.stroke();
    ctx.shadowBlur = 0;
  } else if (payload.languages && payload.languages.length > 0) {
    ctx.font = '600 15px "JetBrains Mono", monospace';
    ctx.fillStyle = '#e4e4e7';
    ctx.fillText(tr('Composición por lenguaje'), rightX + 20, botY + 34);

    const barX = rightX + 20;
    const barW = rightW - 40;
    let curX = barX;
    for (const lang of payload.languages) {
      const segW = Math.max(4, (lang.percentage / 100) * barW);
      ctx.fillStyle = lang.color;
      ctx.fillRect(curX, botY + 54, segW, 14);
      curX += segW;
    }

    payload.languages.slice(0, 4).forEach((lang, idx) => {
      const ly = botY + 98 + idx * 24;
      ctx.fillStyle = lang.color;
      ctx.fillRect(rightX + 20, ly - 10, 10, 10);
      ctx.font = '500 15px "Inter", system-ui, sans-serif';
      ctx.fillStyle = '#e4e4e7';
      ctx.fillText(translateLabel(lang.language), rightX + 38, ly);
      ctx.textAlign = 'right';
      ctx.font = '600 15px "JetBrains Mono", monospace';
      ctx.fillStyle = '#a1a1aa';
      ctx.fillText(`${lang.percentage.toFixed(1)}%`, rightX + rightW - 20, ly);
      ctx.textAlign = 'left';
    });
  } else {
    ctx.font = '600 15px "JetBrains Mono", monospace';
    ctx.fillStyle = st.accent;
    ctx.fillText(tr('Telemetría de Cartera'), rightX + 20, botY + 36);
    ctx.font = '400 15px "Inter", system-ui, sans-serif';
    ctx.fillStyle = '#a1a1aa';
    ctx.fillText(tr('Salud comparada en tiempo real'), rightX + 20, botY + 72);
    ctx.fillText(tr('100% cliente · Datos directos de GitHub'), rightX + 20, botY + 100);
  }

  // Footer watermark
  ctx.font = '600 15px "JetBrains Mono", monospace';
  ctx.fillStyle = '#71717a';
  ctx.fillText(tr('RepoPulse · Salud real de repositorios GitHub'), padX, H - 36);

  return canvas;
}
