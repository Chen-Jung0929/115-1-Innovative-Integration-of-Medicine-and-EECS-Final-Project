import { describe, expect, it } from 'vitest';
import { createWordHold } from './wordHold';

/** One letter per 100 ms sample: x = present. */
const run = (present: string) => { const hold = createWordHold(200); return [...present].map((c, i) => hold(i * 100, () => c === 'x' ? ['a'] : []).has('a') ? 'S' : '.').join(''); };

describe('word hold', () => {
  it('a single noisy sample never shows', () => expect(run('..x..x.x..')).toBe('..........'));
  it('shows after 200 ms, survives one missed sample, leaves after 200 ms', () => expect(run('xxxx.xx...')).toBe('..SSSSSS..'));
  it('going back in time starts over', () => { const h = createWordHold(200); h(0, () => ['a']); h(200, () => ['a']); expect(h(100, () => ['a']).has('a')).toBe(false); });
  it('tells the caller what is shown, for a looser leaving limit', () => { const h = createWordHold(0); h(0, () => ['a']); let got: string[] = []; h(100, s => got = [...s]); expect(got).toEqual(['a']); });
});
