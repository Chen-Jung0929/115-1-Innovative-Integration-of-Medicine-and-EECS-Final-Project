import type { Landmark, Sample } from '../domain/analysis';
import { sourcePoints, type Point } from '../biomechanics/knee';

/**
 * Side-view planted-foot hold (side-foot-hold-v1, ADR-152).
 *
 * In a side-view squat MediaPipe often pulls the near foot's ankle, heel and toe toward the far foot, although
 * the foot does not move. Once the person has stood straight with the foot still, the near foot's three points
 * are held at their standing position until the foot clearly moves away.
 *
 * DISPLAY AND KNEE-PAST-TOE ONLY. Knee, hip and ankle angles, the shank lean, squat depth and the side baseline
 * keep the raw points, and knee-past-toe keeps the raw knee and ankle (only the held heel and toe enter it).
 * An earlier offline test made knee-angle change error worse with a held ankle (Full 7.9° → 9.9°).
 * Raw landmarks in the session are never changed.
 *
 * Rule (causal; the same lock as the earlier offline "option A"):
 * - Lock: `standSamples` consecutive side-view samples with the near knee straight (flexion proxy
 *   ≤ `standMaxFlexDeg`) and the near knee, ankle, heel and toe visible. Held position = per-point median of
 *   those samples; shank = median knee–ankle length. Used from the sample that completes the run; earlier
 *   samples stay raw. Added here (not in the offline test): the ankle must stay within `standStillShank` of its
 *   median during the run. On the lab clips 0.25 changes no lock in the 36 squat/sit-to-stand clips (0.15
 *   delayed subject 2's Heavy lock by 3 s on standing jitter of 0.18 shank); it only shortens walking locks.
 * - Release: for `releaseSamples` consecutive samples, some near-foot point is more than `releaseShank` shank
 *   lengths from its held position AND every near-foot point is more than `releaseFarShank` from the far foot's
 *   same point (a jump onto the far foot is the drift itself, not a real step). After a release the foot is raw
 *   until the next standing lock.
 * - Reset: sample not usable (tracking not accepted or review rejected), not a true side view, near side
 *   changes, or a gap over `maxGapMs`.
 * - A sample where the near knee or foot is not visible keeps the hold and does not count toward a release.
 *
 * Lab check (OpenCap LabValidation, 9 subjects, side camera, 10 Hz): see docs/updates/foot-drift-hold.md.
 * Earlier offline test: no false release in 44 planted clips; walking released 0.6–1.1 s late.
 * Untested on tiptoe, heel raise, side step, lunge or jump.
 */
export const FOOT_HOLD_POLICY = {
  version: 'side-foot-hold-v1',
  standMaxFlexDeg: 20,
  standSamples: 5,
  standStillShank: 0.25,
  releaseShank: 0.5,
  releaseFarShank: 0.3,
  releaseSamples: 3,
  maxGapMs: 400,
} as const;

export type FootSide = 'left' | 'right';
/** Ankle, heel, toe (foot index) of each side. */
export const FOOT_POINTS = { left: [27, 29, 31], right: [28, 30, 32] } as const;
const KNEE = { left: 25, right: 26 } as const;

export interface FootHold {
  side: FootSide;
  /** Held positions (normalised image coordinates, like landmarks) of the near ankle, heel and toe. */
  points: { index: number; x: number; y: number }[];
}

export interface FootHoldInput {
  timeMs: number;
  landmarks: readonly Landmark[];
  /** Null when this sample is not a usable side-view sample. */
  side: FootSide | null;
  /** Near-knee flexion proxy in degrees, or null. */
  nearFlexDeg: number | null;
}

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

export function createFootHold(width: number, height: number, policy = FOOT_HOLD_POLICY) {
  let side: FootSide | null = null;
  let lastMs: number | null = null;
  let run: { foot: Point[]; shank: number }[] = [];
  let hold: { foot: Point[]; shank: number } | null = null;
  let away = 0;
  const reset = () => { side = null; run = []; hold = null; away = 0; };
  const far = (lm: readonly Landmark[], s: FootSide): (Point | null)[] => FOOT_POINTS[s === 'left' ? 'right' : 'left'].map(i => {
    const p = lm[i];
    return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x * width, y: p.y * height } : null;
  });
  const out = (s: FootSide, h: { foot: Point[] }): FootHold => ({ side: s, points: FOOT_POINTS[s].map((index, k) => ({ index, x: h.foot[k]!.x / width, y: h.foot[k]!.y / height })) });

  return {
    observe(input: FootHoldInput): FootHold | null {
      const gap = lastMs !== null && input.timeMs - lastMs > policy.maxGapMs;
      lastMs = input.timeMs;
      if (input.side === null) { reset(); return null; }
      if (gap || input.side !== side) { reset(); side = input.side; }
      const s = input.side;
      const p = sourcePoints(input.landmarks, [KNEE[s], ...FOOT_POINTS[s]], width, height);
      const pts = typeof p === 'string' ? null : p;
      if (hold) {
        // Foot points not visible: nothing is drawn for them anyway; keep the hold, do not count toward release.
        if (!pts) return out(s, hold);
        const foot = pts.slice(1);
        const dh = Math.max(...foot.map((q, k) => dist(q, hold!.foot[k]!))) / hold.shank;
        const other = far(input.landmarks, s);
        const nf = Math.min(...foot.map((q, k) => other[k] ? dist(q, other[k]!) : Infinity)) / hold.shank;
        away = dh > policy.releaseShank && nf > policy.releaseFarShank ? away + 1 : 0;
        if (away < policy.releaseSamples) return out(s, hold);
        hold = null; away = 0; run = [];
      }
      const standing = input.nearFlexDeg !== null && input.nearFlexDeg <= policy.standMaxFlexDeg;
      if (!pts || !standing) { run = []; return null; }
      const shank = dist(pts[0]!, pts[1]!);
      if (!(shank > 1e-6)) { run = []; return null; }
      run = [...run, { foot: pts.slice(1), shank }].slice(-policy.standSamples);
      if (run.length < policy.standSamples) return null;
      const foot = [0, 1, 2].map(k => ({ x: median(run.map(r => r.foot[k]!.x)), y: median(run.map(r => r.foot[k]!.y)) }));
      const sh = median(run.map(r => r.shank));
      if (run.some(r => dist(r.foot[0]!, foot[0]!) > policy.standStillShank * sh)) return null;
      hold = { foot, shank: sh }; away = 0; run = [];
      return out(s, hold);
    },
    reset,
  };
}

/** Landmarks with the held near-foot positions swapped in (visibility and everything else unchanged). */
export function withHeldFoot(landmarks: readonly Landmark[], hold: FootHold | null | undefined): Landmark[] {
  const lm = [...landmarks];
  if (!hold) return lm;
  for (const q of hold.points) { const p = lm[q.index]; if (p) lm[q.index] = { ...p, x: q.x, y: q.y }; }
  return lm;
}

/** Sample for drawing with the held near-foot positions; the stored sample is not changed. */
export function sampleWithFootHold<S extends Sample>(sample: S | undefined, hold: FootHold | null | undefined): S | undefined {
  if (!sample || !hold) return sample;
  return { ...sample, landmarks: withHeldFoot(sample.landmarks, hold) };
}
