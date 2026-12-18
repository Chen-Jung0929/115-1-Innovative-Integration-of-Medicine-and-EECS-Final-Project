import { useEffect, useRef } from 'react';
import type { Point } from '../biomechanics/knee';
import { ALERT, BODY, hintAt, overlayUnit, tagAt, tagFont, useTextScale } from './overlayStyle';

/**
 * One layer for every word on the video. The line layers only say what they want written and where; placing them
 * together is what keeps a warning, a Beta note and a line name from covering each other.
 */
export interface Word {
  text: string;
  /** Wanted place: the text starts here (`left`), ends here (`right`) or is centred here. */
  at: Point;
  align: 'left' | 'right' | 'center';
  /** hint = asks the person to do something, in the large white words of the live page; alert = past a limit (red); note = worth pointing out; name = what a line is called or a normal value. */
  level: 'hint' | 'alert' | 'note' | 'name';
  /** Names a line that runs down from the top of the picture: under the status label the word may slide down along it. */
  slides?: boolean;
  /** Names one small mark (ASIS, PSIS, C7): chooses before the names of lines, which can be named anywhere along them. */
  point?: boolean;
  /** For a word about a slanted line: screen x change per pixel down along that line. Moving the word up or down slides it
   * along the line too, so it stays beside the line instead of drifting away from it (ADR-165). */
  slope?: number;
  /** Colour of the line or mark the word is about (white, blue, purple; ADR-165). An alert is always on red. */
  color?: string;
}
/** What one line layer puts on the board: its words, and the marks words should keep clear of. */
export interface BoardEntry { words: readonly Word[]; marks: readonly Point[] }
export type WordBoard = Map<string, BoardEntry>;

interface Box { x: number; y: number; w: number; h: number }
export interface PlacedWord extends Box { word: Word; /** Moved away from its part: join them with a thin line. */ leader: boolean }
const RANK = { hint: 0, alert: 0, note: 1, name: 2 } as const;
/** Size of a hint next to the other words, kept narrow enough for one line on a phone. */
const hintScale = (unit: number, width: number) => Math.min(1.8, width * 0.056 / (unit * 5));
const shared = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** Farthest a name may sit from its part, in word heights; past that it is left out (names are optional). */
const NAME_REACH = 3;

/**
 * Most important first; each word takes the free spot closest to where it wants to be (ADR-165: only a few steps away,
 * so a word stays next to its line). A name with no free spot nearby is left out; a moved word gets a leader line.
 */
export function placeWords(entries: Iterable<BoardEntry>, measure: (text: string) => number, width: number, height: number, unit: number, /** The status label on the picture. */ covered: Box | null = null): PlacedWord[] {
  const all = [...entries], marks = all.flatMap(e => e.marks), step = unit * 7.8, r = unit * 3.4, placed: PlacedWord[] = [];
  // The video's own control bar covers the bottom while it is shown.
  for (const word of all.flatMap(e => e.words).sort((a, b) => RANK[a.level] - RANK[b.level] || Number(!!b.point) - Number(!!a.point))) {
    const scale = word.level === 'hint' ? hintScale(unit, width) : 1, h = unit * 7 * scale, bottom = height * 0.91 - h;
    // A name has no plate, so it needs less room around the letters.
    const w = (measure(word.text) + unit * (word.level === 'name' ? 1.5 : 3)) * scale, x = word.at.x;
    // Beside the status label there is room at the top; a word that would go under it starts just below instead.
    const under = word.slides && covered && shared({ x: word.align === 'right' ? x - w : x, y: word.at.y - h / 2, w, h }, covered) > 0;
    const y = under ? covered.y + covered.h + h * 0.65 : word.at.y;
    const here = word.align === 'center' ? x - w / 2 : word.align === 'right' ? x - w : x;
    const across = word.align === 'center' ? here : word.align === 'right' ? x + unit * 10 : x - unit * 10 - w;
    let best: { box: Box; cost: number; hit: number } | null = null;
    // Beside its part first, then a little further out on the same side, then across it.
    const out = word.align === 'center' ? 0 : word.align === 'right' ? -unit : unit;
    for (const left of [here, here + out * 8, here + out * 16, across]) for (const k of [0, -1, 1, -2, 2, -3, 3]) {
      const slide = k * step * (word.slope ?? 0), bx = Math.max(unit, Math.min(width - w - unit, left + slide)), by = Math.max(unit, Math.min(bottom, y - h / 2 + k * step)), box = { x: bx, y: by, w, h };
      const hit = (placed.reduce((s, p) => s + shared(box, p), 0) + (covered ? shared(box, covered) : 0)) / (w * h);
      const onMarks = marks.filter(m => shared(box, { x: m.x - r, y: m.y - r, w: r * 2, h: r * 2 }) > 0).length;
      const cost = (hit > 0 ? 1000 + hit * 1000 : 0) + onMarks * 60 + Math.abs(by + h / 2 - y) / step * 22 + (left === across && left !== here ? 30 : Math.abs(left - here) / unit * 1.6) + Math.abs(bx - left - slide) / unit * 2;
      if (!best || cost < best.cost) best = { box, cost, hit };
    }
    if (!best || (best.hit > 0 && word.level === 'name')) continue;
    const b = best.box, far = Math.hypot(Math.max(b.x - x, 0, x - b.x - w), Math.max(b.y - y, 0, y - b.y - h));
    if (word.level === 'name' && far > h * NAME_REACH) continue;
    // A word sliding along its slanted line is still on that line: no leader.
    placed.push({ ...b, word, leader: far > unit * 4 && word.slope === undefined });
  }
  return placed;
}

