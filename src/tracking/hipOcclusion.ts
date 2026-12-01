import type { Landmark } from '../domain/analysis';
import type { AnatomicalSide } from '../domain/measurement';
import { confident } from '../biomechanics/poseQuality';

/**
 * hip-occlusion-guard-v1 (ADR-104). When one knee is lifted in front of the body (single-leg raise,
 * marching, high knees), the knee covers that side's hip and MediaPipe pulls the hip point toward the
 * knee: the hip line tilts, the pelvis appears to shift and the thigh collapses. This guard keeps the
 * pelvis shape learned while standing (each hip relative to the shoulder line and to the other hip) and,
 * only while ONE knee is raised and that hip has jumped UP toward the top of the thigh, replaces that hip with
 * the position predicted from the other (stance-side) hip. The replaced point is flagged `estimated`;
 * every measurement that needs that hip's real position reads it as invalid ('estimated-landmark'),
 * so no number is silently interpolated. The model's own output stays in `Sample.candidates`.
 *
 * The pelvis shape is a running average over frames where both knees hang well below the hips and the
 * left–right hip height difference has not jumped (not only the first stand). Estimated hips keep the
 * model's visibility / z / world values; frames with one are not lifted to 3D (motion/world3d.ts).
 *
 * Front-view, image-plane engineering screen. Thresholds are in shoulder widths and provisional; tuned
 * on a public front-view high-knees clip and checked against front squats (both knees bend together,
 * so the guard must stay off). A real pelvic drop/hike of the stance side is NOT corrected: only the
 * raised side is replaced, and only when its hip sits higher than the pelvis shape allows; a raised-side
 * hip that sits lower (a possible Trendelenburg drop) is never replaced.
 */
export const HIP_OCCLUSION_POLICY = {
  version: 'hip-occlusion-guard-v1',
  /** Shoulder width / shoulder-to-hip length below this = not a front view; the guard passes through. */
  minFrontalShoulderRatio: 0.5,
  /** A standing reference frame needs both knees at least this far below their hips (shoulder widths). */
  standingKneeDrop: 0.9,
  /** Reference frames needed before the guard may replace anything. */
  minReferenceFrames: 3,
  /** This many standing frames in a row that all disagree with the reference = the stance really changed: re-learn. */
  relearnStandingFrames: 10,
  /** Weight of the newest standing frame in the running reference. */
  referenceWeight: 0.2,
  /** Raised knee: knee-below-hip distance under this fraction of the standing value. */
  raisedKneeFraction: 0.55,
  /** Stance knee: knee-below-hip distance above this fraction of the standing value. */
  stanceKneeFraction: 0.75,
  /** Hip counts as dragged up when it sits this far (shoulder widths) above where the pelvis shape puts it. */
  minHipLift: 0.06,
  /** Once replaced, keep replacing until the lift falls below this (hysteresis). */
  releaseHipLift: 0.04,
} as const;

export type HipGuardState = 'observed' | 'estimated' | 'unassessed';
export interface HipGuardResult { landmarks: Landmark[]; hips: { left: HipGuardState; right: HipGuardState } }

interface Vec { x: number; y: number }
const HIP = { left: 23, right: 24 } as const, KNEE = { left: 25, right: 26 } as const;
const other = (s: AnatomicalSide): AnatomicalSide => s === 'left' ? 'right' : 'left';

