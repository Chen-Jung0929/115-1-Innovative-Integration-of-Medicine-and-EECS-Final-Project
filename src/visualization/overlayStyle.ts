import { useEffect, useState, type RefObject } from 'react';
import type { Point } from '../biomechanics/knee';

/**
 * One colour per meaning for everything drawn on the video (ADR-154): white = the person, blue = a reference to compare
 * with, purple = a position the model estimates (no visible point on the body), red = past a limit (see the prompt).
 */
export const BODY = '#ffffff', REF = '#4cc9ff', EST = '#cf9dff', ALERT = '#ff453a';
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

export function pill(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, fill: string) {
  ctx.fillStyle = fill; ctx.beginPath();
  if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h);
  ctx.fill();
}

/** White text on a dark rounded plate (red plate = alert), vertically centred on `at.y` and kept inside the frame. */
export function tag(ctx: CanvasRenderingContext2D, text: string, at: Point, width: number, align: 'left' | 'right' | 'center' = 'left', alert = false, textScale = 1) {
  const unit = overlayUnit(width) * textScale, pad = unit * 1.5, h = unit * 7;
  ctx.font = tagFont(unit); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  const w = ctx.measureText(text).width + pad * 2;
  const want = align === 'left' ? at.x : align === 'right' ? at.x - w : at.x - w / 2;
  const x = Math.max(unit, Math.min(width - w - unit, want));
  pill(ctx, x, at.y - h / 2, w, h, unit * 2, alert ? 'rgba(200,30,22,.92)' : 'rgba(0,0,0,.66)');
  ctx.fillStyle = '#fff'; ctx.fillText(text, x + pad, at.y + unit * 0.2);
}
