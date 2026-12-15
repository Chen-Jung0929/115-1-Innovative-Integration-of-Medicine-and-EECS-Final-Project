import type { Landmark } from '../domain/analysis';

/**
 * ADR-151 arm-jump-guard-v1. MediaPipe sometimes throws one elbow (and the wrist with it) to an impossible spot for a
 * sample or two, e.g. from the raised arm down to the chest during an overhead press seen from the side.
 *
 * Per side, the elbow and wrist are measured RELATIVE TO THE SAME-SIDE SHOULDER (so a squat moving the whole body does
 * not count) in body-scale units (the larger of trunk length and shoulder width, so a trunk foreshortened by a forward
 * lean seen from the front does not shrink the allowance). The allowance is a speed: `maxStepScale` per `refStepMs` of
 * real time since the trusted arm was recorded (at least one `refStepMs`; at most one `refStepMs` more than since the
 * arm was last observed), so the 5 Hz rate allows
 * twice the 10 Hz step, a normal one-second arm raise is not flagged, and after a jumped sample the arm that kept moving
 * is still accepted. A larger change against the last trusted arm marks that arm as jumped for this sample: it is not
 * drawn and its readings are not given. The raw landmarks are kept unchanged (exports, models and knee measurements see the same data as before), and no point is
 * moved to an estimated place.
 *
 * A new arm position is trusted only after `confirmations` consecutive jumped samples form a continuous path (each within
 * the same speed limit of the one before, so a still arm and an arm still moving both qualify; each of them stays flagged), or
 * at once when the arm comes back within the allowance of the trusted one. Samples without
 * the body scale are skipped; a gap longer than `maxGapMs` since the last observed arm, or a sample whose subject is not
 * accepted, restarts the history (the first sample after a restart is trusted as it is).
 */
export const ARM_JUMP_POLICY = { version: 'arm-jump-guard-v1', maxStepScale: 0.8, refStepMs: 100, confirmations: 3, maxGapMs: 400, minVisibility: 0.5 } as const;

export interface ArmJump { left: boolean; right: boolean }
type P = { x: number; y: number };
type Arm = { elbow: P; wrist: P | null };
type SideState = { trusted: Arm | null; trustedAt: number; seen: number; pending: { arm: Arm; count: number; at: number } | null };

const ARM = { left: { elbow: 13, wrist: 15 }, right: { elbow: 14, wrist: 16 } } as const;
/** Landmarks hidden for a jumped arm: elbow, wrist and the hand points. */
export const ARM_POINTS = { left: [13, 15, 17, 19, 21], right: [14, 16, 18, 20, 22] } as const;

