import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Landmark, Sample } from '../domain/analysis';
import { parsePelvisStudent, predictStudentPoints } from '../biomechanics/pelvisStudent';
import { nearSide } from '../biomechanics/lateral';
import { pointsTilt, sessionPointsTilt } from './pelvicTiltPoints';
import { makeSample } from '../test/fixtures';

const model = parsePelvisStudent(JSON.parse(readFileSync(resolve('public/student/pelvis-student-v4.json'), 'utf8')));
const vectors = JSON.parse(readFileSync(resolve('src/test/fixtures/pelvisStudent.synthetic.json'), 'utf8')) as { what: string; W: number; H: number; landmarks: Landmark[] }[];
const pose = (what: string) => vectors.find(v => v.what === `synthetic mean pose, ${what}`)!;
const stand = pose('squats1 Cam0 standing'), deep = pose('squats1 Cam0 deep');
/** The same video flipped left–right: x mirrored and MediaPipe's left/right landmarks swapped (as Pose would label them). */
const SWAP = [0, 4, 5, 6, 1, 2, 3, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15, 18, 17, 20, 19, 22, 21, 24, 23, 26, 25, 28, 27, 30, 29, 32, 31];
const mirror = (lm: Landmark[]): Landmark[] => SWAP.map(j => { const p = lm[j]!; return { ...p, x: 1 - p.x, ...(p.world ? { world: [-p.world[0], p.world[1], p.world[2]] as [number, number, number] } : {}) }; });

describe('pelvic tilt change from the drawn points (ADR-108)', () => {
  it('is the angle of the same near-side PSIS→ASIS segment the overlay draws', () => {
    const p = predictStudentPoints(model, deep.landmarks, deep.W, deep.H)!;
    const near = nearSide(deep.landmarks);
    const A = near === 'left' ? p.ASIS_L : p.ASIS_R, P = near === 'left' ? p.PSIS_L : p.PSIS_R;
    const t = pointsTilt(model, { landmarks: deep.landmarks }, deep.W, deep.H)!;
    const seg = Math.atan2(A.y - P.y, Math.abs(A.x - P.x)) * 180 / Math.PI;
    expect(Math.abs(t - seg)).toBeLessThan(1e-9); // ASIS is in front here, so forward = +dx
  });
  it('grows in the deep squat and does not depend on which way the person faces', () => {
    const s = pointsTilt(model, { landmarks: stand.landmarks }, stand.W, stand.H)!;
    const d = pointsTilt(model, { landmarks: deep.landmarks }, deep.W, deep.H)!;
    expect(d - s).toBeGreaterThan(10);
    const sm = pointsTilt(model, { landmarks: mirror(stand.landmarks) }, stand.W, stand.H)!;
    const dm = pointsTilt(model, { landmarks: mirror(deep.landmarks) }, deep.W, deep.H)!;
    expect(Math.abs((dm - sm) - (d - s))).toBeLessThan(5);
  });
  it('subtracts the standing median and keeps the enhancer reasons', () => {
    const mk = (i: number, lm: Landmark[], kneeDeg: number, extra: Partial<Sample> = {}): Sample => makeSample({ sampleIndex: i, landmarks: lm, left: { valid: true, rawAngleDeg: kneeDeg, invalidReasons: [] }, right: { valid: true, rawAngleDeg: kneeDeg, invalidReasons: [] }, ...extra });
    const samples = [0, 1, 2].map(i => mk(i, stand.landmarks, 178)).concat([3, 4].map(i => mk(i, deep.landmarks, 90)));
    samples.push({ ...mk(5, deep.landmarks, 90), tracking: { ...samples[0]!.tracking, accepted: false } });
    const m = sessionPointsTilt(samples, model, stand.W, stand.H, () => true);
    const s = pointsTilt(model, { landmarks: stand.landmarks }, stand.W, stand.H)!, d = pointsTilt(model, { landmarks: deep.landmarks }, deep.W, deep.H)!;
    expect(m.get(0)!.changeDeg).toBeCloseTo(0, 9);
    expect(m.get(3)!.changeDeg).toBeCloseTo(d - s, 9);
    expect(m.get(5)).toEqual({ changeDeg: null, reason: 'not-tracked' });
    expect(sessionPointsTilt(samples, model, stand.W, stand.H, () => false).get(3)).toEqual({ changeDeg: null, reason: 'not-side' });
    expect(sessionPointsTilt(samples.slice(3), model, stand.W, stand.H, () => true).get(3)!.reason).toBe('baseline-pending');
  });
});
