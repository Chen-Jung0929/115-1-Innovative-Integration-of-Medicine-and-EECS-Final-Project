import type { Landmark, Sample } from '../domain/analysis';
import { nearSide, type ViewKind } from '../biomechanics/lateral';
import { CUE_POLICY, type BodyPart, type Cue, type CueId } from './frontalCues';

/**
 * Prompts for push-ups and biceps curls in an uploaded clip (ADR-181). Limits are 暫定 and in CUE_POLICY. They were chosen so that
 * clips recorded as correct form (26 people, public fitness dataset) are almost never prompted: a prompt means "more than these
 * people did", not "injury risk". Other exercises have no prompt, because no limit told their good and bad clips apart.
 * Picture angles only, and only from the views where the limit was tried.
 */
export type ExerciseCueMap = ReadonlyMap<number, Cue[]>;
type P = { x: number; y: number };
const SEEN = 0.5, DEG = 180 / Math.PI, NONE: ExerciseCueMap = new Map();

function corner(a: P | null, b: P | null, c: P | null): number | null {
  if (!a || !b || !c) return null;
  const u = { x: a.x - b.x, y: a.y - b.y }, v = { x: c.x - b.x, y: c.y - b.y }, n = Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y);
  return n > 0 ? Math.acos(Math.max(-1, Math.min(1, (u.x * v.x + u.y * v.y) / n))) * DEG : null;
}
const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor((v.length - 1) / 2)]!;

interface Reading { /** Above the line from shoulder to ankle is positive. */ body: number | null; /** Trunk against the vertical; positive to the right of the picture. */ trunk: number | null; arm: number | null; /** At the bottom of a push-up: elbow bent, body level. */ low: boolean }
function read(landmarks: readonly Landmark[], width: number, height: number, near: 0 | 1): Reading {
  const at = (i: number): P | null => { const l = landmarks[i]; return l && l.visibility >= SEEN ? { x: l.x * width, y: l.y * height } : null; };
  const mid = (a: P | null, b: P | null) => a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null;
  const s = at(11 + near), h = at(23 + near), k = at(25 + near), a = at(27 + near), top = mid(at(11), at(12)) ?? s, low = mid(at(23), at(24)) ?? h;
  const trunk = top && low ? Math.atan2(top.x - low.x, low.y - top.y) * DEG : null;
  // A body line only while the body is near level and the legs are straight: not while getting down or up.
  const line = corner(s, h, a), knee = corner(h, k, a), elbow = corner(s, at(13 + near), at(15 + near));
  const level = trunk !== null && Math.abs(trunk) > CUE_POLICY.bodyLineMinTrunkDeg && knee !== null && 180 - knee <= CUE_POLICY.bodyLineMaxKneeDeg && line !== null && 180 - line <= CUE_POLICY.bodyLineMaxDeg;
  const onLine = s && h && a && Math.abs(a.x - s.x) > 1 ? s.y + (a.y - s.y) * (h.x - s.x) / (a.x - s.x) : null;
  return { body: level && onLine !== null ? (h!.y > onLine ? -1 : 1) * (180 - line) : null, trunk, arm: corner(h, s, at(13 + near)), low: level && elbow !== null && 180 - elbow >= CUE_POLICY.pushUpElbowDeg };
}

