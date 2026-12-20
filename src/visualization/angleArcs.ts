import type { Point } from '../biomechanics/knee';
import type { AngleTexts } from './AngleWords';

/**
 * ADR-185: a small arc at the joint, as in a drawing of a triangle, so the number at its opening needs no name. The app's
 * angles count from straight (0°), so the arc opens from a short dashed line "where a straight leg would go" to the leg
 * itself; leans open from the vertical. The directions are those on the picture, the number is the page's.
 */
export interface Arc { at: Point; /** Unit vectors, dashed line and body. */ from: Point; to: Point; r: number; color: string }
/** Below this many degrees on the picture there is nothing to see. */
export const LEAST_ARC_DEG = 15;
/** The dashed line starts outside the joint's dot, in arc radii. */
const START = .45;
export const turn = (a: Point, b: Point) => Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y);

/** The dashed line and the arc as straight pieces: numbers keep off them. */
export const arcLines = (a: Arc): (readonly [Point, Point])[] => {
  const t = turn(a.from, a.to), s = Math.atan2(a.from.y, a.from.x), on = (q: number, r = a.r) => ({ x: a.at.x + Math.cos(s + t * q) * r, y: a.at.y + Math.sin(s + t * q) * r });
  return [[a.at, on(0, a.r * 1.35)], ...[0, 1, 2, 3].map(i => [on(i / 4), on((i + 1) / 4)] as const)];
};

export function drawArcs(ctx: CanvasRenderingContext2D, arcs: readonly Arc[], unit: number) {
  ctx.save(); ctx.lineCap = 'butt';
  for (const a of arcs) {
    const start = Math.atan2(a.from.y, a.from.x), t = turn(a.from, a.to);
    // Dark under the colour, like the other lines: seen on a light wall and on dark clothes.
    for (const [w, c] of [[unit * 1.4, 'rgba(0,0,0,.55)'], [unit * .75, a.color]] as const) {
      ctx.strokeStyle = c; ctx.lineWidth = w;
      ctx.setLineDash([]); ctx.beginPath(); ctx.arc(a.at.x, a.at.y, a.r, start, start + t, t < 0); ctx.stroke();
      ctx.setLineDash([unit * 1.1, unit * .8]); ctx.beginPath(); ctx.moveTo(a.at.x + a.from.x * a.r * START, a.at.y + a.from.y * a.r * START); ctx.lineTo(a.at.x + a.from.x * a.r * 1.35, a.at.y + a.from.y * a.r * 1.35); ctx.stroke();
    }
  }
  ctx.restore();
}

/** While the picture moves: the mean of about the last 0.3 s, changed at most five times a second, without any animation. */
export const MEAN_MS = 300, NUMBER_UPDATE_MS = 200;
/** A step this large between two frames is a cut in the film, not a movement: start again. */
const CUT_DEG = 30;
/** A side is given up only after the other one has held this long. */
const SIDE_MS = 1000;

/** Faster than this the mean alone would trail the body by 20° or more in a quick squat: it is moved on to now, along the trend. */
const SLOW_DEG_PER_S = 20;
function smooth(list: readonly { v: number; at: number }[], now: number): number {
  const n = list.length, mean = list.reduce((s, q) => s + q.v, 0) / n, mid = list.reduce((s, q) => s + q.at, 0) / n;
  const spread = list.reduce((s, q) => s + (q.at - mid) ** 2, 0);
  if (n < 3 || spread === 0) return mean;
  const speed = list.reduce((s, q) => s + (q.at - mid) * (q.v - mean), 0) / spread * 1000;
  return mean + Math.sign(speed) * Math.max(0, Math.abs(speed) - SLOW_DEG_PER_S) * (now - mid) / 1000;
}

/** Keeps the numbers of one moving picture readable. `now` in ms. One that is missing now goes at once. */
export function createSteadyNumbers() {
  const seen = new Map<string, { list: { v: number; at: number }[]; text: string; at: number }>(), sides = new Map<string, { sign: number; since: number | null }>();
  const value = (t: string | null | undefined) => t?.endsWith('°') ? parseFloat(t.replace('−', '-')) : NaN;
  const cut = (key: string, t: string | null | undefined) => { const last = seen.get(key)?.list.at(-1); return last !== undefined && Math.abs(value(t) - last.v) >= CUT_DEG; };
  const one = (key: string, t: string | null | undefined, now: number): string | null => {
    const v = value(t);
    if (!Number.isFinite(v)) { seen.delete(key); return null; }
    let s = seen.get(key);
    const last = s?.list.at(-1);
    if (!s || !last || now < last.at || now - last.at > MEAN_MS) { s = { list: [], text: '', at: -Infinity }; seen.set(key, s); }
    s.list = [...s.list.filter(q => now - q.at < MEAN_MS), { v, at: now }];
    if (now - s.at >= NUMBER_UPDATE_MS) {
      const mean = Math.round(smooth(s.list, now)) || 0;
      s.text = `${mean < 0 ? '−' : key === 'pelvis' && mean > 0 ? '+' : ''}${Math.abs(mean)}°`; s.at = now;
    }
    return s.text;
  };
  return {
    numbers(angles: AngleTexts, now: number): AngleTexts {
      // One angle tells of a cut: all start again, or the others would show the old picture for a moment.
      if ((['knee', 'hip', 'elbow', 'arm'] as const).some(id => (['left', 'right'] as const).some(s => cut(`${id}-${s}`, angles[id]?.[s]))) || (['trunk', 'body-line', 'side-lean'] as const).some(id => cut(id, angles[id]))) seen.clear();
      const pair = (id: 'knee' | 'hip' | 'elbow' | 'arm') => angles[id] && { [id]: Object.fromEntries((['left', 'right'] as const).filter(s => s in angles[id]!).map(s => [s, one(`${id}-${s}`, angles[id]![s], now)])) };
      const shank = angles.shank && one(`shank-${angles.shank.side}`, angles.shank.text, now);
      return { ...pair('knee'), ...pair('hip'), ...pair('elbow'), ...pair('arm'), trunk: one('trunk', angles.trunk, now), pelvis: one('pelvis', angles.pelvis, now), 'body-line': one('body-line', angles['body-line'], now), 'side-lean': one('side-lean', angles['side-lean'], now), shank: shank ? { side: angles.shank!.side, text: shank } : null };
    },
    /** The side of the joint a number stays on. */
    side(key: string, sign: number, now: number): number {
      const s = sides.get(key);
      if (!s || (s.since !== null && now < s.since)) { sides.set(key, { sign, since: null }); return sign; }
      if (sign === s.sign) s.since = null;
      else if (s.since === null) s.since = now;
      else if (now - s.since >= SIDE_MS) { s.sign = sign; s.since = null; }
      return s.sign;
    },
  };
}
export type SteadyNumbers = ReturnType<typeof createSteadyNumbers>;
