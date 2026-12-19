import { useEffect, useState, type RefObject } from 'react';
import type { Point } from '../biomechanics/knee';

/**
 * One colour per meaning for everything drawn on the video (ADR-154): white = the person, blue = a reference to compare
 * with, purple = a position the model estimates (no visible point on the body), red = past a limit (see the prompt).
 */
export const BODY = '#ffffff', REF = '#4cc9ff', EST = '#cf9dff', ALERT = '#ff453a';
/** Whose angle it is (ADR-185). A deeper blue than REF, or the left leg would look like a reference line. */
export const RIGHT = '#ff9f43', LEFT = '#6f9bff', TRUNK = '#ffd92e';
/** A reference that no longer applies (the feet left the baseline). */
export const REF_OLD = 'rgba(76,201,255,.5)';

/** Base length for line widths and text, from the video width. */
export const overlayUnit = (width: number) => Math.max(2.5, width / 170);
export const tagFont = (unit: number) => `600 ${Math.round(unit * 5)}px system-ui, sans-serif`;

/** Text enlargement so the words stay about 12 px tall when the video is shown small (phone); never below 1, capped so they do not bury the body. */
export const textScaleFor = (shownWidth: number) => shownWidth > 0 ? Math.min(1.6, Math.max(1, 12 / (shownWidth * 5 / 170))) : 1;

/** `textScaleFor` of a canvas, following its displayed size. */
export function useTextScale(ref: RefObject<HTMLCanvasElement | null>): number {
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const update = () => setScale(textScaleFor(el.clientWidth));
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const seen = new ResizeObserver(update); seen.observe(el);
    return () => seen.disconnect();
  }, [ref]);
  return scale;
}

function pill(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, fill: string) {
  ctx.fillStyle = fill; ctx.beginPath();
  if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h);
  ctx.fill();
}

/**
 * A word on the video, styled by what it is (ADR-165). Its colour is the colour of the line or mark it names, so the eye
 * pairs them without hunting:
 * - alert: white on a red plate (past a limit; the only filled plate, so it is seen first);
 * - note: text in the line's colour on a dark plate with a border of the same colour (worth a look, Beta);
 * - name: text in the line's colour with a dark outline and no plate (just says what the line is).
 */
export function tagAt(ctx: CanvasRenderingContext2D, text: string, box: { x: number; y: number; w: number; h: number }, unit: number, kind: 'alert' | 'note' | 'name', color: string = BODY) {
  ctx.font = tagFont(unit); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  const x = box.x + (kind === 'name' ? unit * 0.75 : unit * 1.5), y = box.y + box.h / 2 + unit * 0.2;
  if (kind === 'alert') { pill(ctx, box.x, box.y, box.w, box.h, unit * 2, 'rgba(200,30,22,.92)'); ctx.fillStyle = '#fff'; ctx.fillText(text, x, y); return; }
  if (kind === 'note') {
    pill(ctx, box.x, box.y, box.w, box.h, unit * 2, 'rgba(0,0,0,.72)');
    ctx.strokeStyle = color; ctx.lineWidth = unit * 0.5; ctx.stroke();
    ctx.fillStyle = color; ctx.fillText(text, x, y); return;
  }
  ctx.save(); ctx.lineJoin = 'round'; ctx.miterLimit = 2; ctx.strokeStyle = 'rgba(0,0,0,.85)'; ctx.lineWidth = unit * 1.3;
  ctx.strokeText(text, x, y); ctx.fillStyle = color; ctx.fillText(text, x, y); ctx.restore();
}

/** A request to the person: see-through white with a soft shadow and no plate, like the live page (.live-words). */
export function hintAt(ctx: CanvasRenderingContext2D, text: string, box: { x: number; y: number; w: number; h: number }, unit: number) {
  ctx.save(); ctx.font = tagFont(unit); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = 'rgba(255,255,255,.88)';
  // Twice: a tight edge for a white wall, then a soft one.
  for (const [blur, alpha] of [[unit * 0.8, 0.75], [unit * 2.2, 0.6]] as const) { ctx.shadowBlur = blur; ctx.shadowColor = `rgba(0,0,0,${alpha})`; ctx.fillText(text, box.x + box.w / 2, box.y + box.h / 2 + unit * 0.2); }
  ctx.restore();
}

/** How far the knee is off its toe line, as a filled wedge from the toe to the knee: the size of the fault is the size of the shape. */
export function kneeWedge(ctx: CanvasRenderingContext2D, toe: Point, knee: Point, unit: number, color: string) {
  const line = { x: toe.x, y: knee.y };
  ctx.save(); ctx.setLineDash([]); ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(toe.x, toe.y); ctx.lineTo(line.x, line.y); ctx.lineTo(knee.x, knee.y); ctx.closePath();
  ctx.globalAlpha = 0.42; ctx.fillStyle = color; ctx.fill(); ctx.globalAlpha = 1;
  ctx.beginPath(); ctx.moveTo(line.x, line.y); ctx.lineTo(knee.x, knee.y);
  ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = unit * 3; ctx.stroke();
  ctx.strokeStyle = color; ctx.lineWidth = unit * 1.8; ctx.stroke();
  ctx.restore();
}

/** Whether the video this layer lies on is running. */
export function useRunning(ref: RefObject<HTMLCanvasElement | null>) {
  const [running, setRunning] = useState(false);
  useEffect(() => {
    const video = ref.current?.parentElement?.querySelector('video');
    if (!video) return;
    const read = () => setRunning(!video.paused && !video.ended), events = ['play', 'playing', 'pause', 'ended', 'emptied'];
    read(); events.forEach(e => video.addEventListener(e, read));
    return () => events.forEach(e => video.removeEventListener(e, read));
  }, [ref]);
  return running;
}
