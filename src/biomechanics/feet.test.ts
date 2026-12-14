import { describe, expect, it } from 'vitest';
import type { Landmark } from '../domain/analysis';
import { feetInView, footInView } from './feet';

const p = (x: number, y: number, visibility = 0.95): Landmark => ({ x, y, z: 0, visibility });
/** Standing, facing the camera: shoulders 11/12, hips 23/24, knees, ankles, heels, toes. */
function frontal(): Landmark[] {
  const a: Landmark[] = Array.from({ length: 33 }, () => p(0.5, 0.3));
  Object.assign(a, { 11: p(0.42, 0.3), 12: p(0.58, 0.3), 23: p(0.45, 0.55), 24: p(0.55, 0.55), 25: p(0.45, 0.72), 26: p(0.55, 0.72),
    27: p(0.45, 0.88), 28: p(0.55, 0.88), 29: p(0.45, 0.9), 30: p(0.55, 0.9), 31: p(0.44, 0.93), 32: p(0.56, 0.93) });
  return a;
}

describe('feet in view', () => {
  it('accepts a frontal pose with both feet clearly visible', () => {
    expect(feetInView(frontal(), 1280, 720)).toMatchObject({ ok: true, missing: [] });
  });
  it('rejects a toe hidden behind a desk (low confidence)', () => {
    const lm = frontal(); lm[32] = p(0.56, 0.93, 0.6); // guessed toe: drawable at 0.5, not clearly visible
    expect(feetInView(lm, 1280, 720)).toMatchObject({ ok: false, missing: ['right'] });
  });
  it('rejects a toe touching the bottom edge of the picture', () => {
    const lm = frontal(); lm[31] = p(0.44, 0.995);
    expect(footInView(lm, 'left')).toBe(false);
  });
  it('needs only the near foot in a side view', () => {
    const lm = frontal();
    // Side-on: shoulders and hips stacked, right side far from the camera and partly hidden.
    for (const [i, x] of [[11, 0.5], [12, 0.51], [23, 0.5], [24, 0.51]] as const) lm[i] = p(x, lm[i]!.y);
    for (const i of [12, 24, 26, 28, 30, 32]) lm[i] = { ...lm[i]!, visibility: 0.3 };
    expect(feetInView(lm, 1280, 720)).toMatchObject({ ok: true, needed: ['left'] });
  });
});
