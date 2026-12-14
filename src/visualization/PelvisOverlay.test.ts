import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Landmark } from '../domain/analysis';
import { parsePelvisStudent, predictStudentPoints } from '../biomechanics/pelvisStudent';
import { makeSample } from '../test/fixtures';
import { wholeVideoView } from '../motion/frontalTimeline';
import { createPelvisViewHold, pelvisPointsForFrame, pelvisViewForClip } from './PelvisOverlay';

type Vector = { what: string; W: number; H: number; landmarks: Landmark[] };
const model = parsePelvisStudent(JSON.parse(readFileSync(resolve(__dirname, '../../public/student/pelvis-student-v5-full.json'), 'utf8')));
const vectors = JSON.parse(readFileSync(resolve(__dirname, '../test/fixtures/pelvisStudent.v5-full.synthetic.json'), 'utf8')) as Vector[];
const front = vectors.find(v => v.what.includes('Cam2 deep'))!;

describe('pelvis drawing by camera position (ADR-140)', () => {
  it('a frontal clip gets both ASIS and no PSIS or C7', () => {
    const s = makeSample({ landmarks: front.landmarks });
    const d = pelvisPointsForFrame(s, undefined, model, front.W, front.H, 'frontal')!;
    const p = predictStudentPoints(model, front.landmarks, front.W, front.H)!;
    expect(d.kind).toBe('frontal');
    if (d.kind !== 'frontal') return;
    expect(d.asisLeft).toEqual(p.ASIS_L);
    expect(d.asisRight).toEqual(p.ASIS_R);
    expect(d.c7).toBeNull();
    expect('psis' in d).toBe(false);
  });
  it('a side clip keeps the near-side ASIS, PSIS and C7', () => {
    const s = makeSample({ landmarks: front.landmarks });
    const d = pelvisPointsForFrame(s, undefined, model, front.W, front.H, 'side')!;
    expect(d.kind).toBe('side');
    expect(d.c7).not.toBeNull();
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
