import { sourcePoint, type Point } from '../biomechanics/knee';
import { nearSide, type ViewKind } from '../biomechanics/lateral';
import type { Sample } from '../domain/analysis';
import { isAngle, type AngleTexts } from './AngleWords';
import { referenceView } from './BodyReferenceOverlay';
import { BODY } from './overlayStyle';
import type { AngleId } from './pictureAngles';

/**
 * ADR-185: a small arc at the joint, as in a drawing of a triangle, so the number beside it needs no name. The app's angles
 * count from straight (0°), so the arc opens from the short dashed line "where a straight leg would go" to the leg itself;
 * leans open from the vertical. The directions are those on the picture, the number is the page's.
 */
export interface Arc { id: AngleId; /** Whose, for a joint there are two of. */ side?: 'left' | 'right'; at: Point; /** Unit vectors, dashed line and body. */ from: Point; to: Point; r: number }
/** Below this many degrees on the picture there is nothing to see. */
const LEAST = 15;
/** The dashed line starts outside the joint's dot, in arc radii. */
const START = .45;
const away = (a: Point, b: Point): Point | null => { const x = b.x - a.x, y = b.y - a.y, l = Math.hypot(x, y); return l > 1 ? { x: x / l, y: y / l } : null; };
const turn = (a: Point, b: Point) => Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y);

/** None from the front: there the bend points at the camera and cannot be seen on the picture. */
export function angleArcs(sample: Sample | undefined, angles: AngleTexts, chosen: ReadonlySet<AngleId>, width: number, height: number, unit: number, shown?: ViewKind | null): Arc[] {
  if (!sample?.tracking.accepted || (sample.review && sample.review.label !== 'correct-target')) return [];
  const view = referenceView(sample.landmarks, width, height, shown);
  if (view !== 'side' && view !== 'oblique') return [];
  const at = (i: number): Point | null => { const p = sourcePoint(sample.landmarks, i, width, height); return typeof p === 'string' ? null : p; };
  const near = nearSide(sample.landmarks) === 'left' ? 0 : 1, up = { x: 0, y: -1 }, arcs: Arc[] = [];
  const add = (id: AngleId, p: Point | null, from: Point | null, to: Point | null, size: number, s?: number) => {
    if (p && from && to && Math.abs(turn(from, to)) * 180 / Math.PI >= LEAST) arcs.push({ id, at: p, from, to, r: unit * size, ...(s !== undefined && { side: s ? 'right' as const : 'left' as const }) });
  };
  const dir = (a: Point | null, b: Point | null) => a && b ? away(a, b) : null;
  for (const [id, above, joint, below, size] of [['knee', 23, 25, 27, 4.8], ['hip', 11, 23, 25, 4.8], ['elbow', 11, 13, 15, 4.8]] as const) {
    if (!chosen.has(id)) continue;
    const sides = [0, 1].filter(s => isAngle(angles[id]?.[s ? 'right' : 'left']));
    for (const s of view === 'side' && sides.length > 1 ? [near] : sides) add(id, at(joint + s), dir(at(above + s), at(joint + s)), dir(at(joint + s), at(below + s)), size, s);
  }
  // The upper arm is measured from the body's own side, not from straight.
  if (chosen.has('arm')) { const sides = [0, 1].filter(s => isAngle(angles.arm?.[s ? 'right' : 'left'])); for (const s of view === 'side' && sides.length > 1 ? [near] : sides) add('arm', at(11 + s), dir(at(11 + s), at(23 + s)), dir(at(11 + s), at(13 + s)), 4.8, s); }
  const middle = (i: number): Point | null => { const a = at(i), b = at(i + 1); return view === 'side' ? at(i + near) : a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null; };
  if ((chosen.has('trunk') && isAngle(angles.trunk)) || (chosen.has('side-lean') && isAngle(angles['side-lean']))) add(chosen.has('trunk') && isAngle(angles.trunk) ? 'trunk' : 'side-lean', middle(23), up, dir(middle(23), middle(11)), 7.5);
  if (chosen.has('shank') && angles.shank && isAngle(angles.shank.text)) { const s = angles.shank.side === 'left' ? 0 : 1; add('shank', at(27 + s), up, dir(at(27 + s), at(25 + s)), 7.5); }
  return arcs;
}

