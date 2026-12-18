import type { Landmark, LiveAngles, Sample } from '../domain/analysis';
import type { AnatomicalSide } from '../domain/measurement';
import { clinicalFlexion } from '../biomechanics/clinicalFlexion';
import { createCausalLifter, flexion3D, type Vec3 } from '../biomechanics/lift3d';
import type { ViewKind } from '../biomechanics/lateral';
import { shankLean } from './frontalTimeline';

/**
 * Angles the live camera shows (ADR-169), each only where it can be read:
 * - knee and hip flexion: side view 2D; front and oblique the causal hybrid 3D skeleton (lift3d, with its standing
 *   correction), as saved and uploaded clips already do (ADR-113);
 * - trunk lean: side view only (2D). Shank lean: side view (2D), oblique as reference only (ADR-168), never from the front.
 * 9 OpenCap LabValidation people, squat, Pose Landmarker Full at 10 Hz, mocap reference, mean absolute error:
 * knee 2D / this 3D: front 37.5 / 8.5°, about 40° 19.4 / 10.1°, about 65° 8.9 / 7.7°, about 70° (most sideways camera) 8.2 / 8.0°;
 * hip 39.5 / 13.8°, 26.4 / 12.2°, 12.1 / 9.0°, 11.3 / 9.9°; trunk 2D 22.8, 9.0, 4.3, 3.4°; shank 2D 13.0, 4.3, 3.2, 3.0°.
 * Model-estimated 3D, not a validated clinical measurement; a straight front-view knee reads about 12°, not 0°.
 */
export const LIVE_ANGLES_POLICY = { version: 'live-angles-2d-side-3d-else-v1', backToSideMs: 2000 } as const;

export function createLiveAngles(width: number, height: number) {
  let lifter = createCausalLifter(width, height);
  let last: { timeMs: number; pose: Vec3[] | null } | null = null;
  let shown: ViewKind | null = null, sideSince: number | null = null;
  // The frame that ends the standing hold is also the first measured frame: one timestamp is lifted once.
  const lift = (person: readonly Landmark[] | null, timeMs: number) => {
    if (last?.timeMs !== timeMs) last = { timeMs, pose: lifter.step(person, timeMs) };
    return last.pose;
  };
  return {
    /** Before a segment: feed the standing hold so the standing correction is ready when measuring starts. */
    warmUp(person: readonly Landmark[] | null, timeMs: number, holding: boolean) {
      if (!holding) { lifter = createCausalLifter(width, height); last = null; }
      lift(person, timeMs);
    },
    /**
     * timeMs is the camera clock, the same as in warmUp. An unknown view keeps the last one. Leaving the side view
     * switches at once; going back needs backToSideMs, because clips near the limit (65–70°) flip between the two.
     */
    read(sample: Sample, timeMs: number, view: ViewKind | null): LiveAngles {
      if (view === 'side' && shown !== null && shown !== 'side') {
        sideSince ??= timeMs;
        if (timeMs - sideSince >= LIVE_ANGLES_POLICY.backToSideMs) shown = 'side';
      } else { shown = view ?? shown; sideSince = null; }
      const pose = lift(sample.tracking.accepted ? sample.landmarks : null, timeMs);
      const posture = sample.posture?.final;
      const angle = (joint: 'knee' | 'hip', side: AnatomicalSide) => joint === 'knee' ? sample[side] : posture?.hip[side];
      // A tracked frame without 3D points: the 2D value, labelled as 2D. A lost person has no value at all and keeps the 3D label.
      const source = shown !== null && shown !== 'side' && (pose || !sample.tracking.accepted) ? '3d' : '2d';
      const of = (joint: 'knee' | 'hip', side: AnatomicalSide) => !angle(joint, side)?.valid ? null
        : source === '3d' ? flexion3D(pose ?? undefined, joint, side) : clinicalFlexion(sample.landmarks, width, height, joint, side, angle(joint, side))?.valueDeg ?? null;
      const shank = shown === 'side' || shown === 'oblique' ? shankLean(sample, width, height) : null;
      return {
        view: shown, source,
        knee: { left: of('knee', 'left'), right: of('knee', 'right') }, hip: { left: of('hip', 'left'), right: of('hip', 'right') },
        trunkLean: shown === 'side' && posture?.trunkLean.valid ? posture.trunkLean.rawAngleDeg : null,
        shankLean: shank?.tibiaLean.valid ? { deg: shank.tibiaLean.value, side: shank.side } : null,
      };
    },
  };
}
