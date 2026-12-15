import { describe, expect, it } from 'vitest';
import { createFootHold, sampleWithFootHold, withHeldFoot, FOOT_HOLD_POLICY } from './footHold';
import { humanPose, makeSample } from '../test/fixtures';
import type { Landmark } from '../domain/analysis';

const v = (x: number, y: number, visibility = 1): Landmark => ({ x, y, visibility });
/** Side pose, left leg near: knee (.5,.75), ankle (.5,.9) → shank 15 px on a 100×100 frame. Far (right) foot `far` to the right. */
function pose(dx = 0, far = .2): Landmark[] {
  const p = humanPose();
  p[25] = v(.5, .75); p[26] = v(.5 + far, .75);
  p[27] = v(.5 + dx, .9); p[29] = v(.47 + dx, .92); p[31] = v(.56 + dx, .92);
  p[28] = v(.5 + far, .9); p[30] = v(.47 + far, .92); p[32] = v(.56 + far, .92);
  return p;
}
const run = (frames: { lm: Landmark[]; flex?: number | null; side?: 'left' | 'right' | null; t?: number }[]) => {
  const h = createFootHold(100, 100);
  return frames.map((f, i) => h.observe({ timeMs: f.t ?? i * 100, landmarks: f.lm, side: f.side === undefined ? 'left' : f.side, nearFlexDeg: f.flex === undefined ? 5 : f.flex }));
};
const stand = (n: number, dx = 0) => Array.from({ length: n }, () => ({ lm: pose(dx) }));

