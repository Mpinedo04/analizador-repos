import { fetchActivity } from '../../services/activity';
import { filterMotion, DAY, type ActivityReport, type RadarGroup } from '../../utils/attribution';
import { tr, locale } from '../../i18n';
import { usePanelVisible } from '../ModePanel';
import {
  AlertTriangle,
  Eye,
  GitCommitHorizontal,
  KeyRound,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Tag,
  TrendingDown,
  TrendingUp,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchPortfolioMotionGraphQL } from '../../services/githubApi';
import type { MotionRangeKey, PortfolioMotionBundle } from '../../types/github';
import { formatCompactNumber } from '../../utils/format';
import {
  type AttentionQuadrant,
  type InterpolatedMotionBubble,
  QUADRANT_LABELS,
  type RepoAttentionEntry,
  buildDemoMotionBundle,
  classifyAttentionQuadrant,
  computeDynamicMotionThreshold,
  getMotionFrameX,
  interpolateMotionFrame,
} from '../../utils/portfolioAttention';

interface AttentionMotionMatrixProps {
  group: RadarGroup;
  activity?: ActivityReport;
  entries: RepoAttentionEntry[];
  hasToken: boolean;
  isDemo: boolean;
  onSelectRepo: (fullName: string) => void;
  onOpenTokenModal: () => void;
  hoveredRepoName?: string | null;
  onHoverRepo?: (fullName: string | null) => void;
  visibleRepos?: Set<string>;
  onToggleRepo?: (fullName: string) => void;
  onSoloRepo?: (fullName: string) => void;
  onShowAllRepos?: () => void;
}

type SmartFilterMode = 'all' | 'improving' | 'declining' | 'crossed';

const MOTION_RANGES: Array<{ key: MotionRangeKey; label: string }> = [
  { key: '7d', get label() { return tr('1 semana'); } },
  { key: '30d', get label() { return tr('1 mes'); } },
  { key: '90d', get label() { return tr('3 meses'); } },
  { key: 'all', get label() { return tr('Desde creación'); } },
];

const QUADRANT_INFO: Record<
  AttentionQuadrant,
  { label: string; color: string; pill: string; desc: string }
> = {
  foco_sano: {
    get label() { return QUADRANT_LABELS.foco_sano; },
    color: '#10b981',
    pill: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300',
    get desc() { return tr('Alta atención y buena salud (≥70)'); },
  },
  foco_saturado: {
    get label() { return QUADRANT_LABELS.foco_saturado; },
    color: '#f59e0b',
    pill: 'border-amber-500/30 bg-amber-500/15 text-amber-300',
    get desc() { return tr('Absorbe equipo pero sigue congestionado (<70)'); },
  },
  piloto_automatico: {
    get label() { return QUADRANT_LABELS.piloto_automatico; },
    color: '#38bdf8',
    pill: 'border-sky-500/30 bg-sky-500/15 text-sky-300',
    get desc() { return tr('Poca atención pero sano y estable (≥70)'); },
  },
  abandonado: {
    get label() { return QUADRANT_LABELS.abandonado; },
    color: '#f43f5e',
    pill: 'border-rose-500/30 bg-rose-500/15 text-rose-300',
    get desc() { return tr('Baja atención y salud débil (<70)'); },
  },
};

const SVG_W = 920;
const SVG_H = 380;
const PAD = { top: 22, right: 34, bottom: 38, left: 48 };
const PLOT_W = SVG_W - PAD.left - PAD.right;
const PLOT_H = SVG_H - PAD.top - PAD.bottom;

