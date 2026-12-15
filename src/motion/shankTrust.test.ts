import { describe, expect, it } from 'vitest';
import type { Landmark } from '../domain/analysis';
import { createShankTrust } from './shankTrust';

const pose = (knee: [number, number], ankle: [number, number], visibility = 1): Landmark[] =>
  Array.from({ length: 33 }, (_, i) => { const [x, y] = i === 25 ? knee : i === 27 ? ankle : [0.5, 0.5]; return { x, y, visibility }; });
const stand = pose([0.5, 0.7], [0.5, 0.9]);

describe('shank trust', () => {
  const standing = () => { const t = createShankTrust(100, 100); for (let i = 0; i < 5; i++) expect(t(i * 100, stand, 'left', 5)).toBe(true); return t; };
  it('a squat with a planted ankle is trusted; an ankle that jumped, or a shank far too short, is not', () => {
    const t = standing();
    expect(t(500, pose([0.6, 0.73], [0.5, 0.9]), 'left', 95)).toBe(true);
    expect(t(600, pose([0.6, 0.73], [0.6, 0.9]), 'left', 95)).toBe(false); // ankle half a shank away
    expect(t(700, pose([0.54, 0.79], [0.5, 0.9]), 'left', 95)).toBe(false); // shank 58 % of standing
    // Good again for half a second before it counts, so it does not blink.
    expect([800, 900, 1100, 1200].map(ms => t(ms, pose([0.6, 0.73], [0.5, 0.9]), 'left', 95))).toEqual([false, false, false, true]);
  });
  it('nothing to compare with yet, or another side: trusted; ankle not visible: not trusted', () => {
    expect(createShankTrust(100, 100)(0, pose([0.6, 0.73], [0.6, 0.9]), 'left', 95)).toBe(true);
    const t = standing();
    expect(t(500, pose([0.6, 0.73], [0.6, 0.9]), 'right', 95)).toBe(true);
    expect(standing()(500, pose([0.6, 0.73], [0.5, 0.9], 0.1), 'left', 95)).toBe(false);
  });
});
