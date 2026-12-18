import type { Landmark } from '../domain/analysis';
import { footInView } from '../biomechanics/feet';
import { frontalFrame, heelMidpoint, measureFrontal, FRONTAL_LANDMARKS as L } from '../biomechanics/frontal';
import { flexionProxy, kneeAngle, sourcePoint, type Point } from '../biomechanics/knee';
import { classifyView, LATERAL_INDICES, measureLateral, measureSidePlumb, nearSide, sideAnchor, type ViewKind } from '../biomechanics/lateral';
import { createBaselineAnchor } from './baseline';
import { createFootHold, FOOT_POINTS, withHeldFoot } from './footHold';
import { neutralFrom, SIDE_BASELINE_POLICY, STANDING_MAX_KNEE_FLEXION_DEG, type Neutral } from './frontalTimeline';

/**
 * Reference lines of the live picture besides the plain body lines (live-standing-lines-v2, ADR-173), by the same rules as an
 * uploaded squat: the baseline locks after about a second of standing still and stays while the body moves; a toe line
 * needs a clearly visible foot. The live prompts read the standing values (ADR-175); no export does.
 */
export interface LiveLines {
  /** Vertical baseline from the top of the picture to the feet; `old` = the feet have just left it. Null until locked. */
  baseline: { x: number; footY: number; old: boolean } | null;
  /** Vertical through each clearly visible toe, up to above its knee. `out`: screen direction away from the other leg (side view: the way the person faces). */
  toes: { x: number; y: number; kneeY: number; out: number }[];
  /** Front view: how the shoulder and hip lines sloped while standing (degrees, + = the person's left lower). */
  standing?: { shoulderDeg: number; hipDeg: number; leftDir: number } | undefined;
  /** Front view: this person's own standing values, which the head, shoulder, trunk and pelvis prompts are judged against. */
  neutral?: Neutral | undefined;
  /** Front view: the hips are clearly lower over the heels than when standing (LOWERED_SHARE). */
  lowered?: boolean | undefined;
  /** Side view: shoulder ahead of the baseline and knee ahead of the toe, in shank lengths; null when not measurable. */
  side?: { near: 'left' | 'right'; facing: number; shoulderAhead: number | null; kneePast: number | null } | undefined;
}

/** Front view: hips this much lower over the heels than when standing = squatting (暫定). Knee bend is under-read from the front. */
export const LOWERED_SHARE = 0.95;

/** Feed every measured frame in camera time, also while waiting to start, so the line is there when measuring begins. */
export function createLiveLines(width: number, height: number, holdFeet = true) {
  const front = createBaselineAnchor(), side = createBaselineAnchor(SIDE_BASELINE_POLICY), foot = createFootHold(width, height);
  let upright: { timeMs: number; landmarks: readonly Landmark[] }[] = [], lockedAt: number | null = null, neutral: Neutral | null = null, standingHeight = 0;
  const hipHeight = (lm: readonly Landmark[]): number | null => { const b = frontalFrame(lm, width, height), h = heelMidpoint(lm, width, height); return typeof b === 'string' || typeof h === 'string' ? null : h.y - b.hipMid.y; };
  return (timeMs: number, landmarks: readonly Landmark[] | null, view: ViewKind | null): LiveLines | null => {
    const at = (lm: readonly Landmark[], i: number): Point | null => { const p = sourcePoint(lm, i, width, height); return typeof p === 'string' ? null : p; };
    const isFront = !!landmarks && view === 'frontal', isSide = !!landmarks && view === 'side';
    const flex = (s: 'left' | 'right') => landmarks && flexionProxy(kneeAngle(landmarks, s, width, height));
    const straight = (v: number | null) => v !== null && v <= STANDING_MAX_KNEE_FLEXION_DEG;

    const f = isFront ? frontalFrame(landmarks, width, height) : null, heel = isFront ? heelMidpoint(landmarks, width, height) : null;
    const body = f && typeof f !== 'string' ? f : null;
    const frontLine = front.update({ timeMs, heel: heel && typeof heel !== 'string' ? heel : null, hipWidthPx: body?.hipWidth ?? null,
      centerX: body && (body.shoulderMid.x + body.hipMid.x) / 2, standing: straight(flex('left')) && straight(flex('right')) });

    // The slopes of the same second that set the baseline, as on an uploaded clip.
    if (body && straight(flex('left')) && straight(flex('right'))) upright = [...upright.filter(q => timeMs - q.timeMs <= 1000), { timeMs, landmarks: landmarks! }];
    if (frontLine.state !== 'locked') { neutral = null; lockedAt = null; }
    else if (frontLine.lockedAtMs !== lockedAt) {
      lockedAt = frontLine.lockedAtMs;
      neutral = neutralFrom(upright.map(q => measureFrontal(q.landmarks, width, height, frontLine.x)));
      const heights = upright.map(q => hipHeight(q.landmarks)).filter(h => h !== null);
      standingHeight = heights.reduce((sum, h) => sum + h, 0) / heights.length;
    }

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
      return { baseline: frontLine.state === 'locked' ? { x: frontLine.x, footY: frontLine.heelY, old: front.away() } : null, toes, 
        ...(neutral && body ? { standing: { shoulderDeg: neutral.shoulderTilt, hipDeg: neutral.pelvisTilt, leftDir: body.leftDir }, neutral, lowered: (hipHeight(landmarks) ?? Infinity) < standingHeight * LOWERED_SHARE } : {}) };
    }
    // Facing the camera while the label still says side; only upright, a deep squat widens the shoulders by itself.
    if (near && landmarks && straight(nearFlex) && classifyView(landmarks, width, height) === 'frontal') return null;
    if (near && landmarks) {
      const lm = withHeldFoot(landmarks, held), [, , knee, , heelAt, toeAt] = LATERAL_INDICES[near];
      const t = footInView(landmarks, near) ? at(lm, toeAt) : null, k = at(lm, knee), e = at(lm, heelAt);
      // Held heel and toe only; the ankle that scales the distance stays raw (ADR-152).
      const feet = held && { ...held, points: held.points.filter(q => q.index !== FOOT_POINTS[held.side][0]) };
      const past = measureLateral(withHeldFoot(landmarks, feet), width, height).kneeForward;
      const shoulder = measureSidePlumb(landmarks, width, height, near, side.away() ? null : sideLine.x).shoulder;
      return { side: { near, facing: e && t ? Math.sign(t.x - e.x) || 1 : 1, shoulderAhead: shoulder.valid ? shoulder.value : null, kneePast: t && past.valid ? past.value : null },
        baseline: sideLine.state === 'locked' ? { x: sideLine.x, footY: sideLine.heelY, old: side.away() } : null,
        toes: t && k ? [{ x: t.x, y: t.y, kneeY: k.y, out: e ? Math.sign(t.x - e.x) || 1 : 1 }] : [] };
    }
    return null;
  };
}
