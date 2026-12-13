import type { ViewKind } from '../biomechanics/lateral';

/**
 * Which knee/hip flexion is the main (big) number on the upload page (ADR-111, view-based-primary-v1, 自訂).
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

/** '3d' only for frontal/oblique clips that have a 3D value for this sample; side, unknown view or no 3D → '2d'. */
export function primarySource(view: ViewKind | null | undefined, value3d: number | null | undefined): PrimarySource {
  return (view === 'frontal' || view === 'oblique') && typeof value3d === 'number' && Number.isFinite(value3d) ? '3d' : '2d';
}

/** Default chart metric for a clip: the same source as the big number (3D curves for frontal/oblique clips). */
export function defaultChartMetric(view: ViewKind | null | undefined, has3d: boolean): 'knee' | 'knee3d' {
  return has3d && (view === 'frontal' || view === 'oblique') ? 'knee3d' : 'knee';
}

export type FlexionSource = '2d' | '3d' | 'model';
/**
 * ADR-112 (squat uploads): which knee/hip number is the big one. Same frames of 9 OpenCap LabValidation people
 * (squat, 10 Hz, both legs, mocap reference; body-model-try/distill2/pr30_compare_report.md). The app labels the lab's
 * front and ±45° cameras as 'frontal' (25 of 27 clips; the rest no view). On those clips the angle model's change from
 * standing beat the hybrid 3D: knee 5.5° vs 6.8° (37 of 46 legs), hip 4.3° vs 10.4° (41 of 46); on the straight-front
 * camera alone knee was a tie (7.9° vs 7.9°). Side view keeps the 2D number (the model is shown as small text).
 * Decided per clip, not per frame (as ADR-111): `modelForClip` = squat upload and the model produced values for this clip.
 * Frames of such a clip without a model value show N/A instead of switching to another estimate.
 * Without model values (not a squat, model not loaded, no standing frames) it falls back to ADR-111 (`primarySource`).
 */
export function flexionSource(view: ViewKind | null | undefined, modelForClip: boolean, value3d: number | null | undefined): FlexionSource {
  if (modelForClip && (view === 'frontal' || view === 'oblique')) return 'model';
  return primarySource(view, value3d);
}
