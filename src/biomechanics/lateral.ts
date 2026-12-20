import type { InvalidReason, ScalarValue } from '../domain/measurement';
import type { Landmark } from '../domain/analysis';
import { sourcePoints, type Point } from './knee';

/**
 * Side-view (lateral) squat checks from the Movement analysis handout p.12 and view detection.
 * 2D image-plane geometry on aspect-corrected source pixels, NOT validated clinical measurements.
 * Definitions and thresholds require PT review.
 */
export const LATERAL_POLICY = {
  version: 'squat-lateral-image-v1',
  /** ADR-119: side by the 2D shoulder/torso ratio; frontal vs oblique by the world shoulder turn (was view-shoulder-width-over-torso-v1). */
  viewDefinition: 'view-ratio-side-world-shoulder-yaw-frontal-v1',
  kneeForwardDefinition: 'knee-ahead-of-toe-plumb-shank-length-v1',
  trunkLeanDefinition: 'trunk-forward-lean-near-side-image-vertical-v1',
  tibiaLeanDefinition: 'shank-forward-lean-near-side-image-vertical-v1',
  hipDepthDefinition: 'hip-below-knee-near-side-shank-length-v1',
  /** Shoulder width / torso length at or above this = frontal (same as FRONTAL_POLICY). */
  frontalMinRatio: 0.55,
  /** At or below this = side view (body turned roughly 70° or more). */
  sideMaxRatio: 0.3,
  /**
   * ADR-119: between side and frontal, the shoulder line's turn away from the image plane in MediaPipe world points
   * (degrees) decides frontal vs oblique when world points exist: below this = frontal. The image ratio alone called
   * many ±45° clips frontal (ratio ≈ 0.50–0.59 at 45°, frontal ≈ 0.64–0.79). Without world points the ratio rule stays.
   */
  frontalMaxYawDeg: 20,
} as const;

export type ViewKind = 'frontal' | 'side' | 'oblique';

/** Landmarks of each anatomical side: shoulder, hip, knee, ankle, heel, toe (foot index). */
export const LATERAL_INDICES = { left: [11, 23, 25, 27, 29, 31], right: [12, 24, 26, 28, 30, 32] } as const;

const DEG = 180 / Math.PI;
const bad = (reason: InvalidReason): ScalarValue => ({ valid: false, value: null, invalidReasons: [reason] });
const ok = (value: number): ScalarValue => Number.isFinite(value) ? { valid: true, value, invalidReasons: [] } : bad('non-finite');

/**
 * Camera view from how wide the shoulders look compared with the torso. Uses positions only (no
 * visibility gate) because the far shoulder is often low-visibility in a side view; null when the
 * points are missing or non-finite.
 */
/** Shoulder width / torso length in the image (≈1 facing the camera, ≈0 side-on); null when unusable. */
export function viewRatio(landmarks: readonly Landmark[], width: number, height: number): number | null {
  const p = [11, 12, 23, 24].map(i => landmarks[i]);
  if (p.some(q => !q || !Number.isFinite(q.x) || !Number.isFinite(q.y))) return null;
  const [ls, rs, lh, rh] = p.map(q => ({ x: q!.x * width, y: q!.y * height })) as [Point, Point, Point, Point];
  const sm = { x: (ls.x + rs.x) / 2, y: (ls.y + rs.y) / 2 }, hm = { x: (lh.x + rh.x) / 2, y: (lh.y + rh.y) / 2 };
  const torso = Math.hypot(sm.x - hm.x, sm.y - hm.y);
  if (!(torso > 1e-6)) return null;
  return Math.abs(ls.x - rs.x) / torso;
}

/**
 * How far the shoulder line is turned toward/away from the camera, from MediaPipe world points (0° = facing the
 * camera or its back, 90° = side-on); null without finite world shoulders. World depth is an estimate, not calibrated.
 */