export function AttentionMotionMatrix({
  entries,
  group,
  activity,
  hasToken,
  isDemo,
  onSelectRepo,
  onOpenTokenModal,
  hoveredRepoName,
  onHoverRepo,
  visibleRepos: visibleReposProp,
  onToggleRepo,
  onSoloRepo,
  onShowAllRepos,
}: AttentionMotionMatrixProps) {
  const [range, setRange] = useState<MotionRangeKey>('30d');
  const [localVisibleRepos, setLocalVisibleRepos] = useState<Set<string>>(
    () => new Set(entries.map((e) => e.fullName.toLowerCase()))
  );
  const visibleRepos = visibleReposProp ?? localVisibleRepos;
  const [smartFilter, setSmartFilter] = useState<SmartFilterMode>('all');
  const [showTrails, setShowTrails] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [speed, setSpeed] = useState<0.5 | 1 | 2>(1);

  const [motionBundle, setMotionBundle] = useState<PortfolioMotionBundle | null>(null);
  const [loadingMotion, setLoadingMotion] = useState(false);
  const [motionError, setMotionError] = useState<string | null>(null);
  const [needsTokenHint, setNeedsTokenHint] = useState(false);

  const [frameProgress, setFrameProgress] = useState(0);
  const panelVisible = usePanelVisible();
  const [isPlaying, setIsPlaying] = useState(false);
  const [localHoveredName, setLocalHoveredName] = useState<string | null>(null);

  const hoveredName = hoveredRepoName !== undefined ? hoveredRepoName : localHoveredName;
  const setHoveredName = useCallback(
    (name: string | null) => {
      if (onHoverRepo) {
        onHoverRepo(name);
      } else {
        setLocalHoveredName(name);
      }
    },
    [onHoverRepo]
  );

  const rafRef = useRef<number | null>(null);
  const lastTickRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const prevVisibleSizeRef = useRef<number>(visibleRepos.size);

  // Reset smartFilter automatically when user restores all repos from parent ribbon
  useEffect(() => {
    if (prevVisibleSizeRef.current < entries.length && visibleRepos.size >= entries.length) {
      setSmartFilter('all');
    }
    prevVisibleSizeRef.current = visibleRepos.size;
  }, [visibleRepos.size, entries.length]);

  const entriesSignature = useMemo(
    () => entries.map((e) => e.fullName.toLowerCase()).join('|'),
    [entries]
  );

  // Sync visible repos when analyzed repo set changes
  useEffect(() => {
    setLocalVisibleRepos(new Set(entries.map((e) => e.fullName.toLowerCase())));
    setSmartFilter('all');
    setIsPlaying(false);
    setMotionError(null);
    setNeedsTokenHint(false);

    if (isDemo) {
      const demoMotion = buildDemoMotionBundle(entries, range);
      setMotionBundle(demoMotion);
      setFrameProgress(Math.max(0, demoMotion.frameLabels.length - 1));
    } else {
      setMotionBundle(null);
      setFrameProgress(0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entriesSignature, isDemo]);

  // Rebuild demo bundle immediately when range changes in Demo mode
  useEffect(() => {
    if (!isDemo) return;
    const demoMotion = buildDemoMotionBundle(entries, range);
    setMotionBundle(demoMotion);
    setFrameProgress(Math.max(0, demoMotion.frameLabels.length - 1));
    setIsPlaying(false);
  }, [isDemo, entries, range]);

  // Stop animation on unmount
  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      abortRef.current?.abort();
    };
  }, []);

  const maxFrameIndex = motionBundle
    ? Math.max(0, motionBundle.frameLabels.length - 1)
    : 0;

  // 60fps smooth playback loop via requestAnimationFrame
  useEffect(() => {
    if (!panelVisible || !isPlaying || !motionBundle || maxFrameIndex <= 0) {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      lastTickRef.current = null;
      return;
    }

    const framesPerSecond = 0.85 * speed; // ~6s total at 1x across 5 intervals

    const step = (ts: number) => {
      if (lastTickRef.current === null) {
        lastTickRef.current = ts;
      }
      const dtSec = Math.min(0.1, (ts - lastTickRef.current) / 1000);
      lastTickRef.current = ts;

      setFrameProgress((prev) => {
        const next = prev + dtSec * framesPerSecond;
        if (next >= maxFrameIndex) {
          setIsPlaying(false);
          return maxFrameIndex;
        }
        return next;
      });

      rafRef.current = requestAnimationFrame(step);
    };

    rafRef.current = requestAnimationFrame(step);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      lastTickRef.current = null;
    };
  }, [panelVisible, isPlaying, motionBundle, maxFrameIndex, speed]);

  // Fetch real GraphQL trajectories for visible repos (up to 10)
  const loadLiveMotion = useCallback(
    async (targetRange: MotionRangeKey, autoPlay: boolean) => {
      if (isDemo) {
        const demoMotion = buildDemoMotionBundle(entries, targetRange);
        setMotionBundle(demoMotion);
        setFrameProgress(autoPlay ? 0 : Math.max(0, demoMotion.frameLabels.length - 1));
        setIsPlaying(autoPlay);
        return;
      }

      if (!hasToken) {
        setNeedsTokenHint(true);
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      // Prioritize currently visible repos (max 10 for snappy GraphQL cost)
      const activeEntries = entries.filter((e) =>
        visibleRepos.has(e.fullName.toLowerCase())
      );
      const targetList = (activeEntries.length > 0 ? activeEntries : entries).slice(0, 10);

      setLoadingMotion(true);
      setMotionError(null);
      setNeedsTokenHint(false);
      setIsPlaying(false);

      try {
        const bundle = await fetchPortfolioMotionGraphQL(
          targetList.map((e) => ({ analysis: e.analysis, color: e.color })),
          targetRange,
          { signal: controller.signal }
        );
        if (controller.signal.aborted) return;
        if (group === 'all') {
          setMotionBundle(bundle);
        } else {
          const first = bundle.trajectories[0].frames[0];
          const from = Math.round(first.timestamp - (first.bucketDays ?? 0) * DAY);
          const data = activity && activity.from <= from && activity.to >= bundle.fetchedAt - 60_000
            ? activity
            : await fetchActivity(bundle.trajectories.map(t => t.fullName), from, bundle.fetchedAt, controller.signal);
          if (controller.signal.aborted) return;
          if (data.repos.some(r => r.partial)) setMotionError(tr('Muestra parcial (*). Solo se cuentan los eventos recuperados.'));
          setMotionBundle(filterMotion(bundle, data, group));
        }
        const endIdx = Math.max(0, bundle.frameLabels.length - 1);
        setFrameProgress(autoPlay ? 0 : endIdx);
        setIsPlaying(autoPlay && endIdx > 0);
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        setMotionError(
          err instanceof Error
            ? err.message
            : tr('No se pudieron cargar las trayectorias desde GitHub GraphQL.')
        );
      } finally {
        if (!controller.signal.aborted) {
          setLoadingMotion(false);
        }
      }
    },
    [isDemo, hasToken, entries, visibleRepos, group, activity]
  );

  const handleRangeChange = (nextRange: MotionRangeKey) => {
    setRange(nextRange);
    setIsPlaying(false);
    if (isDemo) return;
    if (motionBundle && hasToken) {
      void loadLiveMotion(nextRange, false);
    } else {
      setMotionBundle(null);
    }
  };

  const handlePlayToggle = () => {
    if (isPlaying) {
      setIsPlaying(false);
      return;
    }

    // Check if we already have motion trajectories covering all currently visible repos (up to 10) & range
    const targetVisibleKeys = entries
      .filter((e) => visibleRepos.has(e.fullName.toLowerCase()))
      .slice(0, 10)
      .map((e) => e.fullName.toLowerCase());
    const loadedKeys = new Set(
      (motionBundle?.trajectories ?? []).map((t) => t.fullName.toLowerCase())
    );
    const hasLoadedForRange =
      Boolean(motionBundle) &&
      motionBundle!.range === range &&
      motionBundle!.trajectories.length > 0 &&
      targetVisibleKeys.every((k) => loadedKeys.has(k));

    if (!hasLoadedForRange) {
      void loadLiveMotion(range, true);
      return;
    }

    if (frameProgress >= maxFrameIndex - 0.02) {
      setFrameProgress(0);
    }
    setIsPlaying(true);
  };

  const handleReset = () => {
    setIsPlaying(false);
    setFrameProgress(0);
  };

  const dates = useMemo(() => {
    const frames = motionBundle?.trajectories[0]?.frames ?? [];
    const longRange = frames.length > 1 &&
      frames[frames.length - 1].timestamp - frames[0].timestamp > 120 * 86_400_000;
    return frames.map(({ timestamp }, index) => {
      const date = new Date(timestamp);
      return {
        label: index === frames.length - 1 ? tr('Hoy') : date.toLocaleDateString(locale,
          longRange ? { month: 'short', year: '2-digit' } : { day: '2-digit', month: 'short' }),
        full: date.toLocaleDateString(locale, { day: '2-digit', month: 'short', year: 'numeric' }),
      };
    });
  }, [motionBundle, locale]);

  // Build visible bubbles (either animated interpolated bubbles OR crisp static entries)
  const { bubbles, xDomainMax, splitX, maxOpen, activeDateLabel, allTrajectoryMap } = useMemo(() => {
    const hasMotion = Boolean(motionBundle && motionBundle.trajectories.length > 0);

    if (hasMotion && motionBundle) {
      const visibleTrajs = motionBundle.trajectories.filter((t) =>
        visibleRepos.has(t.fullName.toLowerCase())
      );

      // Normalized 30d-equivalent pace across frames; preserve portfolio splitX when soloing 1 repo
      const allVisibleX = visibleTrajs.flatMap((t) =>
        t.frames.filter((f) => !f.isPreCreation).map((f) => getMotionFrameX(f))
      );
      const thresholdSourceX =
        visibleTrajs.length <= 1
          ? motionBundle.trajectories.flatMap((t) =>
              t.frames.filter((f) => !f.isPreCreation).map((f) => getMotionFrameX(f))
            )
          : allVisibleX;
      const threshold = computeDynamicMotionThreshold(thresholdSourceX);
      const maxClosed = Math.max(4, ...allVisibleX);
      const xMax =
        visibleTrajs.length <= 1
          ? Math.max(Math.ceil(maxClosed * 1.15), Math.ceil(threshold * 1.35))
          : Math.ceil(maxClosed * 1.15);

      // Compute maxOpen across ALL frames of visible trajectories so bubbles visually grow/shrink over time
      const globalMaxOpen = Math.max(
        10,
        ...visibleTrajs.flatMap((t) => t.frames.map((f) => f.openTotal))
      );

      const interpolatedAll = interpolateMotionFrame(
        motionBundle.trajectories,
        frameProgress,
        threshold
      );
      const trajMap = new Map(
        interpolatedAll.map((b) => [b.fullName.toLowerCase(), b])
      );

      const filtered = interpolateMotionFrame(visibleTrajs, frameProgress, threshold).filter(
        (b) => {
          if (b.isPreCreation) return false;
          if (smartFilter === 'improving') return b.scoreDelta > 2;
          if (smartFilter === 'declining') return b.scoreDelta < -2;
          if (smartFilter === 'crossed') return b.changedQuadrant;
          return true;
        }
      );

      const labelIdx = Math.min(
        motionBundle.frameFullDates.length - 1,
        Math.round(frameProgress)
      );

      return {
        bubbles: filtered,
        xDomainMax: xMax,
        splitX: threshold,
        maxOpen: globalMaxOpen,
        activeDateLabel: dates[labelIdx]?.full ?? tr('Hoy'),
        allTrajectoryMap: trajMap,
      };
    }

    // Static mode (before pressing Play in live mode): still supports hiding/soloing + dynamic rescale!
    const visibleEntries = entries.filter((e) =>
      visibleRepos.has(e.fullName.toLowerCase())
    );
    const values = visibleEntries.map((e) => e.closed30d);
    // Preserve full portfolio threshold when soloing 1 repo so a Desatendido repo never turns amber
    const thresholdSource =
      visibleEntries.length <= 1 ? entries.map((e) => e.closed30d) : values;
    const threshold = computeDynamicMotionThreshold(thresholdSource);
    const maxClosed = Math.max(10, ...values);
    const xMax =
      visibleEntries.length <= 1
        ? Math.max(Math.ceil(maxClosed * 1.15), Math.ceil(threshold * 1.35))
        : Math.ceil(maxClosed * 1.15);
    const staticMaxOpen = Math.max(10, ...visibleEntries.map((e) => e.openTotal));

    const staticBubbles: InterpolatedMotionBubble[] = visibleEntries.map((e) => {
      const q = classifyAttentionQuadrant(e.closed30d, e.score, threshold);
      return {
        fullName: e.fullName,
        shortName: e.shortName,
        color: e.color,
        x: e.closed30d,
        rawClosedInBucket: e.closed30d,
        y: e.score,
        openTotal: e.openTotal,
        createdInBucket: e.created30d,
        isPreCreation: false,
        quadrant: q,
        startQuadrant: q,
        endQuadrant: q,
        changedQuadrant: false,
        scoreDelta: 0,
        trail: [{ x: e.closed30d, y: e.score, label: tr('Hoy') }],
      };
    });

    return {
      bubbles: staticBubbles,
      xDomainMax: xMax,
      splitX: threshold,
      maxOpen: staticMaxOpen,
      activeDateLabel: tr('Últimos 30 días (foto actual)'),
      allTrajectoryMap: new Map<string, InterpolatedMotionBubble>(),
    };
  }, [locale, dates, motionBundle, visibleRepos, frameProgress, smartFilter, entries]);

  // SVG Coordinate projection helpers
  const scaleX = (x: number) =>
    PAD.left + (Math.min(xDomainMax, Math.max(0, x)) / Math.max(1, xDomainMax)) * PLOT_W;
  const scaleY = (y: number) =>
    PAD.top + ((100 - Math.min(100, Math.max(0, y))) / 100) * PLOT_H;

  const bubbleRadius = (openTotal: number) => {
    const norm = Math.sqrt(Math.max(1, openTotal) / maxOpen);
    return Math.round(7 + norm * 10); // 7px..17px
  };

  const splitPxX = scaleX(splitX);
  const splitPxY = scaleY(70);

  const xTicks = useMemo(() => {
    return [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(xDomainMax * f));
  }, [xDomainMax]);

  const hoveredKey = hoveredName ? hoveredName.toLowerCase() : null;
  const hoveredBubble = hoveredKey
    ? bubbles.find((b) => b.fullName.toLowerCase() === hoveredKey) ?? null
    : null;
  const activeHoveredKey = hoveredBubble ? hoveredBubble.fullName.toLowerCase() : null;

  // Render hovered bubble last so it always floats cleanly above overlapping bubbles & labels
  const orderedBubbles = useMemo(() => {
    if (!activeHoveredKey) return bubbles;
    return [...bubbles].sort((a, b) => {
      const aMatch = a.fullName.toLowerCase() === activeHoveredKey;
      const bMatch = b.fullName.toLowerCase() === activeHoveredKey;
      if (aMatch === bMatch) return 0;
      return aMatch ? 1 : -1;
    });
  }, [bubbles, activeHoveredKey]);

  const toggleRepoVisibility = (fullName: string) => {
    if (onToggleRepo) {
      onToggleRepo(fullName);
      return;
    }
    const key = fullName.toLowerCase();
    setLocalVisibleRepos((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        if (next.size > 1) next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const soloRepo = (fullName: string) => {
    setSmartFilter('all');
    if (onSoloRepo) {
      onSoloRepo(fullName);
      return;
    }
    setLocalVisibleRepos(new Set([fullName.toLowerCase()]));
  };

  const showAllRepos = () => {
    setSmartFilter('all');
    if (onShowAllRepos) {
      onShowAllRepos();
      return;
    }
    setLocalVisibleRepos(new Set(entries.map((e) => e.fullName.toLowerCase())));
  };

  const hasLoadedMotion = Boolean(motionBundle && motionBundle.trajectories.length > 0);
  const hiddenCount = entries.length - visibleRepos.size;

  return (
    <div className="mt-4 space-y-4">
      {/* Row 1: Animation Playback & Timeframe Controls */}
      <div className="flex flex-col gap-3 rounded-xl border border-zinc-800/80 bg-zinc-950/70 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Play / Pause / Reset + Speed */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handlePlayToggle}
              disabled={loadingMotion}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-400 disabled:opacity-60"
            >
              {loadingMotion ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {tr('Cargando...')}
                </>
              ) : isPlaying ? (
                <>
                  <Pause className="h-3.5 w-3.5 fill-current" />
                  {tr('Pausar')}
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5 fill-current" />
                  {hasLoadedMotion ? 'Play' : tr('Animar evolución')}
                </>
              )}
            </button>

            {hasLoadedMotion && (
              <button
                type="button"
                onClick={handleReset}
                title={tr('Volver al inicio del periodo')}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-300 transition-colors hover:border-zinc-700 hover:text-zinc-100"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            )}

            {/* Speed selector */}
            <div className="inline-flex items-center rounded-lg border border-zinc-800 bg-zinc-900/80 p-0.5 font-mono text-[10px]">
              {([0.5, 1, 2] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSpeed(s)}
                  className={`rounded px-1.5 py-1 transition-colors ${
                    speed === s
                      ? 'bg-zinc-800 font-semibold text-indigo-300'
                      : 'text-zinc-500 hover:text-zinc-200'
                  }`}
                >
                  {s}x
                </button>
              ))}
            </div>

            {/* Trail & Label toggles */}
            <button
              type="button"
              onClick={() => setShowTrails((prev) => !prev)}
              aria-pressed={showTrails}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                showTrails
                  ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <GitCommitHorizontal className="h-3.5 w-3.5" />
              {tr('Estelas')}
            </button>
            <button
              type="button"
              onClick={() => setShowLabels((prev) => !prev)}
              aria-pressed={showLabels}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                showLabels
                  ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Tag className="h-3 w-3" />
              {tr('Nombres')}
            </button>
          </div>

          {/* Timeframe selector */}
          <div className="flex flex-wrap items-center gap-1">
            {MOTION_RANGES.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => handleRangeChange(r.key)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  range === r.key
                    ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200'
                    : 'border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>

        {/* Scrubber Slider when motion bundle is loaded */}
        {hasLoadedMotion && motionBundle && (
          <div className="space-y-1.5 border-t border-zinc-800/70 pt-3">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-mono font-medium text-indigo-300">
                {tr('Fecha:')} {activeDateLabel}
              </span>
              <span className="inline-flex items-center gap-1.5 text-[10px] text-zinc-500">
                {motionBundle.isDemo ? (
                  <>
                    <Sparkles className="h-3 w-3 text-indigo-400" />
                    {tr('Trayectorias demo')}
                  </>
                ) : (
                  <>
                    <Zap className="h-3 w-3 text-emerald-400" />
                    {tr('GraphQL · coste')} {motionBundle.graphqlCost} pts (top {motionBundle.trajectories.length} repos)
                  </>
                )}
              </span>
            </div>

            <input
              type="range"
              aria-label={tr('Línea temporal de animación')}
              min={0}
              max={maxFrameIndex}
              step={0.02}
              value={frameProgress}
              onChange={(e) => {
                setIsPlaying(false);
                setFrameProgress(Number(e.target.value));
              }}
              className="rp-slider w-full"
            />

            <div className="flex justify-between font-mono text-[10px] text-zinc-500">
              {motionBundle.frameLabels.map((lbl, i) => (
                <button
                  key={`${lbl}-${i}`}
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setFrameProgress(i);
                  }}
                  className={`transition-colors hover:text-zinc-200 ${
                    Math.round(frameProgress) === i ? 'font-semibold text-indigo-300' : ''
                  }`}
                >
                  {dates[i]?.label ?? lbl}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Token Hint or Motion Error */}
      {needsTokenHint && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-4 py-3 text-xs text-indigo-200">
          <span>
            {tr('La animación histórica real de múltiples repos usa GitHub GraphQL (~4–6 pts de 5.000/h) y requiere tu GitHub Token.')}
          </span>
          <button
            type="button"
            onClick={onOpenTokenModal}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-400"
          >
            <KeyRound className="h-3.5 w-3.5" />
            {tr('Añadir GitHub Token')}
          </button>
        </div>
      )}

      {motionError && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{motionError}</span>
        </div>
      )}

      {/* Row 2: Smart Trajectory Filters + Individual Repo Toggle Chips */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-zinc-500">
              <Eye className="h-3.5 w-3.5" />
              {tr('Filtrar trayectorias:')}
            </span>
            <button
              type="button"
              onClick={() => setSmartFilter('all')}
              className={`rounded-md border px-2 py-0.5 font-medium transition-colors ${
                smartFilter === 'all'
                  ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200'
                  : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {tr('Todos')}
            </button>
            {hasLoadedMotion && (
              <>
                <button
                  type="button"
                  onClick={() => setSmartFilter('improving')}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium transition-colors ${
                    smartFilter === 'improving'
                      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                      : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:text-emerald-300'
                  }`}
                >
                  <TrendingUp className="h-3 w-3" />
                  {tr('Mejorando')}
                </button>
                <button
                  type="button"
                  onClick={() => setSmartFilter('declining')}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium transition-colors ${
                    smartFilter === 'declining'
                      ? 'border-rose-500/50 bg-rose-500/15 text-rose-200'
                      : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:text-rose-300'
                  }`}
                >
                  <TrendingDown className="h-3 w-3" />
                  {tr('Empeorando')}
                </button>
                <button
                  type="button"
                  onClick={() => setSmartFilter('crossed')}
                  className={`rounded-md border px-2 py-0.5 font-medium transition-colors ${
                    smartFilter === 'crossed'
                      ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                      : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:text-amber-300'
                  }`}
                >
                  {tr('Cambiaron de zona')}
                </button>
              </>
            )}
          </div>

          <div className="flex items-center gap-2 text-[10px] text-zinc-500">
            <span>{tr('Clic: ocultar/mostrar · Doble clic: aislar solo ese')}</span>
            {(hiddenCount > 0 || smartFilter !== 'all') && (
              <button
                type="button"
                onClick={showAllRepos}
                className="font-medium text-indigo-400 hover:text-indigo-300"
              >
                {tr('Restaurar todos (')}{entries.length})
              </button>
            )}
          </div>
        </div>

        {/* Individual Repo Toggle Chips */}
        <div className="flex flex-wrap gap-1.5">
          {entries.map((entry) => {
            const key = entry.fullName.toLowerCase();
            const isVisible = visibleRepos.has(key);
            const isHoveredChip = hoveredKey === key;
            const traj = allTrajectoryMap.get(key);
            const delta = traj?.scoreDelta ?? 0;

            return (
              <button
                key={entry.fullName}
                type="button"
                onClick={() => toggleRepoVisibility(entry.fullName)}
                onDoubleClick={() => soloRepo(entry.fullName)}
                onMouseEnter={() => setHoveredName(entry.fullName)}
                onMouseLeave={() => setHoveredName(null)}
                aria-pressed={isVisible}
                title={tr('Clic para ocultar/mostrar (el eje X se reescala). Doble clic para ver solo este repo.')}
                style={{
                  borderColor: isHoveredChip ? entry.color : undefined,
                  boxShadow: isHoveredChip ? `0 0 12px ${entry.color}40` : undefined,
                }}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors duration-150 ${
                  isHoveredChip
                    ? isVisible
                      ? 'bg-zinc-800/95 text-white'
                      : 'bg-zinc-900/80 text-zinc-400 line-through opacity-85'
                    : isVisible
                      ? 'border-zinc-700 bg-zinc-900 text-zinc-100 hover:border-zinc-600'
                      : 'border-zinc-800/70 bg-zinc-950/40 text-zinc-500 line-through opacity-55 hover:opacity-85'
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{
                    backgroundColor: entry.color,
                    opacity: isVisible ? 1 : 0.35,
                  }}
                />
                <span className="font-mono">{entry.shortName}</span>
                {hasLoadedMotion && delta !== 0 && (
                  <span
                    className={`font-mono text-[10px] ${
                      delta > 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {delta > 0 ? `+${delta}` : delta}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Row 3: High-Precision SVG 2D Motion Matrix */}
      <div className="relative overflow-hidden rounded-xl border border-zinc-800/80 bg-[#0b0b0e]">
        {/* Date Watermark */}
        <div className="pointer-events-none absolute right-4 top-3 z-10 rounded-md border border-zinc-800/80 bg-zinc-950/80 px-2.5 py-1 font-mono text-[11px] font-semibold text-zinc-300 backdrop-blur-sm">
          {activeDateLabel}
        </div>

        <svg
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          className="block h-auto w-full select-none"
          role="img"
          aria-label={tr('Matriz animada de Atención vs. Salud')}
        >
          <defs>
            <filter id="rpBubbleGlow" x="-80%" y="-80%" width="260%" height="260%">
              <feGaussianBlur stdDeviation="4.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* 4 Semantic Background Quadrants — 100% synced with splitX and Y=70 */}
          {/* Bottom-left: Desatendido (Red) */}
          <rect
            x={PAD.left}
            y={splitPxY}
            width={Math.max(0, splitPxX - PAD.left)}
            height={Math.max(0, PAD.top + PLOT_H - splitPxY)}
            fill="#f43f5e"
            fillOpacity={0.07}
          />
          {/* Top-left: Piloto automático (Sky) */}
          <rect
            x={PAD.left}
            y={PAD.top}
            width={Math.max(0, splitPxX - PAD.left)}
            height={Math.max(0, splitPxY - PAD.top)}
            fill="#38bdf8"
            fillOpacity={0.055}
          />
          {/* Bottom-right: Foco saturado (Amber) */}
          <rect
            x={splitPxX}
            y={splitPxY}
            width={Math.max(0, PAD.left + PLOT_W - splitPxX)}
            height={Math.max(0, PAD.top + PLOT_H - splitPxY)}
            fill="#f59e0b"
            fillOpacity={0.065}
          />
          {/* Top-right: Foco sano (Emerald) */}
          <rect
            x={splitPxX}
            y={PAD.top}
            width={Math.max(0, PAD.left + PLOT_W - splitPxX)}
            height={Math.max(0, splitPxY - PAD.top)}
            fill="#10b981"
            fillOpacity={0.07}
          />

          {/* Subtle Quadrant Corner Watermark Labels */}
          <text
            x={PAD.left + 8}
            y={PAD.top + 14}
            fill="#38bdf8"
            fillOpacity={0.45}
            fontSize={9}
            fontWeight={600}
            letterSpacing="0.06em"
          >
            {tr('PILOTO AUTOMÁTICO')}
          </text>
          <text
            x={PAD.left + PLOT_W - 8}
            y={PAD.top + 14}
            textAnchor="end"
            fill="#10b981"
            fillOpacity={0.5}
            fontSize={9}
            fontWeight={600}
            letterSpacing="0.06em"
          >
            {tr('FOCO SANO')}
          </text>
          <text
            x={PAD.left + 8}
            y={PAD.top + PLOT_H - 8}
            fill="#f43f5e"
            fillOpacity={0.5}
            fontSize={9}
            fontWeight={600}
            letterSpacing="0.06em"
          >
            {tr('DESATENDIDO')}
          </text>
          <text
            x={PAD.left + PLOT_W - 8}
            y={PAD.top + PLOT_H - 8}
            textAnchor="end"
            fill="#f59e0b"
            fillOpacity={0.5}
            fontSize={9}
            fontWeight={600}
            letterSpacing="0.06em"
          >
            {tr('FOCO SATURADO')}
          </text>

          {/* Grid Lines (Y = 0, 25, 50, 75, 100) */}
          {[0, 25, 50, 75, 100].map((val) => {
            const py = scaleY(val);
            return (
              <g key={`y-${val}`}>
                <line
                  x1={PAD.left}
                  y1={py}
                  x2={PAD.left + PLOT_W}
                  y2={py}
                  stroke="#27272a"
                  strokeDasharray="3 3"
                  strokeWidth={1}
                />
                <text
                  x={PAD.left - 8}
                  y={py + 3.5}
                  textAnchor="end"
                  fill="#71717a"
                  fontSize={10}
                  fontFamily="JetBrains Mono, monospace"
                >
                  {val}
                </text>
              </g>
            );
          })}

          {/* Grid Lines (X ticks) */}
          {xTicks.map((val, i) => {
            const px = scaleX(val);
            return (
              <g key={`x-${i}`}>
                <line
                  x1={px}
                  y1={PAD.top}
                  x2={px}
                  y2={PAD.top + PLOT_H}
                  stroke="#27272a"
                  strokeDasharray="3 3"
                  strokeWidth={1}
                />
                <text
                  x={px}
                  y={PAD.top + PLOT_H + 18}
                  textAnchor="middle"
                  fill="#a1a1aa"
                  fontSize={10}
                  fontFamily="JetBrains Mono, monospace"
                >
                  {formatCompactNumber(val)}
                </text>
              </g>
            );
          })}

          {/* Exact Threshold Divider Lines (X = splitX, Y = 70) */}
          <line
            x1={PAD.left}
            y1={splitPxY}
            x2={PAD.left + PLOT_W}
            y2={splitPxY}
            stroke="#52525b"
            strokeDasharray="5 4"
            strokeWidth={1.2}
          />
          <line
            x1={splitPxX}
            y1={PAD.top}
            x2={splitPxX}
            y2={PAD.top + PLOT_H}
            stroke="#52525b"
            strokeDasharray="5 4"
            strokeWidth={1.2}
          />

          {/* Motion Trails behind every bubble */}
          {showTrails &&
            orderedBubbles.map((b) => {
              if (b.trail.length < 2) return null;
              const isHovered = activeHoveredKey === b.fullName.toLowerCase();
              const dimmed = activeHoveredKey !== null && !isHovered;
              const pathD = b.trail
                .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${scaleX(pt.x).toFixed(1)} ${scaleY(pt.y).toFixed(1)}`)
                .join(' ');
              const startPt = b.trail[0];

              return (
                <g key={`trail-${b.fullName}`} opacity={dimmed ? 0.14 : isHovered ? 1 : 0.78}>
                  <path
                    d={pathD}
                    fill="none"
                    stroke={b.color}
                    strokeWidth={isHovered ? 3.2 : 2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeDasharray={isHovered ? undefined : '4 3'}
                  />
                  {/* Start marker ring */}
                  <circle
                    cx={scaleX(startPt.x)}
                    cy={scaleY(startPt.y)}
                    r={isHovered ? 4.2 : 3.5}
                    fill="#09090b"
                    stroke={b.color}
                    strokeWidth={isHovered ? 2.2 : 1.8}
                  />
                  {/* Past waypoint breadcrumbs */}
                  {b.trail.slice(1, -1).map((pt, idx) => (
                    <circle
                      key={idx}
                      cx={scaleX(pt.x)}
                      cy={scaleY(pt.y)}
                      r={isHovered ? 2.8 : 2.2}
                      fill={b.color}
                      fillOpacity={isHovered ? 0.95 : 0.75}
                    />
                  ))}
                </g>
              );
            })}

          {/* Moving Bubbles */}
          {orderedBubbles.map((b) => {
            const cx = scaleX(b.x);
            const cy = scaleY(b.y);
            const r = bubbleRadius(b.openTotal);
            const quadColor = QUADRANT_INFO[b.quadrant].color;
            const isHovered = activeHoveredKey === b.fullName.toLowerCase();
            const dimmed = activeHoveredKey !== null && !isHovered;
            const displayR = isHovered ? r + 3.5 : r;
            const placeLabelLeft = cx > PAD.left + PLOT_W - 115;

            return (
              <g
                key={`bubble-${b.fullName}`}
                className="cursor-pointer"
                opacity={dimmed ? 0.25 : 1}
                style={{ transition: 'opacity 160ms ease-out' }}
                onMouseEnter={() => setHoveredName(b.fullName)}
                onMouseLeave={() => setHoveredName(null)}
                onClick={() => onSelectRepo(b.fullName)}
              >
                {isHovered && (
                  <>
                    <circle
                      cx={cx}
                      cy={cy}
                      r={displayR + 7}
                      fill={quadColor}
                      fillOpacity={0.36}
                      filter="url(#rpBubbleGlow)"
                    />
                    <circle
                      cx={cx}
                      cy={cy}
                      r={displayR + 2.5}
                      fill="none"
                      stroke="#ffffff"
                      strokeOpacity={0.5}
                      strokeWidth={1.25}
                    />
                  </>
                )}
                <circle
                  cx={cx}
                  cy={cy}
                  r={displayR}
                  fill={quadColor}
                  fillOpacity={isHovered ? 0.98 : 0.88}
                  stroke={isHovered ? '#ffffff' : '#09090b'}
                  strokeWidth={isHovered ? 2.4 : 2}
                  style={{ transition: 'r 160ms ease-out, fill-opacity 160ms ease-out' }}
                />
                {/* Tiny colored center dot matching repo's trail color when trails active */}
                {showTrails && hasLoadedMotion && (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={isHovered ? 3 : 2.5}
                    fill={b.color}
                    stroke="#09090b"
                    strokeWidth={0.8}
                  />
                )}

                {(showLabels || isHovered) && (
                  <text
                    x={placeLabelLeft ? cx - displayR - 7 : cx + displayR + 7}
                    y={cy + 3.5}
                    textAnchor={placeLabelLeft ? 'end' : 'start'}
                    fill={isHovered ? '#ffffff' : '#e4e4e7'}
                    fontSize={isHovered ? 11.5 : 10.5}
                    fontWeight={isHovered ? 700 : 500}
                    fontFamily="JetBrains Mono, monospace"
                    style={{ textShadow: '0 1px 4px rgba(0,0,0,0.9)' }}
                  >
                    {b.shortName}
                  </text>
                )}
              </g>
            );
          })}

          {bubbles.length === 0 && (
            <text
              x={SVG_W / 2}
              y={SVG_H / 2}
              textAnchor="middle"
              fill="#71717a"
              fontSize={12}
            >
              {tr('Ningún repositorio cumple el filtro de trayectoria actual.')}
            </text>
          )}
        </svg>

        {/* Rich Dark Hover Card (auto-flips to right when hovered bubble is in the left half) */}
        {hoveredBubble && (
          <div
            className={`pointer-events-none absolute bottom-3 z-20 min-w-[245px] rounded-xl border border-zinc-700/90 bg-[#18181c]/95 px-3.5 py-2.5 text-xs shadow-2xl backdrop-blur-md ${
              scaleX(hoveredBubble.x) < SVG_W / 2 ? 'right-3' : 'left-3'
            }`}
          >
            <div className="flex items-center justify-between gap-3 border-b border-zinc-800 pb-1.5">
              <span className="font-mono font-semibold text-zinc-100">
                {hoveredBubble.shortName}
              </span>
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${QUADRANT_INFO[hoveredBubble.quadrant].pill}`}
              >
                {QUADRANT_INFO[hoveredBubble.quadrant].label}
              </span>
            </div>
            <div className="mt-2 space-y-1 text-[11px]">
              <div className="flex justify-between gap-4">
                <span className="text-zinc-400">{tr('Salud en este punto')}</span>
                <span className="font-mono font-semibold text-zinc-100">
                  {Math.round(hoveredBubble.y)}/100
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-zinc-400">
                  {hasLoadedMotion ? tr('Ritmo equiv. 30d') : tr('Cierres últimos 30d')}
                </span>
                <span className="font-mono font-semibold text-indigo-300">
                  {formatCompactNumber(Math.round(hoveredBubble.x))}
                  {hasLoadedMotion && (
                    <span className="ml-1 font-normal text-zinc-500">
                      ({formatCompactNumber(hoveredBubble.rawClosedInBucket)} {tr('en tramo)')}
                    </span>
                  )}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-zinc-400">{tr('Cola abierta')}</span>
                <span className="font-mono text-zinc-200">
                  {formatCompactNumber(hoveredBubble.openTotal)}
                </span>
              </div>
              {hasLoadedMotion && (
                <div className="mt-1.5 border-t border-zinc-800 pt-1.5 text-[10px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-zinc-400">{tr('Evolución del periodo (inicio → hoy)')}</span>
                    <span
                      className={`font-mono font-semibold ${
                        hoveredBubble.scoreDelta > 0
                          ? 'text-emerald-400'
                          : hoveredBubble.scoreDelta < 0
                            ? 'text-rose-400'
                            : 'text-zinc-400'
                      }`}
                    >
                      {hoveredBubble.scoreDelta > 0
                        ? `+${hoveredBubble.scoreDelta} pts`
                        : `${hoveredBubble.scoreDelta} pts`}
                    </span>
                  </div>
                  {hoveredBubble.changedQuadrant && (
                    <div className="mt-0.5 text-amber-300">
                      {QUADRANT_INFO[hoveredBubble.startQuadrant].label} →{' '}
                      {QUADRANT_INFO[hoveredBubble.endQuadrant].label}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Axis explanation + 4-Quadrant Live Counters */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
        <span>
          {tr('Eje X:')}{' '}
          <strong className="text-zinc-300">
            {hasLoadedMotion ? tr('Ritmo equiv. 30d (cierres)') : tr('Cierres en 30 días')}
          </strong>{' '}
          {tr('(corte dinámico en')}{' '}
          <span className="font-mono text-zinc-300">{formatCompactNumber(splitX)}</span>{tr(') · Eje Y:')}{' '}
          <strong className="text-zinc-300">{tr('Salud (0–100)')}</strong> {tr('(corte en')}{' '}
          <span className="font-mono text-zinc-300">70</span>{tr(') · Tamaño: cola abierta')}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {(['foco_sano', 'foco_saturado', 'piloto_automatico', 'abandonado'] as const).map(
          (q) => {
            const count = bubbles.filter((b) => b.quadrant === q).length;
            return (
              <div
                key={q}
                className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${QUADRANT_INFO[q].pill}`}
                  >
                    {QUADRANT_INFO[q].label}
                  </span>
                  <span className="font-mono text-xs font-bold text-zinc-200">{count}</span>
                </div>
                <p className="mt-1 text-[10px] text-zinc-500">{QUADRANT_INFO[q].desc}</p>
              </div>
            );
          }
        )}
      </div>
    </div>
  );
}
