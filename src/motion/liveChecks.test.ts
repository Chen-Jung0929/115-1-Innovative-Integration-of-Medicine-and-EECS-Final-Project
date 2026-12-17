import { describe, expect, it } from 'vitest';
import type { Landmark } from '../domain/analysis';
import { humanPose, makeSample } from '../test/fixtures';
import { kneeAngle } from '../biomechanics/knee';
import { CUE_SHOW_MS, createCueShow, createLiveChecks } from './liveChecks';
import type { Cue } from './frontalCues';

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

it('a short prompt stays on the picture long enough to be read, then goes', () => {
  const show = createCueShow(), c = [{ id: 'trunk-forward' }] as Cue[], none: Cue[] = [];
  expect([show(0, none), show(1000, c), show(1100, none), show(1000 + CUE_SHOW_MS - 1, none), show(1000 + CUE_SHOW_MS, none)]).toEqual([none, c, c, c, none]);
});
