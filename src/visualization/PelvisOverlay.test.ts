import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Landmark } from '../domain/analysis';
import { parsePelvisStudent, predictStudentPoints } from '../biomechanics/pelvisStudent';
import { makeSample } from '../test/fixtures';
import { wholeVideoView } from '../motion/frontalTimeline';
import { createPelvisViewHold, facingOnPicture, levelWithHips, pelvisPointsForFrame, pelvisViewForClip } from './PelvisOverlay';

type Vector = { what: string; W: number; H: number; landmarks: Landmark[] };
const model = parsePelvisStudent(JSON.parse(readFileSync(resolve(__dirname, '../../public/student/pelvis-student-v5-full.json'), 'utf8')));
const vectors = JSON.parse(readFileSync(resolve(__dirname, '../test/fixtures/pelvisStudent.v5-full.synthetic.json'), 'utf8')) as Vector[];
const front = vectors.find(v => v.what.includes('Cam2 deep'))!;

describe('pelvis drawing by camera position (ADR-140)', () => {
  it('ASIS and PSIS names keep their sides when the two marks pass each other; mirrored, they swap with the picture (ADR-178)', () => {
    const facing = (toe: number) => Array.from({ length: 33 }, (_, i) => ({ x: i === 31 || i === 32 ? toe : .5, y: .5, visibility: 1 }));
    expect(facingOnPicture(facing(.6), 510, 490, 1000, false)).toBe(1); expect(facingOnPicture(facing(.6), 490, 510, 1000, false)).toBe(1);
    expect(facingOnPicture(facing(.6), 490, 510, 1000, true)).toBe(-1); expect(facingOnPicture(facing(.5), 490, 510, 1000, false)).toBe(-1);
  });
  it('a frontal clip gets both ASIS and no PSIS or C7', () => {
    const s = makeSample({ landmarks: front.landmarks });
    const d = pelvisPointsForFrame(s, undefined, model, front.W, front.H, 'frontal')!;
    const p = predictStudentPoints(model, front.landmarks, front.W, front.H)!;
    expect(d.kind).toBe('frontal');
    if (d.kind !== 'frontal') return;
    expect(d.asisLeft).toEqual(levelWithHips(s, p.ASIS_L, p.ASIS_R, front.W, front.H)!.left);
    expect(d.asisRight).toEqual(levelWithHips(s, p.ASIS_L, p.ASIS_R, front.W, front.H)!.right);
    expect(d.c7).toBeNull();
    expect('psis' in d).toBe(false);
  });
  it('front ASIS keep the model height and spacing, follow the hip-joint line tilt (ADR-149) and centre on the hip midpoint (ADR-150)', () => {
    const s = makeSample({ landmarks: front.landmarks });
    const p = predictStudentPoints(model, front.landmarks, front.W, front.H)!;
    const { left, right } = levelWithHips(s, p.ASIS_L, p.ASIS_R, front.W, front.H)!;
    const mid = (a: { x: number; y: number }, b: { x: number; y: number }) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    const hm = { x: (front.landmarks[23]!.x + front.landmarks[24]!.x) * front.W / 2, y: (front.landmarks[23]!.y + front.landmarks[24]!.y) * front.H / 2 };
    expect(Math.hypot(left.x - right.x, left.y - right.y)).toBeCloseTo(Math.hypot(p.ASIS_L.x - p.ASIS_R.x, p.ASIS_L.y - p.ASIS_R.y), 6);
    const lh = { x: front.landmarks[23]!.x * front.W, y: front.landmarks[23]!.y * front.H }, rh = { x: front.landmarks[24]!.x * front.W, y: front.landmarks[24]!.y * front.H };
    const cross = (left.x - right.x) * (lh.y - rh.y) - (left.y - right.y) * (lh.x - rh.x);
    expect(Math.abs(cross)).toBeLessThan(1e-6); // parallel to the hip line
    expect(Math.sign(left.x - right.x)).toBe(Math.sign(lh.x - rh.x)); // left ASIS on the left hip's side
    // ADR-150: centre sits on the hip-joint midpoint left–right (the line from hip midpoint to ASIS midpoint is
    // perpendicular to the hip line) and keeps the model's distance from the hip line
    const c = mid(left, right), m = mid(p.ASIS_L, p.ASIS_R);
    expect(Math.abs((c.x - hm.x) * (lh.x - rh.x) + (c.y - hm.y) * (lh.y - rh.y))).toBeLessThan(1e-6);
    const off = (q: { x: number; y: number }) => ((q.x - hm.x) * (lh.y - rh.y) - (q.y - hm.y) * (lh.x - rh.x)) / Math.hypot(lh.x - rh.x, lh.y - rh.y);
    expect(off(c)).toBeCloseTo(off(m), 6);
  });
  it('front ASIS follow clearly tilted hips, keep left on hip 23 even if the model swaps sides, and hide without both hips (ADR-149/150)', () => {
    const W = 1000, H = 1000, base = front.landmarks.map(p => ({ ...p }));
    const a = 10 * Math.PI / 180, r = 0.1; // hips 20% of width apart, tilted 10°
    base[23] = { ...base[23]!, x: 0.5 + r * Math.cos(a), y: 0.6 + r * Math.sin(a), visibility: 0.99 };
    base[24] = { ...base[24]!, x: 0.5 - r * Math.cos(a), y: 0.6 - r * Math.sin(a), visibility: 0.99 };
    const s = makeSample({ landmarks: base });
    const L = { x: 420, y: 520 }, R = { x: 600, y: 470 }; // model points given swapped (L on hip 24 side) and off-centre
    const { left, right } = levelWithHips(s, L, R, W, H)!;
    expect((left.y - right.y) / (left.x - right.x)).toBeCloseTo(Math.tan(a), 6);
    expect(left.x).toBeGreaterThan(right.x); // hip 23 is on the right of the image here
    const c = { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 };
    expect((c.x - 500) * Math.cos(a) + (c.y - 600) * Math.sin(a)).toBeCloseTo(0, 6);
    expect(Math.hypot(left.x - right.x, left.y - right.y)).toBeCloseTo(Math.hypot(L.x - R.x, L.y - R.y), 6);
    const hidden = base.map(p => ({ ...p })); hidden[24] = { ...hidden[24]!, visibility: 0.01 };
    expect(levelWithHips(makeSample({ landmarks: hidden }), L, R, W, H)).toBeNull();
  });
  it('a side clip keeps the near-side ASIS, PSIS and C7', () => {
    const s = makeSample({ landmarks: front.landmarks });
    const d = pelvisPointsForFrame(s, undefined, model, front.W, front.H, 'side')!;
    expect(d.kind).toBe('side');
    expect(d.c7).not.toBeNull();
  });
  it('C7 is left out while the near arm is raised overhead and kept with the arm straight forward (ADR-155)', () => {
    const withArm = (dx: number, dy: number) => [11, 12].reduce((l, i) => { l[i + 2] = { ...l[i + 2]!, x: l[i]!.x + dx / front.W, y: l[i]!.y + dy / front.H, visibility: .9 }; return l; }, front.landmarks.map(p => ({ ...p })));
    const draw = (dx: number, dy: number) => pelvisPointsForFrame(makeSample({ landmarks: withArm(dx, dy) }), undefined, model, front.W, front.H, 'side')!;
    expect(draw(0, -100).c7).toBeNull();
    expect(draw(0, -100).kind).toBe('side'); // ASIS and PSIS stay
    expect(draw(0, 100).c7).not.toBeNull();
  });
  it('a frontal clip draws nothing while the point model is not loaded (no enhancer fallback from the front)', () => {
    const s = makeSample({ landmarks: front.landmarks });
    expect(pelvisPointsForFrame(s, undefined, undefined, front.W, front.H, 'frontal')).toBeNull();
  });

  const withDepth = (nose: number, ears: number) => { const l = front.landmarks.map(p => ({ ...p })); l[0] = { ...l[0]!, world: [0, 0, nose] }; l[7] = { ...l[7]!, world: [0, 0, ears] }; l[8] = { ...l[8]!, world: [0, 0, ears] }; return l; };
  it('an oblique clip filmed from the front is drawn like a frontal one, from behind like a side one', () => {
    const facing = [0, 1, 2].map(i => makeSample({ sampleIndex: i, landmarks: withDepth(-0.3, -0.2) }));
    const away = [0, 1, 2].map(i => makeSample({ sampleIndex: i, landmarks: withDepth(-0.1, -0.2) }));
    expect(pelvisViewForClip(facing, 'oblique')).toBe('frontal');
    expect(pelvisViewForClip(away, 'oblique')).toBe('oblique');
  });
  it('frontal and side clips keep their view; unknown stays unknown', () => {
    const s = [makeSample({ landmarks: withDepth(-0.3, -0.2) })];
    expect(pelvisViewForClip(s, 'side')).toBe('side');
    expect(pelvisViewForClip(s, 'frontal')).toBe('frontal');
    expect(pelvisViewForClip(s, null)).toBeNull();
  });
  it('uses each frame when a recorded clip has no majority view, including explicit null from review', () => {
    const standing = ['Cam0', 'Cam1', 'Cam2'].map(cam => vectors.find(v => v.what.includes(cam + ' standing'))!);
    const samples = standing.map((v, sampleIndex) => makeSample({ sampleIndex, landmarks: v.landmarks }));
    const { W, H } = standing[0]!;
    const view = pelvisViewForClip(samples, wholeVideoView(samples, W, H));
    expect(view).toBeNull();
    const drawings = samples.map(s => pelvisPointsForFrame(s, undefined, model, W, H, view));
    expect(drawings.map(p => p?.kind)).toEqual(['side', 'frontal', 'frontal']);
    expect(drawings.map(p => !!p?.c7)).toEqual([true, false, false]);
    expect(drawings).toEqual(samples.map(s => pelvisPointsForFrame(s, undefined, model, W, H)));
  });
  it('live frames switch between the two drawings only after the new view holds for 600 ms (ADR-142)', () => {
    const side = vectors.find(v => v.what.includes('Cam0 standing'))!;
    const hold = createPelvisViewHold();
    const at = (t: number, v: Vector) => hold(makeSample({ sourceTimeMs: t, landmarks: v.landmarks }), v.W, v.H);
    expect(at(0, front)).toBe('frontal');
    expect(at(100, side)).toBe('frontal'); // one side-looking frame does not flip it
    expect(at(200, front)).toBe('frontal');
    expect(at(300, side)).toBe('frontal');
    expect(at(800, side)).toBe('frontal');
    expect(at(900, side)).toBe('side'); // held 600 ms
    expect(at(1000, front)).toBe('side'); // a switch is pending …
    expect(at(0, front)).toBe('frontal'); // … and a new segment restarts the clock: start from this frame
  });
});
