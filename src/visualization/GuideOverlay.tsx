import { useEffect, useRef } from 'react';
import type { Sample } from '../domain/analysis';
import { flexionProxy, type Point } from '../biomechanics/knee';
import { footInView } from '../biomechanics/feet';
import { frontalComText, frontalGuides, frontalHandText, GUIDE_POLICY, kneeText, parallelText, sideComText, sideGuides, sideHandText } from '../biomechanics/guides';
import type { FrontalFrame } from '../motion/frontalTimeline';

/** Colours picked apart from the check lines (yellow shoulder/hip, blue trunk, mint toe, red baseline). */
const HAND = '#ffb4e6', PARALLEL = '#ffa53d', COM = '#3ee8ff', KNEE = '#ff9f43';
const BOX_TITLE = '參考線讀數（畫面估計，尚未驗證）';

/**
 * Extra therapist reference lines (尚未驗證, display only): hand–foot vertical lines, the shank direction
 * drawn through the hip to compare with the trunk, frontal knee in/out offset and an estimated centre of
 * mass. Drawn on its own canvas above the squat check lines; every number is 2D image geometry.
 * The words go in one box in the top-left corner instead of beside the body, so they never sit on the
 * check-line labels drawn by FrontalOverlay/PelvisOverlay (or under the video controls at the bottom).
 */
