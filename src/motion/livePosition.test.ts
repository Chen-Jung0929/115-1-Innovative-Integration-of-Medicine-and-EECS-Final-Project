import { describe, expect, it } from 'vitest';
import type { Landmark } from '../domain/analysis';
import { humanPose } from '../test/fixtures';
import { createStartTimer, positionHint, type PositionKind } from './livePosition';
import { READY_POLICY } from './live';

const v = (x: number, y: number, visibility = 1): Landmark => ({ x, y, visibility });
const person = (): Landmark[] => { const p = humanPose(); for (let i = 0; i < 11; i++) p[i] = v(.5, .12); p[29] = v(.42, .93); p[30] = v(.58, .93); p[31] = v(.4, .95); p[32] = v(.6, .95); return p; };
const move = (f: (p: Landmark) => Landmark) => person().map(f);
const hint = (c: Landmark[][], reason: 'holding' | 'not-full-body' | 'feet-not-visible' = 'holding') => positionHint(c, { reason }, 100, 100);

describe('live position hints (ADR-168)', () => {
  it('asks for one thing at a time, most basic first', () => {
    expect(hint([person(), person()], 'not-full-body').kind).toBe('people');
    expect(hint([]).kind).toBe('none');
    expect(hint([move(p => ({ ...p, y: (p.y - .5) * 1.3 + .5 }))], 'not-full-body').kind).toBe('back');
    expect(hint([move(p => ({ ...p, y: p.y - .11 }))], 'holding').kind).toBe('head');
    expect(hint([move(p => ({ ...p, y: p.y + .05 }))], 'holding').kind).toBe('feet-cut');
    expect(hint([person()], 'feet-not-visible').kind).toBe('feet-hidden');
    expect(hint([person()], 'not-full-body').kind).toBe('body');
    expect(hint([move(p => ({ ...p, y: p.y * .3 + .3 }))], 'holding').kind).toBe('closer');
    expect(hint([person()], 'holding').kind).toBe('hold');
  });
  it('raised arms do not make a small person look big enough', () => {
    const p = move(q => ({ ...q, y: q.y * .3 + .5 })); for (const i of [15, 16, 17, 18, 19, 20, 21, 22]) p[i] = v(.5, .1);
    expect(hint([p]).kind).toBe('closer');
  });
  it('sends a person at the edge back toward the middle of the picture', () => {
    expect(hint([move(p => ({ ...p, x: p.x - .45 }))]).kind).toBe('right');
    expect(hint([move(p => ({ ...p, x: p.x + .45 }))]).kind).toBe('left');
  });
  it('asks to stand up first when a knee is still bent', () => {
    expect(positionHint([person()], { reason: 'holding' }, 100, 100, true).kind).toBe('stand');
  });
  const R = (heldMs: number, feetClear = true) => ({ ready: heldMs >= READY_POLICY.holdMs, heldMs, reason: 'ready' as const, feetClear });
  /** Runs at 10 Hz from 0; `at` gives the hint shown, the angle and the feet. Returns the first start. */
  const run = (at: (t: number) => { shown: PositionKind | null; now?: PositionKind; view?: 'side' | 'oblique' | 'frontal' | null; feet?: boolean }) => {
    const timer = createStartTimer();
    for (let t = 0; t <= 12_000; t += 100) { const a = at(t), r = timer.update(t, a.shown, a.now ?? a.shown ?? 'hold', R(t, a.feet), a.view === undefined ? 'side' : a.view); if (r.start) return { t, good: r.good }; }
    return null;
  };
  it('standing right starts after 1.5 s with a tick; time before the angle is known counts', () => {
    expect(run(t => ({ shown: t < 400 ? null : 'hold' }))).toEqual({ t: 1500, good: true });
    expect(run(t => ({ shown: t < 1000 ? null : 'hold', view: t < 600 ? null : 'side' }))).toEqual({ t: 1500, good: true });
  });
  it('no tick when the feet are not clear', () => {
    expect(run(() => ({ shown: 'hold', feet: false }))!.good).toBe(false);
  });
  it('front, side and diagonal all start after 1.5 s; someone still turning starts 1.5 s after the angle settles', () => {
    for (const view of ['side', 'oblique', 'frontal'] as const) expect(run(() => ({ shown: 'hold', view }))).toEqual({ t: 1500, good: true });
    expect(run(t => ({ shown: 'hold', view: t < 800 ? 'frontal' : t < 1600 ? 'oblique' : 'side' }))).toEqual({ t: 2700, good: true });
  });
  it('a hint delays the start but never blocks it, and then there is no tick', () => {
    expect(run(t => ({ shown: t < 1000 ? null : 'closer' }))).toEqual({ t: 4600, good: false });
    expect(run(t => ({ shown: Math.floor(t / 500) % 2 ? 'head' : 'closer' }))).toEqual({ t: 2 * READY_POLICY.feetFallbackMs, good: false });
  });
  it('one good frame while the picture still asks for something does not start or tick', () => {
    expect(run(t => ({ shown: 'head', now: t === 2000 ? 'hold' : 'head' }))).toEqual({ t: 4000, good: false });
  });
});
