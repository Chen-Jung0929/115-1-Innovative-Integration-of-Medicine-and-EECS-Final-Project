import type { Landmark } from '../domain/analysis';

/**
 * Exercise recognition for an analysed clip (display only: decides which readouts are shown, never changes an angle).
 * A small network (one hidden layer, softmax output) over clip-level statistics of the pose landmarks that the analysis
 * already produced, so it costs a few milliseconds after the analysis and needs no extra download.
 * Trained on a public multi-view fitness dataset, lab clips (squat, sit-to-stand, walking, drop landings) and a public
 * rehabilitation exercise dataset; weights live in activityWeights.ts.
 */
export const ACTIVITY_LABELS = {
  squat: '深蹲',
  'sit-to-stand': '坐到站',
  'push-up': '伏地挺身',
  'side-bend': '啞鈴側彎',
  'bicep-curl': '二頭彎舉',
  'shoulder-press': '肩推',
  'tricep-extension': '過頭三頭伸展',
  'bent-over-row': '俯身划船',
  walking: '走路',
  lunge: '弓箭步',
  'leg-raise': '腿側抬',
  'arm-raise': '手臂側抬',
  'jump-landing': '跳下落地',
} as const;
export type RecognisedActivity = keyof typeof ACTIVITY_LABELS;

export interface PoseFrame { sourceTimeMs: number; landmarks?: readonly Landmark[] | null }
/** 'none' = not one of the movements (standing still, other movement); it never becomes a label. */
export type ModelClass = RecognisedActivity | 'none';
export interface ActivityModel { labels: ModelClass[]; mean: number[]; scale: number[]; weights: number[][]; bias: number[]; minProbability: number; /** One hidden ReLU layer between the standardised features and the output layer. */ hidden?: { weights: number[][]; bias: number[] } }
export interface ActivityGuess { activity: RecognisedActivity | null; probability: number; probabilities: Partial<Record<RecognisedActivity | 'none', number>> }