/** The dashed line and the arc as straight pieces: numbers keep off them. */
export const arcLines = (arcs: readonly Arc[]): (readonly [Point, Point])[] => arcs.flatMap(a => {
  const t = turn(a.from, a.to), s = Math.atan2(a.from.y, a.from.x), on = (q: number, r = a.r) => ({ x: a.at.x + Math.cos(s + t * q) * r, y: a.at.y + Math.sin(s + t * q) * r });
  return [[a.at, on(0, a.r * 1.35)], ...[0, 1, 2, 3].map(i => [on(i / 4), on((i + 1) / 4)] as const)] as const;
});

export function drawArcs(ctx: CanvasRenderingContext2D, arcs: readonly Arc[], unit: number) {
  ctx.save(); ctx.lineCap = 'butt';
  for (const a of arcs) {
    const start = Math.atan2(a.from.y, a.from.x), t = turn(a.from, a.to);
    // Dark under white, like the other lines: seen on a light wall and on dark clothes.
    for (const [w, c] of [[unit * 1.1, 'rgba(0,0,0,.5)'], [unit * .5, BODY]] as const) {
      ctx.strokeStyle = c; ctx.lineWidth = w;
      ctx.setLineDash([]); ctx.beginPath(); ctx.arc(a.at.x, a.at.y, a.r, start, start + t, t < 0); ctx.stroke();
      ctx.setLineDash([unit * 1.1, unit * .8]); ctx.beginPath(); ctx.moveTo(a.at.x + a.from.x * a.r * START, a.at.y + a.from.y * a.r * START); ctx.lineTo(a.at.x + a.from.x * a.r * 1.35, a.at.y + a.from.y * a.r * 1.35); ctx.stroke();
    }
  }
  ctx.restore();
}

/** While the picture moves, a number changes at most this often, so it can be read. */
export const NUMBER_UPDATE_MS = 250;
/** A change this large (a fast movement, a cut in the film) is shown at once: the old number no longer fits the body. */
const JUMP_DEG = 15;
const degrees = (t: string) => parseFloat(t.replace('−', '-'));
/** Holds each number for a moment; one that is missing now goes at once. One per picture; `now` in ms. */
export function createSteadyNumbers() {
  const held = new Map<string, { text: string; at: number }>();
  return (angles: AngleTexts, now: number): AngleTexts => {
    const one = (key: string, t: string | null | undefined): string | null => {
      if (!isAngle(t)) { held.delete(key); return null; }
      const h = held.get(key);
      if (h && now >= h.at && now - h.at < NUMBER_UPDATE_MS && Math.abs(degrees(t) - degrees(h.text)) < JUMP_DEG) return h.text;
      held.set(key, { text: t, at: now });
      return t;
    };
    const pair = (id: 'knee' | 'hip' | 'elbow' | 'arm') => angles[id] && { [id]: Object.fromEntries((['left', 'right'] as const).filter(s => s in angles[id]!).map(s => [s, one(`${id}-${s}`, angles[id]![s])])) };
    return { ...pair('knee'), ...pair('hip'), ...pair('elbow'), ...pair('arm'), trunk: one('trunk', angles.trunk), pelvis: one('pelvis', angles.pelvis), 'body-line': one('body-line', angles['body-line']), 'side-lean': one('side-lean', angles['side-lean']),
      shank: angles.shank ? (t => t ? { side: angles.shank!.side, text: t } : null)(one(`shank-${angles.shank.side}`, angles.shank.text)) : null };
  };
}
