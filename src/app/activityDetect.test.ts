import { describe, expect, it } from 'vitest';
import { detectSquatActivity } from './activityDetect';

const angle = (v: number | null) => v === null
  ? { valid: false as const, rawAngleDeg: null, invalidReasons: ['missing-measurement'] as never }
  : { valid: true as const, rawAngleDeg: v, invalidReasons: [] as const };
function clip(curve: (t: number) => number | null, seconds = 10, hz = 10) {
  return Array.from({ length: seconds * hz }, (_, i) => {
    const t = i / hz, v = curve(t);
    return { sourceTimeMs: t * 1000, left: angle(v), right: angle(v), tracking: { state: 'TRACKING' } };
  });
}

describe('automatic squat detection for uploaded clips', () => {
  it('finds squats: standing, bending to about 90°, standing again', () => {
    const squats = clip(t => { const p = (t % 4) / 4; return p < .25 || p > .75 ? 178 : 178 - 88 * Math.sin((p - .25) * 2 * Math.PI); }, 12);
    expect(detectSquatActivity(squats, 10)).toEqual({ squat: true, repetitions: 3 });
  });
  it('does not call standing still or a small knee bend a squat', () => {
    expect(detectSquatActivity(clip(() => 177), 10).squat).toBe(false);
    expect(detectSquatActivity(clip(t => 177 - 8 * Math.sin(t)), 10).squat).toBe(false);
  });
  it('needs the hips to sink and the body to stay upright, not just a knee curve', () => {
    const curve = (t: number) => { const p = (t % 4) / 4; return p < .25 || p > .75 ? 178 : 178 - 88 * Math.sin((p - .25) * 2 * Math.PI); };
    const body = (hipSink: number, lying: boolean) => clip(curve, 12).map(s => {
      const depth = (178 - (s.left.rawAngleDeg ?? 178)) / 88; // 0 standing → 1 bottom
      const l = Array.from({ length: 33 }, () => ({ x: .5, y: .5, visibility: 1 }));
      const hipY = .5 + hipSink * depth;
      for (const i of [11, 12]) l[i] = lying ? { x: .2, y: hipY, visibility: 1 } : { x: .5, y: .2 + hipSink * depth, visibility: 1 };
      for (const i of [23, 24]) l[i] = { x: .5, y: hipY, visibility: 1 };
      for (const i of [25, 26]) l[i] = { x: .52, y: .7, visibility: 1 };
      for (const i of [27, 28]) l[i] = { x: .5, y: .9, visibility: 1 };
      return { ...s, landmarks: l };
    });
    expect(detectSquatActivity(body(.15, false), 10).squat).toBe(true);   // hips sink 0.75 shank lengths
    expect(detectSquatActivity(body(.02, false), 10).squat).toBe(false);  // knees move, hips stay: not a squat
    expect(detectSquatActivity(body(.15, true), 10).squat).toBe(false);   // lying down
  });
  it('does not guess from a clip without knee readings', () => {
    expect(detectSquatActivity(clip(() => null), 10).squat).toBe(false);
  });
});
