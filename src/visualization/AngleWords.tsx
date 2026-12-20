import { useEffect, useRef } from 'react';
import { sourcePoint, type Point } from '../biomechanics/knee';
import { nearSide, type ViewKind } from '../biomechanics/lateral';
import type { Sample } from '../domain/analysis';
import { referenceView } from './BodyReferenceOverlay';
import { showDegrees } from '../app/plain';
import { connections } from './Overlay';
import { arcLines, createSteadyNumbers, LEAST_ARC_DEG, turn, type SteadyNumbers } from './angleArcs';
import { EST, LEFT, overlayUnit, RIGHT, TRUNK, useRunning, useTextScale } from './overlayStyle';
import { type Word, type WordBoard } from './OverlayWords';
import { usePictureAngles, type AngleId } from './pictureAngles';

type SideKey = 'left' | 'right';
type Pair = Partial<Record<SideKey, string | null>>;
/** What the page's own numbers say, already written out ("85°"); anything that is not a number of degrees is left off the picture. */
export interface AngleTexts { knee?: Pair; hip?: Pair; elbow?: Pair; arm?: Pair; trunk?: string | null; pelvis?: string | null; 'body-line'?: string | null; 'side-lean'?: string | null; shank?: { side: SideKey; text: string } | null | undefined }
/** Each joint with the one above it and the one below. Hip first: it has the tighter place. */
const JOINTS = [['hip', '髖', 11, 23, 25], ['knee', '膝', 23, 25, 27], ['elbow', '手肘', 11, 13, 15], ['arm', '上臂', 23, 11, 13]] as const;
export const isAngle = (t: string | null | undefined): t is string => !!t?.endsWith('°');

/**
 * ADR-185: the chosen angles, each a number at the opening of its small arc; the colour says whose it is (right orange, left
 * blue, trunk yellow), so no names. The values come from the page. From the side the two halves of the body lie over each
 * other: only the nearer one is marked. From an angle the other leg stands in the
 * opening, so knee and hip numbers go on the outer side of their joint, as from the front. From the front the bend of knee and hip points at the camera: a number, no arc.
 */
