import type { Point } from '../biomechanics/knee';
import type { Sample } from '../domain/analysis';
import { nearSide } from '../biomechanics/lateral';
import { connections } from './Overlay';
import { isAngle, type AngleTexts } from './AngleWords';
import { PICTURE_ANGLES, type AngleId } from './pictureAngles';

/**
 * While the picture moves, numbers that follow the body are hard to read: the place and the value both change. They are then
 * listed in a small table in one corner, and go back beside the joints when the video is paused (ADR-185).
 */
export interface AngleRow { name: string; /** Left and right, or one value. */ cells: readonly string[] }
export interface Box { x: number; y: number; w: number; h: number }

const ORDER = ['knee', 'hip', 'elbow', 'arm', 'trunk', 'shank', 'pelvis', 'body-line', 'side-lean'] as const;
/** `offer`: what this camera direction has, so a missing value is a dash and the table keeps its size. */
export function angleRows(angles: AngleTexts, chosen: ReadonlySet<AngleId>, offer: readonly AngleId[], sample: Sample, sideView: boolean): AngleRow[] {
  const say = (t: string | null | undefined) => isAngle(t) ? t : '–';
  return ORDER.filter(id => chosen.has(id) && offer.includes(id)).map(id => {
    const name = id === 'pelvis' ? '骨盆變化' : PICTURE_ANGLES[id];
    if (id === 'knee' || id === 'hip' || id === 'elbow' || id === 'arm') {
      const pair = angles[id] ?? {}, sides = (['left', 'right'] as const).filter(s => s in pair);
      // One side shown: say which, unless the view is from the side.
      if (sideView) return { name, cells: [say(pair[sides.length === 1 ? sides[0]! : nearSide(sample.landmarks)])] };
      return sides.length === 1 ? { name: `${sides[0] === 'left' ? '左' : '右'}${name}`, cells: [say(pair[sides[0]!])] } : { name, cells: [say(pair.left), say(pair.right)] };
    }
    return { name, cells: [say(id === 'shank' ? angles.shank?.text : angles[id])] };
  });
}

/** New numbers at most this often, so they can be read. */
export const TABLE_UPDATE_MS = 250;
/** The table leaves its corner as soon as the body reaches it, but not again within this time, so it cannot hop about. */
const STAY_MS = 1000;

/** Remembers the shown numbers and the corner. One per picture; `now` in ms. */
export function createAngleTable() {
  let rows: AngleRow[] = [], at = -Infinity, corner = -1, moved = -Infinity;
  const strikes = [0, 0, 0, 0], STEPS = Array.from({ length: 13 }, (_, i) => i / 12), shape = (r: readonly AngleRow[]) => r.map(q => q.name + q.cells.length).join();
  return {
    rows(next: AngleRow[], now: number): readonly AngleRow[] {
      if (now < at || now - at >= TABLE_UPDATE_MS || shape(next) !== shape(rows)) { rows = next; at = now; }
      return rows;
    },
    /** `places`: the corners in order of preference; `avoid`: the skeleton's lines as drawn; `covered`: other things already there. */
    place(places: readonly Box[], avoid: readonly (readonly [Point, Point])[], covered: readonly Box[], now: number): Box {
      const inside = (b: Box) => covered.some(c => c.x < b.x + b.w && b.x < c.x + c.w && c.y < b.y + b.h && b.y < c.y + c.h) ? 99
        : avoid.filter(([p, q]) => STEPS.some(t => { const x = p.x + (q.x - p.x) * t, y = p.y + (q.y - p.y) * t; return x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h; })).length;
      if (now < moved) moved = -Infinity;
      const cost = places.map(inside), pick = () => cost.map((c, i) => ({ i, c: c + strikes[i]! * 2 })).sort((a, b) => a.c - b.c || a.i - b.i)[0]!.i;
      if (corner < 0) corner = pick();
      else if (cost[corner] && now - moved >= STAY_MS) {
        // A corner the body has reached before is the last choice, so a repeated movement does not call the table back.
        strikes[corner]!++;
        const to = pick();
        if (cost[to]! < cost[corner]!) { corner = to; moved = now; }
      }
      return places[corner]!;
    },
  };
}
export type AngleTable = ReturnType<typeof createAngleTable>;

const font = (unit: number, weight: number) => `${weight} ${Math.round(unit * 5)}px system-ui, sans-serif`;
/** Draws the table and returns where it is, or null when there is nothing to list. */
export function drawAngleTable(ctx: CanvasRenderingContext2D, table: AngleTable, next: AngleRow[], sample: Sample, width: number, height: number, unit: number, now: number, { mirrored = false, covered = [], bottom = .9 }: { mirrored?: boolean; covered?: readonly Box[]; /** Lowest edge, as a share of the height: above the video's own controls. */ bottom?: number } = {}): Box | null {
  const rows = table.rows(next, now);
  if (!rows.length) return null;
  ctx.save();
  ctx.font = font(unit, 700);
  // Fixed widths, so nothing shifts when a number grows a digit.
  const cell = ctx.measureText('−188°').width, two = rows.some(r => r.cells.length > 1), line = unit * 7.4, pad = unit * 3, gap = unit * 2.5;
  ctx.font = font(unit, 500);
  const name = Math.max(...rows.map(r => ctx.measureText(r.name).width));
  const w = pad * 2 + name + (cell + gap) * (two ? 2 : 1), h = pad * 1.6 + line * (rows.length + (two ? 1 : 0)), edge = unit * 3;
  const low = height * bottom - h, right = width - w - edge, at = (i: number): Point | null => { const p = sample.landmarks[i]; return p && p.visibility >= .5 ? { x: (mirrored ? 1 - p.x : p.x) * width, y: p.y * height } : null; };
  const lines = !sample.tracking.accepted ? [] : connections.flatMap(([a, b]) => { const p = at(a!), q = at(b!); return p && q ? [[p, q] as const] : []; });
  const room = table.place([[edge, low], [right, low], [right, edge], [edge, height * .2]].map(([x, y]) => ({ x: x! - edge, y: Math.max(edge, y!) - edge, w: w + edge * 2, h: h + edge * 2 })), lines, covered, now);
  // Judged with a margin, so it does not touch the body either.
  const box = { x: room.x + edge, y: room.y + edge, w, h };
  ctx.fillStyle = 'rgba(0,0,0,.62)'; ctx.beginPath();
  if (typeof ctx.roundRect === 'function') ctx.roundRect(box.x, box.y, w, h, unit * 3); else ctx.rect(box.x, box.y, w, h);
  ctx.fill();
  ctx.textBaseline = 'middle';
  const end = box.x + w - pad, first = box.y + pad * .8 + line / 2, write = (text: string, x: number, y: number, align: CanvasTextAlign, bold: boolean, color: string) => { ctx.font = font(unit, bold ? 700 : 500); ctx.textAlign = align; ctx.fillStyle = color; ctx.fillText(text, x, y); };
  const soft = 'rgba(255,255,255,.75)';
  if (two) { write('左', end - cell - gap, first, 'right', false, soft); write('右', end, first, 'right', false, soft); }
  rows.forEach((r, i) => {
    const y = first + line * (i + (two ? 1 : 0));
    write(r.name, box.x + pad, y, 'left', false, soft);
    r.cells.forEach((c, k) => write(c, end - (cell + gap) * (r.cells.length - 1 - k), y, 'right', true, '#fff'));
  });
  ctx.restore();
  return box;
}
