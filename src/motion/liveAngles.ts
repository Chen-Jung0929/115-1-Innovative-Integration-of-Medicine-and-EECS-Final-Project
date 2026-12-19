import type { Landmark, LiveAngles, Sample } from '../domain/analysis';
import type { AnatomicalSide } from '../domain/measurement';
import { clinicalFlexion } from '../biomechanics/clinicalFlexion';
import { createCausalLifter, flexion3D, type Vec3 } from '../biomechanics/lift3d';
import type { ViewKind } from '../biomechanics/lateral';
import { predictAngles, type AngleStudentModel } from '../biomechanics/angleStudent';
import { shankLean } from './frontalTimeline';
import { TRUNK_LEAN_3D_DEFINITION, trunkLeanFrom } from './shownAngles';
import { fromStanding, standingBase, type FlexKey } from './modelAngles';

/**
 * Angles the live camera shows (ADR-169, 171), each only where it can be read:
 * - knee and hip flexion: side view 2D; front, oblique and not yet known the team's angle model as change from standing, the same numbers
 *   as on the upload and compare pages. 0° = the still standing hold that starts the segment. Without model values (not a
 *   squat, weights not loaded in time, no usable hold) the causal hybrid 3D skeleton (lift3d) for the whole segment;
 * - trunk lean: side view 2D, oblique 3D (ADR-179). Shank lean: side and oblique, 2D. Neither from the front.
 * 9 OpenCap LabValidation people, squat, Pose Landmarker Full at 10 Hz, mocap reference, mean absolute error:
 * knee 2D / 3D / model (left-out person, zeroed on the first 0.5 s standing): front 37.5 / 8.6 / 6.3°, about 40° 19.4 / 10.1 / 5.1°,
 * about 65° 8.9 / 7.7 / 5.3°, about 70° (most sideways camera) 8.2 / 8.0 / 5.4°; hip 39.5 / 13.8 / 6.1°, 26.4 / 12.2 / 4.6°,
 * 12.1 / 9.2 / 4.6°, 11.3 / 9.9 / 6.6°; trunk 2D 22.8, 9.0, 4.3, 3.4°; shank 2D 13.0, 4.3, 3.2, 3.0°.
 * Estimates, not a validated clinical measurement. In the 3D fallback a straight front-view knee reads about 12°, not 0°;
 * the model cannot see whether the knee was straight while standing. A 3-frame median was tried: it lags a frame, knee error 5 → 10°.
 */
export const LIVE_ANGLES_POLICY = { version: `live-angles-2d-side-model-or-3d-else-v3;oblique-trunk=${TRUNK_LEAN_3D_DEFINITION}`, backToSideMs: 2000, standingWindowMs: 1500 } as const;

/** `angleModel` is asked once, when the segment starts: the source must not change in the middle of a squat. */
export function createLiveAngles(width: number, height: number, angleModel: () => AngleStudentModel | null = () => null) {
  let lifter = createCausalLifter(width, height);
  let last: { timeMs: number; pose: Vec3[] | null } | null = null;
  let standing: { timeMs: number; person: readonly Landmark[] }[] = [];
  let model: { predict: AngleStudentModel; base: Record<FlexKey, number> } | null | undefined;
  let shown: ViewKind | null = null, sideSince: number | null = null;
  // The frame that ends the standing hold is also the first measured frame: one timestamp is lifted once.
  const lift = (person: readonly Landmark[] | null, timeMs: number) => {
    if (last?.timeMs !== timeMs) last = { timeMs, pose: lifter.step(person, timeMs) };
    return last.pose;
  };
  const chooseModel = () => {
    const predict = angleModel();
    const base = predict && standingBase(standing.map(f => predictAngles(predict, f.person, width, height)).filter(a => a !== null));
    return predict && base ? { predict, base } : null;
  };
  return {
    /** Before a segment: feed the standing hold, so 0° and the 3D standing correction are ready when measuring starts. */
    warmUp(person: readonly Landmark[] | null, timeMs: number, holding: boolean) {
      if (!holding) { lifter = createCausalLifter(width, height); last = null; standing = []; }
      if (person) standing = [...standing.filter(f => timeMs - f.timeMs <= LIVE_ANGLES_POLICY.standingWindowMs), { timeMs, person }];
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
      if (model === undefined) model = chooseModel();
      const predicted = model && sample.tracking.accepted ? predictAngles(model.predict, sample.landmarks, width, height) : null;
      const bend = model && predicted && fromStanding(predicted, model.base);
      const angle = (joint: 'knee' | 'hip', side: AnatomicalSide) => joint === 'knee' ? sample[side] : posture?.hip[side];
      // A tracked frame without 3D points: the 2D value, labelled as 2D. A lost person has no value at all and keeps the label.
      const source = shown === 'side' ? '2d' : model ? 'model' : pose || !sample.tracking.accepted ? '3d' : '2d';
      const of = (joint: 'knee' | 'hip', side: AnatomicalSide) => !angle(joint, side)?.valid ? null
        : source === 'model' ? bend?.[`${joint}_${side === 'left' ? 'L' : 'R'}`] ?? null
        : source === '3d' ? flexion3D(pose ?? undefined, joint, side) : clinicalFlexion(sample.landmarks, width, height, joint, side, angle(joint, side))?.valueDeg ?? null;
      const shank = shown === 'side' || shown === 'oblique' ? shankLean(sample, width, height) : null;
      return {
        view: shown, source,
        knee: { left: of('knee', 'left'), right: of('knee', 'right') }, hip: { left: of('hip', 'left'), right: of('hip', 'right') },
        trunkLean: trunkLeanFrom(shown, sample),
        shankLean: shank?.tibiaLean.valid ? { deg: shank.tibiaLean.value, side: shank.side } : null,
      };
    },
  };
}