export const shoulderYawDeg = (landmarks: readonly Landmark[]) => yawDeg(landmarks, 11, 12);
function yawDeg(landmarks: readonly Landmark[], left: number, right: number): number | null {
  const l = landmarks[left]?.world, r = landmarks[right]?.world;
  if (!l || !r || ![...l, ...r].every(Number.isFinite)) return null;
  const dx = Math.abs(r[0] - l[0]), dz = Math.abs(r[2] - l[2]);
  if (!(dx + dz > 1e-6)) return null;
  return Math.atan2(dz, dx) * DEG;
}

/** How far the whole trunk is turned (ADR-186): the mean of the shoulder line and the hip line. Raised arms bring the shoulders forward or back; the hips stay. */
export function trunkTurnDeg(landmarks: readonly Landmark[]): number | null {
  const shoulders = shoulderYawDeg(landmarks), hips = yawDeg(landmarks, 23, 24);
  return shoulders === null || hips === null ? shoulders : (shoulders + hips) / 2;
}

export function classifyView(landmarks: readonly Landmark[], width: number, height: number): ViewKind | null {
  const ratio = viewRatio(landmarks, width, height);
  if (ratio === null) return null;
  if (ratio <= LATERAL_POLICY.sideMaxRatio) return 'side';
  const yaw = shoulderYawDeg(landmarks);
  if (yaw !== null) return yaw < LATERAL_POLICY.frontalMaxYawDeg ? 'frontal' : 'oblique';
  return ratio >= LATERAL_POLICY.frontalMinRatio ? 'frontal' : 'oblique';
}

/**
 * View for the squat checks (ADR-166, ADR-186): `classifyView`, but a side view must also have the trunk turned close to
 * side-on in the world points, else it is oblique. The shoulders alone (65°) sat right on the limit for diagonal clips with
 * raised arms, so two clips from one camera got two different views. Without world points (older sessions) the ratio alone decides.
 * The pelvis markers and the signed 2D angles keep `classifyView`: they were evaluated on clips in this band.
 */
export const CHECK_VIEW_POLICY = { version: 'squat-check-view-v2', sideSureRatio: 0.1, sideMinTurnDeg: 70 } as const;
export function classifyCheckView(landmarks: readonly Landmark[], width: number, height: number): ViewKind | null {
  const view = classifyView(landmarks, width, height);
  if (view !== 'side' || viewRatio(landmarks, width, height)! <= CHECK_VIEW_POLICY.sideSureRatio) return view;
  const turn = trunkTurnDeg(landmarks);
  return turn === null || turn >= CHECK_VIEW_POLICY.sideMinTurnDeg ? 'side' : 'oblique';
}

/** The side nearer the camera: higher mean visibility over shoulder/hip/knee/ankle/heel/toe. */
export function nearSide(landmarks: readonly Landmark[]): 'left' | 'right' {
  const mean = (idx: readonly number[]) => idx.reduce((s, i) => s + (Number.isFinite(landmarks[i]?.visibility) ? landmarks[i]!.visibility : 0), 0) / idx.length;
  return mean(LATERAL_INDICES.left) >= mean(LATERAL_INDICES.right) ? 'left' : 'right';
}

export interface LateralMetrics {
  side: 'left' | 'right';
  /** Knee ahead of the vertical through the toe tip, in shank lengths; + = in front of the toes. */
  kneeForward: ScalarValue;
  /** Near-side hip→shoulder vs image vertical, degrees; + = leaning forward. */
  trunkLean: ScalarValue;
  /** Near-side ankle→knee vs image vertical, degrees; + = shank inclined forward. */
  tibiaLean: ScalarValue;
  /** Near-side hip below the knee in the image, in shank lengths; + = hip lower than the knee (full squat depth). ADR-098 */
  hipDepth: ScalarValue;
}

