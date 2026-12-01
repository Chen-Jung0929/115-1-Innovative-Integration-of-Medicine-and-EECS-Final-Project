import { useEffect, useRef } from 'react';
import type { Sample } from '../domain/analysis';
import { nearSide } from '../biomechanics/lateral';
import { fitWorldToImage, project } from '../biomechanics/pelvisProjection';
import type { PelvisWorld } from '../motion/pelvicTilt';

export const PELVIS_COLOR = 'rgba(205,180,255,.9)';
export const PELVIS_LEGEND = '骨盆前後連線（估計，看變化用）';

/**
 * Drawing only (ADR-103): the estimated near-side ASIS and PSIS (hollow, dashed, muted) and the line between them,
 * projected onto the video with a per-frame world → image fit. No number is shown or derived from these points.
 */
export function PelvisOverlay({ sample, pelvis, width, height }: { sample: Sample | undefined; pelvis: PelvisWorld | undefined; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d'); if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    if (!sample || !pelvis) return;
    const A = fitWorldToImage(sample.landmarks, width, height);
    if (!A) return;
    const near = nearSide(sample.landmarks);
    const asis = project(A, near === 'left' ? pelvis.LASIS : pelvis.RASIS), psis = project(A, near === 'left' ? pelvis.LPSIS : pelvis.RPSIS);
    if (![asis.x, asis.y, psis.x, psis.y].every(Number.isFinite)) return;
    const unit = Math.max(2.5, width / 170);
    ctx.lineCap = 'round';
    ctx.setLineDash([unit * 2, unit * 1.6]);
    ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.lineWidth = unit * 1.6; ctx.beginPath(); ctx.moveTo(psis.x, psis.y); ctx.lineTo(asis.x, asis.y); ctx.stroke();
    ctx.strokeStyle = PELVIS_COLOR; ctx.lineWidth = unit * 0.8; ctx.beginPath(); ctx.moveTo(psis.x, psis.y); ctx.lineTo(asis.x, asis.y); ctx.stroke();
    for (const p of [asis, psis]) {
      ctx.setLineDash([unit * 1.4, unit * 1]); ctx.lineWidth = unit * 0.8;
      ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.beginPath(); ctx.arc(p.x, p.y, unit * 3, 0, 2 * Math.PI); ctx.stroke();
      ctx.strokeStyle = PELVIS_COLOR; ctx.lineWidth = unit * 0.6; ctx.beginPath(); ctx.arc(p.x, p.y, unit * 3, 0, 2 * Math.PI); ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.font = `600 ${Math.round(unit * 4.2)}px system-ui, sans-serif`; ctx.textBaseline = 'top';
    // PSIS label below its point (the trunk-lean value sits above and behind it); ASIS label above its point (the
    // knee-forward value sits below it, near the knee at the bottom of a squat). Both clamped inside the frame.
    const fontPx = Math.round(unit * 4.2);
    const text = (s: string, p: { x: number; y: number }, towardRight: boolean, above: boolean) => {
      const w = ctx.measureText(s).width;
      const x = Math.max(unit, Math.min(width - w - unit, towardRight ? p.x + unit * 2 : p.x - unit * 2 - w));
      const y = above ? Math.max(unit, p.y - unit * 3.5 - fontPx) : Math.min(height - fontPx - unit, p.y + unit * 3.5);
      ctx.textAlign = 'left'; ctx.lineWidth = unit * 1.2; ctx.strokeStyle = 'rgba(0,0,0,.7)'; ctx.strokeText(s, x, y);
      ctx.fillStyle = PELVIS_COLOR; ctx.fillText(s, x, y);
    };
    const asisRight = asis.x >= psis.x;
    text('ASIS（估計）', asis, asisRight, true);
    text('PSIS（估計）', psis, !asisRight, false);
  }, [sample, pelvis, width, height]);
  return <canvas ref={ref} width={width} height={height} className="frontal-layer" aria-label="估計的骨盆前後點（僅供看變化）" />;
}
