/**
 * ADR-110: knee/hip flexion from the angle model as CHANGE FROM STANDING, per sample index, side-view samples only.
 * The model was trained on motion-capture angles whose standing value is not 0° (marker-based definition: standing knee
 * about 5–16°, hip about 17–25° in the 9 lab subjects), and its validated advantage is in the change from standing
 * (knee 3.9° vs 4.5°, hip 4.8° vs 6.3° mean error), so the app shows model − the model's own standing median.
 * Standing = the same rule as the pelvic-tilt card and the offline standing calibration (near knee proxy ≤ 20°, else ≤ 35°);
 * the offline validation used the lowest 15% of mocap knee flexion instead. Only the near (camera-side) leg gets a value:
 * the far leg was not validated.
 */
import type { Sample } from '../domain/analysis';
import { predictAngles, type AngleStudentModel } from '../biomechanics/angleStudent';
import { nearSide } from '../biomechanics/lateral';
import { nearKneeFlexion, standingBaseline } from './pelvicTilt';

export type FlexKey = 'knee_L' | 'knee_R' | 'hip_L' | 'hip_R';
const KEYS: readonly FlexKey[] = ['knee_L', 'knee_R', 'hip_L', 'hip_R'];
export type ModelFlexion = Map<number, Partial<Record<FlexKey, number>>>;

/** Human-reviewed wrong/uncertain targets and rejected tracking never yield a value (AGENTS.md), as in pelvicTilt. */
const usable = (s: Sample) => s.tracking.accepted && (!s.review || s.review.label === 'correct-target');

export function sessionModelFlexion(model: AngleStudentModel, samples: readonly Sample[], width: number, height: number, isSide: (s: Sample) => boolean): ModelFlexion {
  const rows = samples.filter(s => isSide(s) && usable(s)).map(s => ({ s, a: predictAngles(model, s.landmarks, width, height), knee: nearKneeFlexion(s) }))
    .filter((r): r is typeof r & { a: NonNullable<typeof r.a> } => r.a !== null);
  const out: ModelFlexion = new Map();
  for (const k of KEYS) {
    const base = standingBaseline(rows.map(r => ({ tilt: r.a[k], knee: r.knee })));
    if (base === null) continue;
    for (const r of rows) {
      if (k.endsWith(nearSide(r.s.landmarks) === 'left' ? '_R' : '_L')) continue;
      const e = out.get(r.s.sampleIndex) ?? {};
      e[k] = r.a[k] - base;
      out.set(r.s.sampleIndex, e);
    }
  }
  return out;
}
