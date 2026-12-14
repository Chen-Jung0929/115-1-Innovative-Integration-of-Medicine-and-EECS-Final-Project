import type { Landmark } from '../domain/analysis';

/**
 * Exercise recognition for an analysed clip (display only: decides which readouts are shown, never changes an angle).
 * A small softmax (multinomial logistic) model over clip-level statistics of the pose landmarks that the analysis
 * already produced, so it costs a few milliseconds after the analysis and needs no extra download.
 * Trained on a public multi-view fitness dataset plus lab squat / sit-to-stand clips; weights live in activityWeights.ts.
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
} as const;
export type RecognisedActivity = keyof typeof ACTIVITY_LABELS;

export interface PoseFrame { sourceTimeMs: number; landmarks?: readonly Landmark[] | null }
/** 'none' = not one of the exercises (walking, standing still, other movement); it never becomes a label. */
export type ModelClass = RecognisedActivity | 'none';
export interface ActivityModel { labels: ModelClass[]; mean: number[]; scale: number[]; weights: number[][]; bias: number[]; minProbability: number }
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
const SERIES = ['knee', 'hip', 'elbow', 'shoulder', 'trunkTilt', 'wristAboveShoulder', 'ankleBelowHip', 'hipHeight', 'shoulderHeight', 'boxAspect', 'wristToHip'] as const;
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
      hipHeight: hp.y, shoulderHeight: sh.y, boxAspect: boxH > 0 ? Math.log(boxW / boxH) : 0, wristToHip: dist(wrist, hp) / torso });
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

const LEG_EXERCISES: readonly RecognisedActivity[] = ['squat', 'sit-to-stand', 'push-up', 'bent-over-row'];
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
  if (kneeRange < 12 && shoulderTravel < .4) return label !== 'squat' && label !== 'sit-to-stand';
  return true;
}

export function classifyFeatures(x: readonly number[], model: ActivityModel): ActivityGuess {
  const z = model.weights.map((row, k) => model.bias[k]! + row.reduce((acc, wkj, j) => acc + wkj * ((x[j]! - model.mean[j]!) / model.scale[j]!), 0));
  const m = Math.max(...z), e = z.map((v, k) => plausible(x, model.labels[k]!) ? Math.exp(v - m) : 0), sum = e.reduce((a, b) => a + b, 0) || 1;
  const probs = e.map(v => v / sum);
  let best = 0; probs.forEach((p, k) => { if (p > probs[best]!) best = k; });
  const probabilities: Partial<Record<ModelClass, number>> = {};
  model.labels.forEach((label, k) => { probabilities[label] = probs[k]!; });
  const top = model.labels[best]!;
  return { activity: top !== 'none' && probs[best]! >= model.minProbability ? top : null, probability: probs[best]!, probabilities };
}

export function recogniseActivity(frames: readonly PoseFrame[], w: number, h: number, model: ActivityModel): ActivityGuess | null {
  const x = activityFeatures(frames, w, h);
  return x ? classifyFeatures(x, model) : null;
}
