import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Landmark, Sample } from '../domain/analysis';
import { parseAngleStudent, predictAngles } from '../biomechanics/angleStudent';
import { sessionModelFlexion } from './modelAngles';
import { makeSample } from '../test/fixtures';

const model = parseAngleStudent(JSON.parse(readFileSync(resolve('public/student/angles-student-v1.json'), 'utf8')));
const vectors = JSON.parse(readFileSync(resolve('src/test/fixtures/angleStudent.synthetic.json'), 'utf8')) as { what: string; W: number; H: number; landmarks: Landmark[] }[];
const st = vectors.find(v => v.what.includes('Cam0 standing'))!, dp = vectors.find(v => v.what.includes('Cam0 deep'))!;
const sample = (i: number, deep: boolean): Sample => makeSample({ sampleIndex: i, landmarks: (deep ? dp : st).landmarks });

describe('model knee/hip as change from standing (ADR-110/112)', () => {
  const samples = Array.from({ length: 20 }, (_, i) => sample(i, i >= 6 && i <= 15));
  it('standing frames read 0°, deep frames read the model difference, both legs', () => {
    const m = sessionModelFlexion(model, samples, st.W, st.H);
    const a = predictAngles(model, st.landmarks, st.W, st.H)!, b = predictAngles(model, dp.landmarks, dp.W, dp.H)!;
    for (const k of ['knee_L', 'knee_R', 'hip_L', 'hip_R'] as const) {
      expect(m.get(0)![k]).toBeCloseTo(0, 6);
      expect(m.get(10)![k]).toBeCloseTo(b[k] - a[k], 6);
    }
  });
  it('never uses rejected tracking or reviewed-wrong targets', () => {
    const s2 = samples.map((s, i) => i === 1 ? { ...s, tracking: { ...s.tracking, accepted: false } } : i === 2 ? { ...s, review: { label: 'wrong-target' } as NonNullable<Sample['review']> } : s);
    const m = sessionModelFlexion(model, s2, st.W, st.H);
    expect(m.has(1)).toBe(false); expect(m.has(2)).toBe(false); expect(m.has(3)).toBe(true);
  });
  it('no value when the clip has no standing part (lowest 15% still bent > 30°)', () => {
    const m = sessionModelFlexion(model, samples.map((_, i) => sample(i, true)), st.W, st.H);
    expect(m.size).toBe(0);
  });
});