type P = { x: number; y: number };
const mid = (a: P, b: P): P => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const dist = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y);
function angle(a: P, b: P, c: P) {
  const u = { x: a.x - b.x, y: a.y - b.y }, v = { x: c.x - b.x, y: c.y - b.y };
  const n = Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y);
  return n > 0 ? Math.acos(Math.max(-1, Math.min(1, (u.x * v.x + u.y * v.y) / n))) * 180 / Math.PI : NaN;
}
function quantile(sorted: number[], q: number) {
  const i = (sorted.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (i - lo);
}
const SERIES = ['knee', 'hip', 'elbow', 'shoulder', 'trunkTilt', 'wristAboveShoulder', 'ankleBelowHip', 'hipHeight', 'shoulderHeight', 'boxAspect', 'wristToHip', 'kneeGap', 'hipGap', 'ankleSpread', 'ankleHeightGap'] as const;
export const FEATURE_NAMES: string[] = [
  ...SERIES.flatMap(s => [`${s}.mean`, `${s}.std`, `${s}.p10`, `${s}.p90`]),
  'armVsLegMotion', 'kneeBottomDwell', 'kneeTopDwell', 'hipDropAtKneeBottom', 'shoulderVsElbowMotion', 'elbowShoulderCorrelation', 'kneeHipCorrelation',
];

/** Clip-level features from normalised landmarks (x, y in 0–1 of a w × h frame). Null when the body was rarely found. */
export function activityFeatures(frames: readonly PoseFrame[], w: number, h: number): number[] | null {
  const rows: Record<(typeof SERIES)[number], number>[] = [];
  for (const f of frames) {
    const l = f.landmarks;
    if (!l || l.length < 33) continue;
    const p = (i: number): P => ({ x: l[i]!.x * w, y: l[i]!.y * h });
    const sh = mid(p(11), p(12)), hp = mid(p(23), p(24)), torso = dist(sh, hp);
    if (!(torso > 0)) continue;
    const both = (fn: (s: 0 | 1) => number) => { const a = fn(0), b = fn(1); return Number.isFinite(a) && Number.isFinite(b) ? (a + b) / 2 : Number.isFinite(a) ? a : b; };
    const side = (s: 0 | 1, i: number) => p(i + s); // left landmarks are even offsets: 11/12, 13/14 …
    const knee = both(s => angle(side(s, 23), side(s, 25), side(s, 27)));
    const hip = both(s => angle(side(s, 11), side(s, 23), side(s, 25)));
    const elbow = both(s => angle(side(s, 11), side(s, 13), side(s, 15)));
    const shoulder = both(s => angle(side(s, 23), side(s, 11), side(s, 13)));
    const trunkTilt = Math.atan2(Math.abs(sh.x - hp.x), hp.y - sh.y) * 180 / Math.PI; // 0 upright, 90 lying, 180 upside down
    const wrist = mid(p(15), p(16)), ankle = mid(p(27), p(28));
    const xs = Array.from({ length: 33 }, (_, i) => p(i).x), ys = Array.from({ length: 33 }, (_, i) => p(i).y);
    const boxW = Math.max(...xs) - Math.min(...xs), boxH = Math.max(...ys) - Math.min(...ys);
    rows.push({ knee, hip, elbow, shoulder, trunkTilt,
      wristAboveShoulder: (sh.y - wrist.y) / torso, ankleBelowHip: (ankle.y - hp.y) / torso,
      hipHeight: hp.y, shoulderHeight: sh.y, boxAspect: boxH > 0 ? Math.log(boxW / boxH) : 0, wristToHip: dist(wrist, hp) / torso,
      // Left against right: one leg forward (lunge), one leg lifted (leg raise), legs taking turns (walking).
      kneeGap: Math.abs(angle(p(23), p(25), p(27)) - angle(p(24), p(26), p(28))), hipGap: Math.abs(angle(p(11), p(23), p(25)) - angle(p(12), p(24), p(26))),
      ankleSpread: Math.abs(p(27).x - p(28).x) / torso, ankleHeightGap: Math.abs(p(27).y - p(28).y) / torso });
  }
  if (rows.length < 10) return null;
  // Heights relative to the floor (lowest ankle level) in torso lengths, so the camera distance does not matter.
  const torsoMed = (() => { const v = frames.flatMap(f => { const l = f.landmarks; if (!l || l.length < 33) return [];
    return [dist(mid({ x: l[11]!.x * w, y: l[11]!.y * h }, { x: l[12]!.x * w, y: l[12]!.y * h }), mid({ x: l[23]!.x * w, y: l[23]!.y * h }, { x: l[24]!.x * w, y: l[24]!.y * h }))]; }).sort((a, b) => a - b);
    return v[Math.floor(v.length / 2)]!; })();
  const floor = quantile(frames.flatMap(f => f.landmarks && f.landmarks.length >= 33 ? [(f.landmarks[27]!.y + f.landmarks[28]!.y) / 2 * h] : []).sort((a, b) => a - b), .9);
  for (const r of rows) { r.hipHeight = (floor - r.hipHeight) / torsoMed; r.shoulderHeight = (floor - r.shoulderHeight) / torsoMed; }
  const out: number[] = [];
  const stats: Record<string, { p10: number; p90: number }> = {};
  for (const s of SERIES) {
    const v = rows.map(r => r[s]).filter(Number.isFinite).sort((a, b) => a - b);
    if (v.length < 5) { out.push(0, 0, 0, 0); stats[s] = { p10: 0, p90: 0 }; continue; }
    const mean = v.reduce((a, b) => a + b, 0) / v.length;
    const std = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length);
    const p10 = quantile(v, .1), p90 = quantile(v, .9);
    stats[s] = { p10, p90 };
    out.push(mean, std, p10, p90);
  }
  const range = (s: string) => stats[s]!.p90 - stats[s]!.p10;
  out.push(Math.log((range('elbow') + 5) / (range('knee') + 5)));
  const knees = rows.map(r => r.knee).filter(Number.isFinite);
  const kLo = stats.knee!.p10, kHi = stats.knee!.p90, band = Math.max(5, (kHi - kLo) * .15);
  out.push(knees.filter(k => k <= kLo + band).length / Math.max(1, knees.length), knees.filter(k => k >= kHi - band).length / Math.max(1, knees.length));
  const bottom = rows.filter(r => r.knee <= kLo + band).map(r => r.hipHeight), top = rows.filter(r => r.knee >= kHi - band).map(r => r.hipHeight);
  const avg = (a: number[]) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
  out.push(avg(top) - avg(bottom));
  out.push(Math.log((range('shoulder') + 5) / (range('elbow') + 5)));
  const corr = (a: (typeof SERIES)[number], b: (typeof SERIES)[number]) => {
    const pairs = rows.filter(r => Number.isFinite(r[a]) && Number.isFinite(r[b]));
    if (pairs.length < 5) return 0;
    const ma = avg(pairs.map(r => r[a])), mb = avg(pairs.map(r => r[b]));
    let sab = 0, saa = 0, sbb = 0;
    for (const r of pairs) { sab += (r[a] - ma) * (r[b] - mb); saa += (r[a] - ma) ** 2; sbb += (r[b] - mb) ** 2; }
    return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : 0;
  };
  out.push(corr('elbow', 'shoulder'), corr('knee', 'hip'));
  return out.map(v => Number.isFinite(v) ? v : 0);
}

