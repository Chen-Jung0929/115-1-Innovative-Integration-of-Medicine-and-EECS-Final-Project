import type { Sample } from '../domain/analysis';
import { clinicalFlexion } from '../biomechanics/clinicalFlexion';
import { LIFT3D_DEFINITION } from '../biomechanics/lift3d';
import type { AngleStudentModel } from '../biomechanics/angleStudent';
import type { ViewKind } from '../biomechanics/lateral';
import { wholeClipView } from '../motion/frontalTimeline';
import { sessionModelFlexion } from '../motion/modelAngles';
import type { FlexionSource } from '../motion/primaryAngle';
import { liftSession, sessionFlexion } from '../motion/world3d';
import type { ComparisonInput, Descriptor, Frame, Metric } from './session';

/**
 * Knee and hip bending for a before/after pair (ADR-170), by the same rule as the upload page: side view 2D, any other
 * view the team's angle model (change from the clip's own standing), or the corrected 3D skeleton when the model gives no
 * values. Deeper is larger. Two clips are only compared in one source: two side views in 2D; as soon as one is not a side
 * view, both use the model if it read both clips, else both 3D.
 * 2D: signed when the facing is known (ADR-100), else 180° − interior angle. 3D: the whole-clip lift, never negative.
 */
export const COMPARE_FLEXION = {
  '2d': { knee: 'knee-flexion-side-2d-v1', hip: 'hip-flexion-side-2d-v1', method: 'image-plane-geometry', space: 'image-plane-2d' },
  '3d': { knee: 'knee-flexion-hybrid-3d-v1', hip: 'hip-flexion-hybrid-3d-v1', method: LIFT3D_DEFINITION, space: 'model-estimated-3d' },
  model: { knee: 'knee-flexion-angle-model-from-standing-v1', hip: 'hip-flexion-angle-model-from-standing-v1', method: 'angle-model-change-from-standing-v1', space: 'model-estimated-from-standing' },
} as const satisfies Record<FlexionSource, Descriptor | object>;
/** Where the numbers of a report come from; null = stored interior angles (files without 3D points) or not a bend. */
export const comparedSource = ({ definition }: Descriptor): FlexionSource | null =>
  (Object.keys(COMPARE_FLEXION) as FlexionSource[]).find(k => COMPARE_FLEXION[k].knee === definition || COMPARE_FLEXION[k].hip === definition) ?? null;

interface Variant { measures: ComparisonInput['measures']; angles: ReadonlyMap<number, Frame['angles']> }
export interface ShownFlexion { view: ViewKind | null; '2d': Variant; '3d': Variant | null; model: Variant | null }
export const VIEW_NAME: Record<ViewKind, string> = { side: '側面拍攝', oblique: '斜角拍攝', frontal: '正面拍攝' };

/** What the estimates need from one clip; `frames` are the stored readings, which decide where a value exists at all. */
export interface FlexionClip { samples: readonly Sample[]; width: number; height: number; cameraPitchDeg: number | null; frames: readonly Frame[]; measures: ComparisonInput['measures'] }

/** `angleModel`: the weights trained for this clip's pose model, given only for squats (ADR-114/115). */
export function shownFlexion({ samples, width, height, cameraPitchDeg, frames, measures }: FlexionClip, angleModel: AngleStudentModel | null = null): ShownFlexion {
  const { poses } = liftSession(samples, width, height, cameraPitchDeg);
  const fromStanding = angleModel && sessionModelFlexion(angleModel, samples, width, height);
  const keys = (Object.keys(measures) as Metric[]).filter(key => key !== 'trunkLean.midline');
  const variant = (source: FlexionSource): Variant => {
    const spec = COMPARE_FLEXION[source];
    const described: Partial<Record<Metric, Descriptor>> = { ...measures };
    for (const key of keys) described[key] = { definition: spec[key.startsWith('knee') ? 'knee' : 'hip'], method: spec.method, space: spec.space };
    return { measures: described, angles: new Map(samples.map((s, i) => {
      const stored = frames[i]!.angles, angles: Frame['angles'] = { ...stored };
      for (const key of keys) {
        const reading = stored[key];
        if (!reading || reading.valueDeg === null) continue;
        const [joint, side] = key.split('.') as ['knee' | 'hip', 'left' | 'right'];
        const valueDeg = source === 'model' ? fromStanding?.get(s.sampleIndex)?.[`${joint}_${side === 'left' ? 'L' : 'R'}`] ?? null
          : source === '3d' ? sessionFlexion(poses, s, joint, side)
          : clinicalFlexion(s.landmarks, width, height, joint, side, { valid: true, rawAngleDeg: reading.valueDeg, invalidReasons: [] })?.valueDeg ?? null;
        angles[key] = { valueDeg, invalidReasons: valueDeg === null ? [source === 'model' ? 'no-model-value' : 'no-3d-pose'] : [] };
      }
      return [s.sourceTimeMs, angles] as const;
    })) };
  };
  return { view: wholeClipView(samples, width, height), '2d': variant('2d'), '3d': poses.size ? variant('3d') : null, model: fromStanding?.size ? variant('model') : null };
}

/**
 * Both clips in the same source. Files saved without 3D points keep their stored interior angles, and so does the clip
 * they are compared with. Applying this twice changes nothing.
 */
export function matchFlexion(before: ComparisonInput, after: ComparisonInput): readonly [ComparisonInput, ComparisonInput] {
  const a = before.shown?.(before.angleModel), b = after.shown?.(after.angleModel);
  if (!a || !b) return [before, after];
  const turned = a.view !== 'side' || b.view !== 'side';
  const source: FlexionSource = turned && a.model && b.model ? 'model' : turned && a['3d'] && b['3d'] ? '3d' : '2d';
  const apply = ({ shown: _shown, angleModel: _model, ...data }: ComparisonInput, clip: ShownFlexion): ComparisonInput => {
    const { measures, angles } = clip[source]!;
    return { ...data, view: clip.view, measures, frames: data.frames.map(f => ({ ...f, angles: angles.get(f.sourceTimeMs) ?? f.angles })) };
  };
  return [apply(before, a), apply(after, b)];
}

/** Plain words about the two camera directions, or null when both are known and the same. */
export function viewWarning(before: ViewKind | null | undefined, after: ViewKind | null | undefined, source: FlexionSource | null): string | null {
  if (before === undefined || after === undefined || (before && before === after)) return null;
  if (before && after) return `前測是${VIEW_NAME[before]}、後測是${VIEW_NAME[after]}，數字的差別可能來自拍攝方向，不一定是動作變了。兩次用同一個方向拍，比較才準。`;
  return `${!before && !after ? '前測和後測' : before ? '後測' : '前測'}看不出拍攝方向${source === 'model' || source === '3d' ? '' : '，膝、髖角度僅供參考'}。請確認兩次從同一個方向拍。`;
}
