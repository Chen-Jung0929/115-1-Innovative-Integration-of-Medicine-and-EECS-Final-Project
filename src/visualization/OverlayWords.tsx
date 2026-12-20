import { useEffect, useRef } from 'react';
import type { Point } from '../biomechanics/knee';
import { drawArcs, type Arc } from './angleArcs';
import { ALERT, BODY, hintAt, overlayUnit, tagAt, tagFont, useRunning, useTextScale } from './overlayStyle';
import { usePictureAngles } from './pictureAngles';

/**
 * One layer for every word on the video. The line layers only say what they want written and where; placing them
 * together is what keeps a warning, a Beta note and a line name from covering each other.
 */
/** `inside`: between the thigh and the shin of its own knee, so it reads as that knee's even with another joint close by. */
export type Spot = Point & { inside?: boolean };
export interface Word {
  text: string;
  /** What it is about, when the text does not start with that. */
  about?: string;
  /** Places to try for its middle, best first, instead of beside `at`: all on one side of the joint, so it never jumps across. */
  spots?: readonly Spot[];
  /** With `spots`, time of this frame in ms while the picture moves. None: paused, so the best place for this frame, whatever came before. */
  now?: number;
  /** The small arc this number belongs to: drawn only when the number is. */
  arc?: Arc;
  /** Wanted place: the text starts here (`left`), ends here (`right`) or is centred here. */
  at: Point;
  align: 'left' | 'right' | 'center';
  /** hint = asks the person to do something, in the large white words of the live page; alert = past a limit (red); note = worth pointing out; name = what a line is called or a normal value. */
  level: 'hint' | 'alert' | 'note' | 'name';
  /** Names a line that runs down from the top of the picture: under the status label the word may slide down along it. */
  slides?: boolean;
  /** Names one small mark (ASIS, PSIS, C7): chooses before the names of lines, which can be named anywhere along them. */
  point?: boolean;
  /** Has a steady place of its own, out of the way of the numbers: chooses before everything else of its level, and moves only a little, upwards. */
  first?: boolean;
  /** Carries a measured value of one joint: placed next, before plain line names. */
  value?: boolean;
  /** Wanted this many word heights below `at`: room for another word level with the joint. */
  drop?: number;
  /** Left out rather than moved farther than this many word heights: a number next to the wrong joint is worse than none. */
  within?: number;
  /** Other joints: the word may not end up nearer to one of these than to its own part. */
  apart?: readonly Point[];
  /** Lines of the skeleton: the word never covers one. */
  clear?: readonly (readonly [Point, Point])[];
  /** For a word about a slanted line: screen x change per pixel down along that line. Moving the word up or down slides it
   * along the line too, so it stays beside the line instead of drifting away from it (ADR-165). */
  slope?: number;
  /** How far it may slide along that line, up or down: never past its ends. */
  run?: number;
  /** The joint, mark or spot on the line the word is about: a moved word's thin line ends here. */
  part?: Point;
  /** Names a line across the body: its two ends, which other words keep clear of. */
  ends?: readonly Point[];
  /** Colour of the line or mark the word is about (white, blue, purple; ADR-165). An alert is always on red. */
  color?: string;
}
/** What one line layer puts on the board: its words, and the marks words should keep clear of. */
export interface BoardEntry { words: readonly Word[]; marks: readonly Point[]; /** The marks have names of their own (ASIS, 重心): a word on top would look like that name. */ named?: boolean; /** Names and values the other layers leave to this one, by their first word; a warning stays and this layer's own goes. */ hides?: readonly string[]; }
export type WordBoard = Map<string, BoardEntry>;