/** 'walking': a person who walks towards the camera grows in the picture, which reads as the shoulders travelling up and down. */
const LEG_EXERCISES: readonly RecognisedActivity[] = ['squat', 'sit-to-stand', 'push-up', 'bent-over-row', 'lunge', 'jump-landing', 'walking'];
/** Movements that cannot happen while knees and shoulders barely move. Not 'walking': from the front the knees hardly bend in the picture. */
const NEEDS_LEGS: readonly RecognisedActivity[] = ['squat', 'sit-to-stand', 'lunge', 'jump-landing'];
/**
 * Body-mechanics guard on top of the learned scores, so arm style or camera angle cannot outvote the obvious:
 * knees bending a lot while the shoulders travel up and down by over half a torso is a leg exercise, and
 * knees and shoulders that barely move cannot be a squat or a sit-to-stand. 'none' (not an exercise) follows the same rule:
 * a body that clearly lowers and rises with bent knees is not standing still or walking.
 */
export function plausible(x: readonly number[], label: ModelClass): boolean {
  const at = (name: string) => x[FEATURE_NAMES.indexOf(name)] ?? 0;
  const kneeRange = at('knee.p90') - at('knee.p10'), shoulderTravel = at('shoulderHeight.p90') - at('shoulderHeight.p10');
  if (kneeRange >= 20 && shoulderTravel >= .5) return label !== 'none' && LEG_EXERCISES.includes(label);
  if (kneeRange < 12 && shoulderTravel < .4) return label === 'none' || !NEEDS_LEGS.includes(label);
  return true;
}

export function classifyFeatures(x: readonly number[], model: ActivityModel): ActivityGuess {
  const layer = (weights: number[][], bias: number[], input: readonly number[]) => weights.map((row, k) => bias[k]! + row.reduce((acc, wkj, j) => acc + wkj * input[j]!, 0));
  const u = x.map((v, j) => (v - model.mean[j]!) / model.scale[j]!);
  const z = layer(model.weights, model.bias, model.hidden ? layer(model.hidden.weights, model.hidden.bias, u).map(v => Math.max(0, v)) : u);
  const m = Math.max(...z), e = z.map((v, k) => plausible(x, model.labels[k]!) ? Math.exp(v - m) : 0), sum = e.reduce((a, b) => a + b, 0) || 1;
  const probs = e.map(v => v / sum);
  let best = 0; probs.forEach((p, k) => { if (p > probs[best]!) best = k; });
  const probabilities: Partial<Record<ModelClass, number>> = {};
  model.labels.forEach((label, k) => { probabilities[label] = probs[k]!; });
  const top = model.labels[best]!;
  return { activity: top !== 'none' && probs[best]! >= model.minProbability ? top : null, probability: probs[best]!, probabilities };
}

