/**
 * Pelvis landmark estimate from body keypoints (ADR-101, experimental): TypeScript port of the marker-enhancer
 * LSTM body model (stanfordnmbl/marker-enhancer, reference_models/lstm/body, Apache-2.0; see public/enhancer/NOTICE).
 * Pure module: no React, no MediaPipe runtime, no fetch. Weights are injected (parseEnhancerWeights).
 *
 * Input: MediaPipe world landmarks (metres, hip-centred, x right, y down, z away from the camera).
 * Output: the model's 35 anatomical markers; this app only uses the four pelvis markers to compute the
 * sagittal pelvic tilt CHANGE from standing. Validated against marker-based motion capture off-repo
 * (3 subjects, squat + sit-to-stand, side camera): change-from-standing MAE 4.6°, absolute bias +5.9° and
 * subject-dependent, left/right obliquity not validatable. Absolute values are therefore never shown.
 */
import type { Landmark } from '../domain/analysis';

export const ENHANCER_POLICY = {
  version: 'marker-enhancer-lstm-body-v0.3-ts-v1',
  /** The model was trained on 60 Hz sequences. */
  rateHz: 60,
  /** Shoulder-midpoint to ankle-midpoint while standing ≈ this × body height (anthropometric scale, no reference data). */
  shoulderAnkleOverHeight: 0.78,
} as const;

/** Model feature order (OpenPose-style names) and the MediaPipe landmark used for each ('neck' = shoulder midpoint). */
export const ENHANCER_FEATURES = [
  ['Neck', 'neck'], ['RShoulder', 12], ['LShoulder', 11], ['RHip', 24], ['LHip', 23], ['RKnee', 26], ['LKnee', 25],
  ['RAnkle', 28], ['LAnkle', 27], ['RHeel', 30], ['LHeel', 29], ['RSmallToe', 32], ['LSmallToe', 31], ['RBigToe', 32], ['LBigToe', 31],
] as const;
/** MediaPipe indices the enhancer needs (world coordinates must be finite for all of them). */
export const ENHANCER_LANDMARKS = [11, 12, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32] as const;
/** First four model outputs: right ASIS, left ASIS, right PSIS, left PSIS. */
export const PELVIS_OUTPUTS = ['RASIS', 'LASIS', 'RPSIS', 'LPSIS'] as const;

export type Vec3 = [number, number, number];
export interface EnhancerMeta { lstm: { input: number; units: number }[]; dense: { input: number; output: number }; mean: number[]; std: number[]; floats: number }
interface Layer { input: number; units: number; K: Float32Array; R: Float32Array; b: Float32Array }
export interface EnhancerWeights { layers: Layer[]; W: Float32Array; Wb: Float32Array; out: number; mean: Float64Array; std: Float64Array }

/** Splits the float32 blob described by meta.json into layer tensors (layout written by export_weights.py). */
export function parseEnhancerWeights(meta: EnhancerMeta, buffer: ArrayBuffer): EnhancerWeights {
  const f = new Float32Array(buffer);
  if (f.length !== meta.floats) throw new Error(`enhancer weights: expected ${meta.floats} floats, got ${f.length}`);
  let o = 0;
  const take = (n: number) => { const v = f.subarray(o, o + n); o += n; return v; };
  const layers = meta.lstm.map(({ input, units }) => ({ input, units, K: take(input * 4 * units), R: take(units * 4 * units), b: take(4 * units) }));
  const W = take(meta.dense.input * meta.dense.output), Wb = take(meta.dense.output);
  if (o !== f.length) throw new Error('enhancer weights: layout mismatch');
  return { layers, W, Wb, out: meta.dense.output, mean: Float64Array.from(meta.mean), std: Float64Array.from(meta.std) };
}

const sig = (x: number) => 1 / (1 + Math.exp(-x));

