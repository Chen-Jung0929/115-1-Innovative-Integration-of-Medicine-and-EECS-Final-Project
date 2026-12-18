import type { ViewKind } from '../biomechanics/lateral';

/**
 * Which knee/hip flexion is the main (big) number on the upload page (ADR-113, view-based-primary-v1, 自訂).
 * The live page uses the same rule frame by frame: see motion/liveAngles.ts (ADR-169, 171).
 *
 * Side view: the 2D image-plane angle (unchanged). Frontal and oblique views: the hybrid 3D skeleton angle
 * (lift3d, ADR-071), because the 2D angle cannot see bending toward the camera:
 *   - team OpenCap validation (validation/opencap, 9 people vs mocap/OpenSim IK): knee MAE 2D 17–33° vs
 *     MediaPipe 3D world 10–12° at 0°/±45°; side (+70°) 2D 8.5° ≈ 3D 8.9°;
 *   - Multi-View Fitness dataset (150 squat clips, no ground truth): deepest-squat knee median 2D side / front /
 *     oblique 110 / 64 / 73° vs hybrid 3D 106 / 109 / 100°.
 * Known limit: in frontal clips the standing knee still reads ~10–30° (the straight-leg correction is capped
 * at 10°, ADR-075). Blending 2D and 3D by view angle was tried before and did not beat 3D (ADR-078), so this
 * switches, it does not blend. Uses the whole-clip view so the number does not jump between sources mid-clip.
 * Display only: stored samples and the CSV keep the 2D angle.
 */
export const PRIMARY_ANGLE_DEFINITION = 'view-based-primary-2d-side-3d-else-v1';
export type PrimarySource = '2d' | '3d';

/** 2D is for the side view. Any other view, also an unknown one (ADR-171), uses 3D when this sample has it: from the front 2D misses most of the bend, from the side 3D is about as good. */
export function primarySource(view: ViewKind | null | undefined, value3d: number | null | undefined): PrimarySource {
  return view !== 'side' && typeof value3d === 'number' && Number.isFinite(value3d) ? '3d' : '2d';
}

/**
 * Default chart metric for a clip: the same source as the big number. ADR-119: when the angle model gives values for this
 * clip and the view is not side (`flexionSource` = 'model'), the model's change-from-standing curve; otherwise ADR-113
 * (3D curves for clips with 3D points that are not side views, else 2D).
 */
export function defaultChartMetric(view: ViewKind | null | undefined, has3d: boolean, modelForClip = false): 'knee' | 'knee3d' | 'kneeModel' {
  if (modelForClip && view !== 'side') return 'kneeModel';
  return has3d && view !== 'side' ? 'knee3d' : 'knee';
}

export type FlexionSource = '2d' | '3d' | 'model';
/**
 * ADR-114/115 (squat uploads): which knee/hip number is the big one. Every view except side uses the angle model's change
 * from standing when the clip has model values. Evidence (9 OpenCap LabValidation people, squat, 10 Hz, both legs, mocap
 * reference, model retrained on Full landmarks, the web default; body-model-try/distill2/full_compare.py):
 * clips the app calls 'frontal': knee 5.3° vs hybrid 3D 7.0° (28 of 36 legs), hip 4.8° vs 11.4° (36 of 36);
 * clips with no view (11 of 36 with Full, mostly the ±45° cameras): knee 4.7° vs 2D 10.2°, hip 4.9° vs 14.4°.
 * Side keeps the 2D number (signed, hyperextension shown; model as small text).
 * Decided per clip, not per frame (as ADR-113): `modelForClip` = squat upload and the model produced values for this clip.
 * Frames of such a clip without a model value show N/A instead of switching to another estimate.
 * Without model values (not a squat, model not loaded, Lite/unknown pose model, no standing frames) it falls back to
 * ADR-113 (`primarySource`).
 */
export function flexionSource(view: ViewKind | null | undefined, modelForClip: boolean, value3d: number | null | undefined): FlexionSource {
  if (modelForClip && view !== 'side') return 'model';
  return primarySource(view, value3d);
}
