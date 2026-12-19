import { describe, expect, it } from 'vitest';
import { bottomRows, type OtherAngles } from './otherAngles';

const at = (hip: number | null, trunkLean: number | null, deg: number | null, side: 'left' | 'right' = 'left'): OtherAngles =>
  ({ hip: { left: hip, right: null }, trunkLean, shank: deg === null ? null : { deg, side } });
const clip = (rows: [number, OtherAngles][], bottoms: number[], view: 'side' | 'oblique' | 'frontal' | null = 'side') => ({ angles: new Map(rows), bottoms, view });

describe('the other angles of a before/after pair (ADR-176)', () => {
  it('takes the median around each lowest point, then of the set', () => {
    // One wild frame at a lowest point, and a deeper value far from it, change nothing.
    const before = clip([[900, at(80, 30, 20)], [1000, at(140, 31, 21)], [1100, at(82, 32, 22)], [2000, at(150, 70, 60)], [5000, at(90, 35, 25)], [9000, at(100, 40, 30)]], [1000, 5000, 9000]);
    const after = clip([[1000, at(95, 30, 28)]], [1000]);
    expect(bottomRows(before, after, 'left')).toEqual([
      { key: 'hip', before: 90, after: 95, change: 5 }, { key: 'trunkLean', before: 35, after: 30, change: -5 },
      { key: 'shank', before: 25, after: 28, change: 3, legs: '左腳' }]);
  });
  it('says nothing about a value that was not measured', () => {
    expect(bottomRows(clip([[1000, at(null, 30, 20)]], [1000]), clip([[1000, at(90, 30, 20)]], [1000]), 'left')[0]).toEqual({ key: 'hip', before: null, after: 90, change: null });
  });
  it('compares a lean only between clips filmed from the same direction', () => {
    const keys = (a: 'side' | 'oblique' | 'frontal' | null, b: typeof a) => bottomRows(clip([[1000, at(80, 30, 20)]], [1000], a), clip([[1000, at(80, 30, 20)]], [1000], b), 'left').map(r => r.key);
    expect(keys('side', 'side')).toEqual(['hip', 'trunkLean', 'shank']);
    expect(keys('oblique', 'oblique')).toEqual(['hip', 'trunkLean', 'shank']);
    for (const [a, b] of [['side', 'oblique'], ['frontal', 'frontal'], [null, null]] as const) expect(keys(a, b)).toEqual(['hip']);
  });
  it('names the leg that was read at the lowest point, and never mixes two legs', () => {
    const standing = [0, 100, 200, 300, 400].map((t): [number, OtherAngles] => [t, at(10, 5, 5, 'left')]);
    const turned = clip([...standing, [900, at(80, 30, 8, 'left')], [1000, at(80, 30, 33, 'right')], [1100, at(80, 30, 35, 'right')]], [1000]);
    expect(bottomRows(turned, clip([[1000, at(80, 30, 30, 'right')]], [1000]), 'left')[2]).toEqual({ key: 'shank', before: 34, after: 30, change: -4, legs: '右腳' });
  });
  it('names both legs when the camera was on the other side', () => {
    expect(bottomRows(clip([[1000, at(80, 30, 20, 'left')]], [1000]), clip([[1000, at(80, 30, 20, 'right')]], [1000]), 'left')[2]!.legs).toBe('前測左腳、後測右腳');
  });
});
