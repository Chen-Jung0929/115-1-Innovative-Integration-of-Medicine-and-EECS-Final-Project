import { useEffect, useRef } from 'react';
import type { Point } from '../biomechanics/knee';
import { hintAt, overlayUnit, tagAt, tagFont, useTextScale } from './overlayStyle';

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

/** Most important first; each word takes the free spot closest to where it wants to be. A name with no free spot is left out. */
export function placeWords(entries: Iterable<BoardEntry>, measure: (text: string) => number, width: number, height: number, unit: number, /** The status label on the picture. */ covered: Box | null = null): PlacedWord[] {
  const all = [...entries], marks = all.flatMap(e => e.marks), step = unit * 7.8, r = unit * 3.4, placed: PlacedWord[] = [];
  // The video's own control bar covers the bottom while it is shown.
  for (const word of all.flatMap(e => e.words).sort((a, b) => RANK[a.level] - RANK[b.level] || Number(!!b.point) - Number(!!a.point))) {
    const k = word.level === 'hint' ? hintScale(unit, width) : 1, h = unit * 7 * k, bottom = height * 0.91 - h;
    const w = (measure(word.text) + unit * 3) * k, x = word.at.x;
    // Beside the status label there is room at the top; a word that would go under it starts just below instead.
    const under = word.slides && covered && shared({ x: word.align === 'right' ? x - w : x, y: word.at.y - h / 2, w, h }, covered) > 0;
    const y = under ? covered.y + covered.h + h * 0.65 : word.at.y;
    const here = word.align === 'center' ? x - w / 2 : word.align === 'right' ? x - w : x;
    const across = word.align === 'center' ? here : word.align === 'right' ? x + unit * 10 : x - unit * 10 - w;
    let best: { box: Box; cost: number; hit: number } | null = null;
    // Beside its part first, then further out on the same side, then across it.
    const out = word.align === 'center' ? 0 : word.align === 'right' ? -unit : unit;
    for (const left of [here, here + out * 12, here + out * 24, here + out * 36, across]) for (const k of [0, -1, 1, -2, 2, -3, 3, -4, 4]) {
      const bx = Math.max(unit, Math.min(width - w - unit, left)), by = Math.max(unit, Math.min(bottom, y - h / 2 + k * step)), box = { x: bx, y: by, w, h };
      const hit = (placed.reduce((s, p) => s + shared(box, p), 0) + (covered ? shared(box, covered) : 0)) / (w * h);
      const onMarks = marks.filter(m => shared(box, { x: m.x - r, y: m.y - r, w: r * 2, h: r * 2 }) > 0).length;
      const cost = (hit > 0 ? 1000 + hit * 1000 : 0) + onMarks * 60 + Math.abs(by + h / 2 - y) / step * 18 + (left === across && left !== here ? 25 : Math.abs(left - here) / unit * 1.2) + Math.abs(bx - left) / unit * 2;
      if (!best || cost < best.cost) best = { box, cost, hit };
    }
    if (!best || (best.hit > 0 && word.level === 'name')) continue;
    const b = best.box, far = Math.hypot(Math.max(b.x - x, 0, x - b.x - w), Math.max(b.y - y, 0, y - b.y - h));
    placed.push({ ...b, word, leader: far > h * 0.7 });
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
      const { at, align } = p.word, ax = align === 'left' && p.x + p.w < at.x ? at.x - unit * 10 : align === 'right' && p.x > at.x ? at.x + unit * 10 : at.x;
      const x = Math.max(p.x, Math.min(p.x + p.w, ax)), y = Math.max(p.y, Math.min(p.y + p.h, at.y));
      for (const [w, c] of [[unit * 0.9, 'rgba(0,0,0,.6)'], [unit * 0.4, 'rgba(255,255,255,.85)']] as const) { ctx.lineWidth = w; ctx.strokeStyle = c; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(ax, at.y); ctx.stroke(); }
    }
    for (const p of placed) if (p.word.level === 'hint') hintAt(ctx, p.word.text, p, unit * hintScale(unit, width)); else tagAt(ctx, p.word.text, p, unit, p.word.level === 'alert');
  });
  return <canvas ref={ref} width={width} height={height} className="words-layer" aria-hidden="true" />;
}
