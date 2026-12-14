import { describe, expect, it } from 'vitest';
import { detectSquats } from './autoSquat';

const flexion = [5,5,5,5,12,24,42,62,75,75,62,42,24,12,5,5,5,5];
const series = (values: number[], step = 100, offset = 0) => values.map((valueDeg, i) =>
  ({ sourceTimeMs: offset + i * step, valueDeg, gapBefore: false }));

describe('squat repetitions from trusted 2D knee samples', () => {
  it('uses source timestamps at different offsets and speeds, handles a short plateau', () => {
    expect(detectSquats(series(flexion,100,1000), 'flexion',10).repetitions).toEqual([{ startMs:1400,bottomMs:1800,endMs:2300 }]);
    expect(detectSquats(series(flexion.map(v=>180-v),200,3000), 'interior',5).repetitions).toEqual([{ startMs:3800,bottomMs:4600,endMs:5600 }]);
  });
  it('rejects standing, peaks with no preceding stance, and clips that end at depth', () => {
    for (const input of [Array(25).fill(10), flexion.slice(6), flexion.slice(0,10)]) {
      expect(detectSquats(series(input),'flexion',10).repetitions).toHaveLength(0);
    }
  });
  it('does not bridge dropout, missing source time, or an automatic tracking restart within the cycle', () => {
    const points = series(flexion);
    for (const disruption of [{ valueDeg:null },{ gapBefore:true },{ trackingReasons:['restart-after-steady-single-person'] }]) {
      expect(detectSquats(points.map((p,i)=> i===8?{...p,...disruption}:p),'flexion',10).repetitions).toHaveLength(0);
    }
  });
  it('accepts consecutive reps with no standing pause in between', () => {
    const joined = [...flexion.slice(0,15), ...flexion.slice(4,15), ...flexion.slice(4)];
    const result = detectSquats(series(joined),'flexion',10);
    expect(result.repetitions).toHaveLength(3);
    expect(result.skippedSegments).toBe(0);
  });
  it('reports a broken run at the last reliable source time without bridging it', () => {
    const cut = series(flexion, 100, 1000).map((point, i) => ({ ...point, gapBefore: i === 10 }));
    const result = detectSquats(cut, 'flexion', 10);
    expect(result.repetitions).toEqual([]);
    expect(result.reason).toContain('1.90 秒附近量測中斷');
    expect(result.reason).toContain('取樣缺口');
    expect(result.reason).toContain('未確認起身後站穩');
  });
  it('does not call a rejected reading or a subject restart a missing time slot', () => {
    const input = series(flexion);
    const rejected = input.map((s,i) => i === 10 ? {...s,valueDeg:null} : s);
    const restart = input.map((s,i) => i === 10 ? {...s,trackingReasons:['restart-after-lock']} : s);
    for (const segment of [rejected, restart]) {
      const result = detectSquats(segment,'flexion',10);
      expect(result.repetitions).toHaveLength(0);
      expect(result.reason).toContain('量測中斷');
      expect(result.reason).not.toContain('取樣缺口');
    }
  });
  it('distinguishes missing initial and final stance from an observed interruption', () => {
    expect(detectSquats(series(flexion.slice(5)), 'flexion', 10).reason).toBe('未確認下蹲前的站姿。');
    expect(detectSquats(series(flexion.slice(0, 14)), 'flexion', 10).reason).toBe('未確認起身後站穩。');
    expect(detectSquats(series(flexion.slice(0, 15)), 'flexion', 10).reason).toBe('未確認起身後站穩。');
    expect(detectSquats(series(flexion.slice(0, 16)), 'flexion', 10).repetitions).toHaveLength(1);
  });
  it('does not count two pronounced peaks as one squat when the middle return stays outside the standing band', () => {
    const compound = [5,5,5,5,16,38,63,75,75,58,40,19,18,19,35,53,61,61,43,25,14,5,5,5,5];
    const result = detectSquats(series(compound),'flexion',10);
    expect(result.repetitions).toHaveLength(0);
    expect(result.skippedSegments).toBe(1);
    expect(result.reason).toContain('未確認站回');
  });
  it('retains a valid repetition beside a cut-off one, but rejects unknown rate', () => {
    const input = series([...flexion,...flexion.slice(0,10)]);
    const result = detectSquats(input,'flexion',10);
    expect(result.repetitions).toHaveLength(1);
    expect(result.skippedSegments).toBe(1);
    expect(detectSquats(series(flexion),'flexion',NaN).repetitions).toHaveLength(0);
  });
});
