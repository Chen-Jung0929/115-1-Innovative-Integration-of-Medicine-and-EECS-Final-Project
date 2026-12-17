import { describe, expect, it } from 'vitest';
import { textScaleFor } from './overlayStyle';

describe('overlay text', () => {
  it('keeps its size on a large video, grows on a small one, and stops at the cap', () => {
    expect(textScaleFor(600)).toBe(1);
    expect(textScaleFor(300)).toBeCloseTo(1.36, 2);
    expect(textScaleFor(100)).toBe(1.6);
    expect(textScaleFor(0)).toBe(1); // hidden canvas
  });
});
