import type { Landmark } from '../domain/analysis';
import { footInView } from '../biomechanics/feet';
import { frontalFrame, heelMidpoint, FRONTAL_LANDMARKS as L } from '../biomechanics/frontal';
import { flexionProxy, kneeAngle, sourcePoint, type Point } from '../biomechanics/knee';
import { classifyView, LATERAL_INDICES, nearSide, sideAnchor, type ViewKind } from '../biomechanics/lateral';
import { createBaselineAnchor } from './baseline';
import { createFootHold, withHeldFoot } from './footHold';
import { SIDE_BASELINE_POLICY, STANDING_MAX_KNEE_FLEXION_DEG } from './frontalTimeline';

/**
 * Standing baseline and toe lines of the live picture (live-standing-lines-v1, ADR-173), by the same rules as an
 * uploaded squat: the baseline locks after about a second of standing still and stays while the body moves; a toe line
 * needs a clearly visible foot. Drawing only: no prompt, number or export reads them.
 */
export interface LiveLines {
  /** Vertical baseline from the top of the picture to the feet; `old` = the feet have just left it. Null until locked. */
  baseline: { x: number; footY: number; old: boolean } | null;
  /** Vertical through each clearly visible toe, up to above its knee. `out`: screen direction away from the other leg (side view: the way the person faces). */
  toes: { x: number; y: number; kneeY: number; out: number }[];
}

/** Feed every measured frame in camera time, also while waiting to start, so the line is there when measuring begins. */
export function createLiveLines(width: number, height: number, holdFeet = true) {
  const front = createBaselineAnchor(), side = createBaselineAnchor(SIDE_BASELINE_POLICY), foot = createFootHold(width, height);
  return (timeMs: number, landmarks: readonly Landmark[] | null, view: ViewKind | null): LiveLines | null => {
    const at = (lm: readonly Landmark[], i: number): Point | null => { const p = sourcePoint(lm, i, width, height); return typeof p === 'string' ? null : p; };
    const isFront = !!landmarks && view === 'frontal', isSide = !!landmarks && view === 'side';
    const flex = (s: 'left' | 'right') => landmarks && flexionProxy(kneeAngle(landmarks, s, width, height));
    const straight = (v: number | null) => v !== null && v <= STANDING_MAX_KNEE_FLEXION_DEG;

    const f = isFront ? frontalFrame(landmarks, width, height) : null, heel = isFront ? heelMidpoint(landmarks, width, height) : null;
    const body = f && typeof f !== 'string' ? f : null;
    const frontLine = front.update({ timeMs, heel: heel && typeof heel !== 'string' ? heel : null, hipWidthPx: body?.hipWidth ?? null,
      centerX: body && (body.shoulderMid.x + body.hipMid.x) / 2, standing: straight(flex('left')) && straight(flex('right')) });

    const near = isSide ? nearSide(landmarks) : null, nearFlex = near && flex(near);
    const a = near && landmarks ? sideAnchor(landmarks, width, height, near) : null, ankle = a && typeof a !== 'string' ? a : null;
    const sideLine = side.update({ timeMs, heel: ankle?.ankle ?? null, hipWidthPx: ankle?.shank ?? null, centerX: ankle?.ankle.x ?? null, standing: straight(nearFlex) });
    const held = foot.observe({ timeMs, landmarks: landmarks ?? [], side: holdFeet ? near : null, nearFlexDeg: nearFlex });

    // Turned away while the label still says frontal (it takes a few seconds): nothing, as on an uploaded clip.
    if (isFront && !body) return null;
    if (isFront) {
      const toes = ([['left', L.leftToe, L.leftKnee, L.leftHip, L.rightHip], ['right', L.rightToe, L.rightKnee, L.rightHip, L.leftHip]] as const).flatMap(([s, toe, knee, hip, other]) => {
        const t = footInView(landmarks, s) ? at(landmarks, toe) : null, k = at(landmarks, knee);
        return t && k ? [{ x: t.x, y: t.y, kneeY: k.y, out: Math.sign((landmarks[hip]?.x ?? 0) - (landmarks[other]?.x ?? 0)) || 1 }] : [];
      });
      return { baseline: frontLine.state === 'locked' ? { x: frontLine.x, footY: frontLine.heelY, old: front.away() } : null, toes };
    }
    // Facing the camera while the label still says side; only upright, a deep squat widens the shoulders by itself.
    if (near && landmarks && straight(nearFlex) && classifyView(landmarks, width, height) === 'frontal') return null;
    if (near && landmarks) {
      const lm = withHeldFoot(landmarks, held), [, , knee, , heelAt, toeAt] = LATERAL_INDICES[near];
      const t = footInView(landmarks, near) ? at(lm, toeAt) : null, k = at(lm, knee), e = at(lm, heelAt);
      return { baseline: sideLine.state === 'locked' ? { x: sideLine.x, footY: sideLine.heelY, old: side.away() } : null,
        toes: t && k ? [{ x: t.x, y: t.y, kneeY: k.y, out: e ? Math.sign(t.x - e.x) || 1 : 1 }] : [] };
    }
    return null;
  };
}