describe('side-view planted-foot hold (ADR-152)', () => {
  it('locks on the 5th straight-knee sample at the median foot position, not before', () => {
    const r = run([...stand(4), { lm: pose(.01) }]);
    expect(r.slice(0, 4).every(x => x === null)).toBe(true);
    expect(r[4]).toEqual({ side: 'left', points: [{ index: 27, x: .5, y: .9 }, { index: 29, x: .47, y: .92 }, { index: 31, x: .56, y: .92 }] });
  });
  it('keeps the held position while the near foot drifts toward the far foot in a squat', () => {
    const r = run([...stand(5), ...[.03, .08, .12].map(dx => ({ lm: pose(dx, .15), flex: 100 }))]);
    // drift up to 12 px = 0.8 shank, but the near foot ends 0.2 shank from the far foot: never released
    expect(r.slice(5).every(x => x?.points[0]?.x === .5)).toBe(true);
  });
  it('releases after 3 samples > 0.5 shank away and not onto the far foot; raw until the next standing lock', () => {
    const away = { lm: pose(-.1), flex: 5 };
    const r = run([...stand(5), away, away, away, away, away, away, away, { lm: pose(-.1) }]);
    expect(r[5]).not.toBeNull(); expect(r[6]).not.toBeNull();
    expect(r[7]).toBeNull(); // 3rd sample away: released, drawn raw
    expect(r.slice(7, 11).every(x => x === null)).toBe(true);
    expect(r[11]?.points[0]?.x).toBeCloseTo(.4, 8); // relocked at the new place after 5 standing samples (7..11)
  });
  it('an away step that is interrupted restarts the release count', () => {
    const away = { lm: pose(-.1) };
    const r = run([...stand(5), away, away, { lm: pose() }, away, away]);
    expect(r.every((x, i) => i < 4 || x !== null)).toBe(true);
  });
  it('a near foot that jumps onto the far foot is the drift itself: never released, however long', () => {
    const onFar = { lm: pose(.1, .11), flex: 100 }; // 10 px = 0.67 shank from the hold, 1 px from the far foot
    expect(run([...stand(5), onFar, onFar, onFar, onFar, onFar]).slice(5).every(x => x?.points[0]?.x === .5)).toBe(true);
  });
  it('one point far from its held place is enough (the largest of the three distances counts)', () => {
    const toeAway = () => { const p = pose(); p[31] = v(.46, .92); return p; }; // toe 10 px back, ankle and heel still
    const r = run([...stand(5), { lm: toeAway() }, { lm: toeAway() }, { lm: toeAway() }]);
    expect(r[6]).not.toBeNull(); expect(r[7]).toBeNull();
  });
  it('a bent-knee sample restarts the standing run; exactly 20° still counts as straight', () => {
    const r = run([...stand(3), { lm: pose(), flex: 21 }, ...stand(5)]);
    expect(r.slice(0, 8).every(x => x === null)).toBe(true);
    expect(r[8]).not.toBeNull();
    expect(run(stand(5).map(f => ({ ...f, flex: FOOT_HOLD_POLICY.standMaxFlexDeg })))[4]).not.toBeNull();
  });
  it('holds the per-point median of the standing run, not the first or last sample', () => {
    const r = run([0, .01, -.01, .02, .005].map(dx => ({ lm: pose(dx) })));
    expect(r[4]?.points[0]?.x).toBeCloseTo(.505, 8);
    expect(r[4]?.points[2]?.x).toBeCloseTo(.565, 8);
  });
  it('any near point still on the far foot blocks the release (the smallest far-foot distance counts)', () => {
    const half = () => { const p = pose(-.1); p[31] = v(.76, .92); return p; }; // ankle, heel stepped back; toe on the far toe
    expect(run([...stand(5), { lm: half() }, { lm: half() }, { lm: half() }, { lm: half() }]).slice(5).every(x => x !== null)).toBe(true);
  });
  it('the release distance is in the median standing shank length', () => {
    const tall = pose(); tall[25] = v(.5, .6); // one standing sample with a 30 px shank, four with 15 px
    const away = { lm: pose(-.1) }; // 10 px: 0.67 of the median shank (would be 0.33 of the first sample's)
    const r = run([{ lm: tall }, ...stand(4), away, away, away]);
    expect(r[4]).not.toBeNull(); expect(r[7]).toBeNull();
  });
  it('a gap of exactly 400 ms keeps the hold', () => {
    const t = run([...stand(5).map((f, i) => ({ ...f, t: i * 100 })), { lm: pose(), t: 400 + FOOT_HOLD_POLICY.maxGapMs }]);
    expect(t[5]).not.toBeNull();
  });
  it('does not lock while the knee is bent, the foot is moving, or the foot points are not visible', () => {
    expect(run(stand(8).map(f => ({ ...f, flex: 30 }))).every(x => x === null)).toBe(true);
    expect(run([0, .02, .04, .06, .08].map(dx => ({ lm: pose(dx) }))).every(x => x === null)).toBe(true); // ankle spread 0.27 shank
    const hidden = pose(); hidden[29] = { ...hidden[29]!, visibility: .3 };
    expect(run(Array.from({ length: 8 }, () => ({ lm: hidden }))).every(x => x === null)).toBe(true);
  });
  it('keeps the hold through a hidden-foot sample without counting it toward a release', () => {
    const hidden = pose(-.1); hidden[27] = { ...hidden[27]!, visibility: .2 };
    const away = { lm: pose(-.1) };
    const r = run([...stand(5), away, away, { lm: hidden }, away]);
    expect(r[7]).not.toBeNull(); expect(r[8]).toBeNull();
  });
  it('resets on a non-side sample, a near-side change and a gap over 400 ms', () => {
    expect(run([...stand(5), { lm: pose(), side: null }, { lm: pose() }])[6]).toBeNull();
    expect(run([...stand(5), { lm: pose(), side: 'right' }])[5]).toBeNull();
    const gap = run([...stand(5).map((f, i) => ({ ...f, t: i * 100 })), { lm: pose(), t: 400 + FOOT_HOLD_POLICY.maxGapMs + 1 }]);
    expect(gap[4]).not.toBeNull(); expect(gap[5]).toBeNull();
  });
  it('swaps only the held x/y into a copy; raw landmarks and other points stay', () => {
    const raw = pose(.1); raw[27] = { ...raw[27]!, visibility: .8, presence: .9 };
    const hold = { side: 'left' as const, points: [{ index: 27, x: .5, y: .9 }] };
    const out = withHeldFoot(raw, hold);
    expect(out[27]).toEqual({ x: .5, y: .9, visibility: .8, presence: .9 });
    expect(raw[27]!.x).toBeCloseTo(.6, 8);
    expect(out[29]).toBe(raw[29]);
    const s = makeSample({ landmarks: raw });
    expect(sampleWithFootHold(s, null)).toBe(s);
    expect(sampleWithFootHold(s, hold)!.landmarks[27]!.x).toBe(.5);
    expect(s.landmarks[27]!.x).toBeCloseTo(.6, 8);
  });
});
