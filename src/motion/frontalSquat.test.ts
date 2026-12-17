import { describe, expect, it } from 'vitest';
import type { Landmark } from '../domain/analysis';
import { createFrontalSquat } from './frontalSquat';

/** Facing the camera; `hipY` lowers the hips, `scale` moves the person nearer or further. */
const pose = (hipY: number, scale = 1, shoulders = 1): Landmark[] => Array.from({ length: 33 }, (_, i) => {
  const s = i % 2 ? 1 : -1, y = i === 11 || i === 12 ? hipY - 0.3 : i === 23 || i === 24 ? hipY : 0.9;
  return { x: 0.5 + s * 0.1 * scale * (i === 11 || i === 12 ? shoulders : 1), y: 0.9 - (0.9 - y) * scale, visibility: 1 };
});

describe('squatting seen from the front', () => {
  it('hips clearly lower than when standing = squatting, although the knees look straight', () => {
    const f = createFrontalSquat(100, 100);
    expect([0.5, 0.5, 0.52, 0.6, 0.7, 0.5].map((y, i) => f(i * 100, pose(y), true))).toEqual([false, false, false, true, true, false]);
  });
  it('raising the arms makes the shoulders look wider: still standing (review 2026-12-15)', () => {
    const f = createFrontalSquat(100, 100);
    expect([1, 1, 1, 1.3, 1.3].map((w, i) => f(i * 100, pose(0.5, 1, w), true))).toEqual([false, false, false, false, false]);
  });
  it('stepping away from the camera is not a squat; another view starts over', () => {
    const f = createFrontalSquat(100, 100);
    expect(f(0, pose(0.5), true)).toBe(false); expect(f(100, pose(0.5, 0.7), true)).toBe(false);
    expect(f(200, pose(0.7), false)).toBe(false); expect(f(300, pose(0.7), true)).toBe(false);
  });
});
