import { useEffect, useRef } from 'react';
import type { Sample } from '../domain/analysis';
import { LATERAL_INDICES, nearSide } from '../biomechanics/lateral';
import { sourcePoint, type Point } from '../biomechanics/knee';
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
    // Label placement (ADR-105): keep clear of the side-view labels FrontalOverlay draws (700 weight, 5 units, middle
    // baseline): trunk lean beside the hip–shoulder midpoint and knee-forward beside the knee, both on the side the person faces, shoulder-vs-line centred
    // above the shoulder, 「腳尖線」 above the toe, baseline texts along the top edge; and of both pelvis circles.
    // Both labels are placed together: least overlap first, then closest to their own point, ASIS on the front side
    // and PSIS on the back side preferred, and never on top of each other. A short leader line marks a far label.
    const fontPx = Math.round(unit * 4.2);
    type Box = { x: number; y: number; w: number; h: number };
    const m = unit; // keep about one unit of space between boxes
    const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) + m - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) + m - Math.max(a.y, b.y));
    const busy: Box[] = [];
    const [S, H, K, Ank, E, T] = LATERAL_INDICES[near].map(i => { const q = sourcePoint(sample.landmarks, i, width, height); return typeof q === 'string' ? null : q; });
    ctx.font = `700 ${Math.round(unit * 5)}px system-ui, sans-serif`;
    const front = T && E ? (Math.sign(T.x - E.x) || 1) : 1; // same rule as FrontalOverlay's side labels
    const valueBox = (text: string, x: number, yMid: number, align: 'left' | 'right' | 'center' = 'left') => {
      const w = ctx.measureText(text).width, h = unit * 6.5;
      const left = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
      busy.push({ x: left - unit, y: yMid - h / 2, w: w + unit * 2, h });
    };
    if (H && S) valueBox('上身前傾 -00°', front > 0 ? Math.max(H.x, S.x) + unit * 4 : Math.min(H.x, S.x) - unit * 4, (H.y + S.y) / 2, front > 0 ? 'left' : 'right');
    if (K) valueBox('膝超過腳尖 000%小腿長', K.x + front * unit * 5, K.y, front > 0 ? 'left' : 'right');
    if (S) valueBox('肩在線前 000%小腿長', S.x, S.y - unit * 7, 'center');
    if (T) valueBox('腳尖線', T.x + unit * 3, T.y - unit * 6);
    for (const d of [S, H, K, Ank]) if (d) busy.push({ x: d.x - unit * 2.5, y: d.y - unit * 2.5, w: unit * 5, h: unit * 5 }); // joint dots
    busy.push({ x: 0, y: 0, w: width, h: unit * 10 }); // 基準線（外踝）／舊位置 texts near the top edge
    for (const c of [asis, psis]) busy.push({ x: c.x - unit * 3.4, y: c.y - unit * 3.4, w: unit * 6.8, h: unit * 6.8 });
    ctx.font = `600 ${fontPx}px system-ui, sans-serif`; ctx.textBaseline = 'top';
    const frontDir = asis.x >= psis.x ? 1 : -1;
    const candidates = (s: string, p: Point): Box[] => {
      const w = ctx.measureText(s).width, h = fontPx, out: Box[] = [];
      for (const r of [unit * 4, unit * 8, unit * 12]) for (let k = 0; k < 12; k++) {
        const a = k * Math.PI / 6, cx = p.x + Math.cos(a) * (r + w / 2), cy = p.y + Math.sin(a) * (r + h / 2);
        out.push({ x: Math.max(unit, Math.min(width - w - unit, cx - w / 2)), y: Math.max(unit, Math.min(height - h - unit, cy - h / 2)), w, h });
      }
      return out;
    };
    const distTo = (b: Box, p: Point) => Math.hypot(Math.max(b.x - p.x, 0, p.x - b.x - b.w), Math.max(b.y - p.y, 0, p.y - b.y - b.h));
    const cost = (b: Box, p: Point, wantDir: number) => {
      const over = busy.reduce((sum, o) => sum + overlap(b, o), 0);
      const wrongSide = Math.sign(b.x + b.w / 2 - p.x) === -wantDir ? unit * 6 : 0;
      return over * 10 + distTo(b, p) + wrongSide;
    };
    const aC = candidates('ASIS（估計）', asis), pC = candidates('PSIS（估計）', psis);
    let best: { a: Box; p: Box; c: number } | null = null;
    for (const pb of pC) {
      const pc = cost(pb, psis, -frontDir);
      if (best && pc >= best.c) continue;
      for (const ab of aC) {
        const c = pc + cost(ab, asis, frontDir) + overlap(ab, pb) * 100;
        if (!best || c < best.c) best = { a: ab, p: pb, c };
      }
    }
    if (!best) return;
    const draw = (s: string, b: Box, p: Point) => {
      if (distTo(b, p) > unit * 4.5) {
        const tx = Math.max(b.x, Math.min(b.x + b.w, p.x)), ty = Math.max(b.y, Math.min(b.y + b.h, p.y));
        const d = Math.hypot(tx - p.x, ty - p.y), sx = p.x + (tx - p.x) / d * unit * 3.2, sy = p.y + (ty - p.y) / d * unit * 3.2;
        ctx.lineWidth = unit * 1.4; ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(tx, ty); ctx.stroke();
        ctx.lineWidth = unit * 0.7; ctx.strokeStyle = PELVIS_COLOR; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(tx, ty); ctx.stroke();
      }
      ctx.textAlign = 'left'; ctx.lineWidth = unit * 1.2; ctx.strokeStyle = 'rgba(0,0,0,.7)'; ctx.strokeText(s, b.x, b.y);
      ctx.fillStyle = PELVIS_COLOR; ctx.fillText(s, b.x, b.y);
    };
    draw('PSIS（估計）', best.p, psis); draw('ASIS（估計）', best.a, asis);
  }, [sample, pelvis, width, height]);
  return <canvas ref={ref} width={width} height={height} className="frontal-layer" aria-label="估計的骨盆前後點（僅供看變化）" />;
}
