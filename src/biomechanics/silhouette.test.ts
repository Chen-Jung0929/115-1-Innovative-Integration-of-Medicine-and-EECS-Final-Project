import { describe, expect, it } from 'vitest';
import { decodeSilhouette, encodeSilhouette, keepInside } from './silhouette';

// 100 × 200 mask with a "body" rectangle x in [40, 60), y in [50, 150).
const W = 100, H = 200;
const mask = new Float32Array(W * H);
for (let y = 50; y < 150; y++) for (let x = 40; x < 60; x++) mask[y * W + x] = 0.9;

describe('person silhouette grid (ADR-109)', () => {
  it('encodes to a grid that keeps the frame aspect ratio and round-trips', () => {
    const s = encodeSilhouette(mask, W, H, 20)!;
    expect(s.w).toBe(20); expect(s.h).toBe(40);
    const g = decodeSilhouette(s)!;
    expect(g.on(10, 20)).toBe(true);   // centre of the body
    expect(g.on(2, 20)).toBe(false);   // left of it
    expect(g.on(10, 5)).toBe(false);   // above it
  });
  it('returns null for an empty or malformed mask', () => {
    expect(encodeSilhouette(new Float32Array(W * H), W, H)).toBeNull();
    expect(encodeSilhouette(new Float32Array(10), W, H)).toBeNull();
    expect(decodeSilhouette({ w: 20, h: 40, bits: 'AA==' })).toBeNull();
  });
  it('leaves points on the body alone and pulls a nearby outside point onto the outline', () => {
    const s = encodeSilhouette(mask, W, H, 20)!;
    // Video is 400 × 800 px (4× the mask): body spans x 160–240, y 200–600.
    expect(keepInside(s, { x: 200, y: 400 }, 400, 800)).toEqual({ point: { x: 200, y: 400 }, moved: false, outside: false });
    const r = keepInside(s, { x: 260, y: 410 }, 400, 800);
    expect(r.moved).toBe(true);
    expect(r.point.y).toBe(410);
    expect(r.point.x).toBeGreaterThan(239); expect(r.point.x).toBeLessThan(240);
    const g = decodeSilhouette(s)!;
    expect(g.on(Math.floor(r.point.x / 20), Math.floor(r.point.y / 20))).toBe(true);
  });
  it('does not move a point that is far from any body cell, and does nothing without a silhouette', () => {
    const s = encodeSilhouette(mask, W, H, 20)!;
    expect(keepInside(s, { x: 10, y: 790 }, 400, 800)).toEqual({ point: { x: 10, y: 790 }, moved: false, outside: true });
    expect(keepInside(undefined, { x: 10, y: 10 }, 400, 800)).toEqual({ point: { x: 10, y: 10 }, moved: false, outside: false });
  });
});