interface Box { x: number; y: number; w: number; h: number }
export interface PlacedWord extends Box { word: Word; /** Moved away from its part: join them with a thin line. */ leader: boolean; /** Where that line runs, box to part. */ from?: Point; to?: Point }
/** The numbers of single joints (they have others to keep `apart` from) first: names are there to explain, so a name gives way (ADR-188). The trunk's number can go anywhere along the trunk. A name that must stay level with its slanted line has few places, so it chooses before names that can go anywhere. */
const turn = (w: Word) => w.first ? -2 : w.spots && w.apart?.length ? -1 : w.point ? 0 : w.value ? 1 : w.slope !== undefined || w.level !== 'name' ? 2 : 3;
const nameOf = (w: Word) => w.about ?? w.text.split(' ')[0]!;
const RANK = { hint: 0, alert: 0, note: 1, name: 2 } as const;
/** Size of a hint next to the other words, kept narrow enough for one line on a phone. */
const hintScale = (unit: number, width: number) => Math.min(1.8, width * 0.056 / (unit * 5));
const nearest = (b: Box, p: Point): Point => ({ x: Math.max(b.x, Math.min(b.x + b.w, p.x)), y: Math.max(b.y, Math.min(b.y + b.h, p.y)) });
/** Share of the way along a line from `a` to `b` that lies in the box, sampled. */
const runsThrough = (a: Point, b: Point, box: Box) => [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].some(i => { const x = a.x + (b.x - a.x) * i / 10, y = a.y + (b.y - a.y) * i / 10; return x > box.x && x < box.x + box.w && y > box.y && y < box.y + box.h; });
/** Whether the straight line from `a` to `b` touches the box. */
const touches = (a: Point, b: Point, box: Box) => {
  let from = 0, to = 1;
  for (const [p, d, lo, hi] of [[a.x, b.x - a.x, box.x, box.x + box.w], [a.y, b.y - a.y, box.y, box.y + box.h]] as const) {
    if (Math.abs(d) < 1e-9) { if (p < lo || p > hi) return false; continue; }
    const s = (lo - p) / d, e = (hi - p) / d;
    from = Math.max(from, Math.min(s, e)); to = Math.min(to, Math.max(s, e));
  }
  return from <= to;
};
const side = (a: Point, b: Point, p: Point) => Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));
/** Whether the lines a–b and c–d cross. */
const crosses = (a: Point, b: Point, c: Point, d: Point) => side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b);
const shared = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** Where each word sat on the last frame, as the spot it took among its choices: beside its part `left`-th way out, `k` steps up or down. */
export type WordMemory = Map<string, { left: number; k: number; /** Left out: when it may come back, so it does not blink. */ until?: number }>;
/**
 * What it costs to leave last frame's spot (ADR-178). Each frame used to pick its best spot from scratch, so near a tie a word
 * jumped up and down while the body moved. A spot that now covers a joint or another word is given up at once.
 */
const STAY = 110;

/** Farthest a name may sit from its part, in word heights; past that it is left out (names are optional). */
const NAME_REACH = 3;

/** How long (ms) an angle must have room again before it comes back. */
const BACK_MS = 500;
/**
 * Most important first; each word takes the free spot closest to where it wants to be (ADR-165: only a few steps away,
 * so a word stays next to its line). A name with no free spot nearby is left out; a moved word gets a leader line.
 */
export function placeWords(...args: Parameters<typeof place>): PlacedWord[] {
  const [entries, measure, width, height, unit, covered, memory, taken] = args, given = [...entries], before = memory && new Map(memory);
  const placed = place(given, measure, width, height, unit, covered, memory, taken), numbers = (ps: readonly PlacedWord[]) => ps.filter(p => p.word.spots).length;
  if (numbers(placed) === given.reduce((n, e) => n + e.words.filter(w => w.spots).length, 0)) return placed;
  // An angle found no room: try again with every angle before the names, and keep that when it saves one (ADR-188).
  const again = before && new Map(before), other = place(given, measure, width, height, unit, covered, again, taken, true);
  if (numbers(other) <= numbers(placed)) return placed;
  if (memory && again) { memory.clear(); for (const [k, v] of again) memory.set(k, v); }
  return other;
}

