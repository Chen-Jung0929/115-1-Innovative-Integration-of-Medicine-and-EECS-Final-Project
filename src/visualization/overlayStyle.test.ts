import { describe, expect, it } from 'vitest';
import { tag, textScaleFor } from './overlayStyle';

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
});