export function angleWords(sample: Sample | undefined, angles: AngleTexts, chosen: ReadonlySet<AngleId>, width: number, height: number, shown?: ViewKind | null, unit = overlayUnit(width), /** Keeps a number on its side of the joint while the picture moves. */ hold: (key: string, sign: number) => number = (_, sign) => sign): Word[] {
  if (!sample?.tracking.accepted || (sample.review && sample.review.label !== 'correct-target')) return [];
  const { landmarks } = sample, view = referenceView(landmarks, width, height, shown), side = view === 'side', near: 'left' | 'right' = hold('近側', nearSide(landmarks) === 'left' ? 1 : -1) > 0 ? 'left' : 'right', bends = side || view === 'oblique';
  const at = (i: number): Point | null => { const p = sourcePoint(landmarks, i, width, height); return typeof p === 'string' ? null : p; };
  const middle = (i: number): Point | null => { if (side) return at(i + (near === 'left' ? 0 : 1)); const a = at(i), b = at(i + 1); return a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null; };
  const to = (a: Point | null, b: Point | null): Point | null => { if (!a || !b) return null; const x = b.x - a.x, y = b.y - a.y, l = Math.hypot(x, y); return l > 1 ? { x: x / l, y: y / l } : null; };
  const front = Math.sign([0, 1].reduce((sum, i) => sum + (landmarks[31 + i]?.x ?? 0) - (landmarks[29 + i]?.x ?? 0), 0)) || 1, up = { x: 0, y: -1 }, words: Word[] = [];
  /** `open`: which way (left or right on the picture) the number goes while the bend is too small to have an opening. */
  const mark = (about: string, text: string, p: Point | null, from: Point | null, body: Point | null, size: number, color: string, open: number, apart: readonly (Point | null)[] = [], /** From an angle: the outer side of the joint, the other leg takes the room at the opening. */ out?: number) => {
    if (!p || !from || !body) return;
    const r = unit * size, t = turn(from, body), has = Math.abs(t) * 180 / Math.PI >= LEAST_ARC_DEG, start = Math.atan2(body.y, body.x);
    const arc = has ? { arc: { at: p, from, to: body, r, color } } : {};
    // Last on its side: in the bend itself, between thigh and shin, as near to the knee as it fits (ADR-187).
    const bone = Math.min(...apart.slice(0, 1).map(q => q ? Math.hypot(q.x - p.x, q.y - p.y) : 0)), half0 = Math.atan2(body.y - from.y, body.x - from.x);
    const inBend = [.35, .45, .55, .65, .75, .85].flatMap(d => [0, .15, -.15, .3, -.3].map(a => ({ x: p.x + Math.cos(half0 + a) * bone * d, y: p.y + Math.sin(half0 + a) * bone * d, inside: true })));
    if (out) { const main = number(about, text, p, r * .8, out > 0 ? 0 : Math.PI, about.endsWith('髖') ? -out : out, color), bend = about.endsWith('膝') && has ? inBend : [], same = Math.sign((bend[0]?.x ?? p.x) - p.x) === out; words.push({ ...main, spots: [...main.spots!, ...(same ? bend : [])], ...arc, ...(about.endsWith('髖') && { within: 1.2 }), apart: apart.filter(q => q !== null) }); return; }
    // Turning from the body towards the dashed line; nearly straight, towards the usual side.
    const sign = hold(about, has ? -Math.sign(t) : Math.sign(Math.cos(start + 1) - Math.cos(start - 1)) === open ? 1 : -1), half = Math.max(Math.abs(t) / 2, .95);
    words.push({ ...number(about, text, p, r, start + sign * half, sign, color), ...arc, apart: apart.filter(q => q !== null) });
  };
  /** Wanted at the middle of the opening; if taken, a little further out or turned further away from the body, never across. */
  const number = (about: string, text: string, p: Point, r: number, angle: number, away: number, color: string): Word => {
    const spots = [0, 3, 6, 10, 14, 19, 24, 30].flatMap((more, i) => [0, 1, 2, 3, 4, -1, -2, -3].map(q => ({ more, a: angle + away * q * .26, cost: i + Math.abs(q) * 1.2 }))).sort((a, b) => a.cost - b.cost)
      .map(({ more, a }) => { const x = Math.cos(a), y = Math.sin(a), d = r + unit * (1 + more + Math.abs(x) * 5.5 + Math.abs(y) * 3.5); return { x: p.x + x * d, y: p.y + y * d }; });
    return { text, about, at: spots[0]!, spots, part: p, align: 'center', level: 'name', color, value: true };
  };
  for (const [id, name, above, joint, below] of JOINTS) {
    if (!chosen.has(id)) continue;
    const has = (['left', 'right'] as const).filter(s => isAngle(angles[id]?.[s]));
    for (const s of side && has.length > 1 ? [near] : has) {
      const o = s === 'left' ? 0 : 1, p = at(joint + o), other = at(joint + 1 - o), color = o ? RIGHT : LEFT, text = angles[id]![s]!, about = `${o ? '右' : '左'}${name}`;
      const leg = id === 'knee' || id === 'hip', same: (Point | null)[] = (id === 'knee' ? [23] : id === 'hip' ? [25] : id === 'elbow' ? [11] : [13]).map(i => at(i + o));
      if (leg && !side) same.push(at(23 + 1 - o), at(25 + 1 - o), at(27 + 1 - o));
      const out = leg && !side ? hold(`${about}外側`, p && other ? Math.sign(p.x - other.x) || 1 : o ? -1 : 1) : 0;
      // The upper arm is measured from the body's own side, the others from straight.
      if (bends || id === 'elbow' || id === 'arm') mark(about, text, p, id === 'arm' ? to(p, at(above + o)) : to(at(above + o), p), to(p, at(below + o)), 4.8, color, id === 'knee' ? front : -front, same, out);
      // From the front the hip's number goes a little below the hip, and further down if need be: above it are the names of the ASIS (ADR-188).
      else if (p) words.push({ ...number(about, text, p, unit * 2, (out > 0 ? 0 : Math.PI) + (id === 'hip' ? out * .45 : 0), out, color), apart: same.flatMap(q => q ?? []) });
    }
  }
  const shoulder = middle(11), hip = middle(23);
  if (chosen.has('trunk') && isAngle(angles.trunk)) mark('上身前傾', angles.trunk, hip, up, to(hip, shoulder), 8, TRUNK, -front);
  if (chosen.has('side-lean') && isAngle(angles['side-lean'])) mark('上身側彎', angles['side-lean'], hip, up, to(hip, shoulder), 8, TRUNK, -1);
  if (chosen.has('shank') && angles.shank && isAngle(angles.shank.text)) { const o = angles.shank.side === 'left' ? 0 : 1; mark('小腿前傾', angles.shank.text, at(27 + o), up, to(at(27 + o), at(25 + o)), 8, o ? RIGHT : LEFT, -front); }
  // The trunk's number stays beside the trunk, and its thin line starts well above the hips: lower it would look like one of
  // the hip's, or run through the rings of the pelvis and be left out.
  for (const w of words) if (w.color === TRUNK && w.part && hip && shoulder && shoulder.y < hip.y) { const up = (q: number) => ({ x: hip.x + (shoulder.x - hip.x) * q, y: hip.y + (shoulder.y - hip.y) * q }), low = side ? hip.y - unit * 7 : up(.3).y; w.spots = w.spots!.map(q => ({ x: q.x, y: Math.min(q.y, low) })); w.part = up(.45); }
  // No arc can show these two, so they keep a word: a change since standing, and how straight the body is.
  const gap = unit * 5;
  if (chosen.has('pelvis') && isAngle(angles.pelvis) && hip) { const back = side ? -front : -1; words.push({ text: `骨盆 ${angles.pelvis}`, at: { x: hip.x + back * gap * 1.4, y: hip.y }, part: hip, align: back > 0 ? 'left' : 'right', level: 'name', color: EST, value: true, drop: .6, within: 2.2 }); }
  if (chosen.has('body-line') && isAngle(angles['body-line']) && shoulder && hip) words.push({ text: `身體直線 ${angles['body-line']}`, at: { x: (shoulder.x + hip.x) / 2, y: Math.min(shoulder.y, hip.y) - gap * 2 }, part: { x: (shoulder.x + hip.x) / 2, y: (shoulder.y + hip.y) / 2 }, align: 'center', level: 'name', color: TRUNK, value: true });
  // The skeleton as drawn, the line down the middle of the body and the arcs: no number on top of them.
  const bones = [...connections.map(([a, b]) => [at(a!), at(b!)] as const), [middle(11), middle(23)] as const].flatMap(([a, b]) => a && b ? [[a, b] as const] : []);
  const clear = [...bones, ...words.flatMap(w => w.arc ? arcLines(w.arc) : [])];
  return words.map(w => ({ ...w, clear }));
}

