import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Landmark } from '../domain/analysis';
import { parsePelvisStudent, predictStudentPoints, STUDENT_OUTPUTS } from './pelvisStudent';

const model = parsePelvisStudent(JSON.parse(readFileSync(resolve(__dirname, '../../public/student/pelvis-student-v4.json'), 'utf8')));
/** Synthetic average poses (mean over many frames of 4 people, no individual's landmarks) with the Python forward pass. */
const vectors = JSON.parse(readFileSync(resolve(__dirname, '../test/fixtures/pelvisStudent.synthetic.json'), 'utf8')) as
  { what: string; W: number; H: number; landmarks: Landmark[]; points: [number, number][] }[];

describe('pelvis/C7 point model port (ADR-107)', () => {
  it.each(vectors.map(v => [v.what, v] as const))('matches the Python forward pass: %s', (_, v) => {
    const got = predictStudentPoints(model, v.landmarks, v.W, v.H)!;
    expect(got).not.toBeNull();
    STUDENT_OUTPUTS.forEach((n, k) => {
      expect(Math.abs(got[n].x - v.points[k]![0])).toBeLessThan(0.01); // pixels
      expect(Math.abs(got[n].y - v.points[k]![1])).toBeLessThan(0.01);
    });
  });
  it('C7 lies above all four pelvis points in the standing front-view pose', () => {
    const v = vectors.find(x => x.what.includes('Cam2 standing'))!;
    const p = predictStudentPoints(model, v.landmarks, v.W, v.H)!;
    expect(p.C7.y).toBeLessThan(Math.min(p.PSIS_L.y, p.PSIS_R.y, p.ASIS_L.y, p.ASIS_R.y));
  });
  it('returns null (draw nothing from it) when z or world landmarks are missing, e.g. older sessions', () => {
    const v = vectors[0]!;
    expect(predictStudentPoints(model, v.landmarks.map(({ world: _w, ...l }) => l), v.W, v.H)).toBeNull();
    expect(predictStudentPoints(model, v.landmarks.map(({ z: _z, ...l }) => l), v.W, v.H)).toBeNull();
    expect(predictStudentPoints(model, v.landmarks.slice(0, 20), v.W, v.H)).toBeNull();
  });
  it('rejects a truncated or wrong model file', () => {
    const raw = JSON.parse(readFileSync(resolve(__dirname, '../../public/student/pelvis-student-v4.json'), 'utf8'));
    expect(() => parsePelvisStudent({ ...raw, outputs: ['C7'] })).toThrow();
    expect(() => parsePelvisStudent({ ...raw, mlp: { ...raw.mlp, layers: raw.mlp.layers.slice(1) } })).toThrow();
  });
});
