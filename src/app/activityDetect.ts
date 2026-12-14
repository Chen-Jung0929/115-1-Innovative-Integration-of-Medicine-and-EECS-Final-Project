import { detectSquats, type SquatEvents } from '../compare/autoSquat';
import type { AngleValue } from '../domain/measurement';
import type { Landmark } from '../domain/analysis';

interface KneeSample { sourceTimeMs: number; left: AngleValue; right: AngleValue; tracking: { state: string }; landmarks?: Landmark[] }
export interface RepBody { hipDrop: number; bottomTrunkDeg: number; standTrunkDeg: number }

const mid = (l: Landmark[], a: number, b: number, w: number, h: number) => ({ x: (l[a]!.x + l[b]!.x) / 2 * w, y: (l[a]!.y + l[b]!.y) / 2 * h });
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)]! : NaN; };

/** Body checks for one knee repetition: how far the hips sink (in shank lengths) and how upright the trunk is. */
export function repBody(samples: readonly KneeSample[], rep: SquatEvents, w: number, h: number): RepBody | null {
  const pts = samples.filter(s => s.sourceTimeMs >= rep.startMs && s.sourceTimeMs <= rep.endMs && (s.landmarks?.length ?? 0) >= 33).map(s => {
    const l = s.landmarks!, sh = mid(l, 11, 12, w, h), hip = mid(l, 23, 24, w, h), knee = mid(l, 25, 26, w, h), ankle = mid(l, 27, 28, w, h);
    return { t: s.sourceTimeMs, hipY: hip.y, shank: Math.hypot(knee.x - ankle.x, knee.y - ankle.y),
      trunk: Math.atan2(Math.abs(sh.x - hip.x), hip.y - sh.y) * 180 / Math.PI };
  });
  if (pts.length < 3) return null;
  const shank = median(pts.map(p => p.shank));
  if (!(shank > 0)) return null;
  const ends = pts.filter(p => p.t - rep.startMs < 400 || rep.endMs - p.t < 400);
  const bottom = pts.filter(p => Math.abs(p.t - rep.bottomMs) < 400);
  const hipYs = pts.map(p => p.hipY);
  return { hipDrop: (Math.max(...hipYs) - Math.min(...hipYs)) / shank,
    bottomTrunkDeg: median(bottom.map(p => p.trunk)), standTrunkDeg: median(ends.map(p => p.trunk)) };
}

/** A squat-like repetition: the hips really sink, the person starts and ends upright, and the trunk stays above horizontal. */
const squatLike = (b: RepBody | null) => !!b && b.hipDrop >= 0.4 && b.standTrunkDeg <= 35 && b.bottomTrunkDeg <= 70;

/**
 * Display-only exercise guess for an analysed clip. A clip counts as a squat when either knee shows a complete
 * bend-and-return (`squat-knee-reps-v3`) and, where landmarks exist, the body moves like a squat (hips sink,
 * upright start and finish). Sit-to-stand moves the same way and is shown the same angle set. No angle is changed.
 */
export function detectSquatActivity(samples: readonly KneeSample[], hz: number, w = 1, h = 1): { squat: boolean; repetitions: number } {
  const maxGapMs = 1500 / hz;
  let best = 0;
  for (const side of ['left', 'right'] as const) {
    let previous: number | null = null;
    const observations = samples.map(s => {
      const gapBefore = previous !== null && s.sourceTimeMs - previous > maxGapMs;
      previous = s.sourceTimeMs;
      const knee = s[side];
      return { sourceTimeMs: s.sourceTimeMs, valueDeg: knee.valid ? knee.rawAngleDeg : null, gapBefore, trackingState: s.tracking.state };
    });
    const reps = detectSquats(observations, 'interior', hz).repetitions;
    const hasBody = samples.some(s => (s.landmarks?.length ?? 0) >= 33);
    best = Math.max(best, hasBody ? reps.filter(r => squatLike(repBody(samples, r, w, h))).length : reps.length);
  }
  return { squat: best > 0, repetitions: best };
}