/** The numbers of the live page, for its picture and for the recording with the skeleton. */
export const liveAngleTexts = ({ liveAngles: a }: Sample, side: SideKey | 'both', pelvis: string | null): AngleTexts => {
  const pair = (v: { left: number | null; right: number | null }) => Object.fromEntries((['left', 'right'] as const).filter(s => side === 'both' || side === s).map(s => [s, showDegrees(v[s])]));
  return a ? { knee: pair(a.knee), hip: pair(a.hip), trunk: showDegrees(a.trunkLean), shank: a.shankLean && { side: a.shankLean.side, text: showDegrees(a.shankLean.deg) }, pelvis } : {};
};

/** Puts the chosen angles on the word board, each with its small arc; draws nothing itself. */
export function AngleWords({ sample, angles: given, shown, width, height, board, mirrored = false, moving }: { sample: Sample | undefined; angles: AngleTexts; shown: ViewKind | null | undefined; width: number; height: number; board: WordBoard; mirrored?: boolean; /** Left out: follows the video below. */ moving?: boolean }) {
  const chosen = usePictureAngles(), ref = useRef<HTMLCanvasElement>(null), steady = useRef<SteadyNumbers | null>(null), textScale = useTextScale(ref);
  const running = useRunning(ref), moves = moving ?? running;
  // No dependency list on purpose, like OverlayWords: the values are rebuilt on every render.
  useEffect(() => {
    // Paused: exactly what the page says for this frame.
    if (!moves) steady.current = null; else steady.current ??= createSteadyNumbers();
    const keep = steady.current, now = performance.now(), flip = <P extends Point>(p: P): P => ({ ...p, x: width - p.x });
    const words = angleWords(sample, keep ? keep.numbers(given, now) : given, chosen, width, height, shown, overlayUnit(width) * textScale, keep ? (key, sign) => keep.side(key, sign, now) : undefined);
    // The trunk number is written here only, and not at all when it is not chosen.
    if (keep) for (const w of words) w.now = now;
    board.set('angles', { marks: [], hides: ['上身前傾'],
      words: !mirrored ? words : words.map(w => ({ ...w, at: flip(w.at), part: flip(w.part!), ...(w.spots && { spots: w.spots.map(flip) }), ...(w.apart && { apart: w.apart.map(flip) }), ...(w.clear && { clear: w.clear.map(([a, b]) => [flip(a), flip(b)] as const) }),
        ...(w.arc && { arc: { ...w.arc, at: flip(w.arc.at), from: { x: -w.arc.from.x, y: w.arc.from.y }, to: { x: -w.arc.to.x, y: w.arc.to.y } } }),
        align: w.align === 'center' ? 'center' : w.align === 'left' ? 'right' : 'left' })) });
    return () => { board.delete('angles'); };
  });
  // Only there to know its shown size and the video below it.
  return <canvas ref={ref} width={1} height={1} className="words-layer" aria-hidden="true" />;
}
