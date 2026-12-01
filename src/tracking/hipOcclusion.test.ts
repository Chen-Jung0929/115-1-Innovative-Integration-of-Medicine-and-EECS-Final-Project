import { describe, expect, it } from 'vitest';
import type { Landmark } from '../domain/analysis';
import { createHipOcclusionGuard, HIP_OCCLUSION_POLICY } from './hipOcclusion';
import { kneeAngle } from '../biomechanics/knee';
import { measureFrontal } from '../biomechanics/frontal';
import { kneeToeOffset } from '../biomechanics/posture';

const W = 1000, H = 1000;
type Pts = Record<number, [number, number]>;
/** Front view, person facing the camera: their left is screen right. Pixels; shoulder width 200. */
function pose(over: Pts = {}): Landmark[] {
  const base: Pts = {
    0: [500, 150], 2: [520, 140], 5: [480, 140], 7: [540, 150], 8: [460, 150],
    11: [600, 250], 12: [400, 250], 23: [560, 520], 24: [440, 520],
    25: [560, 750], 26: [440, 750], 27: [560, 960], 28: [440, 960],
    29: [565, 975], 30: [435, 975], 31: [570, 990], 32: [430, 990],
  };
  const pts = { ...base, ...over };
  return Array.from({ length: 33 }, (_, i) => {
    const p = pts[i] ?? [500, 500];
    return { x: p[0] / W, y: p[1] / H, visibility: 0.99, presence: 0.99 };
  });
}
function calibrated() {
  const g = createHipOcclusionGuard(W, H);
  for (let i = 0; i < HIP_OCCLUSION_POLICY.minReferenceFrames; i++) expect(g.observe(pose()).hips).toEqual({ left: 'observed', right: 'observed' });
  return g;
}
// Right knee lifted to hip height in front of the body; the model snaps the right hip up by 40 px (0.2 shoulder widths).
const raisedRight = (hipDy: number): Pts => ({ 26: [445, 560], 28: [450, 760], 24: [445, 520 + hipDy] });