/** Ungated side-view metrics for the near side. Forward = heel→toe direction. Assumes a level camera. */
export function measureLateral(landmarks: readonly Landmark[], width: number, height: number): LateralMetrics {
  const side = nearSide(landmarks);
  const p = sourcePoints(landmarks, LATERAL_INDICES[side], width, height);
  if (typeof p === 'string') { const no = bad(p); return { side, kneeForward: no, trunkLean: no, tibiaLean: no, hipDepth: no }; }
  const [S, H, K, A, E, T] = p as [Point, Point, Point, Point, Point, Point];
  const forward = Math.sign(T.x - E.x);
  if (forward === 0) { const no = bad('degenerate-geometry'); return { side, kneeForward: no, trunkLean: no, tibiaLean: no, hipDepth: no }; }
  const shank = Math.hypot(K.x - A.x, K.y - A.y);
  return {
    side,
    kneeForward: shank < 1e-6 ? bad('degenerate-geometry') : ok((K.x - T.x) * forward / shank),
    trunkLean: H.y - S.y <= 0 ? bad('degenerate-geometry') : ok(Math.atan2((S.x - H.x) * forward, H.y - S.y) * DEG),
    tibiaLean: A.y - K.y <= 0 ? bad('degenerate-geometry') : ok(Math.atan2((K.x - A.x) * forward, A.y - K.y) * DEG),
    // Image y grows downward: hip y > knee y means the hip is lower. Does not need the forward direction.
    hipDepth: shank < 1e-6 ? bad('degenerate-geometry') : ok((H.y - K.y) / shank),
  };
}

/**
 * Side-view baseline (handout p.5 lateral landmarks: lateral malleolus; p.12 Fig 9.4 plumb line).
 * MediaPipe's ankle point (27/28) stands in for the lateral malleolus. Distances are in shank
 * lengths (knee→ankle) because a side view has no hip width. Provisional, PT review pending.
 */
export const SIDE_PLUMB_POLICY = {
  version: 'side-ankle-plumb-v1',
  baselineDefinition: 'near-ankle-image-vertical-v1',
  offsetDefinition: 'offset-from-side-baseline-shank-length-v1',
} as const;

/** Near-side ear, shoulder, hip, knee, ankle, heel, toe indices. */
export const SIDE_PLUMB_INDICES = {
  left: { ear: 7, shoulder: 11, hip: 23, knee: 25, ankle: 27, heel: 29, toe: 31 },
  right: { ear: 8, shoulder: 12, hip: 24, knee: 26, ankle: 28, heel: 30, toe: 32 },
} as const;

/** Near-side MediaPipe ankle point (stand-in for the lateral malleolus, ~2 cm anterior in a true side view), shank length and forward direction (+1 = toes toward +x), or why not. */
export function sideAnchor(landmarks: readonly Landmark[], width: number, height: number, side: 'left' | 'right'): { ankle: Point; shank: number; forward: number } | InvalidReason {
  const i = SIDE_PLUMB_INDICES[side];
  const p = sourcePoints(landmarks, [i.knee, i.ankle, i.heel, i.toe], width, height);
  if (typeof p === 'string') return p;
  const [K, A, E, T] = p as [Point, Point, Point, Point];
  const shank = Math.hypot(K.x - A.x, K.y - A.y);
  const forward = Math.sign(T.x - E.x);
  if (!(shank > 1e-6) || forward === 0) return 'degenerate-geometry';
  return { ankle: A, shank, forward };
}

export interface SidePlumb {
  /** Horizontal distance from the side baseline in shank lengths; + = in front of the line (toward the toes). */
  ear: ScalarValue;
  shoulder: ScalarValue;
  hip: ScalarValue;
}

/** Ungated ear/shoulder/hip offsets from the locked side baseline (`baselineX`, source px). */
export function measureSidePlumb(landmarks: readonly Landmark[], width: number, height: number, side: 'left' | 'right', baselineX: number | null): SidePlumb {
  const a = sideAnchor(landmarks, width, height, side);
  if (typeof a === 'string') { const no = bad(a); return { ear: no, shoulder: no, hip: no }; }
  if (baselineX === null || !Number.isFinite(baselineX)) { const no = bad('baseline-pending'); return { ear: no, shoulder: no, hip: no }; }
  const i = SIDE_PLUMB_INDICES[side];
  const at = (idx: number): ScalarValue => {
    const q = sourcePoints(landmarks, [idx], width, height);
    return typeof q === 'string' ? bad(q) : ok((q[0]!.x - baselineX) * a.forward / a.shank);
  };
  return { ear: at(i.ear), shoulder: at(i.shoulder), hip: at(i.hip) };
}

