import { tr } from '../../i18n';
import { usePanelVisible } from '../ModePanel';
import {
  ArrowRight,
  Bot,
  ExternalLink,
  GitMerge,
  GitPullRequest,
  Pause,
  Play,
  RotateCcw,
  Route,
  Sparkles,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { BotActionKind, BotActivityEvent } from '../../types/github';
import {
  BOT_ACTION_META,
  type BotRepoSummary,
  computeArcControlPoint,
  computeBotAnimationState,
  computeBotTransitions,
  formatEventDateTime,
  layoutRepoStations,
} from '../../utils/botMonitor';
import { computeBotCometVisuals } from '../../utils/botComets';

interface BotRouteMapProps {
  botHandle: string;
  events: BotActivityEvent[];
  repoSummaries: BotRepoSummary[];
  samplingStrategy?: 'complete' | 'stratified' | 'recent_only';
  hoveredRepoFullName: string | null;
  onHoverRepo: (repoFullName: string | null) => void;
  onToggleRepo: (repoFullName: string) => void;
  onSoloRepo: (repoFullName: string) => void;
}

type KindFilter = 'all' | 'prs' | 'solved' | 'triage';

const SVG_W = 920;
const SVG_H = 446;

export function BotRouteMap({
  botHandle,
  events,
  repoSummaries,
  samplingStrategy,
  hoveredRepoFullName,
  onHoverRepo,
  onToggleRepo,
  onSoloRepo,
}: BotRouteMapProps) {
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [showTrails, setShowTrails] = useState(true);
  const [showComets, setShowComets] = useState(true);
  const [hopsOnlyPlayback, setHopsOnlyPlayback] = useState(false);
  const [speed, setSpeed] = useState<0.5 | 1 | 2 | 4>(1);
  const panelVisible = usePanelVisible();
  const [isPlaying, setIsPlaying] = useState(false);
  const [progress, setProgress] = useState(0);

  const rafRef = useRef<number | null>(null);
  const lastTickRef = useRef<number | null>(null);

  const stations = useMemo(
    () => layoutRepoStations(repoSummaries.slice(0, 12), SVG_W, SVG_H),
    [repoSummaries]
  );

  const stationMap = useMemo(
    () => new Map(stations.map((s) => [s.repoFullName.toLowerCase(), s])),
    [stations]
  );

  const filteredEvents = useMemo(() => {
    const byStation =
      stationMap.size > 0 && repoSummaries.length > 12
        ? events.filter((ev) => stationMap.has(ev.repoFullName.toLowerCase()))
        : events;

    const byKind = byStation.filter((ev) => {
      if (kindFilter === 'prs') return ev.kind === 'pr_created' || ev.kind === 'pr_merged';
      if (kindFilter === 'solved') return ev.kind === 'issue_solved';
      if (kindFilter === 'triage') {
        return ev.kind === 'triage_comment' || ev.kind === 'issue_created';
      }
      return true;
    });

    if (!hopsOnlyPlayback) return byKind;
    // Keep the first event + every event where the bot enters a different repository
    return byKind.filter(
      (ev, idx) =>
        idx === 0 ||
        ev.repoFullName.toLowerCase() !== byKind[idx - 1].repoFullName.toLowerCase()
    );
  }, [events, kindFilter, hopsOnlyPlayback, stationMap, repoSummaries.length]);

  const maxIdx = Math.max(0, filteredEvents.length - 1);

  const eventSig = useMemo(
    () => `${filteredEvents.length}:${filteredEvents[0]?.id ?? ''}:${filteredEvents[maxIdx]?.id ?? ''}`,
    [filteredEvents, maxIdx]
  );

  // Snap to latest state when event list changes (so full constellation is immediately visible)
  useEffect(() => {
    setIsPlaying(false);
    setProgress(maxIdx);
  }, [eventSig, maxIdx]);

  // 60fps smooth playback loop
  useEffect(() => {
    if (!panelVisible || !isPlaying || maxIdx <= 0) {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      lastTickRef.current = null;
      return;
    }

    // Pace smoothly regardless of total event count (~12s for ~25 events at 1x)
    const baseEventsPerSec = Math.min(5.5, Math.max(1.4, maxIdx / 11));
    const rate = baseEventsPerSec * speed;

    const tick = (ts: number) => {
      if (lastTickRef.current === null) lastTickRef.current = ts;
      const dt = Math.min(0.1, (ts - lastTickRef.current) / 1000);
      lastTickRef.current = ts;

      setProgress((prev) => {
        const next = prev + dt * rate;
        if (next >= maxIdx) {
          setIsPlaying(false);
          return maxIdx;
        }
        return next;
      });

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      lastTickRef.current = null;
    };
  }, [panelVisible, isPlaying, maxIdx, speed]);

  // Per-repo total inside `filteredEvents` so station progress rings always reach 100% cleanly
  const sampledTotalByRepo = useMemo(() => {
    const map = new Map<string, number>();
    for (const ev of filteredEvents) {
      const k = ev.repoFullName.toLowerCase();
      map.set(k, (map.get(k) ?? 0) + 1);
    }
    return map;
  }, [filteredEvents]);

  const { hops, routes } = useMemo(
    () => computeBotTransitions(filteredEvents),
    [filteredEvents]
  );

  const snap = useMemo(
    () => computeBotAnimationState(filteredEvents, stationMap, progress),
    [filteredEvents, stationMap, progress]
  );

  const cometVisuals = useMemo(
    () =>
      showComets
        ? computeBotCometVisuals(filteredEvents, hops, stationMap, progress)
        : { comets: [], landings: [] },
    [showComets, filteredEvents, hops, stationMap, progress]
  );

  // Count how many times each directed route has already been traversed up to `progress`
  const activeRouteCounts = useMemo(() => {
    const map = new Map<string, { count: number; lastHopIdx: number }>();
    for (const h of hops) {
      if (h.fromEventIndex > progress) break;
      const key = `${h.fromRepo.toLowerCase()}->${h.toRepo.toLowerCase()}`;
      const prev = map.get(key);
      map.set(key, {
        count: (prev?.count ?? 0) + 1,
        lastHopIdx: h.hopIndex,
      });
    }
    return map;
  }, [hops, progress]);

  const completedHopCount = useMemo(
    () => hops.filter((h) => h.toEventIndex <= Math.ceil(progress)).length,
    [hops, progress]
  );

  const activeHop = useMemo(() => {
    if (!snap.isInTransit) return null;
    const lo = Math.floor(progress);
    return hops.find((h) => h.fromEventIndex === lo) ?? null;
  }, [hops, progress, snap.isInTransit]);

  const handlePlayToggle = () => {
    if (maxIdx <= 0) return;
    if (isPlaying) {
      setIsPlaying(false);
      return;
    }
    if (progress >= maxIdx - 0.05) {
      setProgress(0);
    }
    setIsPlaying(true);
  };

  const handleReset = () => {
    setIsPlaying(false);
    setProgress(0);
  };

  const hoveredKey = hoveredRepoFullName ? hoveredRepoFullName.toLowerCase() : null;
  const activeRepoKey = snap.activeRepoFullName ? snap.activeRepoFullName.toLowerCase() : null;

  const activeKindMeta = snap.currentEvent
    ? BOT_ACTION_META[snap.currentEvent.kind]
    : null;

  if (events.length === 0) {
    return (
      <div className="mt-4 rounded-xl border border-dashed border-zinc-800 bg-zinc-950/60 px-6 py-12 text-center text-xs text-zinc-400">
        {tr('No hay eventos registrados del bot en el rango y filtros actuales.')}
      </div>
    );
  }

  return (
    <div className="mt-4 space-y-3">
      {/* Top Playback & Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-zinc-800/80 bg-zinc-950/70 px-3 py-2.5">
        {/* Left: Play / Pause / Reset / Speed */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handlePlayToggle}
            disabled={maxIdx <= 0}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {isPlaying
              ? tr('Pausar')
              : progress >= maxIdx - 0.05 && maxIdx > 0
                ? tr('Reproducir ruta')
                : tr('Continuar')}
          </button>

          <button
            type="button"
            onClick={handleReset}
            disabled={maxIdx <= 0}
            title={tr('Volver al inicio del rango')}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900/90 px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white disabled:opacity-40"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {tr('Inicio')}
          </button>

          <div className="inline-flex items-center rounded-lg border border-zinc-800 bg-zinc-900/80 p-0.5 font-mono text-[11px]">
            {([0.5, 1, 2, 4] as const).map((sp) => (
              <button
                key={sp}
                type="button"
                onClick={() => setSpeed(sp)}
                className={`rounded-md px-2 py-1 transition-colors ${
                  speed === sp
                    ? 'bg-zinc-800 text-zinc-100'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {sp}x
              </button>
            ))}
          </div>
        </div>

        {/* Right: Kind Filter & Visual Toggles */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-lg border border-zinc-800 bg-zinc-900/80 p-0.5 text-[11px]">
            {(
              [
                { key: 'all', label: tr('Todo') },
                { key: 'prs', label: 'PRs' },
                { key: 'solved', label: 'Issues ✓' },
                { key: 'triage', label: 'Triage' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setKindFilter(opt.key)}
                className={`rounded-md px-2 py-1 font-medium transition-colors ${
                  kindFilter === opt.key
                    ? 'bg-zinc-800 text-zinc-100'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowTrails((v) => !v)}
            aria-pressed={showTrails}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
              showTrails
                ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200'
                : 'border-zinc-800 bg-zinc-900/70 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Route className="h-3 w-3" />
            {tr('Estelas')}
          </button>

          <button
            type="button"
            onClick={() => setShowComets((v) => !v)}
            aria-pressed={showComets}
            title={tr('Mostrar paquetes luminosos por tipo de acción, ondas al aterrizar y +1 flotantes')}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
              showComets
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                : 'border-zinc-800 bg-zinc-900/70 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Sparkles className="h-3 w-3" />
            {tr('Cometas')}
          </button>

          <button
            type="button"
            onClick={() => setHopsOnlyPlayback((v) => !v)}
            aria-pressed={hopsOnlyPlayback}
            title={tr('Saltar acciones repetidas en el mismo repo y animar solo los saltos entre repositorios')}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
              hopsOnlyPlayback
                ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
                : 'border-zinc-800 bg-zinc-900/70 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Sparkles className="h-3 w-3" />
            {tr('Solo saltos')}
          </button>
        </div>
      </div>

      {/* Main SVG Animated Constellation Arena */}
      <div className="relative overflow-hidden rounded-xl border border-zinc-800/90 bg-[#0b0b0f]">
        <svg
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          className="block h-auto w-full select-none"
          role="img"
          aria-label={tr('Mapa animado de movimiento del bot {0} entre repositorios', botHandle)}
        >
          <defs>
            <radialGradient id="rpBotArenaGlow" cx="50%" cy="50%" r="55%">
              <stop offset="0%" stopColor="#6366f1" stopOpacity="0.11" />
              <stop offset="65%" stopColor="#0ea5e9" stopOpacity="0.03" />
              <stop offset="100%" stopColor="#09090b" stopOpacity="0" />
            </radialGradient>

            <filter id="rpBotNodeGlow" x="-40%" y="-40%" width="180%" height="180%">
              <feGaussianBlur stdDeviation="5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>

            <filter id="rpBotDroneGlow" x="-60%" y="-60%" width="220%" height="220%">
              <feGaussianBlur stdDeviation="4" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>

            <marker
              id="rpBotArrowMuted"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="5"
              markerHeight="5"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#71717a" fillOpacity="0.65" />
            </marker>

            <marker
              id="rpBotArrowActive"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#818cf8" />
            </marker>
          </defs>

          {/* Subtle space-radar background grid */}
          <rect x="0" y="0" width={SVG_W} height={SVG_H} fill="url(#rpBotArenaGlow)" />
          <ellipse
            cx={SVG_W / 2}
            cy={SVG_H / 2 + 12}
            rx={330}
            ry={138}
            fill="none"
            stroke="#27272a"
            strokeWidth="1"
            strokeDasharray="4 6"
            opacity="0.7"
          />
          <ellipse
            cx={SVG_W / 2}
            cy={SVG_H / 2 + 12}
            rx={195}
            ry={82}
            fill="none"
            stroke="#27272a"
            strokeWidth="1"
            strokeDasharray="2 6"
            opacity="0.45"
          />

          {/* Center live telemetry watermark inside constellation */}
          <g transform={`translate(${SVG_W / 2}, ${SVG_H / 2 + 12})`} opacity="0.92">
            <text
              x="0"
              y="-14"
              textAnchor="middle"
              fill="#71717a"
              fontSize="10"
              fontFamily="JetBrains Mono, monospace"
              letterSpacing="1.2"
            >
              {tr('TELEMETRÍA DE RUTA')}
            </text>
            <text
              x="0"
              y="7"
              textAnchor="middle"
              fill="#e4e4e7"
              fontSize="18"
              fontWeight="700"
              fontFamily="JetBrains Mono, monospace"
            >
              {snap.runningTotals.total} / {filteredEvents.length}
            </text>
            <text
              x="0"
              y="24"
              textAnchor="middle"
              fill="#a1a1aa"
              fontSize="11"
              fontFamily="JetBrains Mono, monospace"
            >
              {snap.runningTotals.switches}{' '}
              {snap.runningTotals.switches === 1 ? tr('cambio de repo') : tr('cambios de repo')}
            </text>
          </g>

          {/* Curved Flight Arcs (Aggregated Directed Routes traversed so far) */}
          {showTrails &&
            routes.map((route) => {
              const fromKey = route.fromRepo.toLowerCase();
              const toKey = route.toRepo.toLowerCase();
              const routeKey = `${fromKey}->${toKey}`;
              const traversed = activeRouteCounts.get(routeKey);
              if (!traversed) return null;

              const fromNode = stationMap.get(fromKey);
              const toNode = stationMap.get(toKey);
              if (!fromNode || !toNode) return null;

              const ctrl = computeArcControlPoint(
                fromNode.x,
                fromNode.y,
                toNode.x,
                toNode.y
              );

              // Trim arc endpoints right outside destination station border
              const dxEnd = toNode.x - ctrl.cx;
              const dyEnd = toNode.y - ctrl.cy;
              const distEnd = Math.hypot(dxEnd, dyEnd) || 1;
              const padEnd = toNode.baseRadius + 7;
              const endX = toNode.x - (dxEnd / distEnd) * padEnd;
              const endY = toNode.y - (dyEnd / distEnd) * padEnd;

              const dxStart = ctrl.cx - fromNode.x;
              const dyStart = ctrl.cy - fromNode.y;
              const distStart = Math.hypot(dxStart, dyStart) || 1;
              const padStart = fromNode.baseRadius + 3;
              const startX = fromNode.x + (dxStart / distStart) * padStart;
              const startY = fromNode.y + (dyStart / distStart) * padStart;

              const isCurrentRoute =
                activeHop &&
                activeHop.fromRepo.toLowerCase() === fromKey &&
                activeHop.toRepo.toLowerCase() === toKey;

              const recency = completedHopCount - traversed.lastHopIdx;
              const isRecent = recency <= 3;

              const isHoveredMatch =
                hoveredKey !== null && (hoveredKey === fromKey || hoveredKey === toKey);
              const isDimmed = hoveredKey !== null && !isHoveredMatch;

              const strokeColor = isCurrentRoute
                ? '#818cf8'
                : isHoveredMatch
                  ? toNode.color
                  : isRecent
                    ? toNode.color
                    : '#52525b';
              const strokeWidth = isCurrentRoute
                ? 3
                : Math.min(3.5, 1.3 + traversed.count * 0.45);
              const opacity = isDimmed
                ? 0.12
                : isCurrentRoute
                  ? 0.95
                  : isHoveredMatch
                    ? 0.85
                    : isRecent
                      ? 0.65
                      : 0.28;

              // Label midpoint slightly along the curve
              const midX = 0.25 * startX + 0.5 * ctrl.cx + 0.25 * endX;
              const midY = 0.25 * startY + 0.5 * ctrl.cy + 0.25 * endY;

              return (
                <g key={routeKey} style={{ transition: 'opacity 180ms ease' }} opacity={opacity}>
                  <path
                    d={`M ${startX.toFixed(1)} ${startY.toFixed(1)} Q ${ctrl.cx.toFixed(1)} ${ctrl.cy.toFixed(1)} ${endX.toFixed(1)} ${endY.toFixed(1)}`}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={strokeWidth}
                    strokeDasharray={isCurrentRoute ? '6 4' : undefined}
                    markerEnd={
                      isCurrentRoute || isHoveredMatch
                        ? 'url(#rpBotArrowActive)'
                        : 'url(#rpBotArrowMuted)'
                    }
                  />
                  {traversed.count > 1 && (
                    <g transform={`translate(${midX.toFixed(1)}, ${midY.toFixed(1)})`}>
                      <rect
                        x="-12"
                        y="-8"
                        width="24"
                        height="16"
                        rx="8"
                        fill="#111114"
                        stroke={strokeColor}
                        strokeWidth="1"
                      />
                      <text
                        x="0"
                        y="3.5"
                        textAnchor="middle"
                        fill="#e4e4e7"
                        fontSize="9"
                        fontWeight="600"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        ×{traversed.count}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

          {/* Repository Station Nodes */}
          {stations.map((node) => {
            const key = node.repoFullName.toLowerCase();
            const liveCount = snap.completedRepoCounts.get(key) ?? {
              total: 0,
              prs: 0,
              solved: 0,
              triage: 0,
            };
            const isHovered = hoveredKey === key;
            const isActiveHere = activeRepoKey === key && !snap.isInTransit;
            const isDimmed = hoveredKey !== null && !isHovered;
            const visited = liveCount.total > 0;
            const r = node.baseRadius + (isHovered ? 3.5 : isActiveHere ? 2 : 0);

            // Progress ring around station showing share of its animated events completed so far
            const sampledForStation = sampledTotalByRepo.get(key) ?? 0;
            const fillRatio =
              sampledForStation > 0 ? Math.min(1, liveCount.total / sampledForStation) : 0;
            const ringR = r + 5;
            const circumference = 2 * Math.PI * ringR;
            const dashOffset = circumference * (1 - fillRatio);

            // Place text label cleanly outward from center with generous clearance around outer progress/halo ring
            const labelAbove = node.y < SVG_H / 2 - 20;
            const labelY = labelAbove ? node.y - r - 28 : node.y + r + 25;
            const subLabelY = labelAbove ? node.y - r - 15 : node.y + r + 38;

            return (
              <g
                key={node.repoFullName}
                className="cursor-pointer"
                onMouseEnter={() => onHoverRepo(node.repoFullName)}
                onMouseLeave={() => onHoverRepo(null)}
                onClick={() => onToggleRepo(node.repoFullName)}
                onDoubleClick={() => onSoloRepo(node.repoFullName)}
                style={{ transition: 'opacity 160ms ease' }}
                opacity={isDimmed ? 0.28 : visited ? 1 : 0.45}
              >
                {/* Action arrival ripple ring when bot is docked here */}
                {isActiveHere && activeKindMeta && (
                  <circle
                    cx={node.x}
                    cy={node.y}
                    r={r + 8 + snap.pulseProgress * 16}
                    fill="none"
                    stroke={activeKindMeta.color}
                    strokeWidth="2"
                    opacity={Math.max(0, 0.75 * (1 - snap.pulseProgress))}
                  />
                )}

                {/* Progress arc track */}
                <circle
                  cx={node.x}
                  cy={node.y}
                  r={ringR}
                  fill="none"
                  stroke="#27272a"
                  strokeWidth="2.5"
                />
                {fillRatio > 0 && (
                  <circle
                    cx={node.x}
                    cy={node.y}
                    r={ringR}
                    fill="none"
                    stroke={node.color}
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeDasharray={circumference}
                    strokeDashoffset={dashOffset}
                    transform={`rotate(-90 ${node.x} ${node.y})`}
                  />
                )}

                {/* Main station body */}
                <circle
                  cx={node.x}
                  cy={node.y}
                  r={r}
                  fill="#141419"
                  stroke={isHovered || isActiveHere ? '#ffffff' : node.color}
                  strokeWidth={isHovered || isActiveHere ? 2.5 : 2}
                  filter={isHovered || isActiveHere ? 'url(#rpBotNodeGlow)' : undefined}
                />

                {/* Inner tinted core */}
                <circle
                  cx={node.x}
                  cy={node.y}
                  r={Math.max(5, r - 4)}
                  fill={node.color}
                  fillOpacity={visited ? 0.22 : 0.08}
                />

                {/* Live action counter inside node */}
                <text
                  x={node.x}
                  y={node.y + 4}
                  textAnchor="middle"
                  fill={visited ? '#fafafa' : '#71717a'}
                  fontSize={r >= 26 ? '13' : '11'}
                  fontWeight="700"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {liveCount.total}
                </text>

                {/* Repo name & compact PR/Issue breakdown */}
                <text
                  x={node.x}
                  y={labelY}
                  textAnchor="middle"
                  fill={isHovered || isActiveHere ? '#ffffff' : '#e4e4e7'}
                  fontSize="11.5"
                  fontWeight="600"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {node.repoShortName}
                </text>
                <text
                  x={node.x}
                  y={subLabelY}
                  textAnchor="middle"
                  fill="#a1a1aa"
                  fontSize="9.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {liveCount.prs} PR · {liveCount.solved} iss✓
                </text>
              </g>
            );
          })}

          {/* Air-Traffic Comet Packets, Landing Shockwaves & Floating +1 Badges */}
          {showComets && (
            <g pointerEvents="none">
              {cometVisuals.comets.map((comet) => (
                <g key={comet.id}>
                  {comet.trail.map((dot, idx) => (
                    <circle
                      key={`${comet.id}-t-${idx}`}
                      cx={dot.x.toFixed(1)}
                      cy={dot.y.toFixed(1)}
                      r={dot.r.toFixed(1)}
                      fill={comet.color}
                      opacity={dot.opacity.toFixed(2)}
                    />
                  ))}
                  <circle
                    cx={comet.headX.toFixed(1)}
                    cy={comet.headY.toFixed(1)}
                    r="6.2"
                    fill={comet.color}
                    opacity="0.32"
                  />
                  <circle
                    cx={comet.headX.toFixed(1)}
                    cy={comet.headY.toFixed(1)}
                    r="3.4"
                    fill="#ffffff"
                    stroke={comet.color}
                    strokeWidth="1.6"
                    filter="url(#rpBotDroneGlow)"
                  />
                </g>
              ))}

              {cometVisuals.landings.map((land) => (
                <g key={land.id}>
                  <circle
                    cx={land.x.toFixed(1)}
                    cy={land.y.toFixed(1)}
                    r={land.rippleRadius.toFixed(1)}
                    fill="none"
                    stroke={land.color}
                    strokeWidth="2"
                    opacity={land.rippleOpacity.toFixed(2)}
                  />
                  <text
                    x={land.x.toFixed(1)}
                    y={land.badgeY.toFixed(1)}
                    textAnchor="middle"
                    fill={land.color}
                    fontSize="10.5"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                    opacity={land.badgeOpacity.toFixed(2)}
                  >
                    {land.badge}
                  </text>
                </g>
              ))}
            </g>
          )}

          {/* Animated Bot Drone Marker flying between repos */}
          {snap.currentEvent && (
            <g
              transform={`translate(${snap.botX.toFixed(1)}, ${snap.botY.toFixed(1)})`}
              pointerEvents="none"
            >
              {/* Soft outer halo */}
              <circle
                cx="0"
                cy="0"
                r={snap.isInTransit ? 16 : 14}
                fill={activeKindMeta?.color ?? '#818cf8'}
                fillOpacity="0.24"
              />
              {/* Crisp glowing drone core */}
              <circle
                cx="0"
                cy="0"
                r="10"
                fill="#09090b"
                stroke={activeKindMeta?.color ?? '#818cf8'}
                strokeWidth="2.5"
                filter="url(#rpBotDroneGlow)"
              />
              {/* Bot eye glyph inside SVG marker */}
              <rect
                x="-4.5"
                y="-3"
                width="9"
                height="6"
                rx="2"
                fill={activeKindMeta?.color ?? '#818cf8'}
              />
              <circle cx="-2" cy="0" r="1.1" fill="#09090b" />
              <circle cx="2" cy="0" r="1.1" fill="#09090b" />
            </g>
          )}

          {/* Legend strip anchored inside top-left of SVG */}
          <g transform="translate(16, 18)">
            {(
              [
                'pr_created',
                'pr_merged',
                'issue_solved',
                'issue_created',
                'triage_comment',
              ] as BotActionKind[]
            ).map((k, idx) => {
              const meta = BOT_ACTION_META[k];
              return (
                <g key={k} transform={`translate(${idx * 108}, 0)`}>
                  <circle cx="5" cy="0" r="3.5" fill={meta.color} />
                  <text
                    x="13"
                    y="3.5"
                    fill="#a1a1aa"
                    fontSize="10"
                    fontFamily="Inter, system-ui, sans-serif"
                  >
                    {meta.shortLabel}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
      </div>

      {/* Chronological Timeline Scrubber with Repo-Switch Tick Markers */}
      <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/70 px-4 py-3">
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="font-mono text-zinc-400">
            {filteredEvents[0] ? formatEventDateTime(filteredEvents[0].timestamp) : ''}
          </span>
          <span className="inline-flex items-center gap-1.5 font-mono font-medium text-indigo-300">
            <Bot className="h-3.5 w-3.5" />
            {snap.currentEvent ? formatEventDateTime(snap.currentEvent.timestamp) : tr('Sin eventos')}
            {snap.isInTransit && snap.nextEvent && (
              <span className="text-zinc-400">
                {tr('· viajando a')} <strong className="text-zinc-100">{snap.nextEvent.repoShortName}</strong>
              </span>
            )}
          </span>
          <span className="font-mono text-zinc-400">
            {filteredEvents[maxIdx] ? formatEventDateTime(filteredEvents[maxIdx].timestamp) : ''}
          </span>
        </div>

        <div className="relative py-1">
          <input
            type="range"
            min={0}
            max={maxIdx}
            step={0.02}
            value={Math.min(maxIdx, progress)}
            onChange={(e) => {
              setIsPlaying(false);
              setProgress(Number(e.target.value));
            }}
            aria-label={tr('Línea temporal de movimiento del bot')}
            className="rp-slider w-full cursor-pointer"
          />
          {/* Subtle vertical tick markers on the scrubber where the bot switched repos */}
          {maxIdx > 0 && (
            <div className="pointer-events-none relative mt-1 h-2 w-full">
              {hops.map((h) => {
                const leftPct = (h.toEventIndex / maxIdx) * 100;
                const destNode = stationMap.get(h.toRepo.toLowerCase());
                return (
                  <span
                    key={`tick-${h.hopIndex}`}
                    style={{
                      left: `${leftPct}%`,
                      backgroundColor: destNode?.color ?? '#818cf8',
                    }}
                    className="absolute top-0 h-2 w-0.5 -translate-x-1/2 rounded-full opacity-75"
                  />
                );
              })}
            </div>
          )}
        </div>

        {/* Fixed-Height Live Mission Telemetry Card (zero vertical shift during playback) */}
        <div className="mt-2.5 flex min-h-[54px] flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-800/90 bg-[#111114] px-3.5 py-2.5">
          {snap.currentEvent && activeKindMeta ? (
            <>
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <span
                  className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${activeKindMeta.badgeClass}`}
                >
                  {snap.currentEvent.kind === 'pr_merged' ? (
                    <GitMerge className="h-3 w-3" />
                  ) : snap.currentEvent.kind === 'pr_created' ? (
                    <GitPullRequest className="h-3 w-3" />
                  ) : null}
                  {activeKindMeta.label}
                </span>

                <span className="shrink-0 font-mono text-xs font-semibold text-zinc-200">
                  {snap.currentEvent.repoShortName}
                  <span className="text-zinc-500">#{snap.currentEvent.number}</span>
                </span>

                <a
                  href={snap.currentEvent.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-w-0 items-center gap-1 truncate text-xs text-zinc-300 transition-colors hover:text-indigo-300"
                >
                  <span className="truncate">{snap.currentEvent.title}</span>
                  <ExternalLink className="h-3 w-3 shrink-0 opacity-60" />
                </a>
              </div>

              <div className="flex shrink-0 items-center gap-3 font-mono text-[11px] tabular-nums text-zinc-400">
                <span>
                  <strong className="text-indigo-300">{snap.runningTotals.prsCreated}</strong> PRs
                </span>
                <span>
                  <strong className="text-emerald-300">{snap.runningTotals.prsMerged}</strong> merge
                </span>
                <span>
                  <strong className="text-cyan-300">{snap.runningTotals.issuesSolved}</strong> iss✓
                </span>
              </div>
            </>
          ) : (
            <span className="text-xs text-zinc-500">
              {tr('Pulsa «Reproducir ruta» para ver el desplazamiento del bot paso a paso.')}
            </span>
          )}
        </div>
      </div>

      {/* Top Repo-to-Repo Transition Corridors */}
      {samplingStrategy === 'stratified' && (
        <div className="rounded-lg border border-indigo-500/25 bg-indigo-500/[0.06] px-3 py-2 text-[11px] text-indigo-200">
          {tr('Ventana de muy alto volumen: el mapa anima una')} <strong>{tr('muestra estratificada de')} {events.length} {tr('eventos')}</strong> {tr('repartidos de forma equilibrada por todos los tramos del rango (de inicio a fin), mientras que los KPIs, la barra superior y la gráfica temporal muestran')} <strong>{tr('conteos 100% exactos')}</strong> {tr('vía GraphQL.')}
        </div>
      )}

      {routes.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="font-medium text-zinc-500">{tr('Saltos más frecuentes:')}</span>
          {routes.slice(0, 6).map((rt) => {
            const fromColor = stationMap.get(rt.fromRepo.toLowerCase())?.color ?? '#818cf8';
            const toColor = stationMap.get(rt.toRepo.toLowerCase())?.color ?? '#10b981';
            return (
              <span
                key={`corridor-${rt.fromRepo}-${rt.toRepo}`}
                onMouseEnter={() => onHoverRepo(rt.toRepo)}
                onMouseLeave={() => onHoverRepo(null)}
                className="inline-flex items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-950/80 px-2.5 py-1 font-mono text-[11px] text-zinc-300 transition-colors hover:border-zinc-700"
              >
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: fromColor }} />
                <span>{rt.fromShort}</span>
                <ArrowRight className="h-3 w-3 text-zinc-500" />
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: toColor }} />
                <span>{rt.toShort}</span>
                <span className="rounded bg-zinc-800 px-1.5 py-0.2 text-[10px] font-semibold text-zinc-200">
                  ×{rt.count}
                </span>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
