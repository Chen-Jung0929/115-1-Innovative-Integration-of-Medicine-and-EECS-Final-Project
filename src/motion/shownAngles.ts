import type { LiveAngles, Sample } from '../domain/analysis';
import { clinicalFlexion } from '../biomechanics/clinicalFlexion';
import type { ViewKind } from '../biomechanics/lateral';
import { shankLean } from './frontalTimeline';
import type { ModelFlexion } from './modelAngles';
import { flexionSource, type FlexionSource } from './primaryAngle';
import { sessionFlexion, type SessionPoses } from './world3d';

/** What a page showed for one sample. Live samples carry their own (`liveAngles`); uploads are worked out here for the CSV. */
export type ShownAngles = Omit<LiveAngles, 'source'> & { source: FlexionSource };
export const UPLOAD_ANGLES_VERSION = 'upload-angles-2d-side-model-or-3d-else-v1';

/** Trunk lean is read from the side only; a turned body hides part of the lean (lab: front off by 23°, side-most camera 3°). */
export const trunkLeanShown = (view: ViewKind | null | undefined): boolean => view === 'side';

/** The numbers on the upload page's cards, per sample (ADR-170). `squat`: the sample belongs to a squat, so its hip, trunk and shank cards are on the page; `bend`: its knee uses the model (also a recording review that only shows the knee). Asked per sample: a clip can hold several exercises, and the file must not depend on where playback is paused. */
export function uploadShownAngles(samples: readonly Sample[], width: number, height: number,
  { view, poses, model, squat, bend = squat }: { view: ViewKind | null; poses: SessionPoses | null; model: ModelFlexion | null; squat: (s: Sample) => boolean; bend?: (s: Sample) => boolean }): Map<number, ShownAngles> {
  return new Map(samples.map(s => {
    const isSquat = squat(s), source = flexionSource(view, bend(s) && !!model?.size, poses?.has(s.sampleIndex) ? 0 : null), posture = s.posture?.final;
    const of = (joint: 'knee' | 'hip', side: 'left' | 'right') => {
      const angle = joint === 'knee' ? s[side] : posture?.hip[side];
      if (!angle?.valid) return null;
      return source === 'model' ? model?.get(s.sampleIndex)?.[`${joint}_${side === 'left' ? 'L' : 'R'}`] ?? null
        : source === '3d' ? sessionFlexion(poses, s, joint, side) : clinicalFlexion(s.landmarks, width, height, joint, side, angle)?.valueDeg ?? null;
    };
    const shank = isSquat && (view === 'side' || view === 'oblique') ? shankLean(s, width, height) : null;
    return [s.sampleIndex, { view, source,
      knee: { left: of('knee', 'left'), right: of('knee', 'right') },
      hip: isSquat ? { left: of('hip', 'left'), right: of('hip', 'right') } : { left: null, right: null },
      trunkLean: isSquat && trunkLeanShown(view) && posture?.trunkLean.valid ? posture.trunkLean.rawAngleDeg : null,
      shankLean: shank?.tibiaLean.valid ? { deg: shank.tibiaLean.value, side: shank.side } : null }] as const;
  }));
}