/** Stateful LSTM stack, one time step at a time (Keras gate order i, f, c, o). Computes in float64. */
export function createLstm(w: EnhancerWeights) {
  const h = w.layers.map(l => new Float64Array(l.units)), c = w.layers.map(l => new Float64Array(l.units));
  const z = w.layers.map(l => new Float64Array(4 * l.units));
  const y = new Float64Array(w.out);
  return {
    reset() { for (const a of h) a.fill(0); for (const a of c) a.fill(0); },
    /** x: standardized input (length = first layer input). Returns the dense output (shared buffer). */
    step(x: ArrayLike<number>): Float64Array {
      let inp: ArrayLike<number> = x;
      w.layers.forEach((l, li) => {
        const n = l.units, zz = z[li]!, hh = h[li]!, cc = c[li]!, G = 4 * n;
        zz.set(l.b);
        for (let i = 0; i < l.input; i++) { const v = inp[i]!; if (v === 0) continue; const row = i * G; for (let j = 0; j < G; j++) zz[j]! += v * l.K[row + j]!; }
        for (let i = 0; i < n; i++) { const v = hh[i]!; if (v === 0) continue; const row = i * G; for (let j = 0; j < G; j++) zz[j]! += v * l.R[row + j]!; }
        for (let j = 0; j < n; j++) {
          const ig = sig(zz[j]!), fg = sig(zz[n + j]!), g = Math.tanh(zz[2 * n + j]!), og = sig(zz[3 * n + j]!);
          cc[j] = fg * cc[j]! + ig * g; hh[j] = og * Math.tanh(cc[j]!);
        }
        inp = hh;
      });
      const last = h[h.length - 1]!, U = last.length;
      y.set(w.Wb);
      for (let i = 0; i < U; i++) { const v = last[i]!; const row = i * w.out; for (let j = 0; j < w.out; j++) y[j]! += v * w.W[row + j]!; }
      return y;
    },
  };
}

/** MediaPipe world landmarks → y-up (180° rotation about x, not a mirror), or null if a needed point is missing. */
export function upWorld(landmarks: readonly Landmark[]): Vec3[] | null {
  const out: Vec3[] = new Array(33);
  for (const i of ENHANCER_LANDMARKS) {
    const w = landmarks[i]?.world;
    if (!w || !w.every(Number.isFinite)) return null;
    out[i] = [w[0], -w[1], -w[2]];
  }
  return out;
}

const mid = (a: Vec3, b: Vec3): Vec3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
/** Shoulder-midpoint to ankle-midpoint distance (model units), used for the anthropometric scale. */
export function shoulderAnkle(w: readonly Vec3[]): number {
  const n = mid(w[11]!, w[12]!), a = mid(w[27]!, w[28]!);
  return Math.hypot(n[0] - a[0], n[1] - a[1], n[2] - a[2]);
}
/** Linear-interpolated percentile (numpy default). */
export function percentile(values: readonly number[], p: number): number {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return NaN;
  const k = (v.length - 1) * p / 100, lo = Math.floor(k), hi = Math.ceil(k);
  return v[lo]! + (v[hi]! - v[lo]!) * (k - lo);
}
/** World scale so that the standing shoulder-to-ankle distance (95th percentile) is 0.78 × height. */
export function worldScale(distances: readonly number[], heightM: number): number {
  const p = percentile(distances, 95);
  return p > 1e-6 ? ENHANCER_POLICY.shoulderAnkleOverHeight * heightM / p : 1;
}

/** Standardized model input for one frame (y-up world, already scaled). */
export function enhancerInput(w: readonly Vec3[], scale: number, heightM: number, massKg: number, weights: EnhancerWeights): { x: Float64Array; midHip: Vec3 } {
  const m = mid(w[23]!, w[24]!);
  const x = new Float64Array(ENHANCER_FEATURES.length * 3 + 2);
  ENHANCER_FEATURES.forEach(([, src], k) => {
    const p = src === 'neck' ? mid(w[11]!, w[12]!) : w[src]!;
    for (let d = 0; d < 3; d++) x[k * 3 + d] = (p[d]! - m[d]!) * scale / heightM;
  });
  x[x.length - 2] = heightM; x[x.length - 1] = massKg;
  for (let i = 0; i < x.length; i++) x[i] = (x[i]! - weights.mean[i]!) / weights.std[i]!;
  return { x, midHip: [m[0] * scale, m[1] * scale, m[2] * scale] };
}

/** Pelvis markers (metres, same frame as the scaled y-up world) from one model output. */
export function pelvisMarkers(y: ArrayLike<number>, midHip: Vec3, heightM: number): Record<(typeof PELVIS_OUTPUTS)[number], Vec3> {
  const p = (k: number): Vec3 => [y[k * 3]! * heightM + midHip[0], y[k * 3 + 1]! * heightM + midHip[1], y[k * 3 + 2]! * heightM + midHip[2]];
  return { RASIS: p(0), LASIS: p(1), RPSIS: p(2), LPSIS: p(3) };
}

/** Sagittal pelvic tilt (degrees, + = anterior: ASIS midpoint below PSIS midpoint), frame-independent apart from "up" (+y). */
export function sagittalTilt(m: Record<(typeof PELVIS_OUTPUTS)[number], Vec3>): number {
  const a = mid(m.RASIS, m.LASIS), p = mid(m.RPSIS, m.LPSIS);
  const v: Vec3 = [a[0] - p[0], a[1] - p[1], a[2] - p[2]];
  return Math.atan2(-v[1], Math.hypot(v[0], v[2])) * 180 / Math.PI;
}