export function GuideOverlay({ sample, frame, width, height }: { sample: Sample | undefined; frame: FrontalFrame | undefined; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d'); if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    if (!sample || !frame || !frame.tracked || !sample.tracking.accepted || (sample.review && sample.review.label !== 'correct-target')) return;
    const unit = Math.max(2.5, width / 170);
    const lines: [string, string][] = [];
    const line = (a: Point, b: Point, color: string, w = unit * 0.8, dash: number[] = []) => {
      ctx.setLineDash(dash); ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.lineWidth = w + unit; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.strokeStyle = color; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]);
    };
    const ring = (p: Point, color: string, r = unit * 2.4) => {
      ctx.lineWidth = unit * 0.9; ctx.strokeStyle = 'rgba(0,0,0,.7)'; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 2 * Math.PI); ctx.stroke();
      ctx.strokeStyle = color; ctx.lineWidth = unit * 0.6; ctx.stroke();
    };
    /** Target mark (ring + cross), a shape no other layer uses. */
    const comMark = (p: Point) => {
      const r = unit * 2.6;
      ctx.lineWidth = unit * 1.3; ctx.strokeStyle = 'rgba(0,0,0,.75)'; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 2 * Math.PI); ctx.stroke();
      ctx.lineWidth = unit * 0.7; ctx.strokeStyle = COM; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(p.x - r * 1.5, p.y); ctx.lineTo(p.x + r * 1.5, p.y); ctx.moveTo(p.x, p.y - r * 1.5); ctx.lineTo(p.x, p.y + r * 1.5);
      ctx.lineWidth = unit * 0.5; ctx.stroke();
    };
    const arrow = (a: Point, b: Point, color: string) => {
      const dir = Math.sign(b.x - a.x) || 1;
      // Keep the arrow visible when the offset is only a few pixels.
      const start = Math.abs(b.x - a.x) < unit * 5 ? { x: b.x - dir * unit * 5, y: a.y } : a;
      line(start, b, color, unit * 0.9);
      ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(b.x - dir * unit * 2.8, b.y - unit * 1.8); ctx.lineTo(b.x - dir * unit * 2.8, b.y + unit * 1.8); ctx.closePath(); ctx.fill();
    };
    const box = () => {
      if (!lines.length) return;
      const size = Math.round(unit * 4.8), pad = unit * 1.6, row = size * 1.35, sw = unit * 2.4;
      ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      ctx.font = `600 ${Math.round(size * 0.85)}px system-ui, sans-serif`;
      let w = ctx.measureText(BOX_TITLE).width;
      ctx.font = `700 ${size}px system-ui, sans-serif`;
      for (const [t] of lines) w = Math.max(w, ctx.measureText(t).width + sw + unit);
      // Below the baseline labels drawn at the very top of the frame.
      const x0 = unit * 2, y0 = unit * 13, h = row * (lines.length + 1) + pad;
      ctx.fillStyle = 'rgba(0,0,0,.66)'; ctx.fillRect(x0, y0, Math.min(w + pad * 2, width - x0 * 2), h);
      ctx.font = `600 ${Math.round(size * 0.85)}px system-ui, sans-serif`; ctx.fillStyle = 'rgba(255,255,255,.75)';
      ctx.fillText(BOX_TITLE, x0 + pad, y0 + pad / 2 + row / 2);
      ctx.font = `700 ${size}px system-ui, sans-serif`;
      lines.forEach(([t, c], i) => {
        const y = y0 + pad / 2 + row * (i + 1.5);
        ctx.fillStyle = c; ctx.fillRect(x0 + pad, y - unit * 0.6, sw, unit * 1.2);
        ctx.fillText(t, x0 + pad + sw + unit, y);
      });
    };

    if (frame.view === 'side' && frame.lateral) {
      const lat = frame.lateral;
      const trunk = lat.trunkLean.valid ? lat.trunkLean.value : null;
      const g = sideGuides(sample.landmarks, width, height, lat.side, trunk, lat.tibiaLean.valid ? lat.tibiaLean.value : null);
      // Same rule as the toe line: no foot-based line on guessed foot points.
      if (!g || !footInView(sample.landmarks, lat.side)) return;
      // Hand–foot line: vertical through the middle of the foot, up to above the hand.
      if (g.hand) {
        const top = Math.max(0, Math.min(g.hand.wrist.y, g.midFoot.y) - unit * 10);
        line({ x: g.midFoot.x, y: g.midFoot.y }, { x: g.midFoot.x, y: top }, HAND, unit * 0.7, [unit * 1.2, unit * 1.6]);
        ring(g.hand.wrist, HAND);
        if (Math.abs(g.hand.offset) > GUIDE_POLICY.handOverFootShank) line({ x: g.midFoot.x, y: g.hand.wrist.y }, g.hand.wrist, HAND, unit * 0.6);
        lines.push([sideHandText(g.hand.offset), HAND]);
      }
      // Shank direction through the hip: if the trunk (blue) lies on this line, trunk and shank are parallel.
      if (g.parallel) {
        line(g.parallel.from, g.parallel.to, PARALLEL, unit * 1.1, [unit * 3, unit * 1.6]);
        lines.push([parallelText(g.parallel.diffDeg, trunk), PARALLEL]);
      }
      if (g.com) {
        line(g.com.point, { x: g.com.point.x, y: g.midFoot.y }, COM, unit * 0.5, [unit * 0.8, unit * 1.2]);
        comMark(g.com.point);
        lines.push([sideComText(g.com.alongFoot), COM]);
      }
      box();
      return;
    }
    if (frame.view !== 'frontal' || frame.approximate) return;
    const g0 = frontalGuides(sample.landmarks, width, height, { left: flexionProxy(sample.left), right: flexionProxy(sample.right) });
    if (!g0) return;
    // Same rule as the toe lines: a foot hidden or cut off gets no foot-based line (and no centre-of-mass estimate).
    const clear = { left: footInView(sample.landmarks, 'left'), right: footInView(sample.landmarks, 'right') };
    const g = { ...g0, feet: { left: clear.left ? g0.feet.left : null, right: clear.right ? g0.feet.right : null }, knee: { left: clear.left ? g0.knee.left : null, right: clear.right ? g0.knee.right : null }, com: clear.left && clear.right ? g0.com : null };
    // Hand–foot lines: one vertical per foot; drawn only while that arm is raised.
    for (const s of ['left', 'right'] as const) {
      const f = g.feet[s];
      if (!f?.wrist) continue;
      line({ x: f.x, y: f.footY }, { x: f.x, y: Math.max(0, f.wrist.y - unit * 10) }, HAND, unit * 0.7, [unit * 1.2, unit * 1.6]);
      ring(f.wrist, HAND);
    }
    const hands = frontalHandText({ left: g.feet.left?.wristOut ?? null, right: g.feet.right?.wristOut ?? null });
    if (hands) lines.push([hands, HAND]);
    // Knee in/out: arrow from the toe line to the knee.
    for (const s of ['left', 'right'] as const) {
      const k = g.knee[s];
      if (!k || Math.abs(k.inward) < GUIDE_POLICY.kneeOffsetHipWidths) continue;
      arrow({ x: k.toeX, y: k.knee.y }, k.knee, KNEE);
      lines.push([kneeText(s, k.inward), KNEE]);
    }
    if (g.com) {
      line(g.com.point, { x: g.com.point.x, y: g.com.floorY }, COM, unit * 0.5, [unit * 0.8, unit * 1.2]);
      comMark(g.com.point);
      lines.push([frontalComText(g.com.towardLeft), COM]);
    }
    box();
  }, [sample, frame, width, height]);
  return <canvas ref={ref} width={width} height={height} className="frontal-layer guide-layer" aria-label="治療師參考線：手腳對齊、上身與小腿、膝蓋內外與重心（尚未驗證）" />;
}

/** Colour key for the extra reference lines. */
export function GuideLegend({ view }: { view: FrontalFrame['view'] | undefined }) {
  const items: [string, string, boolean][] = view === 'side'
    ? [['手腳對齊線（舉手時，看手有沒有往前掉）', HAND, true], ['橘色長虛線：小腿方向（看上身有沒有比它更往前倒）', PARALLEL, true], ['身體重心（估計）', COM, true]]
    : [['手腳對齊線（舉手時）', HAND, true], ['膝蓋往內／往外', KNEE, false], ['身體重心（估計）', COM, true]];
  return <ul className="frontal-legend guide-legend" aria-label="更多參考線顏色說明">
    {items.map(([t, c, dashed]) => <li key={t}><span className="swatch" style={{ borderTopColor: c, borderTopStyle: dashed ? 'dashed' : 'solid' }} />{t}</li>)}
    <li className="guide-note">文字在畫面左上角；以上是畫面估計，尚未驗證</li>
  </ul>;
}
