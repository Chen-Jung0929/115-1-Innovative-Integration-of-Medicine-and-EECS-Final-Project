import { useEffect, useRef } from 'react';
import type { Sample } from '../domain/analysis';
import type { Point } from '../biomechanics/knee';
import { nearSide } from '../biomechanics/lateral';
import { fitWorldToImage, project } from '../biomechanics/pelvisProjection';
import { predictStudentPoints, type PelvisStudentModel } from '../biomechanics/pelvisStudent';
import type { PelvisWorld } from '../motion/pelvicTilt';

export const PELVIS_COLOR = 'rgba(205,180,255,.9)';
export const PELVIS_LEGEND = '骨盆前後連線（估計，看變化用）';

/** Which model placed the drawn points (ADR-107): the point model when it can run on this frame, else the enhancer. */
export type PelvisPointSource = 'student' | 'enhancer';

/**
 * Near-side ASIS, PSIS (and C7 when the point model ran) in video pixels for one frame. Preferred: the team's point
 * model (ADR-107, trained on mocap markers, ≈2–3 cm off in validation). Fallback: the enhancer points projected with
 * a per-frame world → image fit (ADR-103), e.g. while the model file loads or for older sessions without z/world.
 */
export function pelvisPointsForFrame(sample: Sample, pelvis: PelvisWorld | undefined, student: PelvisStudentModel | undefined, width: number, height: number):
  { asis: Point; psis: Point; c7: Point | null; source: PelvisPointSource } | null {
  const near = nearSide(sample.landmarks);
  const p = student ? predictStudentPoints(student, sample.landmarks, width, height) : null;
  if (p) return { asis: near === 'left' ? p.ASIS_L : p.ASIS_R, psis: near === 'left' ? p.PSIS_L : p.PSIS_R, c7: p.C7, source: 'student' };
  if (!pelvis) return null;
  const A = fitWorldToImage(sample.landmarks, width, height);
  if (!A) return null;
  const asis = project(A, near === 'left' ? pelvis.LASIS : pelvis.RASIS), psis = project(A, near === 'left' ? pelvis.LPSIS : pelvis.RPSIS);
  return [asis.x, asis.y, psis.x, psis.y].every(Number.isFinite) ? { asis, psis, c7: null, source: 'enhancer' } : null;
}

/**
 * Drawing only (ADR-103, ADR-107): the estimated near-side ASIS and PSIS (hollow, dashed, muted), the line between them
 * and, from the point model, C7. No number is shown or derived from these points (the pelvic tilt number stays the
 * enhancer's, ADR-101).
 */
export function PelvisOverlay({ sample, pelvis, student, width, height }: { sample: Sample | undefined; pelvis: PelvisWorld | undefined; student?: PelvisStudentModel | undefined; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d'); if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    if (!sample) return;
    const pts = pelvisPointsForFrame(sample, pelvis, student, width, height);
    if (!pts) return;
    const { asis, psis, c7 } = pts;
    const unit = Math.max(2.5, width / 170);
    ctx.lineCap = 'round';
    ctx.setLineDash([unit * 2, unit * 1.6]);
    ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.lineWidth = unit * 1.6; ctx.beginPath(); ctx.moveTo(psis.x, psis.y); ctx.lineTo(asis.x, asis.y); ctx.stroke();
    ctx.strokeStyle = PELVIS_COLOR; ctx.lineWidth = unit * 0.8; ctx.beginPath(); ctx.moveTo(psis.x, psis.y); ctx.lineTo(asis.x, asis.y); ctx.stroke();
    for (const p of c7 ? [asis, psis, c7] : [asis, psis]) {
      ctx.setLineDash([unit * 1.4, unit * 1]); ctx.lineWidth = unit * 0.8;
      ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.beginPath(); ctx.arc(p.x, p.y, unit * 3, 0, 2 * Math.PI); ctx.stroke();
      ctx.strokeStyle = PELVIS_COLOR; ctx.lineWidth = unit * 0.6; ctx.beginPath(); ctx.arc(p.x, p.y, unit * 3, 0, 2 * Math.PI); ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.font = `600 ${Math.round(unit * 4.2)}px system-ui, sans-serif`; ctx.textBaseline = 'top';
    // PSIS label below its point (the trunk-lean value sits above and behind it); ASIS label above its point (the
    // knee-forward value sits below it, near the knee at the bottom of a squat). C7 label: see below.
    // All clamped inside the frame.
    const fontPx = Math.round(unit * 4.2);
    const text = (s: string, p: { x: number; y: number }, towardRight: boolean, place: 'above' | 'below' | 'level') => {
      const w = ctx.measureText(s).width;
      const gap = place === 'level' ? unit * 4 : unit * 2;
      const x = Math.max(unit, Math.min(width - w - unit, towardRight ? p.x + gap : p.x - gap - w));
      const y0 = place === 'above' ? p.y - unit * 3.5 - fontPx : place === 'below' ? p.y + unit * 3.5 : p.y - fontPx / 2;
      const y = Math.max(unit, Math.min(height - fontPx - unit, y0));
      ctx.textAlign = 'left'; ctx.lineWidth = unit * 1.2; ctx.strokeStyle = 'rgba(0,0,0,.7)'; ctx.strokeText(s, x, y);
      ctx.fillStyle = PELVIS_COLOR; ctx.fillText(s, x, y);
    };
    const asisRight = asis.x >= psis.x;
    text('ASIS（估計）', asis, asisRight, 'above');
    text('PSIS（估計）', psis, !asisRight, 'below');
    if (c7) {
      // C7 sits right next to the white MediaPipe shoulder dot and under the head-forward value, so a label beside it
      // would be read as naming the shoulder dot (review). Put it up and behind the back (clear of the head-forward value) with a thin leader line.
      const s = 'C7（估計）', w = ctx.measureText(s).width, back = asisRight ? -1 : 1;
      const lx = Math.max(unit, Math.min(width - w - unit, back < 0 ? c7.x - unit * 6 - w : c7.x + unit * 6));
      const ly = Math.max(unit, Math.min(height - fontPx - unit, c7.y - unit * 7 - fontPx));
      const ex = back < 0 ? lx + w + unit * 0.8 : lx - unit * 0.8, ey = ly + fontPx / 2;
      const d = Math.hypot(ex - c7.x, ey - c7.y) || 1, sx = c7.x + (ex - c7.x) / d * unit * 3, sy = c7.y + (ey - c7.y) / d * unit * 3;
      for (const [col, lw] of [['rgba(0,0,0,.6)', unit * 1.1], [PELVIS_COLOR, unit * 0.5]] as const) {
        ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.stroke();
      }
      ctx.lineWidth = unit * 1.2; ctx.strokeStyle = 'rgba(0,0,0,.7)'; ctx.strokeText(s, lx, ly);
      ctx.fillStyle = PELVIS_COLOR; ctx.fillText(s, lx, ly);
    }
  }, [sample, pelvis, student, width, height]);
  return <canvas ref={ref} width={width} height={height} className="frontal-layer" aria-label="估計的骨盆前後點與 C7（僅供看變化）" />;
}
