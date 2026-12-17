import type { Landmark } from '../domain/analysis';
import { FRAME_EDGE_POLICY, feetCutOff, headCutOff } from '../biomechanics/frontal';
import { shoulderYawDeg, type ViewKind } from '../biomechanics/lateral';
import { READY_POLICY, type ReadyResult } from './live';

/** ADR-168, live-position-hint-v1. `minBodyHeight`: head to feet as a share of the picture height. Below the lab clips whose
 * angles were checked against motion capture. Engineering default (暫定). */
export const POSITION_POLICY = { version: 'live-position-hint-v1', edge: 0.02, minBodyHeight: 0.3, holdMs: 400,
  /** Shoulders turned less than this from facing the camera: facing it is the shorter turn (暫定). */
  frontBelowDeg: 45 } as const;
export type PositionKind = 'people' | 'none' | 'back' | 'left' | 'right' | 'head' | 'feet-cut' | 'feet-hidden' | 'body' | 'closer' | 'stand' | 'turn' | 'turn-front' | 'hold';
export interface PositionHint {
  kind: PositionKind;
  /** Camera picture coordinates, 0–1 (not mirrored): feet box, or where the body stands. */
  box?: { x0: number; y0: number; x1: number; y1: number };
  /** 'turn' and 'turn-front': which way the near part of the body moves across the camera picture. +1 = to the right. */
  turn?: 1 | -1;
}

const fin = (p: Landmark | undefined): p is Landmark => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);
const boxOf = (points: readonly Landmark[], idx: readonly number[]) => {
  const p = idx.map(i => points[i]).filter(fin);
  if (!p.length) return undefined;
  const c = (v: number) => Math.min(1, Math.max(0, v));
  return { x0: c(Math.min(...p.map(q => q.x))), y0: c(Math.min(...p.map(q => q.y))), x1: c(Math.max(...p.map(q => q.x))), y1: c(Math.max(...p.map(q => q.y))) };
};
const TORSO_LEGS = [11, 12, 23, 24, 25, 26, 27, 28], FEET = [27, 28, 29, 30, 31, 32];

/**
 * The one thing to fix before the app starts measuring, most basic first: one person, in the picture, distance, direction,
 * stand up (`bent`: a squat is about to be measured and a knee is bent), then stand still. Only a diagonal stance is asked to
 * turn, to the nearer of side-on and facing the camera. Facing it is offered only for squats (`squat`): nothing else is read
 * from the front. `last` is the hint on the picture: once it asks for one way to turn, it keeps asking for that one. 'left' and 'right' are directions in the camera picture.
 */
export function positionHint(candidates: readonly Landmark[][], ready: Pick<ReadyResult, 'reason'>, view: ViewKind | null, width: number, height: number, bent = false, squat = false, last?: PositionKind): PositionHint {
  if (candidates.length > 1) return { kind: 'people' };
  const p = candidates[0];
  if (!p) return { kind: 'none' };
  const body = boxOf(p, Array.from({ length: 33 }, (_, i) => i)), at = (kind: PositionKind): PositionHint => body ? { kind, box: body } : { kind };
  const head = headCutOff(p, width, height), feet = FEET.some(i => fin(p[i]) && p[i].y > FRAME_EDGE_POLICY.feetCutMinY);
  const xs = TORSO_LEGS.map(i => p[i]).filter(fin).map(q => q.x);
  const leftEdge = xs.some(x => x < POSITION_POLICY.edge), rightEdge = xs.some(x => x > 1 - POSITION_POLICY.edge);
  if ((head && feet) || (leftEdge && rightEdge)) return at('back');
  if (leftEdge) return at('right');
  if (rightEdge) return at('left');
  if (head) return at('head');
  if (feet) return at('feet-cut');
  if (ready.reason === 'feet-not-visible' || feetCutOff(p)) { const box = boxOf(p, FEET); return box ? { kind: 'feet-hidden', box } : { kind: 'feet-hidden' }; }
  if (ready.reason === 'not-full-body') return at('body');
  const tall = boxOf(p, [...Array(11).keys(), ...FEET]); // face to feet: raised arms do not count
  if (tall && tall.y1 - tall.y0 < POSITION_POLICY.minBodyHeight) return at('closer');
  if (bent) return at('stand');
  if (view === 'oblique') {
    // The person goes on turning the way they already face. The far half of the body moves the other way, so facing away flips it.
    const shift = [[29, 31], [30, 32]].reduce((a, [h, t]) => a + (fin(p[h!]) && fin(p[t!]) ? p[t!]!.x - p[h!]!.x : 0), 0);
    const away = fin(p[11]) && fin(p[12]) && p[11].x < p[12].x;
    const toSide = (shift >= 0 ? 1 : -1) * (away ? -1 : 1) as 1 | -1, yaw = shoulderYawDeg(p);
    const near = last === 'turn-front' || (last !== 'turn' && yaw !== null && yaw < POSITION_POLICY.frontBelowDeg);
    if (squat && !away && near) return { ...at('turn-front'), turn: -toSide as 1 | -1 };
    return { ...at('turn'), turn: toSide };
  }
  return at('hold');
}

/** Both turns count as one hint for the 0.4 s hold and the start timer, so a person near the middle is not kept waiting. */
export const hintGroup = (kind: PositionKind): PositionKind => kind === 'turn-front' ? 'turn' : kind;

/**
 * When measuring starts. Time counts from the moment the hint on the picture last changed, because someone turning on the
 * spot never resets the gate's own clock and would be started in the middle of the turn. 'hold' shown for `holdMs` with a
 * known camera angle starts it. Any other hint only delays: standing still for `feetFallbackMs` after it appeared starts
 * anyway, and twice that always does, so hints that keep changing cannot block it.
 * `good` is the big tick: nothing was left to fix and the feet are clear.
 */
export function createStartTimer() {
  let kind: PositionKind | null = null, since = -Infinity;
  return {
    /** `shown` is the hint on the picture, `now` the one this frame asks for. */
    update(timeMs: number, shown: PositionKind | null, now: PositionKind, ready: ReadyResult, view: ViewKind | null): { heldMs: number; start: boolean; good: boolean } {
      // Nothing is shown while the angle is still unknown; that time already counts as standing still.
      if (shown !== kind) { if (kind !== null || shown !== 'hold') since = timeMs - POSITION_POLICY.holdMs; kind = shown; }
      const heldMs = Math.max(0, Math.min(ready.heldMs, timeMs - since));
      const held = shown === 'hold' && now === 'hold' && view !== null && heldMs >= READY_POLICY.holdMs;
      const start = ready.ready && (held || heldMs >= READY_POLICY.feetFallbackMs || ready.heldMs >= 2 * READY_POLICY.feetFallbackMs);
      return { heldMs, start, good: start && held && ready.feetClear !== false };
    },
    reset() { kind = null; since = -Infinity; },
  };
}