/** `activityAt`: the exercise a moment belongs to. Frames of other exercises, and frames without a tracked person, end a stretch. */
export function sessionExerciseCues(samples: readonly Sample[], activityAt: (timeMs: number) => string | null, view: ViewKind | null, width: number, height: number): ExerciseCueMap {
  if (!view) return NONE;
  const usable = samples.filter(s => s.tracking.accepted && !(s.review && s.review.label !== 'correct-target'));
  const p = CUE_POLICY, out = new Map<number, Cue[]>();
  for (const exercise of ['push-up', 'bicep-curl'] as const) {
    if (exercise === 'push-up' && view !== 'side') continue;
    const own = usable.filter(s => activityAt(s.sourceTimeMs) === exercise);
    if (!own.length) continue;
    // One near side for the whole clip, so the measured arm or leg does not change from frame to frame.
    const near = own.filter(s => nearSide(s.landmarks) === 'left').length * 2 >= own.length ? 0 : 1;
    const raw = own.map(s => ({ t: s.sourceTimeMs, i: s.sampleIndex, ...read(s.landmarks, width, height, near), jump: !!s.tracking.armJump?.[near ? 'right' : 'left'] }));
    const smooth = (pick: (r: typeof raw[number]) => number | null) => raw.map((r, i) => {
      if (pick(r) === null) return null;
      const around: number[] = [];
      for (let j = i; j >= 0 && r.t - raw[j]!.t <= p.exerciseSmoothMs; j--) { const v = pick(raw[j]!); if (v !== null) around.push(v); }
      for (let j = i + 1; j < raw.length && raw[j]!.t - r.t <= p.exerciseSmoothMs; j++) { const v = pick(raw[j]!); if (v !== null) around.push(v); }
      return median(around);
    });
    /** Largest minus smallest in the last few seconds. */
    const swing = (v: (number | null)[]) => v.map((x, i) => {
      if (x === null) return null;
      let lo = x, hi = x;
      for (let j = i - 1; j >= 0 && raw[i]!.t - raw[j]!.t <= p.exerciseWindowMs && raw[j + 1]!.t - raw[j]!.t <= p.exerciseMaxGapMs; j--) { const y = v[j] ?? null; if (y !== null) { lo = Math.min(lo, y); hi = Math.max(hi, y); } }
      return hi - lo;
    });
    const rule = (id: CueId, text: string, parts: BodyPart[], over: (i: number) => boolean) => {
      // The whole stretch is marked once it lasts long enough, so the prompt is never a flash.
      for (let from = 0, i = 0; i < raw.length; i++) {
        if (!over(i)) { from = i + 1; continue; }
        if (i > from && raw[i]!.t - raw[i - 1]!.t > p.exerciseMaxGapMs) from = i;
        const next = raw[i + 1];
        if (next && over(i + 1) && next.t - raw[i]!.t <= p.exerciseMaxGapMs) continue;
        if (raw[i]!.t - raw[from]!.t >= p.exerciseHoldMs) for (const r of raw.slice(from, i + 1)) out.set(r.i, [...out.get(r.i) ?? [], { id, page: 0, text, parts }]);
        from = i + 1;
      }
    };
    if (exercise === 'push-up') {
      // From the first to the last bent elbow, so that stepping back up with straight legs is not a fault.
      const first = raw.findIndex(r => r.low), last = raw.map(r => r.low).lastIndexOf(true), body = smooth(r => r.body).map((v, i) => first >= 0 && i >= first && i <= last ? v : null);
      rule('hips-up', '臀部翹太高', ['body-line'], i => (body[i] ?? 0) > p.bodyLineDeg);
      rule('hips-down', '臀部往下沉太多', ['body-line'], i => (body[i] ?? 0) < -p.bodyLineDeg);
      continue;
    }
    const upright = (r: Reading) => r.trunk !== null && Math.abs(r.trunk) < p.curlMaxTrunkDeg, trunk = smooth(r => upright(r) ? r.trunk : null);
    if (view === 'frontal') {
      const seen = trunk.filter((v): v is number => v !== null);
      if (!seen.length) continue;
      const usual = median(seen);
      rule('curl-lean', '身體往旁邊歪', ['trunk'], i => trunk[i] !== null && Math.abs(trunk[i]! - usual) > p.curlSideLeanDeg);
    } else {
      const sway = swing(trunk), arm = swing(smooth(r => r.jump || !upright(r) ? null : r.arm));
      rule('curl-swing', '身體前後晃', [view === 'side' ? 'side-trunk' : 'trunk'], i => (sway[i] ?? 0) > p.curlSwingDeg);
      rule('curl-arm', '上臂跟著動太多', ['upper-arm'], i => (arm[i] ?? 0) > p.curlUpperArmDeg);
    }
  }
  return out;
}
