/**
 * ADR-108: the pelvic tilt change in the chart, card and CSV comes from the same ASIS/PSIS the video draws (the point
 * model, ADR-107), so the number and the drawn line always move together (user feedback 12/08: the chart swung while the
 * drawn line looked still, because the number came from the 3D enhancer instead).
 *
 * Image-plane angle of the near-side PSIS→ASIS segment against the image horizontal, + = ASIS lower (anterior tilt),
 * minus the standing baseline of the same segment (same rule as the enhancer version, `standingBaseline`). Assumes a
 * level, side-on camera. Off-repo leave-one-subject-out check against mocap (4 LabValidation people, squats, side
 * camera): change MAE 10.6 / 4.7 / 6.3 / 3.1° (mean 6.2°) vs the enhancer's 6.5 / 3.7 / 3.3 / 7.3° (mean 5.2°).
 */
import type { Sample } from '../domain/analysis';
import { studentPointsInBody, type PelvisStudentModel } from '../biomechanics/pelvisStudent';
import { nearSide } from '../biomechanics/lateral';
import { nearKneeFlexion, standingBaseline, type PelvicPoint } from './pelvicTilt';

export const PELVIC_POINTS_DEFINITION = 'pelvic-tilt-change-from-standing-points-v1';

const HEEL = { left: 29, right: 30 } as const;
const TOE = { left: 31, right: 32 } as const;

/** Near-side image tilt (deg, + = ASIS below PSIS) from the point model, or null when the model cannot run on this frame. */
export function pointsTilt(model: PelvisStudentModel, s: Pick<Sample, 'landmarks' | 'silhouette'>, width: number, height: number): number | null {
  const p = studentPointsInBody(model, s, width, height)?.points ?? null;
  if (!p) return null;
  const near = nearSide(s.landmarks);
  const A = near === 'left' ? p.ASIS_L : p.ASIS_R, P = near === 'left' ? p.PSIS_L : p.PSIS_R;
  const dx = A.x - P.x, dy = A.y - P.y;
  // Forward = heel→toe of the near foot (as the side-view lines); if the foot is unusable, ASIS is in front of PSIS.
  const h = s.landmarks[HEEL[near]], t = s.landmarks[TOE[near]];
  const foot = h && t ? (t.x - h.x) * width : NaN;
  const fwd = Number.isFinite(foot) && Math.abs(foot) > 1 ? Math.sign(foot) : Math.sign(dx) || 1;
  const deg = Math.atan2(dy, dx * fwd) * 180 / Math.PI;
  return Number.isFinite(deg) ? deg : null;
}

const usable = (s: Sample) => s.tracking.accepted && (!s.review || s.review.label === 'correct-target');

/**
 * Whole clip: change-from-standing per sample index from the drawn points. Same segmenting and reasons as
 * sessionPelvicTilt (a tracking identity lock starts a new segment with its own baseline; side view only).
 * `drawn` keeps the enhancer's 3D points so the fallback drawing still works.
 */
export function sessionPointsTilt(samples: readonly Sample[], model: PelvisStudentModel, width: number, height: number, isSide: (s: Sample) => boolean, drawn?: ReadonlyMap<number, PelvicPoint>): Map<number, PelvicPoint> {
  const out = new Map<number, PelvicPoint>();
  let seg: { s: Sample; tilt: number; knee: number | null; side: boolean }[] = [];
  const extra = (s: Sample) => { const w = drawn?.get(s.sampleIndex)?.pelvis; return w ? { pelvis: w } : {}; };
  const flush = () => {
    const base = standingBaseline(seg.filter(p => p.side));
    for (const p of seg) out.set(p.s.sampleIndex, !p.side ? { changeDeg: null, reason: 'not-side' } : base === null ? { changeDeg: null, reason: 'baseline-pending', ...extra(p.s) } : { changeDeg: p.tilt - base, reason: null, ...extra(p.s) });
    seg = [];
  };
  for (const s of samples) {
    if (s.tracking.state === 'MANUAL_REVIEW_REQUIRED') flush();
    if (!usable(s)) { out.set(s.sampleIndex, { changeDeg: null, reason: 'not-tracked' }); continue; }
    const tilt = pointsTilt(model, s, width, height);
    if (tilt === null) { out.set(s.sampleIndex, { changeDeg: null, reason: 'missing-landmark' }); continue; }
    seg.push({ s, tilt, knee: nearKneeFlexion(s), side: isSide(s) });
  }
  flush();
  return out;
}