/** One name for a whole recording (features over all of it); the app uses recogniseSegments instead. */
export function recogniseActivity(frames: readonly PoseFrame[], w: number, h: number, model: ActivityModel): ActivityGuess | null {
  const x = activityFeatures(frames, w, h);
  return x ? classifyFeatures(x, model) : null;
}

/** A stretch of the recording recognised as one exercise (or as none: activity null). */
export interface ActivitySegment { startMs: number; endMs: number; activity: RecognisedActivity | null; probability: number }
export const WINDOW_MS = 8000, STEP_MS = 2000, MIN_SEGMENT_MS = 6000;

/**
 * Recognise the exercise in overlapping 8-second windows, so a recording that changes exercise half-way is split into
 * segments. Window probabilities are averaged with their neighbours, single odd windows are voted away (mode filter over
 * 5 windows) and segments shorter than MIN_SEGMENT_MS are merged into a neighbour. A recording shorter than about
 * 10 seconds is one window.
 */
export function recogniseSegments(frames: readonly PoseFrame[], w: number, h: number, model: ActivityModel): ActivitySegment[] {
  const body = frames.filter(f => f.landmarks && f.landmarks.length >= 33);
  if (body.length < 10) return [];
  const t0 = body[0]!.sourceTimeMs, t1 = body[body.length - 1]!.sourceTimeMs;
  const starts: number[] = [];
  if (t1 - t0 < WINDOW_MS * 1.25) starts.push(t0);
  else { for (let s = t0; s + WINDOW_MS <= t1; s += STEP_MS) starts.push(s); if (starts[starts.length - 1]! + WINDOW_MS < t1) starts.push(t1 - WINDOW_MS); }
  const span = starts.length === 1 ? t1 - t0 + 1 : WINDOW_MS;
  const probs = starts.map(s => { const x = activityFeatures(body.filter(f => f.sourceTimeMs >= s && f.sourceTimeMs < s + span), w, h); return x ? model.labels.map(l => classifyFeatures(x, model).probabilities[l] ?? 0) : null; });
  const K = model.labels.length;
  const labelOf = (i: number): { a: RecognisedActivity | null; p: number } => {
    const near = [i - 1, i, i + 1].map(j => probs[j]).filter((p): p is number[] => !!p);
    if (!near.length) return { a: null, p: 0 };
    const avg = Array.from({ length: K }, (_, k) => near.reduce((acc, p) => acc + p[k]!, 0) / near.length);
    let best = 0; avg.forEach((p, k) => { if (p > avg[best]!) best = k; });
    const top = model.labels[best]!;
    return { a: top !== 'none' && avg[best]! >= model.minProbability ? top : null, p: avg[best]! };
  };
  const raw = starts.map((_, i) => labelOf(i));
  const voted = raw.map((r, i) => {
    const near = raw.slice(Math.max(0, i - 2), i + 3), count = new Map<RecognisedActivity | null, number>();
    near.forEach(n => count.set(n.a, (count.get(n.a) ?? 0) + 1));
    const [a, c] = [...count.entries()].sort((x, y) => y[1] - x[1])[0]!;
    return c > near.length / 2 || c >= 3 ? { a, p: r.a === a ? r.p : near.filter(n => n.a === a).reduce((s, n) => s + n.p, 0) / c } : r;
  });
  const centre = (i: number) => starts.length === 1 ? (t0 + t1) / 2 : starts[i]! + WINDOW_MS / 2;
  let segs: (ActivitySegment & { n: number })[] = [];
  voted.forEach((v, i) => {
    const last = segs[segs.length - 1];
    const start = i === 0 ? t0 : (centre(i - 1) + centre(i)) / 2;
    if (last && last.activity === v.a) { last.probability = (last.probability * last.n + v.p) / (last.n + 1); last.n++; }
    else { if (last) last.endMs = start; segs.push({ startMs: start, endMs: t1, activity: v.a, probability: v.p, n: 1 }); }
  });
  for (;;) {
    const i = segs.findIndex(s => s.endMs - s.startMs < MIN_SEGMENT_MS);
    if (i < 0 || segs.length === 1) break;
    const prev = segs[i - 1], next = segs[i + 1];
    const into = !prev ? next! : !next ? prev : (prev.endMs - prev.startMs >= next.endMs - next.startMs ? prev : next);
    into.startMs = Math.min(into.startMs, segs[i]!.startMs); into.endMs = Math.max(into.endMs, segs[i]!.endMs);
    segs.splice(i, 1);
    segs = segs.reduce<typeof segs>((acc, s) => { const l = acc[acc.length - 1]; if (l && l.activity === s.activity) { l.endMs = s.endMs; l.probability = (l.probability * l.n + s.probability * s.n) / (l.n + s.n); l.n += s.n; } else acc.push(s); return acc; }, []);
  }
  return segs.map(({ n: _n, ...s }) => s);
}

