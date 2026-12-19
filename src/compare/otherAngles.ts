import type { Session } from '../domain/analysis';
import type { AnatomicalSide } from '../domain/measurement';
import { shankLean } from '../motion/frontalTimeline';
import { trunkLeanFrom } from '../motion/shownAngles';
import type { ComparisonInput } from './session';

/**
 * ADR-176: the angles besides the compared knee, as on the other pages: hip bend in the source both clips share, trunk and
 * shank lean from the side or obliquely. They do not enter the curve, the statistics or the exports.
 */
export interface OtherAngles { hip: Record<AnatomicalSide, number | null>; trunkLean: number | null; shank: { deg: number; side: AnatomicalSide } | null }

/** `data`: this clip after matchFlexion, so its hip is in the same source as the other clip's. Keyed by source time. */
export function otherAngles(data: ComparisonInput, session: Session): Map<number, OtherAngles> {
  const { sourceWidthPx: w, sourceHeightPx: h } = session.metadata, samples = new Map(session.samples.map(s => [s.sourceTimeMs, s]));
  return new Map(data.frames.map(f => {
    const s = samples.get(f.sourceTimeMs), shank = s && (data.view === 'side' || data.view === 'oblique') ? shankLean(s, w, h) : null;
    return [f.sourceTimeMs, {
      hip: { left: f.angles['hip.left']?.valueDeg ?? null, right: f.angles['hip.right']?.valueDeg ?? null },
      trunkLean: data.view === 'side' ? f.angles['trunkLean.midline']?.valueDeg ?? null : trunkLeanFrom(data.view, s),
      shank: shank?.tibiaLean.valid ? { deg: shank.tibiaLean.value, side: shank.side } : null,
    }];
  }));
}

/** Samples this close to the lowest point count as the bottom, so that one noisy frame does not decide the number (暫定). */
export const BOTTOM_WINDOW_MS = 150;
const median = (values: readonly (number | null)[]): number | null => {
  const a = values.filter((v): v is number => v !== null).sort((x, y) => x - y), m = Math.floor(a.length / 2);
  return a.length ? a.length % 2 ? a[m]! : (a[m - 1]! + a[m]!) / 2 : null;
};

export interface BottomRow { key: 'hip' | 'trunkLean' | 'shank'; before: number | null; after: number | null; change: number | null; /** Which legs were measured, when the camera decides it. */ legs?: string }
type Clip = { angles: ReadonlyMap<number, OtherAngles>; bottoms: readonly number[]; view: ComparisonInput['view'] };

/** At the bottom of each repetition, then the median of the set. A lean is compared only between two clips filmed from the same direction. */
export function bottomRows(before: Clip, after: Clip, side: AnatomicalSide): BottomRow[] {
  const at = (clip: Clip, pick: (a: OtherAngles) => number | null) => median(clip.bottoms.map(bottom =>
    median([...clip.angles].flatMap(([t, a]) => Math.abs(t - bottom) <= BOTTOM_WINDOW_MS ? [pick(a)] : []))));
  const row = (key: BottomRow['key'], pick: (a: OtherAngles) => number | null): BottomRow => {
    const a = at(before, pick), b = at(after, pick);
    return { key, before: a, after: b, change: a === null || b === null ? null : b - a };
  };
  const rows = [row('hip', a => a.hip[side])], same = before.view === after.view ? before.view : null;
  if (same === 'side' || same === 'oblique') rows.push(row('trunkLean', a => a.trunkLean));
  if (same === 'side' || same === 'oblique') {
    // The nearer foot is chosen per frame and may swap: keep one leg per clip, the one read most often at the lowest points.
    const leg = (clip: Clip): AnatomicalSide | null => {
      const read = [...clip.angles].flatMap(([t, a]) => a.shank && clip.bottoms.some(b => Math.abs(t - b) <= BOTTOM_WINDOW_MS) ? [a.shank.side] : []);
      return read.length ? read.filter(s => s === 'left').length * 2 >= read.length ? 'left' : 'right' : null;
    };
    const a = leg(before), b = leg(after), of = (s: AnatomicalSide | null) => (x: OtherAngles) => x.shank && x.shank.side === s ? x.shank.deg : null;
    const from = at(before, of(a)), to = at(after, of(b)), name = { left: '左腳', right: '右腳' };
    rows.push({ key: 'shank', before: from, after: to, change: from === null || to === null ? null : to - from,
      ...(a && b ? { legs: a === b ? name[a] : `前測${name[a]}、後測${name[b]}` } : {}) });
  }
  return rows;
}