describe('hip-occlusion-guard-v1', () => {
  it('passes through until a standing reference exists', () => {
    const g = createHipOcclusionGuard(W, H);
    const r = g.observe(pose(raisedRight(-40)));
    expect(r.hips.right).toBe('unassessed');
    expect(r.landmarks[24]!.estimated).toBeUndefined();
  });

  it('replaces a hip dragged up behind the raised knee with the standing pelvis shape', () => {
    const g = calibrated();
    const raw = pose(raisedRight(-40));
    const r = g.observe(raw);
    expect(r.hips).toEqual({ left: 'observed', right: 'estimated' });
    const hip = r.landmarks[24]!;
    expect(hip.estimated).toBe('hip-occlusion');
    expect(hip.x * W).toBeCloseTo(440, 0);
    expect(hip.y * H).toBeCloseTo(520, 0);
    // Model output is never edited in place, and the stance hip is untouched.
    expect(raw[24]!.y * H).toBeCloseTo(480, 6);
    expect(r.landmarks[23]).toEqual(raw[23]);
  });

  it('follows the stance hip and the shoulder line (moved and rotated body)', () => {
    const g = calibrated();
    // Whole body shifted 30 px right and 10 px down; right hip dragged up.
    const shifted = pose({ 11: [630, 260], 12: [430, 260], 23: [590, 530], 25: [590, 760], 27: [590, 970], 26: [475, 570], 28: [480, 770], 24: [475, 490] });
    const hip = g.observe(shifted).landmarks[24]!;
    expect(hip.x * W).toBeCloseTo(470, 0);
    expect(hip.y * H).toBeCloseTo(530, 0);
  });

  it('never replaces a raised-side hip that sits LOWER than expected (possible Trendelenburg drop)', () => {
    const g = calibrated();
    expect(g.observe(pose(raisedRight(+40))).hips.right).toBe('observed');
  });

  it('leaves small hip movements alone', () => {
    const g = calibrated();
    expect(g.observe(pose(raisedRight(-8))).hips.right).toBe('observed');
  });

  it('keeps replacing with hysteresis, and stops once the knee is lowered', () => {
    const g = calibrated();
    expect(g.observe(pose(raisedRight(-40))).hips.right).toBe('estimated');
    expect(g.observe(pose(raisedRight(-10))).hips.right).toBe('estimated'); // below the start threshold, above release
    expect(g.observe(pose(raisedRight(-5))).hips.right).toBe('observed');
    expect(g.observe(pose(raisedRight(-40))).hips.right).toBe('estimated');
    expect(g.observe(pose()).hips.right).toBe('observed');
  });

  it('does nothing when both knees come up together (squat or hanging knee raise)', () => {
    const g = calibrated();
    const squat = pose({ 25: [565, 600], 26: [435, 600], 23: [560, 470], 24: [440, 470] });
    expect(g.observe(squat).hips).toEqual({ left: 'observed', right: 'observed' });
  });

  it('passes through a side view (shoulders overlap)', () => {
    const g = calibrated();
    const side = pose({ 11: [510, 250], 12: [490, 250], ...raisedRight(-40) });
    expect(g.observe(side).hips.right).toBe('unassessed');
  });

  it('works for a left-knee raise too', () => {
    const g = calibrated();
    const r = g.observe(pose({ 25: [555, 560], 27: [550, 760], 23: [555, 480] }));
    expect(r.hips).toEqual({ left: 'estimated', right: 'observed' });
    expect(r.landmarks[23]!.x * W).toBeCloseTo(560, 0);
    expect(r.landmarks[23]!.y * H).toBeCloseTo(520, 0);
  });

  it('is anatomical: the same result for a mirrored image or a person facing away', () => {
    const mirror = (pts: Landmark[]) => pts.map(p => ({ ...p, x: 1 - p.x }));
    const g = createHipOcclusionGuard(W, H);
    for (let i = 0; i < 3; i++) g.observe(mirror(pose()));
    const r = g.observe(mirror(pose(raisedRight(-40))));
    expect(r.hips).toEqual({ left: 'observed', right: 'estimated' });
    expect(r.landmarks[24]!.x * W).toBeCloseTo(560, 0);
    expect(r.landmarks[24]!.y * H).toBeCloseTo(520, 0);
  });

  it('does not learn the pelvis shape from a frame whose hip already jumped', () => {
    const g = calibrated();
    // Knees still low (passes the standing test) but the right hip is 30 px high: must not enter the reference.
    for (let i = 0; i < 5; i++) g.observe(pose({ 24: [440, 490] }));
    expect(g.observe(pose(raisedRight(-40))).landmarks[24]!.y * H).toBeCloseTo(520, 0);
  });

  it('re-learns the pelvis shape after a second of consistent standing in a new shape', () => {
    const g = calibrated();
    const tilted = { 24: [440, 490] as [number, number] };
    for (let i = 0; i < 9; i++) g.observe(pose(tilted));
    // 9 disagreeing frames: still the old shape.
    expect(g.observe(pose({ ...raisedRight(-60), 24: [445, 460] })).landmarks[24]!.y * H).toBeCloseTo(520, 0);
    g.release();
    for (let i = 0; i < 10; i++) g.observe(pose(tilted)); // 10th: start again from the new stance
    for (let i = 0; i < 3; i++) g.observe(pose(tilted));
    expect(g.observe(pose({ ...raisedRight(-60), 24: [445, 460] })).landmarks[24]!.y * H).toBeCloseTo(490, 0);
  });

  it('release() stops replacing but keeps the pelvis shape; reset() forgets it', () => {
    const g = calibrated();
    expect(g.observe(pose(raisedRight(-10))).hips.right).toBe('observed');
    expect(g.observe(pose(raisedRight(-40))).hips.right).toBe('estimated');
    g.release();
    expect(g.observe(pose(raisedRight(-10))).hips.right).toBe('observed'); // hysteresis cleared
    expect(g.observe(pose(raisedRight(-40))).hips.right).toBe('estimated'); // shape kept
    g.reset();
    expect(g.observe(pose(raisedRight(-40))).hips.right).toBe('unassessed');
  });

  it('turns hip-dependent measurements into estimated-landmark instead of numbers', () => {
    const g = calibrated();
    const lm = g.observe(pose(raisedRight(-40))).landmarks;
    expect(kneeAngle(lm, 'right', W, H)).toMatchObject({ valid: false, invalidReasons: ['estimated-landmark'] });
    expect(kneeAngle(lm, 'left', W, H).valid).toBe(true);
    const f = measureFrontal(lm, W, H, 500);
    for (const k of ['pelvisTilt', 'shift', 'trunkSide'] as const) expect(f[k]).toMatchObject({ valid: false, invalidReasons: ['estimated-landmark'] });
    expect(f.shoulderTilt.valid).toBe(true);
    expect(f.head.valid).toBe(true);
    // Hips only scale the knee-toe offset, so the stance leg keeps its check.
    expect(kneeToeOffset(lm, 'left', W, H).valid).toBe(true);
  });
});
