import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Landmark } from '../domain/analysis';
import { ANGLE_INPUT_LIMIT_SD, ANGLE_OUTPUTS, parseAngleStudent, predictAngles } from './angleStudent';

/** Synthetic average poses (mean over many frames of 9 people, no individual's landmarks) with the Python forward pass. */
const CASES = [
  ['Heavy (v1)', 'angles-student-v1.json', 'angleStudent.synthetic.json'],
  ['Full (v3, ADR-182)', 'angles-student-v3-full.json', 'angleStudentFull.synthetic.json'],
] as const;

describe.each(CASES)('knee/hip angle model port, %s (ADR-112)', (_name, modelFile, fixture) => {
  const file = resolve(__dirname, '../../public/student/' + modelFile);
  const model = parseAngleStudent(JSON.parse(readFileSync(file, 'utf8')));
  const vectors = JSON.parse(readFileSync(resolve(__dirname, '../test/fixtures/' + fixture), 'utf8')) as
    { what: string; W: number; H: number; landmarks: Landmark[]; angles: number[] }[];
  it.each(vectors.map(v => [v.what, v] as const))('matches the Python forward pass: %s', (_, v) => {
    const got = predictAngles(model, v.landmarks, v.W, v.H)!;
    expect(got).not.toBeNull();
    ANGLE_OUTPUTS.forEach((n, k) => expect(Math.abs(got[n] - v.angles[k]!)).toBeLessThan(0.01));
  });
  it('deep squat gives much more knee and hip flexion than standing (side view)', () => {
    const st = vectors.find(x => x.what.includes('Cam0 standing'))!, dp = vectors.find(x => x.what.includes('Cam0 deep'))!;
    const a = predictAngles(model, st.landmarks, st.W, st.H)!, b = predictAngles(model, dp.landmarks, dp.W, dp.H)!;
    expect(a.knee_L).toBeLessThan(25); expect(b.knee_L).toBeGreaterThan(60);
    expect(b.hip_R - a.hip_R).toBeGreaterThan(40);
  });
  it('returns null when z or world landmarks are missing, e.g. older sessions', () => {
    const v = vectors[0]!;
    expect(predictAngles(model, v.landmarks.map(({ world: _w, ...l }) => l), v.W, v.H)).toBeNull();
    expect(predictAngles(model, v.landmarks.slice(0, 20), v.W, v.H)).toBeNull();
  });
  it('rejects a truncated or wrong model file', () => {
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    expect(() => parseAngleStudent({ ...raw, outputs: ['knee_L'] })).toThrow();
    expect(() => parseAngleStudent({ ...raw, mlp: { ...raw.mlp, layers: raw.mlp.layers.slice(1) } })).toThrow();
  });
});

describe('a picture unlike the lab with the Heavy file (ADR-186)', () => {
  const model = parseAngleStudent(JSON.parse(readFileSync(resolve(__dirname, '../../public/student/angles-student-v1.json'), 'utf8')));
  const vectors = JSON.parse(readFileSync(resolve(__dirname, '../test/fixtures/angleStudent.synthetic.json'), 'utf8')) as { what: string; W: number; H: number; landmarks: Landmark[] }[];
  /** Elbows and wrists straight above each shoulder, in the picture and in the world points; the shoulders read 0.997 visible, as on a phone clip (0.99996 in the lab). */
  const armsUp = (landmarks: readonly Landmark[]) => {
    const p = landmarks.map(l => ({ ...l })), torso = Math.abs(p[11]!.y - p[23]!.y), world = Math.abs(p[11]!.world![1]! - p[23]!.world![1]!);
    for (const [shoulder, elbow, wrist] of [[11, 13, 15], [12, 14, 16]] as const) for (const [joint, share] of [[elbow, 0.55], [wrist, 1.05]] as const) {
      const s = landmarks[shoulder]!, w = s.world!;
      p[joint] = { ...p[joint]!, x: s.x, y: s.y - torso * share, world: [w[0]!, w[1]! - world * share, w[2]!] };
    }
    for (const i of [11, 12]) p[i] = { ...p[i]!, visibility: 0.997 };
    return p;
  };
  const bend = (m: typeof model, view: string, lift: (l: readonly Landmark[]) => readonly Landmark[]) => {
    const [st, dp] = ['standing', 'deep'].map(k => vectors.find(v => v.what.includes(`${view} ${k}`))!);
    return predictAngles(m, lift(dp!.landmarks), dp!.W, dp!.H)!.knee_L - predictAngles(m, lift(st!.landmarks), st!.W, st!.H)!.knee_L;
  };
  it('the same squat with the arms up keeps about the same knee bend; without the limit it does not', () => {
    const down = bend(model, 'Cam0', l => l), up = bend(model, 'Cam0', armsUp), unlimited = bend({ ...model, id: 'no-limit' }, 'Cam0', armsUp);
    expect(Math.abs(up - down)).toBeLessThan(15);
    expect(Math.abs(unlimited - down)).toBeGreaterThan(Math.abs(up - down) + 10);
  });
  it('only the Heavy file is limited', () => expect(Object.keys(ANGLE_INPUT_LIMIT_SD)).toEqual(['angles-student-v1']));
});