export function createArmJumpGuard(width: number, height: number, policy: { maxStepScale: number; refStepMs: number; confirmations: number; maxGapMs: number; minVisibility: number } = ARM_JUMP_POLICY) {
  const state: Record<'left' | 'right', SideState> = { left: { trusted: null, trustedAt: -Infinity, seen: -Infinity, pending: null }, right: { trusted: null, trustedAt: -Infinity, seen: -Infinity, pending: null } };
  const pt = (points: readonly Landmark[], i: number): P | null => {
    const l = points[i];
    return l && Number.isFinite(l.x) && Number.isFinite(l.y) && l.visibility >= policy.minVisibility && (l.presence ?? 1) >= policy.minVisibility
      ? { x: l.x * width, y: l.y * height } : null;
  };
  // Largest difference between two shoulder-relative arms (elbow, and wrist when both have it), in pixels.
  const diff = (a: Arm, b: Arm) => Math.max(Math.hypot(a.elbow.x - b.elbow.x, a.elbow.y - b.elbow.y),
    a.wrist && b.wrist ? Math.hypot(a.wrist.x - b.wrist.x, a.wrist.y - b.wrist.y) : 0);
  const shift = (a: Arm, d: P): Arm => ({ elbow: { x: a.elbow.x + d.x, y: a.elbow.y + d.y }, wrist: a.wrist ? { x: a.wrist.x + d.x, y: a.wrist.y + d.y } : null });
  return {
    observe(points: readonly Landmark[], time: number, accepted: boolean): ArmJump {
      const result: ArmJump = { left: false, right: false };
      if (!accepted) { for (const s of Object.values(state)) { s.trusted = null; s.pending = null; s.seen = -Infinity; } return result; }
      const ls = pt(points, 11), rs = pt(points, 12), lh = pt(points, 23), rh = pt(points, 24);
      if (!ls || !rs || !lh || !rh) return result; // cannot judge this sample; keep the history
      const scale = Math.max(Math.hypot((ls.x + rs.x - lh.x - rh.x) / 2, (ls.y + rs.y - lh.y - rh.y) / 2), Math.hypot(ls.x - rs.x, ls.y - rs.y));
      if (!(scale > 0)) return result;
      const limit = policy.maxStepScale * scale;
      // Allowed shoulder-relative movement over `dt` ms: a speed limit, never less than one reference step.
      const allowedFor = (dt: number) => limit * Math.max(1, dt / policy.refStepMs);
      const arm = (side: 'left' | 'right'): Arm | null => {
        const sh = side === 'left' ? ls : rs, e = pt(points, ARM[side].elbow), w = pt(points, ARM[side].wrist);
        return e ? { elbow: { x: e.x - sh.x, y: e.y - sh.y }, wrist: w ? { x: w.x - sh.x, y: w.y - sh.y } : null } : null;
      };
      const cur = { left: arm('left'), right: arm('right') };
      for (const side of ['left', 'right'] as const) {
        const s = state[side];
        if (s.trusted && (time <= s.seen || time - s.seen > policy.maxGapMs)) { s.trusted = null; s.pending = null; }
      }
      // MediaPipe sometimes swaps the left/right arm labels for a sample (hands together in front). The picture is the
      // same, so a real swap (each arm far from its own trusted place but near the other's) is not a jump.
      const tl = state.left.trusted, tr = state.right.trusted;
      if (tl && tr && cur.left && cur.right) {
        const lAsR = shift(cur.left, { x: ls.x - rs.x, y: ls.y - rs.y }), rAsL = shift(cur.right, { x: rs.x - ls.x, y: rs.y - ls.y });
        if (diff(cur.left, tl) > limit && diff(cur.right, tr) > limit && diff(lAsR, tr) <= limit && diff(rAsL, tl) <= limit) {
          // follow the swapped labels: the left label now carries the old right arm, and the other way round
          state.left.pending = null; state.right.pending = null;
          const at = Math.min(state.left.trustedAt, state.right.trustedAt);
          state.left.trustedAt = at; state.right.trustedAt = at;
          state.left.trusted = shift(tr, { x: rs.x - ls.x, y: rs.y - ls.y }); state.right.trusted = shift(tl, { x: ls.x - rs.x, y: ls.y - rs.y });
        }
      }
      for (const side of ['left', 'right'] as const) {
        const s = state[side], a = cur[side];
        if (!a) continue; // elbow hidden: not drawn anyway; keep the history
        // Does this arm continue the jumped path seen just before?
        const agrees = s.pending !== null && diff(a, s.pending.arm) <= allowedFor(time - s.pending.at);
        // Time since the trusted arm was recorded (longer when the arm was hidden or jumped since), but at most one step
        // more than since this arm was last observed. An arm that continues the jumped path gets no extra step, so a jump
        // that stays for several samples is not let in on its second sample.
        const dt = Math.min(time - s.trustedAt, time - s.seen + (agrees ? 0 : policy.refStepMs), policy.maxGapMs);
        s.seen = time;
        if (!s.trusted || diff(a, s.trusted) <= allowedFor(dt)) { s.trusted = a; s.trustedAt = time; s.pending = null; continue; }
        s.pending = { arm: a, count: agrees ? s.pending!.count + 1 : 1, at: time };
        result[side] = true;
        if (s.pending.count >= policy.confirmations) { s.trusted = a; s.trustedAt = time; s.pending = null; }
      }
      return result;
    },
  };
}
