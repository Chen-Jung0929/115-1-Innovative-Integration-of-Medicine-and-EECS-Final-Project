import type { LiveAngles, Sample } from '../domain/analysis';
import { clinicalFlexion } from '../biomechanics/clinicalFlexion';
import type { ViewKind } from '../biomechanics/lateral';
import { trunkLeanFlagged } from './frontalCues';
import { shankLean } from './frontalTimeline';
import type { ModelFlexion } from './modelAngles';
import { flexionSource, type FlexionSource } from './primaryAngle';
import { sessionFlexion, type SessionPoses } from './world3d';

/** What a page showed for one sample. Live samples carry their own (`liveAngles`); uploads are worked out here for the CSV. */
export type ShownAngles = Omit<LiveAngles, 'source'> & { source: FlexionSource; /** How the trunk lean was read, when not simply by the view (ADR-181). */ trunkSource?: '2d' | '3d' };
export const TRUNK_LEAN_3D_DEFINITION = 'trunk-lean-world-vertical-v1';
export const UPLOAD_ANGLES_VERSION = `upload-angles-2d-side-model-or-3d-else-v3;oblique-trunk=image-unless-bending;bending-trunk=${TRUNK_LEAN_3D_DEFINITION}`;

/** Side and oblique. Left out from the front, where the lean is not what a front-view clip is filmed for. */
export const trunkLeanShown = (view: ViewKind | null | undefined): boolean => view === 'side' || view === 'oblique';
/** The trunk number is red only where it is the value the prompt is judged by: the picture, from the side. An oblique one is a 3D estimate and never judged. */
export const trunkNumberHot = (view: ViewKind | null | undefined, cues: Parameters<typeof trunkLeanFlagged>[0]): boolean => view === 'side' && trunkLeanFlagged(cues);
/**
 * Forward lean of the trunk. Side: on the picture. Oblique (ADR-179): a turned body hides part of the lean on the picture (at
 * the bottom of a squat 12° too little at 32–41° from the front), so it comes from the 3D estimate, against the camera's vertical.
 * Lab, 9 people, Full: mean error 4.0–4.5° obliquely, next to 2.6° for the picture from the side.
 */
export function trunkLeanFrom(view: ViewKind | null | undefined, s: Sample | undefined): number | null {
  const flat = s?.posture?.final.trunkLean;
  if (!s || !flat?.valid || !trunkLeanShown(view)) return null;
  if (view === 'side') return flat.rawAngleDeg;
  const [ls, rs, lh, rh] = [11, 12, 23, 24].map(i => s.landmarks[i]?.world);
  if (![ls, rs, lh, rh].every(p => p?.every(Number.isFinite))) return null;
  const [x, y, z] = [0, 1, 2].map(i => ls![i]! + rs![i]! - lh![i]! - rh![i]!) as [number, number, number];
  return Math.hypot(x, y, z) > 0 ? Math.atan2(Math.hypot(x, z), -y) * 180 / Math.PI : null;
}

/** The numbers on the upload page's cards, per sample (ADR-170). `bend`: the sample belongs to a squat, so its knee and hip may use the model; every movement has the same cards (ADR-180). `lying`: no trunk or shank lean for a body off its feet, judged sample by sample. Asked per sample: a clip can hold several exercises, and the file must not depend on where playback is paused. */
export function uploadShownAngles(samples: readonly Sample[], width: number, height: number,
  { view, poses, model, bend, lying: lyingAt, trunkView }: { view: ViewKind | null; poses: SessionPoses | null; model: ModelFlexion | null; bend: (s: Sample) => boolean; lying?: (s: Sample) => boolean; /** How the trunk lean is read, when not by `view` (ADR-181). */ trunkView?: (s: Sample) => ViewKind | null }): Map<number, ShownAngles> {
  return new Map(samples.map(s => {
    const source = flexionSource(view, bend(s) && !!model?.size, poses?.has(s.sampleIndex) ? 0 : null), posture = s.posture?.final, lying = !!lyingAt?.(s);
    const of = (joint: 'knee' | 'hip', side: 'left' | 'right') => {
      const angle = joint === 'knee' ? s[side] : posture?.hip[side];
      if (!angle?.valid) return null;
      return source === 'model' ? model?.get(s.sampleIndex)?.[`${joint}_${side === 'left' ? 'L' : 'R'}`] ?? null
        : source === '3d' ? sessionFlexion(poses, s, joint, side) : clinicalFlexion(s.landmarks, width, height, joint, side, angle)?.valueDeg ?? null;
    };
    const shank = !lying && (view === 'side' || view === 'oblique') ? shankLean(s, width, height) : null;
    const trunkBy = trunkView ? trunkView(s) : view;
    return [s.sampleIndex, { view, source, trunkSource: trunkBy === 'oblique' ? '3d' : '2d',
      knee: { left: of('knee', 'left'), right: of('knee', 'right') },
      hip: { left: of('hip', 'left'), right: of('hip', 'right') },
      trunkLean: !lying ? trunkLeanFrom(trunkBy, s) : null,
      shankLean: shank?.tibiaLean.valid ? { deg: shank.tibiaLean.value, side: shank.side } : null }] as const;
  }));
}
