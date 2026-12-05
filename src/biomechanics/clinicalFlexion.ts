import type { AngleValue, AnatomicalSide } from '../domain/measurement';
import type { Landmark } from '../domain/analysis';
import { KNEE_INDICES, sourcePoint, sourcePoints, type Point } from './knee';
import { HIP_INDICES, POSTURE_POLICY } from './posture';
import { classifyView, nearSide, SIDE_PLUMB_INDICES } from './lateral';
import { PROXY_DEFINITION } from '../domain/analysis';

/**
 * Clinical-convention signed flexion (ADR-100), 2D image plane, side view only. Standing = 0°,
 * flexion positive, extension beyond straight (hyperextension) negative.
 *
 * - Knee: angle of the shank (knee→ankle) from the extension of the thigh line (hip→knee). Knee
 *   flexion swings the ankle BEHIND that line (posterior) → positive; hyperextension (knee pushed
 *   back) leaves the ankle IN FRONT of it → negative.
 * - Hip: angle of the thigh (hip→knee) from the extension of the trunk line (shoulder→hip). Knee in
 *   front of that line → positive (flexion); knee behind it → negative (extension).
 *
 * Front/back comes from the facing direction, which only a side view shows. Frontal, oblique or
 * undecided facing → the unsigned value (180° − interior angle, the earlier proxy) marked signed:false.
 * The magnitude always equals 180° − interior angle, so stored interior angles stay the source of truth.
 * Not a validated clinical goniometer reading; PT review pending.
 */
export const CLINICAL_FLEXION_POLICY = {
  kneeDefinition: 'knee-flexion-clinical-signed-v1',
  hipDefinition: 'hip-flexion-clinical-signed-v1',
  facingDefinition: 'facing-near-foot-heel-toe-nose-ear-v1',
  kneeUnsignedDefinition: PROXY_DEFINITION,
  hipUnsignedDefinition: POSTURE_POLICY.hipProxyDefinition,
  /** Near-foot heel→toe horizontal extent must be at least this × shank length to trust the facing. */
  minFootShank: 0.15,
  /** Nose ahead of the near ear by at least this × shank length counts as a facing cue (else ignored). */
  minNoseShank: 0.05,
} as const;

export type FlexionJoint = 'knee' | 'hip';
export interface ClinicalFlexion {
  /** Degrees; standing ≈ 0. Negative only when signed (side view with a known facing). */
  valueDeg: number;
  signed: boolean;
  definition: string;
}

const DEG = 180 / Math.PI;

/**
 * Signed angle of segment joint→distal from the extension of proximal→joint, in degrees.
 * forward = +1 when the person faces +x in the image, −1 when facing −x.
 * flexionToward = 'posterior' (knee) or 'anterior' (hip): where the distal end goes when the joint flexes.
 * Returns null for degenerate or non-finite input. Values below −90° (extension past 90°, not
 * anatomical) are read as flexion of the same magnitude.
 */
export function signedFlexionDeg(proximal: Point, joint: Point, distal: Point, forward: 1 | -1, flexionToward: 'anterior' | 'posterior'): number | null {
  const dx = joint.x - proximal.x, dy = joint.y - proximal.y;
  const sx = distal.x - joint.x, sy = distal.y - joint.y;
  if (![dx, dy, sx, sy].every(Number.isFinite)) return null;
  if (Math.hypot(dx, dy) < 1e-6 || Math.hypot(sx, sy) < 1e-6) return null;
  // Image y grows downward. For someone facing +x, rotating the distal segment posteriorly gives cross > 0.
  const theta = Math.atan2(dx * sy - dy * sx, dx * sx + dy * sy) * DEG;
  const value = theta * forward * (flexionToward === 'posterior' ? 1 : -1);
  if (!Number.isFinite(value)) return null;
  return value < -90 ? -value : value;
}

/**
 * Facing direction in a side view: +1 = toes toward +x, −1 = toward −x, null when not a side view or
 * undecided. Uses the near foot heel→toe (as lateral.ts does) and, when visible, requires the nose to be
 * on the same side of the near ear; disagreement → null (unsigned fallback rather than a wrong sign).
 */
export function facingDirection(landmarks: readonly Landmark[], width: number, height: number): 1 | -1 | null {
  if (classifyView(landmarks, width, height) !== 'side') return null;
  const side = nearSide(landmarks);
  const i = SIDE_PLUMB_INDICES[side];
  const p = sourcePoints(landmarks, [i.knee, i.ankle, i.heel, i.toe], width, height);
  if (typeof p === 'string') return null;
  const [K, A, E, T] = p as [Point, Point, Point, Point];
  const shank = Math.hypot(K.x - A.x, K.y - A.y);
  if (!(shank > 1e-6)) return null;
  const foot = T.x - E.x;
  if (Math.abs(foot) < CLINICAL_FLEXION_POLICY.minFootShank * shank) return null;
  const forward = foot > 0 ? 1 : -1;
  const nose = sourcePoint(landmarks, 0, width, height), ear = sourcePoint(landmarks, i.ear, width, height);
  if (typeof nose !== 'string' && typeof ear !== 'string') {
    const head = nose.x - ear.x;
    if (Math.abs(head) >= CLINICAL_FLEXION_POLICY.minNoseShank * shank && Math.sign(head) !== forward) return null;
  }
  return forward;
}

/**
 * Flexion shown to people for one joint side. `angle` is the (QC-gated) interior angle already stored
 * in the sample; null when it is invalid. Video and camera both call this (display and CSV only).
 */
export function clinicalFlexion(landmarks: readonly Landmark[], width: number, height: number, joint: FlexionJoint, side: AnatomicalSide, angle: AngleValue | undefined): ClinicalFlexion | null {
  if (!angle?.valid) return null;
  const unsigned: ClinicalFlexion = { valueDeg: 180 - angle.rawAngleDeg, signed: false, definition: joint === 'knee' ? CLINICAL_FLEXION_POLICY.kneeUnsignedDefinition : CLINICAL_FLEXION_POLICY.hipUnsignedDefinition };
  if (![width, height].every(v => Number.isFinite(v) && v > 0)) return unsigned;
  const forward = facingDirection(landmarks, width, height);
  if (forward === null) return unsigned;
  const p = sourcePoints(landmarks, joint === 'knee' ? KNEE_INDICES[side] : HIP_INDICES[side], width, height);
  if (typeof p === 'string') return unsigned;
  const value = signedFlexionDeg(p[0]!, p[1]!, p[2]!, forward, joint === 'knee' ? 'posterior' : 'anterior');
  if (value === null) return unsigned;
  return { valueDeg: value, signed: true, definition: joint === 'knee' ? CLINICAL_FLEXION_POLICY.kneeDefinition : CLINICAL_FLEXION_POLICY.hipDefinition };
}
