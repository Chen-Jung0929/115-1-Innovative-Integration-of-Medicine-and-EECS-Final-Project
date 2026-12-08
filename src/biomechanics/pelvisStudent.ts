/**
 * ADR-107: estimated skin-marker positions C7, PSIS L/R and ASIS L/R in video pixels, predicted from one
 * frame of MediaPipe Pose Landmarker (Heavy) landmarks by a small network (2 hidden layers × 64, ≈14k weights).
 * Trained on projected motion-capture markers of 4 LabValidation people plus HSMR-teacher labels
 * (body-model-try/distill2, recipe "v4"). Leave-one-person-out error vs mocap ≈ 2–3 cm (side and front views of a squat);
 * not a clinical measurement. Since ADR-108 the uploaded-video pelvic tilt change is computed from the drawn near-side
 * PSIS→ASIS segment (src/motion/pelvicTiltPoints.ts). L/R = the person's anatomical left/right.
 */
import type { Landmark, Sample } from '../domain/analysis';
import { keepInside } from './silhouette';
import type { Point } from './knee';

interface Layer { W: number[][]; b: number[]; relu: boolean }
interface Mlp { mu: number[]; sd: number[]; y_mean: number[]; y_std: number[]; layers: Layer[] }
export interface PelvisStudentModel {
  id: string;
  version: number;
  outputs: string[];
  input: { landmarks_used: number[]; scale_landmarks: number[]; variant: 'full' };
  mlp: Mlp;
}
export const STUDENT_OUTPUTS = ['C7', 'PSIS_L', 'PSIS_R', 'ASIS_L', 'ASIS_R'] as const;
export type StudentPoints = Record<(typeof STUDENT_OUTPUTS)[number], Point>;

const isNums = (a: unknown, n?: number): a is number[] => Array.isArray(a) && (n === undefined || a.length === n) && a.every(v => typeof v === 'number' && Number.isFinite(v));

/** Checks the shape of the downloaded JSON so a wrong or truncated file fails loudly instead of drawing nonsense. */
export function parsePelvisStudent(raw: unknown): PelvisStudentModel {
  const m = raw as PelvisStudentModel;
  const fail = (why: string): never => { throw new Error(`pelvis student model: ${why}`); };
  if (!m || typeof m !== 'object') fail('not an object');
  if (JSON.stringify(m.outputs) !== JSON.stringify(STUDENT_OUTPUTS)) fail('unexpected outputs');
  if (m.input?.variant !== 'full' || !isNums(m.input.landmarks_used) || !isNums(m.input.scale_landmarks)) fail('bad input spec');
  if ([...m.input.landmarks_used, ...m.input.scale_landmarks].some(i => !Number.isInteger(i) || i < 0 || i > 32)) fail('landmark index out of range');
  const nIn = m.input.landmarks_used.length * 7; // x, y, visibility, z, world x/y/z
  const { mlp } = m;
  if (!mlp || !isNums(mlp.mu, nIn) || !isNums(mlp.sd, nIn) || !Array.isArray(mlp.layers) || mlp.layers.length < 1) fail('bad network');
  let width = nIn;
  for (const L of mlp.layers) {
    if (!Array.isArray(L.W) || !isNums(L.b, L.W.length) || !L.W.every(r => isNums(r, width))) fail('bad layer shape');
    width = L.W.length;
  }
  if (width !== STUDENT_OUTPUTS.length * 2 || !isNums(mlp.y_mean, width) || !isNums(mlp.y_std, width)) fail('bad output size');
  if (mlp.layers.some((L, i) => L.relu !== (i < mlp.layers.length - 1))) fail('unexpected activations');
  return m;
}

function rms(pts: readonly (readonly number[])[]): number {
  const n = pts.length, d = pts[0]!.length, c = new Array<number>(d).fill(0);
  for (const p of pts) for (let k = 0; k < d; k++) c[k]! += p[k]! / n;
  let s = 0;
  for (const p of pts) for (let k = 0; k < d; k++) s += (p[k]! - c[k]!) ** 2;
  return Math.sqrt(s / n);
}

