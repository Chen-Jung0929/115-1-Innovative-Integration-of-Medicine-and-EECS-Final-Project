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
      ctx.setLineDash([unit * 0.9, unit * 0.7]); ctx.lineWidth = unit * 0.7; ctx.strokeStyle = PELVIS_COLOR;
      ctx.beginPath(); ctx.arc(p.x, p.y, unit * 2, 0, 2 * Math.PI); ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.font = `600 ${Math.round(unit * 4.2)}px system-ui, sans-serif`; ctx.textBaseline = 'middle';
    const text = (s: string, p: { x: number; y: number }, dx: number) => {
      ctx.textAlign = dx > 0 ? 'left' : 'right';
      ctx.lineWidth = unit * 1.2; ctx.strokeStyle = 'rgba(0,0,0,.7)'; ctx.strokeText(s, p.x + dx, p.y - unit * 3.5);
      ctx.fillStyle = PELVIS_COLOR; ctx.fillText(s, p.x + dx, p.y - unit * 3.5);
    };
    const asisRight = asis.x >= psis.x;
    text('ASIS（估計）', asis, asisRight ? unit * 2.5 : -unit * 2.5);
    text('PSIS（估計）', psis, asisRight ? -unit * 2.5 : unit * 2.5);
  }, [sample, pelvis, width, height]);
  return <canvas ref={ref} width={width} height={height} className="frontal-layer" aria-label="估計的骨盆前後點（僅供看變化）" />;
}
