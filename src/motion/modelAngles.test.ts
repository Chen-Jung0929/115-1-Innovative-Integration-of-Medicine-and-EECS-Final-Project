import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Landmark, Sample } from '../domain/analysis';
import { parseAngleStudent, predictAngles } from '../biomechanics/angleStudent';
import { sessionModelFlexion } from './modelAngles';
import { nearSide } from '../biomechanics/lateral';
import { makeSample } from '../test/fixtures';

const model = parseAngleStudent(JSON.parse(readFileSync(resolve('public/student/angles-student-v1.json'), 'utf8')));
const vectors = JSON.parse(readFileSync(resolve('src/test/fixtures/angleStudent.synthetic.json'), 'utf8')) as { what: string; W: number; H: number; landmarks: Landmark[] }[];
const st = vectors.find(v => v.what.includes('Cam0 standing'))!, dp = vectors.find(v => v.what.includes('Cam0 deep'))!;
const sample = (i: number, deep: boolean): Sample => makeSample({ sampleIndex: i, landmarks: (deep ? dp : st).landmarks,
  left: { valid: true, rawAngleDeg: deep ? 90 : 176, invalidReasons: [] }, right: { valid: true, rawAngleDeg: deep ? 90 : 176, invalidReasons: [] } });

describe('model knee/hip as change from standing (ADR-110)', () => {
  const samples = Array.from({ length: 10 }, (_, i) => sample(i, i >= 4 && i <= 6));
  it('standing frames read 0°, deep frames read the model difference, near leg only', () => {
    const m = sessionModelFlexion(model, samples, st.W, st.H, () => true);
    const a = predictAngles(model, st.landmarks, st.W, st.H)!, b = predictAngles(model, dp.landmarks, dp.W, dp.H)!;
    const near = nearSide(st.landmarks) === 'left' ? 'L' : 'R', far = near === 'L' ? 'R' : 'L';
    expect(m.get(0)![`knee_${near}`]).toBeCloseTo(0, 6);
    expect(m.get(5)![`knee_${near}`]).toBeCloseTo(b[`knee_${near}`] - a[`knee_${near}`], 6);
    expect(m.get(5)![`hip_${near}`]).toBeCloseTo(b[`hip_${near}`] - a[`hip_${near}`], 6);
    expect(m.get(5)![`knee_${far}`]).toBeUndefined(); // far leg not validated
  });
  it('only side samples, and never rejected tracking or reviewed-wrong targets', () => {
    const s2 = samples.map((s, i) => i === 1 ? { ...s, tracking: { ...s.tracking, accepted: false } } : s);
    const m = sessionModelFlexion(model, s2, st.W, st.H, s => s.sampleIndex !== 2);
    expect(m.has(1)).toBe(false); expect(m.has(2)).toBe(false); expect(m.has(3)).toBe(true);
  });
  it('no value without a standing frame', () => {
    const m = sessionModelFlexion(model, samples.map((_, i) => sample(i, true)), st.W, st.H, () => true);
    expect(m.size).toBe(0);
  });
});
