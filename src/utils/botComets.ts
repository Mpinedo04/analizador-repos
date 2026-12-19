import { tr } from '../i18n';
import type { BotActionKind, BotActivityEvent } from '../types/github';
import {
  BOT_ACTION_META,
  type BotHopSegment,
  type RepoStationNode,
  computeArcControlPoint,
} from './botMonitor';

export interface CometTrailDot {
  x: number;
  y: number;
  r: number;
  opacity: number;
}

export interface BotCometPacket {
  id: string;
  color: string;
  kind: BotActionKind;
  fromRepo: string;
  toRepo: string;
  headX: number;
  headY: number;
  trail: CometTrailDot[];
}

export interface BotLandingEffect {
  id: string;
  repoFullName: string;
  x: number;
  y: number;
  color: string;
  badge: string;
  rippleRadius: number;
  rippleOpacity: number;
  badgeY: number;
  badgeOpacity: number;
}

export interface BotCometVisuals {
  comets: BotCometPacket[];
  landings: BotLandingEffect[];
}

const ACTION_BADGES: Record<BotActionKind, string> = {
  pr_merged: '+1 merge',
  pr_created: '+1 PR',
  issue_solved: '+1 issue',
  get issue_created() { return tr('+1 reporte'); },
  triage_comment: '+1 triage',
};

function evalQuadBezier(
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  t: number
): { x: number; y: number } {
  const u = 1 - t;
  return {
    x: u * u * x0 + 2 * u * t * cx + t * t * x1,
    y: u * u * y0 + 2 * u * t * cy + t * t * y1,
  };
}

/**
 * Deterministically computes air-traffic comet packets, trailing particles, landing
 * shockwaves, and floating `+1` action badges from real chronological bot events at
 * playback cursor `progress`.
 */
export function computeBotCometVisuals(
  events: BotActivityEvent[],
  hops: BotHopSegment[],
  stationMap: ReadonlyMap<string, RepoStationNode>,
  progress: number
): BotCometVisuals {
  const comets: BotCometPacket[] = [];
  const landings: BotLandingEffect[] = [];

  if (events.length === 0 || stationMap.size === 0) {
    return { comets, landings };
  }

  // 1. Active & recently launched cross-repo comets (spanning up to 1.6 event steps in flight)
  const FLIGHT_SPAN = 1.45;
  for (let i = hops.length - 1; i >= 0; i -= 1) {
    const hop = hops[i];
    const age = progress - hop.fromEventIndex;
    if (age < 0) continue;
    if (age > FLIGHT_SPAN + 0.85) break;

    const from = stationMap.get(hop.fromRepo.toLowerCase());
    const to = stationMap.get(hop.toRepo.toLowerCase());
    if (!from || !to) continue;

    const destEvent = events[hop.toEventIndex];
    const kind: BotActionKind = destEvent?.kind ?? 'pr_created';
    const color = BOT_ACTION_META[kind].color;
    const ctrl = computeArcControlPoint(from.x, from.y, to.x, to.y);

    if (age <= FLIGHT_SPAN) {
      const t = Math.min(1, age / FLIGHT_SPAN);
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const head = evalQuadBezier(from.x, from.y, ctrl.cx, ctrl.cy, to.x, to.y, eased);
      const trail: CometTrailDot[] = [];
      const steps = 8;
      for (let s = 1; s <= steps; s += 1) {
        const ut = Math.max(0, eased - s * 0.038);
        const pt = evalQuadBezier(from.x, from.y, ctrl.cx, ctrl.cy, to.x, to.y, ut);
        const frac = 1 - s / (steps + 1);
        trail.push({
          x: pt.x,
          y: pt.y,
          r: Math.max(1.2, 4.4 * frac),
          opacity: frac * 0.85,
        });
      }
      comets.push({
        id: `comet-${hop.hopIndex}`,
        color,
        kind,
        fromRepo: hop.fromRepo,
        toRepo: hop.toRepo,
        headX: head.x,
        headY: head.y,
        trail,
      });
      if (comets.length >= 6) break;
    }
  }

  // 2. Recent event arrival shockwaves + floating `+1 merge / +1 PR / +1 triage` badges
  const hiIdx = Math.min(events.length - 1, Math.floor(progress));
  const loIdx = Math.max(0, hiIdx - 3);
  for (let idx = hiIdx; idx >= loIdx; idx -= 1) {
    const age = progress - idx;
    if (age < 0 || age > 1.35) continue;
    const ev = events[idx];
    const st = stationMap.get(ev.repoFullName.toLowerCase());
    if (!st) continue;
    const frac = Math.min(1, age / 1.35);
    const color = BOT_ACTION_META[ev.kind].color;
    landings.push({
      id: `land-${ev.id}-${idx}`,
      repoFullName: ev.repoFullName,
      x: st.x,
      y: st.y,
      color,
      badge: ACTION_BADGES[ev.kind],
      rippleRadius: st.baseRadius + 6 + frac * 24,
      rippleOpacity: Math.max(0, (1 - frac) * 0.82),
      badgeY: st.y - st.baseRadius - 10 - frac * 22,
      badgeOpacity: frac < 0.15 ? frac / 0.15 : Math.max(0, 1 - (frac - 0.15) / 0.85),
    });
  }

  return { comets, landings };
}
