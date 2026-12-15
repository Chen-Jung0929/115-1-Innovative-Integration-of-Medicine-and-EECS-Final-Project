import { describe, expect, it } from 'vitest';
import { drawWords, tag, textScaleFor } from './overlayStyle';

describe('overlay text', () => {
  it('keeps its size on a large video, grows on a small one, and stops at the cap', () => {
    expect(textScaleFor(600)).toBe(1);
    expect(textScaleFor(300)).toBeCloseTo(1.36, 2);
    expect(textScaleFor(100)).toBe(1.6);
    expect(textScaleFor(0)).toBe(1); // hidden canvas
  });
  it('a label that would run off the frame is moved back inside', () => {
    const xs: number[] = [];
    const ctx = { measureText: () => ({ width: 100 }), beginPath() {}, rect: (x: number, _y: number, w: number) => xs.push(x, x + w), fill() {}, fillText() {} } as unknown as CanvasRenderingContext2D;
    tag(ctx, '基準線', { x: 395, y: 20 }, 400); tag(ctx, '基準線', { x: 2, y: 20 }, 400, 'right');
    for (const x of xs) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(400); }
  });
  it('words at the same place are moved apart; mirrored, the place flips and the side too', () => {
    const run = (mirrored: boolean) => {
      const out: { t: string; x: number; y: number }[] = [];
      const ctx = { measureText: () => ({ width: 40 }), beginPath() {}, rect() {}, fill() {}, fillText: (t: string, x: number, y: number) => out.push({ t, x, y }) } as unknown as CanvasRenderingContext2D;
      drawWords(ctx, [{ text: 'a', at: { x: 100, y: 100 }, align: 'left' }, { text: 'b', at: { x: 110, y: 102 }, align: 'left' }], 400, 1, mirrored);
      return out;
    };
    const [a, b] = run(false), [m] = run(true);
    expect(Math.abs(a!.y - b!.y)).toBeGreaterThan(15);
    expect(a!.x).toBeGreaterThan(100); // starts right of its point
    expect(m!.x + 40).toBeLessThan(300); // ends left of the mirrored point
  });
});
