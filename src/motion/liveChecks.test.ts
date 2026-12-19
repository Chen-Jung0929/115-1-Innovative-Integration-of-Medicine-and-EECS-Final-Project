import { describe, expect, it } from 'vitest';
import type { Landmark } from '../domain/analysis';
import { humanPose, makeSample } from '../test/fixtures';
import { kneeAngle } from '../biomechanics/knee';
import { CUE_SHOW_MS, createCueShow, createLiveChecks, liveDeep } from './liveChecks';
import type { Cue } from './frontalCues';
import { createLiveLines } from './liveLines';

const v = (x: number, y: number, visibility = 1): Landmark => ({ x, y, visibility });
/** Side view, facing right. `knee` = knee x, `shoulder` = shoulder x. */
const side = (knee: number, shoulder: number, hipY = .68): Landmark[] => {
  const p = humanPose(), both = (i: number, x: number, y: number) => { p[i] = v(x, y); p[i + 1] = v(x + .01, y, .6); };
  both(11, shoulder, .35); both(23, .35, hipY); both(25, knee, .7); both(27, .5, .9); both(29, .47, .92); both(31, .56, .92);
  return p;
};
const run = (landmarks: Landmark[], view: 'side' | 'oblique' | 'frontal' | null, accepted = true) => {
  const check = createLiveChecks(100, 100, false);
  let out: string[] = [];
  for (let i = 0; i < 12; i++) {
    const base = makeSample();
    out = check(makeSample({ sampleIndex: i, sourceTimeMs: i * 100, requestedTimeMs: i * 100, landmarks, left: kneeAngle(landmarks, 'left', 100, 100), right: kneeAngle(landmarks, 'right', 100, 100), tracking: { ...base.tracking, accepted } }), view).map(c => c.id);
  }
  return out;
};

describe('live squat prompts (ADR-168)', () => {
  it('names the knee past the toes and a trunk leaning too far in a side view', () => {
    expect(run(side(.85, .4), 'side')).toContain('knee-forward');
    expect(run(side(.6, .75), 'side')).toContain('trunk-forward');
  });
  it('judges nothing obliquely, in an unknown view, or on an untracked sample', () => {
    for (const view of ['oblique', null] as const) expect(run(side(.75, .75), view)).toEqual([]);
    expect(run(side(.75, .75), 'side', false)).toEqual([]);
  });
  it('judges nothing before the knee is bent', () => {
    const p = side(.5, .75, .5); p[23] = v(.5, .5); p[24] = v(.51, .5, .6);
    expect(run(p, 'side')).toEqual([]);
  });
});

it('「蹲得夠深」 needs a reliable near leg and a person on their feet (ADR-175)', () => {
  const of = (landmarks: Landmark[]) => makeSample({ landmarks });
  const low = side(.6, .5, .74), squat = of(low);
  expect(liveDeep(squat, 'side', 100, 100)).toBe(true);
  expect(liveDeep(of(side(.6, .5, .6)), 'side', 100, 100)).toBe(false);
  expect(liveDeep(squat, 'frontal', 100, 100)).toBe(false);
  const lost = { valid: false, state: 'RECOVERING', reasons: [] };
  expect(liveDeep({ ...squat, tracking: { ...squat.tracking, joints: { left: lost, right: lost } } } as unknown as typeof squat, 'side', 100, 100)).toBe(false);
  // Crunch on the floor: knees up, the hip level with the ankles.
  expect(liveDeep(of(side(.6, .2, .89)), 'side', 100, 100)).toBe(false);
});

it('a short prompt stays on the picture long enough to be read, then goes', () => {
  const show = createCueShow(), c = [{ id: 'trunk-forward' }] as Cue[], none: Cue[] = [];
  expect([show(0, none), show(1000, c), show(1100, none), show(1000 + CUE_SHOW_MS - 1, none), show(1000 + CUE_SHOW_MS, none)]).toEqual([none, c, c, c, none]);
});

describe('prompts judged against how this person stood (ADR-175)', () => {
  type Pts = Record<number, [number, number]>;
  const pose = (p: Pts): Landmark[] => Array.from({ length: 33 }, (_, i) => v(p[i]?.[0] ?? .5, p[i]?.[1] ?? .2));
  /** Front view, the person's left on the right of the picture. `down` lowers the body, `lean` moves head and shoulders, `feet` the whole person. */
  const front = (down = 0, lean = 0, feet = 0): Landmark[] => { const x = (n: number) => n + feet;
    return pose({ 0: [x(.5 + lean * 1.3), .2 + down], 2: [x(.51 + lean * 1.3), .19 + down], 5: [x(.49 + lean * 1.3), .19 + down], 11: [x(.6 + lean), .3 + down], 12: [x(.4 + lean), .3 + down], 23: [x(.56), .55 + down], 24: [x(.44), .55 + down],
      25: [x(.56), .72], 26: [x(.44), .72], 27: [x(.56), .88], 28: [x(.44), .88], 29: [x(.56), .9], 30: [x(.44), .9], 31: [x(.56), .92], 32: [x(.44), .92] }); };
  const follow = (steps: [Landmark[], number][], view: 'frontal' | 'side') => {
    const check = createLiveChecks(1000, 1000), lines = createLiveLines(1000, 1000); let t = 0, out: string[] = [];
    for (const [landmarks, frames] of steps) for (let i = 0; i < frames; i++, t += 100)
      out = check(makeSample({ sourceTimeMs: t, landmarks, left: kneeAngle(landmarks, 'left', 1000, 1000), right: kneeAngle(landmarks, 'right', 1000, 1000) }), view, lines(t, landmarks, view)).map(c => c.id);
    return out;
  };
  it('front: names a lean that appears on the way down, not one the person also stood with', () => {
    expect(follow([[front(), 15], [front(.1, .08), 8]], 'frontal')).toContain('trunk');
    expect(follow([[front(0, .08), 15], [front(.1, .08), 8]], 'frontal')).not.toContain('trunk');
  });
  it('front: waits for the standing second, and says nothing while standing', () => {
    expect(follow([[front(.1, .08), 15]], 'frontal')).toEqual([]);
    expect(follow([[front(), 15], [front(0, .08), 8]], 'frontal')).toEqual([]);
  });
  it('front: shuffling both feet a little is not a sideways shift', () => {
    expect(follow([[front(), 15], [front(0, 0, .03), 12], [front(.1, 0, .03), 8]], 'frontal')).toEqual([]);
    // The hips move the same distance over feet that stay: a shift.
    const shifted = front(.1).map((q, i) => i === 23 || i === 24 || i <= 12 ? { ...q, x: q.x + .04 } : q);
    expect(follow([[front(), 15], [shifted, 8]], 'frontal')).toContain('shift');
  });
  it('side: the shoulder far ahead of the standing ankle line', () => {
    const bent: Pts = {}, up: Pts = {};
    for (const o of [0, 1]) { for (const p of [bent, up]) { p[27 + o] = [.5, .88]; p[29 + o] = [.47, .9]; p[31 + o] = [.56, .92]; }
      up[11 + o] = [.5, .3]; up[23 + o] = [.5, .55]; up[25 + o] = [.5, .72]; bent[11 + o] = [.6, .42]; bent[23 + o] = [.42, .68]; bent[25 + o] = [.58, .72]; }
    expect(follow([[pose(up), 15], [pose(bent), 8]], 'side')).toContain('side-forward');
    expect(follow([[pose(bent), 23]], 'side')).not.toContain('side-forward');
  });
});
