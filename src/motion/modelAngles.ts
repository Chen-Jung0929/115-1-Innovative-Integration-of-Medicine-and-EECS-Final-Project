/**
 * ADR-112/114: knee/hip flexion from the angle model as CHANGE FROM STANDING, per sample index, both legs.
 * The model was trained on motion-capture angles whose standing value is not 0° (marker-based definition: standing knee
 * about 5–16°, hip about 17–25° in the 9 lab subjects), so the app shows model − the model's own standing median.
 * Standing = the samples whose model knee flexion (mean of both legs) is at or below its 15th percentile within the clip,
 * and only if that percentile is ≤ 30° (otherwise the clip probably has no standing part and no value is given).
 * Offline (9 people, squat, 10 Hz) this rule matched or beat using the mocap standing frames in side, oblique and front
 * views, while the 2D-knee rule of the pelvic card failed in the front view (knee 18.6° vs 7.9°), because 2D under-reads
 * knee bending there.
 */
import type { Sample } from '../domain/analysis';
import { predictAngles, type AngleOutputs, type AngleStudentModel } from '../biomechanics/angleStudent';

export type FlexKey = 'knee_L' | 'knee_R' | 'hip_L' | 'hip_R';
const KEYS: readonly FlexKey[] = ['knee_L', 'knee_R', 'hip_L', 'hip_R'];
export type ModelFlexion = Map<number, Record<FlexKey, number>>;
export const MODEL_STANDING_PERCENTILE = 15;
export const MODEL_STANDING_MAX_KNEE_DEG = 30;

/** Human-reviewed wrong/uncertain targets and rejected tracking never yield a value (AGENTS.md), as in pelvicTilt. */
const usable = (s: Sample) => s.tracking.accepted && (!s.review || s.review.label === 'correct-target');
const median = (v: number[]) => { const a = [...v].sort((x, y) => x - y); const n = a.length; return n % 2 ? a[(n - 1) / 2]! : (a[n / 2 - 1]! + a[n / 2]!) / 2; };

/** A clip or standing hold whose standing knee reads more than this has no usable standing part. */
export function standingBase(standing: readonly AngleOutputs[]): Record<FlexKey, number> | null {
  if (standing.length < 3 || median(standing.map(a => (a.knee_L + a.knee_R) / 2)) > MODEL_STANDING_MAX_KNEE_DEG) return null;
  return Object.fromEntries(KEYS.map(k => [k, median(standing.map(a => a[k]))])) as Record<FlexKey, number>;
}
export const fromStanding = (a: AngleOutputs, base: Record<FlexKey, number>) => Object.fromEntries(KEYS.map(k => [k, a[k] - base[k]])) as Record<FlexKey, number>;

export function sessionModelFlexion(model: AngleStudentModel, samples: readonly Sample[], width: number, height: number): ModelFlexion {
  const rows = samples.filter(usable).map(s => ({ s, a: predictAngles(model, s.landmarks, width, height) }))
    .filter((r): r is { s: Sample; a: AngleOutputs } => r.a !== null);
  const out: ModelFlexion = new Map();
  if (rows.length < 3) return out;
  const knee = rows.map(r => (r.a.knee_L + r.a.knee_R) / 2);
  const sorted = [...knee].sort((x, y) => x - y);
  const cut = sorted[Math.floor((sorted.length - 1) * MODEL_STANDING_PERCENTILE / 100)]!;
  if (cut > MODEL_STANDING_MAX_KNEE_DEG) return out;
  const base = standingBase(rows.filter((_, i) => knee[i]! <= cut).map(r => r.a));
  if (base) for (const r of rows) out.set(r.s.sampleIndex, fromStanding(r.a, base));
  return out;
}
