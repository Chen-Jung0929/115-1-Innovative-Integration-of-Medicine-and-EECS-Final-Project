import { useEffect, useRef } from 'react';
import type { Sample } from '../domain/analysis';
import { flexionProxy, type Point } from '../biomechanics/knee';
import { lowSquat } from '../motion/frontalCues';
import { footInView } from '../biomechanics/feet';
import { measureLateral } from '../biomechanics/lateral';
import { referenceView } from './BodyReferenceOverlay';
import { ARM_POINTS } from '../tracking/armJump';
import { frontalComText, frontalGuides, frontalHandText, GUIDE_POLICY, kneeText, trunkShankText, sideComText, sideGuides, sideHandText } from '../biomechanics/guides';
import type { FrontalFrame } from '../motion/frontalTimeline';

/** Colours picked apart from the check lines (yellow shoulder/hip, blue trunk, mint toe, red baseline). */
const HAND = '#ffb4e6', PARALLEL = '#ffa53d', COM = '#3ee8ff', KNEE = '#ff9f43';
const BOX_TITLE = 'Beta · 畫面估計，僅供參考';

/** What the overlay needs from a frame: the uploaded-video FrontalFrame has it, the live camera builds it per sample. */
export type GuideFrame = Pick<FrontalFrame, 'view' | 'lateral' | 'tracked' | 'approximate'>;

/** Live camera: view and side metrics of the current sample alone (no whole clip to judge from). */
export function liveGuideFrame(sample: Sample, width: number, height: number): GuideFrame {
  const view = referenceView(sample.landmarks, width, height);
  return { view, lateral: view === 'side' ? measureLateral(sample.landmarks, width, height) : null, tracked: sample.tracking.accepted, approximate: false };
}

/**
 * Extra therapist reference lines (尚未驗證, display only): hand–foot vertical lines, the shank direction
 * drawn through the hip to compare with the trunk, frontal knee in/out offset and an estimated centre of
 * mass. Drawn on its own canvas above the squat check lines; every number is 2D image geometry.
 * The words go in one box in the top-left corner instead of beside the body, so they never sit on the
 * check-line labels drawn by FrontalOverlay/PelvisOverlay (or under the video controls at the bottom).
 * Mirrored preview: the lines are flipped here and not with CSS, so the words stay readable.
 */
export function drawGuides(ctx: CanvasRenderingContext2D, sample: Sample | undefined, frame: GuideFrame | undefined, width: number, height: number, mirrored = false) {
  ctx.clearRect(0, 0, width, height);
  if (!sample || !frame || !frame.tracked || !sample.tracking.accepted || (sample.review && sample.review.label !== 'correct-target')) return;
  const unit = Math.max(2.5, width / 170);
  // ADR-151: an arm that jumped this frame is not drawn, so it must not feed the hand line or the centre of mass either.
  const jumped = new Set<number>([...(sample.tracking.armJump?.left ? ARM_POINTS.left : []), ...(sample.tracking.armJump?.right ? ARM_POINTS.right : [])]);
  const landmarks = jumped.size ? sample.landmarks.map((p, i) => jumped.has(i) ? { ...p, visibility: 0 } : p) : sample.landmarks;
  ctx.save();
  if (mirrored) { ctx.translate(width, 0); ctx.scale(-1, 1); }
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
    ctx.restore();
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
    const g = sideGuides(landmarks, width, height, lat.side);
    // Same rule as the toe line: no foot-based line on guessed foot points.
    if (!g || !footInView(sample.landmarks, lat.side)) { ctx.restore(); return; }
    // Hand–foot line: vertical through the middle of the foot, up to above the hand.
    if (g.hand) {
      const top = Math.max(0, Math.min(g.hand.wrist.y, g.midFoot.y) - unit * 10);
      line({ x: g.midFoot.x, y: g.midFoot.y }, { x: g.midFoot.x, y: top }, HAND, unit * 0.7, [unit * 1.2, unit * 1.6]);
      ring(g.hand.wrist, HAND);
      if (Math.abs(g.hand.offset) > GUIDE_POLICY.handOverFootShank) line({ x: g.midFoot.x, y: g.hand.wrist.y }, g.hand.wrist, HAND, unit * 0.6);
      lines.push([sideHandText(g.hand.offset), HAND]);
    }
    // Shank direction through the hip, only low in the squat (same depth rule as the trunk–shank prompt).
    const low = lowSquat(lat, flexionProxy(lat.side === 'left' ? sample.left : sample.right));
    if (g.parallel && low) {
      line(g.parallel.from, g.parallel.to, PARALLEL, unit * 1.1, [unit * 3, unit * 1.6]);
      lines.push([trunkShankText(g.parallel.diffDeg), PARALLEL]);
    }
    if (g.com) {
      line(g.com.point, { x: g.com.point.x, y: g.midFoot.y }, COM, unit * 0.5, [unit * 0.8, unit * 1.2]);
      comMark(g.com.point);
      lines.push([sideComText(g.com.alongFoot), COM]);
    }
    box();
    return;
  }
  if (frame.view !== 'frontal' || frame.approximate) { ctx.restore(); return; }
  const g0 = frontalGuides(landmarks, width, height, { left: flexionProxy(sample.left), right: flexionProxy(sample.right) });
  if (!g0) { ctx.restore(); return; }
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
}

export function GuideOverlay({ sample, frame, width, height, mirrored = false }: { sample: Sample | undefined; frame: GuideFrame | undefined; width: number; height: number; mirrored?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (ctx) drawGuides(ctx, sample, frame, width, height, mirrored);
  }, [sample, frame, width, height, mirrored]);
  return <canvas ref={ref} width={width} height={height} className="frontal-layer guide-layer" aria-label="治療師參考線：手腳對齊、上身與小腿、膝蓋內外與重心（Beta，僅供參考）" />;
}

/** Colour key for the extra reference lines. */
export function GuideLegend({ view, live = false }: { view: FrontalFrame['view'] | undefined; live?: boolean }) {
  const items: [string, string, boolean][] = view === 'side'
    ? [['手腳對齊線（舉手時，看手有沒有往前掉）', HAND, true], ['小腿方向（蹲得夠低時，比較上身和小腿的前傾）', PARALLEL, true], ['身體重心（估計）', COM, true]]
    : [['手腳對齊線（舉手時）', HAND, true], ['膝蓋往內／往外', KNEE, false], ['身體重心（估計）', COM, true]];
  return <ul className="frontal-legend guide-legend" aria-label="更多參考線顏色說明">
    {items.map(([t, c, dashed]) => <li key={t}><span className="swatch" style={{ borderTopColor: c, borderTopStyle: dashed ? 'dashed' : 'solid' }} />{t}</li>)}
    <li className="guide-note">文字在畫面左上角。Beta：畫面估計，僅供參考{live && '。光線不足或腿和背景分不開時，讀數會跳動'}</li>
  </ul>;
}