/**
 * Features exactly as training (common_d.features, variant "full"): image x/y in px relative to the hip midpoint and
 * divided by the body scale, visibility, z × width / scale, world point relative to the world hip midpoint divided by
 * the world body scale. Returns null when any needed value is missing (older sessions without z/world, lost landmarks).
 */
export function studentFeatures(model: PelvisStudentModel, landmarks: readonly Landmark[], width: number, height: number): { f: number[]; ox: number; oy: number; s: number } | null {
  const { landmarks_used: B, scale_landmarks: SP } = model.input;
  const need = [...new Set([...B, ...SP, 23, 24])];
  for (const i of need) {
    const p = landmarks[i];
    if (!p || ![p.x, p.y, p.z, p.visibility].every(v => typeof v === 'number' && Number.isFinite(v)) || !p.world?.every(Number.isFinite)) return null;
  }
  const L = (i: number) => landmarks[i]!;
  const px = (i: number) => [L(i).x * width, L(i).y * height];
  const ox = (px(23)[0]! + px(24)[0]!) / 2, oy = (px(23)[1]! + px(24)[1]!) / 2;
  const s = rms(SP.map(px));
  const wc = [0, 1, 2].map(k => (L(23).world![k]! + L(24).world![k]!) / 2);
  const ws = rms(SP.map(i => L(i).world!));
  if (!(s > 1e-6) || !(ws > 1e-9)) return null;
  const f: number[] = [];
  for (const i of B) { const [x, y] = px(i); f.push((x! - ox) / s, (y! - oy) / s); }
  for (const i of B) f.push(L(i).visibility);
  for (const i of B) f.push((L(i).z! * width) / s);
  for (const i of B) for (let k = 0; k < 3; k++) f.push((L(i).world![k]! - wc[k]!) / ws);
  return { f, ox, oy, s };
}

function forward(m: Mlp, f: readonly number[]): number[] {
  let h = f.map((v, i) => (v - m.mu[i]!) / m.sd[i]!);
  for (const L of m.layers) {
    const o = new Array<number>(L.W.length);
    for (let r = 0; r < L.W.length; r++) {
      const row = L.W[r]!; let acc = L.b[r]!;
      for (let c = 0; c < h.length; c++) acc += row[c]! * h[c]!;
      o[r] = L.relu ? Math.max(acc, 0) : acc;
    }
    h = o;
  }
  return h.map((v, i) => v * m.y_std[i]! + m.y_mean[i]!);
}

/** C7, PSIS_L/R, ASIS_L/R in video pixels, or null when the frame lacks the needed landmark data. */
export function predictStudentPoints(model: PelvisStudentModel, landmarks: readonly Landmark[], width: number, height: number): StudentPoints | null {
  const feat = studentFeatures(model, landmarks, width, height);
  if (!feat) return null;
  const y = forward(model.mlp, feat.f);
  const out = {} as StudentPoints;
  STUDENT_OUTPUTS.forEach((n, k) => { out[n] = { x: y[2 * k]! * feat.s + feat.ox, y: y[2 * k + 1]! * feat.s + feat.oy }; });
  return Object.values(out).every(p => Number.isFinite(p.x) && Number.isFinite(p.y)) ? out : null;
}

/**
 * ADR-109: the same points kept inside the person's silhouette when the sample has one (uploaded videos analysed
 * since ADR-109). A point outside the outline is moved to the nearest body cell; `adjusted` lists which ones moved.
 * Both the overlay and the pelvic tilt number use this, so they stay in sync.
 */
export function studentPointsInBody(model: PelvisStudentModel, sample: Pick<Sample, 'landmarks' | 'silhouette'>, width: number, height: number): { points: StudentPoints; adjusted: (typeof STUDENT_OUTPUTS)[number][] } | null {
  const p = predictStudentPoints(model, sample.landmarks, width, height);
  if (!p) return null;
  if (!sample.silhouette) return { points: p, adjusted: [] };
  const adjusted: (typeof STUDENT_OUTPUTS)[number][] = [];
  const out = { ...p };
  for (const n of STUDENT_OUTPUTS) { const r = keepInside(sample.silhouette, p[n], width, height); if (r.moved) { out[n] = r.point; adjusted.push(n); } }
  return { points: out, adjusted };
}