/** The segment that covers a moment of the recording (nearest one before the first or after the last). */
export function segmentAt(segments: readonly ActivitySegment[], timeMs: number): ActivitySegment | null {
  return segments.find(s => timeMs >= s.startMs && timeMs < s.endMs) ?? (segments.length ? (timeMs < segments[0]!.startMs ? segments[0]! : segments[segments.length - 1]!) : null);
}

/** The movements the team's angle model learned, and where it beats the 3D estimate on people it never saw (ADR-182); one exception is kept, the knee of a frontal squat (8.3° against 6.9°), because the hip is far better (6.3° against 13.2°) and both come from one source. Push-ups are left out: it learned them on a table only, and from the front it is no better. */
export const MODEL_MOVEMENTS: readonly RecognisedActivity[] = ['squat', 'sit-to-stand', 'walking', 'lunge', 'leg-raise', 'arm-raise', 'jump-landing'];
/**
 * Whether the angle model gives knee and hip at this moment. A movement it did not learn reads the 3D estimate: there the model
 * can be much worse. A stretch without a name (usually standing still) follows the rest of the clip, so the source does not switch.
 */
export function modelRuleAt(segments: readonly ActivitySegment[], timeMs: number, usedLive = false): boolean {
  const named = segmentAt(segments, timeMs)?.activity ?? null;
  return named !== null ? MODEL_MOVEMENTS.includes(named) : usedLive || segments.some(s => s.activity !== null && MODEL_MOVEMENTS.includes(s.activity));
}
/** Where the 3D estimate reads the trunk lean better obliquely: the body bends forward, or leans away from a lifted leg. In the others the trunk stays near upright and the picture reads it better or about as well (ADR-181, ADR-182). */
export const TRUNK_BENDS: readonly (RecognisedActivity | null)[] = ['squat', 'sit-to-stand', 'bent-over-row', 'jump-landing', 'leg-raise'];
/**
 * Whether a moment of a clip reads knee and hip by the squat rule (ADR-171). A stretch the recogniser could not name
 * (usually standing still) belongs to the squats of the same clip, so the angle source does not switch between them.
 * `usedLive`: the camera page already read this recording as a squat, even when the clip is too short or still to recognise.
 */
export function squatRuleAt(segments: readonly ActivitySegment[], timeMs: number, usedLive = false): boolean {
  const named = segmentAt(segments, timeMs)?.activity ?? null;
  return named === 'squat' || (named === null && (usedLive || segments.some(s => s.activity === 'squat')));
}
