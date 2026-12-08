import { describe, expect, it } from 'vitest';
import { detectSquat } from './autoSquat';

const flexion = [5,5,5,5,12,24,42,62,75,75,62,42,24,12,5,5,5,5];
const series = (values: number[], step = 100, offset = 0) => values.map((valueDeg, i) =>
  ({ sourceTimeMs: offset + i * step, valueDeg, gapBefore: false }));

describe('single squat from trusted 2D knee samples', () => {
  it('uses source timestamps at different offsets and speeds, handles a short plateau', () => {
    expect(detectSquat(series(flexion,100,1000), 'flexion',10)).toEqual({ events: { startMs:1400,bottomMs:1800,endMs:2300 } });
    expect(detectSquat(series(flexion.map(v=>180-v),200,3000), 'interior',5)).toEqual({ events: { startMs:3800,bottomMs:4600,endMs:5600 } });
  });
  it('rejects standing, peaks with no preceding stance, and clips that end at depth', () => {
    for (const input of [Array(25).fill(10), flexion.slice(6), flexion.slice(0,10)]) {
      expect(detectSquat(series(input),'flexion',10).events).toBeUndefined();
    }
  });
  it('does not bridge dropout, missing source time, or an automatic tracking restart within the cycle', () => {
    const points = series(flexion);
    for (const disruption of [{ valueDeg:null },{ gapBefore:true },{ trackingReasons:['restart-after-steady-single-person'] }]) {
      expect(detectSquat(points.map((p,i)=> i===8?{...p,...disruption}:p),'flexion',10).events).toBeUndefined();
    }
  });
  it('rejects a multi-repetition recording and unknown rate', () => {
    expect(detectSquat(series([...flexion,...flexion]),'flexion',10).reason).toContain('多次');
    expect(detectSquat(series(flexion),'flexion',NaN).events).toBeUndefined();
  });
});
