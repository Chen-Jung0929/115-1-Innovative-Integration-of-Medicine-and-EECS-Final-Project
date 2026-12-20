/**
 * Experimental (ADR-112): knee and hip flexion estimated by a small network (2 hidden layers × 64) from one frame of
 * MediaPipe Pose Landmarker (Heavy) image + world landmarks — the same input features as the point model (ADR-107).
 * Trained only on motion-capture joint angles of 9 OpenCap LabValidation people (squat, sit-to-stand; 5 camera views),
 * off-repo (body-model-try/distill2/all_angles.py, export_angles.py). The network also outputs ankle dorsiflexion,
 * trunk lean and shank incline; the app only shows knee and hip.
 * Definitions of the targets (3D, from mocap): knee = 180° − angle(hip joint centre, knee, ankle);
 * hip = 180° − angle(same-side shoulder, hip joint centre, knee). Leave-one-person-out, side view (near leg):
 * change from standing: knee 3.9° (app 2D 4.5°), hip 4.8° (app 2D 6.3°); the app shows only that (src/motion/modelAngles.ts). Not a clinical measurement.
 * The Full file (v3, ADR-182) also learned walking, drop landings, lunges, leg and arm raises (OpenCap + REHAB24-6, 19 people).
 * L/R = the person's anatomical left/right.
 */
import type { Landmark } from '../domain/analysis';
import { forward, studentFeatures, type Mlp, type StudentInput } from './pelvisStudent';

export const ANGLE_OUTPUTS = ['knee_L', 'knee_R', 'hip_L', 'hip_R', 'ankle_L', 'ankle_R', 'trunk', 'shank_L', 'shank_R'] as const;
export type AngleOutputs = Record<(typeof ANGLE_OUTPUTS)[number], number>;
export interface AngleStudentModel { id: string; version: number; outputs: string[]; input: StudentInput; mlp: Mlp }

const isNums = (a: unknown, n?: number): a is number[] => Array.isArray(a) && (n === undefined || a.length === n) && a.every(v => typeof v === 'number' && Number.isFinite(v));

/** Checks the downloaded JSON so a wrong or truncated file fails loudly instead of showing nonsense numbers. */
export function parseAngleStudent(raw: unknown): AngleStudentModel {
  const m = raw as AngleStudentModel;
  const fail = (why: string): never => { throw new Error(`angle model: ${why}`); };
  if (!m || typeof m !== 'object') fail('not an object');
  if (JSON.stringify(m.outputs) !== JSON.stringify(ANGLE_OUTPUTS)) fail('unexpected outputs');
  if (m.input?.variant !== 'full' || !isNums(m.input.landmarks_used) || !isNums(m.input.scale_landmarks)) fail('bad input spec');
  if ([...m.input.landmarks_used, ...m.input.scale_landmarks].some(i => !Number.isInteger(i) || i < 0 || i > 32)) fail('landmark index out of range');
  const nIn = m.input.landmarks_used.length * 7;
  const { mlp } = m;
  if (!mlp || !isNums(mlp.mu, nIn) || !isNums(mlp.sd, nIn) || !Array.isArray(mlp.layers) || mlp.layers.length < 1) fail('bad network');
  let width = nIn;
  for (const L of mlp.layers) {
    if (!Array.isArray(L.W) || !isNums(L.b, L.W.length) || !L.W.every(r => isNums(r, width))) fail('bad layer shape');
    width = L.W.length;
  }
  if (width !== ANGLE_OUTPUTS.length || !isNums(mlp.y_mean, width) || !isNums(mlp.y_std, width)) fail('bad output size');
  if (mlp.layers.some((L, i) => L.relu !== (i < mlp.layers.length - 1))) fail('unexpected activations');
  return m;
}

/**
 * ADR-186: the Heavy file only saw 9 people in one lab, where the shoulders were always seen almost perfectly (visibility
 * 0.99996 ± 0.00005). On a phone clip 0.997 already counts as 60 standard deviations away, and arms overhead are 7 to 11 away; the
 * network carries on in a straight line, so the deepest knee bend read 47° and 66° on two squats of about 100°.
 * Inputs are held at this many standard deviations. Provisional; the Full file learned from more pictures and is not limited.
 */
export const ANGLE_INPUT_LIMIT_SD: Readonly<Record<string, number>> = { 'angles-student-v1': 3 };

/** All model angles (degrees) for one frame, or null when the frame lacks z / world / needed landmarks. */
export function predictAngles(model: AngleStudentModel, landmarks: readonly Landmark[], width: number, height: number): AngleOutputs | null {
  const feat = studentFeatures(model, landmarks, width, height);
  if (!feat) return null;
  const y = forward(model.mlp, feat.f, ANGLE_INPUT_LIMIT_SD[model.id]);
  if (!y.every(Number.isFinite)) return null;
  const out = {} as AngleOutputs;
  ANGLE_OUTPUTS.forEach((n, k) => { out[n] = y[k]!; });
  return out;
}