/** Where the status label sits, in picture pixels with a little room around it; null when there is none. */
function pillBox(canvas: HTMLCanvasElement, width: number, height: number): Box | null {
  const pill = canvas.parentElement?.querySelector('.status-pill')?.getBoundingClientRect(), c = canvas.getBoundingClientRect();
  if (!pill || !(c.width > 0 && c.height > 0)) return null;
  const sx = width / c.width, sy = height / c.height, pad = 4;
  return { x: (pill.left - c.left - pad) * sx, y: (pill.top - c.top - pad) * sy, w: (pill.width + pad * 2) * sx, h: (pill.height + pad * 2) * sy };
}

/** Last of the overlays in the stage: effects run in order, so every line layer has filled the board by now. */
export function OverlayWords({ board, width, height }: { board: WordBoard; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null), textScale = useTextScale(ref);
  // No dependency list on purpose: the board is filled outside React, whenever the stage renders a new frame.
  useEffect(() => {
    const ctx = ref.current?.getContext('2d'); if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    const unit = overlayUnit(width) * textScale;
    ctx.font = tagFont(unit);
    const placed = placeWords(board.values(), t => ctx.measureText(t).width, width, height, unit, pillBox(ref.current!, width, height));
    // All leader lines first, so none runs across a word.
    for (const p of placed) if (p.leader) {
      // A word moved to the other side of its part: end there instead of running through the part.
      // The wanted place sits a few units out from the part: reach back to just beside the part itself.
      const { at, align } = p.word, ax = align === 'left' && p.x + p.w < at.x ? at.x - unit * 10 : align === 'right' && p.x > at.x ? at.x + unit * 10 : align === 'left' ? at.x - unit * 2.5 : align === 'right' ? at.x + unit * 2.5 : at.x;
      const x = Math.max(p.x, Math.min(p.x + p.w, ax)), y = Math.max(p.y, Math.min(p.y + p.h, at.y));
      // In the word's colour, so the line says which word it carries.
      const tone = p.word.level === 'alert' ? ALERT : p.word.color ?? BODY;
      for (const [w, c] of [[unit * 1, 'rgba(0,0,0,.65)'], [unit * 0.45, tone]] as const) { ctx.lineWidth = w; ctx.strokeStyle = c; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(ax, at.y); ctx.stroke(); }
    }
    for (const p of placed) if (p.word.level === 'hint') hintAt(ctx, p.word.text, p, unit * hintScale(unit, width)); else tagAt(ctx, p.word.text, p, unit, p.word.level, p.word.color);
  });
  return <canvas ref={ref} width={width} height={height} className="words-layer" aria-hidden="true" />;
}