/** Stateful per analysed person; create a new guard whenever identity restarts. Video and camera share it. */
export function createHipOcclusionGuard(width: number, height: number, policy = HIP_OCCLUSION_POLICY) {
  let ref: { hip: Record<AnatomicalSide, Vec>; drop: Record<AnatomicalSide, number>; frames: number } | null = null;
  const active: Record<AnatomicalSide, boolean> = { left: false, right: false };
  let disagreeing = 0;
  const pass = (landmarks: readonly Landmark[], why: HipGuardState = 'unassessed'): HipGuardResult => {
    active.left = active.right = false;
    return { landmarks: [...landmarks], hips: { left: why, right: why } };
  };
  return {
    /** Forget the learned pelvis shape (new person / identity restart). */
    reset() { ref = null; active.left = active.right = false; disagreeing = 0; },
    /** A frame that failed person QC: stop replacing, but keep the learned pelvis shape. */
    release() { active.left = active.right = false; },
    observe(landmarks: readonly Landmark[]): HipGuardResult {
      const idx = [11, 12, 23, 24, 25, 26];
      if (!idx.every(i => confident(landmarks[i]))) return pass(landmarks);
      const px = (i: number): Vec => ({ x: landmarks[i]!.x * width, y: landmarks[i]!.y * height });
      const ls = px(11), rs = px(12);
      const S = { x: (ls.x + rs.x) / 2, y: (ls.y + rs.y) / 2 };
      const ux = ls.x - rs.x, uy = ls.y - rs.y, sw = Math.hypot(ux, uy);
      const hipMid = { x: (px(23).x + px(24).x) / 2, y: (px(23).y + px(24).y) / 2 };
      const torso = Math.hypot(hipMid.x - S.x, hipMid.y - S.y);
      if (!(sw > 1e-6) || !(torso > 1e-6) || sw / torso < policy.minFrontalShoulderRatio) return pass(landmarks);
      const u = { x: ux / sw, y: uy / sw };
      // "Down" axis: perpendicular to the shoulder line, pointing toward the hips.
      let d = { x: -u.y, y: u.x };
      if (d.x * (hipMid.x - S.x) + d.y * (hipMid.y - S.y) < 0) d = { x: -d.x, y: -d.y };
      const toFrame = (p: Vec): Vec => ({ x: ((p.x - S.x) * u.x + (p.y - S.y) * u.y) / sw, y: ((p.x - S.x) * d.x + (p.y - S.y) * d.y) / sw });
      const fromFrame = (p: Vec): Vec => ({ x: S.x + (p.x * u.x + p.y * d.x) * sw, y: S.y + (p.x * u.y + p.y * d.y) * sw });
      const hip = { left: toFrame(px(HIP.left)), right: toFrame(px(HIP.right)) };
      const knee = { left: toFrame(px(KNEE.left)), right: toFrame(px(KNEE.right)) };

      const standing = (['left', 'right'] as const).every(s => knee[s].y - hip[s].y >= policy.standingKneeDrop);
      // A hip already dragged up makes its knee look further below it, so the start of a raise could pass
      // as "standing": never learn while replacing, nor from a pelvis whose shape moved a lift threshold.
      let shapeKept = !ref || ref.frames < policy.minReferenceFrames || Math.abs((hip.left.y - hip.right.y) - (ref.hip.left.y - ref.hip.right.y)) <= policy.minHipLift;
      // Many standing frames in a row that all disagree mean the person now stands differently (or the first
      // frames were bad): start the pelvis shape again from this frame instead of keeping a stale one.
      disagreeing = standing && !shapeKept ? disagreeing + 1 : 0;
      if (disagreeing >= policy.relearnStandingFrames) { ref = null; disagreeing = 0; shapeKept = true; }
      if (standing && shapeKept && !active.left && !active.right) {
        const w = ref ? policy.referenceWeight : 1;
        const blend = (a: number, b: number) => a + (b - a) * w;
        ref = {
          hip: { left: { x: blend(ref?.hip.left.x ?? 0, hip.left.x), y: blend(ref?.hip.left.y ?? 0, hip.left.y) }, right: { x: blend(ref?.hip.right.x ?? 0, hip.right.x), y: blend(ref?.hip.right.y ?? 0, hip.right.y) } },
          drop: { left: blend(ref?.drop.left ?? 0, knee.left.y - hip.left.y), right: blend(ref?.drop.right ?? 0, knee.right.y - hip.right.y) },
          frames: (ref?.frames ?? 0) + 1,
        };
        return pass(landmarks, 'observed');
      }
      if (!ref || ref.frames < policy.minReferenceFrames) return pass(landmarks);
      const r = ref;
      const out = [...landmarks];
      const hips = { left: 'observed' as HipGuardState, right: 'observed' as HipGuardState };
      for (const s of ['left', 'right'] as const) {
        const o = other(s);
        // Where the standing pelvis shape puts this hip, hung from the other (stance) hip.
        const pred = { x: hip[o].x + r.hip[s].x - r.hip[o].x, y: hip[o].y + r.hip[s].y - r.hip[o].y };
        // Knee heights are judged against the predicted hip, so a dragged hip cannot hide its own raised knee.
        const raised = knee[s].y - pred.y < policy.raisedKneeFraction * r.drop[s];
        const stance = knee[o].y - hip[o].y > policy.stanceKneeFraction * r.drop[o];
        // Only an UPWARD jump is treated as occlusion: the model snaps the hidden hip to the top of the
        // foreshortened thigh. A raised-side hip that sits LOWER than predicted may be a real pelvic drop
        // (Trendelenburg sign), so it is always left as measured.
        const lift = pred.y - hip[s].y;
        const threshold = active[s] ? policy.releaseHipLift : policy.minHipLift;
        active[s] = raised && stance && lift > threshold;
        if (!active[s]) continue;
        const p = fromFrame(pred);
        const nx = p.x / width, ny = p.y / height;
        if (!(nx >= 0 && nx <= 1 && ny >= 0 && ny <= 1)) { active[s] = false; continue; }
        out[HIP[s]] = { ...landmarks[HIP[s]]!, x: nx, y: ny, estimated: 'hip-occlusion' };
        hips[s] = 'estimated';
      }
      // Both knees raised at once (hanging knee raise, deep squat) is not a single-leg occlusion (pass() clears both flags).
      if (hips.left === 'estimated' && hips.right === 'estimated') return pass(landmarks);
      return { landmarks: out, hips };
    },
  };
}