function place(entries: Iterable<BoardEntry>, measure: (text: string) => number, width: number, height: number, unit: number, /** The status label on the picture. */ covered: Box | null = null, /** Same map every frame keeps the words still; leave out to place one picture on its own. */ memory?: WordMemory, /** Already written on the same picture by someone else. */ taken: readonly Box[] = [], /** Every angle chooses before the names. */ numbersFirst = false): PlacedWord[] {
  const given = [...entries], warned = new Set(given.flatMap(e => e.words).filter(w => w.level === 'alert').map(w => nameOf(w)));
  const order = (w: Word) => numbersFirst && w.spots ? -3 : turn(w);
  const all = given.map(e => ({ ...e, words: e.words.filter(w => w.level !== 'name' || !(e.hides ? warned.has(nameOf(w)) : given.some(o => o.hides?.includes(nameOf(w))))) })), marks = all.flatMap(e => [...e.marks.map(m => ({ ...m, named: !!e.named })), ...e.words.flatMap(w => (w.ends ?? []).map(m => ({ ...m, named: true })))]), lines = all.flatMap(e => e.words.flatMap(w => w.ends?.length === 2 ? [{ word: w, a: w.ends[0]!, b: w.ends[1]! }] : [])), bones = all.flatMap(e => e.words.flatMap(w => w.spots && w.clear || [])), step = unit * 7.8, r = unit * 3.4, placed: PlacedWord[] = [], nth = new Map<string, number>();
  // The video's own control bar covers the bottom while it is shown.
  for (const word of all.flatMap(e => e.words).sort((a, b) => RANK[a.level] - RANK[b.level] || order(a) - order(b))) {
    const scale = word.level === 'hint' ? hintScale(unit, width) : 1, h = unit * 7 * scale, bottom = height * 0.91 - h;
    // A name has no plate, so it needs less room around the letters.
    const w = (measure(word.text) + unit * (word.level === 'name' ? 1.5 : 3)) * scale, x = word.at.x;
    // Beside the status label there is room at the top; a word that would go under it starts just below instead.
    const under = word.slides && covered && shared({ x: word.align === 'right' ? x - w : x, y: word.at.y - h / 2, w, h }, covered) > 0;
    const y = under ? covered.y + covered.h + h * 0.65 : word.at.y + (word.drop ?? 0) * h;
    const here = word.align === 'center' ? x - w / 2 : word.align === 'right' ? x - w : x;
    const across = word.align === 'center' ? here : word.align === 'right' ? x + unit * 10 : x - unit * 10 - w;
    const home = word.part ?? { x: word.align === 'left' ? x - unit * 2.5 : word.align === 'right' ? x + unit * 2.5 : x, y }, stop = unit * (word.point ? 3 : 0.8);
    // The same word whatever its number; two ASIS are told apart by their order.
    const plain = `${word.about ?? ''}${word.text.replace(/[-−\d]+/g, '#')}|${word.align}`, count = (nth.get(plain) ?? 0) + 1, key = `${plain}|${count}`, last = word.spots && word.now === undefined ? undefined : memory?.get(key);
    nth.set(plain, count);
    type Try = { box: Box; cost: number; hit: number; spoilt: boolean; leader: boolean; from: Point; to: Point; spot: { left: number; k: number } };
    let best: Try | null = null, stayed: Try | null = null;
    // Beside its part first, then a little further out on the same side, then across it.
    const out = word.align === 'center' ? 0 : word.align === 'right' ? -unit : unit;
    // On a slanted line: on it, or just beside it.
    const sides = word.slope !== undefined && word.align === 'center' ? [here, here - w / 2 - unit * 3, here + w / 2 + unit * 3] : [here, here + out * 8, here + out * 16, ...(word.slope === undefined ? [] : [here + out * 24]), across];
    const run = word.run ?? Infinity, was = word.spots && last ? word.spots[last.left] : undefined;
    const tries = word.spots ? word.spots.map((p, i) => ({ way: i, k: 0, along: 0, slide: 0, left: p.x - w / 2, top: p.y - h / 2, inside: p.inside, extra: i * 3 + (was ? Math.hypot(p.x - was.x, p.y - was.y) / unit * 3 : 0) })) : sides.flatMap((left, way) => (word.first ? [0, -0.2, -0.4] : word.within === undefined ? [0, -1, 1, -2, 2, -3, 3] : /* Little room to move, so in small steps. */ [0, -0.25, 0.25, -0.5, 0.5, -0.75, 0.75, -1, 1]).map(k => {
      const along = Math.max(-run, Math.min(run, k * step)), top = y - h / 2 + k * step;
      return { way, k, along, slide: along * (word.slope ?? 0), left, top, inside: undefined, extra: Math.max(0, Math.abs(k * step) - run) / step * 120 + Math.abs(Math.max(unit, Math.min(bottom, top)) + h / 2 - y) / step * 22 + (left === across && left !== here ? 30 : Math.abs(left - here) / unit * 1.6) };
    }));
    for (const { way, k, along, slide, left, top, extra, inside } of tries) {
      // The name of a line down the body stays level with that line, or is left out: from above, its thin line would look like part of the body.
      if (word.level === 'name' && word.slope !== undefined && !word.value && Math.abs(k * step) > run + step * 0.5) continue;
      const bx = Math.max(unit, Math.min(width - w - unit, left + slide)), by = Math.max(unit, Math.min(bottom, top)), box = { x: bx, y: by, w, h };
      const away = (q: Point) => Math.hypot(nearest(box, q).x - q.x, nearest(box, q).y - q.y);
      if (word.within !== undefined && away(word.spots ? home : { x, y }) > h * word.within || (!inside && word.apart?.some(q => away(q) < away(home)))) continue;
      const hit = (placed.reduce((s, p) => s + shared(box, p), 0) + taken.reduce((s, p) => s + shared(box, p), 0) + (covered ? shared(box, covered) : 0)) / (w * h);
      const onBone = !!word.clear?.some(([a, b]) => touches(a, b, { x: bx + unit * .3, y: by + h * .12, w: w - unit * .6, h: h * .76 }));
      // Covering someone else's ring makes the word look like its name; covering a joint hides the skeleton (ADR-177), so the name of a line is then left out.
      const room = word.spots ? r * .7 : r, onMarks = marks.filter(m => shared(box, { x: m.x - room, y: m.y - room, w: room * 2, h: room * 2 }) > 0).reduce((s, m) => s + (Math.hypot(m.x - home.x, m.y - home.y) < unit ? 90 : 130), 0);
      // On a slanted line the part moves with the word: the point of the line level with it.
      const part = word.slope !== undefined ? { x: home.x + slide, y: home.y + along } : home;
      const from = nearest(box, part), reach = Math.hypot(part.x - from.x, part.y - from.y), leader = word.spots ? reach > (word.arc?.r ?? unit * 2) + unit * 7 : word.slope !== undefined ? reach > unit * (word.align === 'center' ? 5 : 7) : reach > unit * 7 || Math.hypot(nearest(box, { x, y }).x - x, nearest(box, { x, y }).y - y) > unit * 4;
      const to = reach > stop ? { x: part.x + (from.x - part.x) * stop / reach, y: part.y + (from.y - part.y) * stop / reach } : from;
      // A thin line through another word, or a word on another word's thin line, pairs the wrong things.
      const crossed = placed.some(p => (leader && runsThrough(from, to, p)) || (p.leader && runsThrough(p.from!, p.to!, box)));
      // Past someone else's ring or line end it would be read as theirs: a plain name is then left out.
      const passed = leader ? marks.filter(m => m.named && Math.hypot(m.x - part.x, m.y - part.y) > unit * 4 && runsThrough(from, to, { x: m.x - unit * 2, y: m.y - unit * 2, w: unit * 4, h: unit * 4 })).length : 0;
      // Names are optional (ADR-188): left out when the thin line would run over another joint, a lower leg or a line across the body, or when the word would end up by another line.
      const astray = word.level === 'name' && !word.spots && ((leader && marks.some(m => Math.hypot(m.x - part.x, m.y - part.y) > unit * 5 && runsThrough(from, to, { x: m.x - unit * 1.5, y: m.y - unit * 1.5, w: unit * 3, h: unit * 3 })))
        || (leader && !word.point && bones.some(([a, b]) => Math.max(a.y, b.y) > part.y + unit * 10 && Math.min(Math.hypot(a.x - part.x, a.y - part.y), Math.hypot(b.x - part.x, b.y - part.y)) > unit * 5 && crosses(from, to, a, b)))
        || lines.some(l => l.word !== word && ((leader && crosses(from, to, l.a, l.b)) || (leader || !word.point) && Math.min(...[0, .2, .4, .6, .8, 1].map(q => away({ x: l.a.x + (l.b.x - l.a.x) * q, y: l.a.y + (l.b.y - l.a.y) * q }))) < away(part))));
      const cost = (crossed || astray ? 500 : 0) + (onBone ? 800 : 0) + passed * 60 + (leader ? 12 + reach / unit * (word.point ? 4 : 2) : 0) + extra + (hit > 0 ? 1000 + hit * 1000 : 0) + onMarks + Math.abs(bx - left - slide) / unit * 2;
      const blocked = hit + (crossed || astray || onBone || ((passed > 0 || onMarks >= 130) && !word.point && (!word.value || word.within !== undefined || !!word.spots)) ? 1 : 0);
      const it: Try = { box, cost, hit: blocked, spoilt: blocked > 0 || passed > 0 || onMarks >= 130, leader, from, to, spot: { left: way, k } };
      if (last && last.left === way && last.k === k) stayed = it;
      // A free place for an angle, however far down its list, before a better one that is taken: that one would only be left out.
      if (!best || (word.spots && (blocked > 0) !== (best.hit > 0) ? blocked === 0 : cost < best.cost)) best = it;
    }
    // Not when last frame's spot now covers a joint or another word, or would leave the word out, while another spot is free.
    if (stayed && best && (!(stayed as Try).spoilt || (best as Try).spoilt) && ((stayed as Try).hit === 0 || (best as Try).hit > 0) && (stayed as Try).cost < (best as Try).cost + (word.first ? STAY / 5 : STAY)) best = stayed;
    const free = best !== null && (best as Try).hit === 0;
    if (free && last?.until !== undefined && word.now! < last.until && last.until - word.now! <= BACK_MS) continue;
    if (free) memory?.set(key, (best as Try).spot);
    else if (word.spots && word.now !== undefined) memory?.set(key, { left: last?.left ?? 0, k: 0, until: word.now + BACK_MS });
    if (!best || (best.hit > 0 && word.level === 'name')) continue;
    const b = best.box, far = Math.hypot(Math.max(b.x - x, 0, x - b.x - w), Math.max(b.y - y, 0, y - b.y - h));
    if (word.level === 'name' && !word.spots && far > h * NAME_REACH) continue;
    // A word sliding along its slanted line is still on that line: no leader.
    placed.push({ ...b, word, leader: best.leader, from: best.from, to: best.to });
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

export function paintWords(ctx: CanvasRenderingContext2D, placed: readonly PlacedWord[], unit: number, width: number) {
  drawArcs(ctx, placed.flatMap(p => p.word.arc ?? []), unit);
  // All leader lines first, so none runs across a word.
  for (const p of placed) if (p.leader) {
    // In the word's colour, so the line says which word it carries.
    const tone = p.word.level === 'alert' ? ALERT : p.word.color ?? BODY;
    for (const [w, c] of [[unit * 0.8, 'rgba(0,0,0,.6)'], [unit * 0.32, tone]] as const) { ctx.lineWidth = w; ctx.strokeStyle = c; ctx.beginPath(); ctx.moveTo(p.from!.x, p.from!.y); ctx.lineTo(p.to!.x, p.to!.y); ctx.stroke(); }
  }
  for (const p of placed) if (p.word.level === 'hint') hintAt(ctx, p.word.text, p, unit * hintScale(unit, width)); else tagAt(ctx, p.word.text, p, unit, p.word.level, p.word.color);
}

/** Last of the overlays in the stage: effects run in order, so every line layer has filled the board by now. */
export function OverlayWords({ board, width, height }: { board: WordBoard; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null), memory = useRef<WordMemory>(new Map()), textScale = useTextScale(ref);
  // Drawn again when these change, not only with a new frame.
  usePictureAngles(); useRunning(ref);
  // No dependency list on purpose: the board is filled outside React, whenever the stage renders a new frame.
  useEffect(() => {
    const ctx = ref.current?.getContext('2d'); if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    const unit = overlayUnit(width) * textScale;
    ctx.font = tagFont(unit);
    const placed = placeWords(board.values(), t => ctx.measureText(t).width, width, height, unit, pillBox(ref.current!, width, height), memory.current);
    paintWords(ctx, placed, unit, width);
  });
  return <canvas ref={ref} width={width} height={height} className="words-layer" aria-hidden="true" />;
}
