import { describe, expect, it } from 'vitest';
import type { Landmark } from '../domain/analysis';
import { EXERCISE_POLICY, exerciseNotice, guessExercise } from './exerciseKind';

/** Side-view stick figure in normalized coords (1:1 frame): torso tilt from vertical, knee bend, hip height. */
function pose({ tilt = 0, kneeBend = 0, armUp = 0 }: { tilt?: number; kneeBend?: number; armUp?: number }): Landmark[] {
  const L: Landmark[] = Array.from({ length: 33 }, () => ({ x: .5, y: .5, visibility: 1 }));
  const r = (d: number) => d * Math.PI / 180;
  const ankle = { x: .5, y: .9 };
  // Shank leans forward and thigh back by kneeBend/2 each, so the knee inner angle = 180 - kneeBend.
  const knee = { x: ankle.x + .2 * Math.sin(r(kneeBend / 2)), y: ankle.y - .2 * Math.cos(r(kneeBend / 2)) };
  const hip = { x: knee.x - .2 * Math.sin(r(kneeBend / 2)), y: knee.y - .2 * Math.cos(r(kneeBend / 2)) };
  const shoulder = { x: hip.x + .25 * Math.sin(r(tilt)), y: hip.y - .25 * Math.cos(r(tilt)) };
  for (const [i, p] of [[11, shoulder], [12, shoulder], [23, hip], [24, hip], [25, knee], [26, knee], [27, ankle], [28, ankle]] as const) L[i] = { ...p, visibility: 1 };
  L[15] = L[16] = { x: shoulder.x, y: shoulder.y - .1 * armUp, visibility: 1 };
  return L;
}
const clip = (f: (t: number) => Landmark[]) => Array.from({ length: 40 }, (_, i) => ({ landmarks: f(i / 39), tracking: { accepted: true } as never }));
const wave = (t: number) => (1 - Math.cos(2 * Math.PI * 2 * t)) / 2;

describe('which movement a clip shows (exercise-kind-v1)', () => {
  it('calls a repeated deep knee bend with the hips coming down a squat', () => {
    expect(guessExercise(clip(t => pose({ kneeBend: 100 * wave(t), tilt: 25 * wave(t) })), 1000, 1000).kind).toBe('squat');
  });
  it('calls a mostly horizontal torso lying (push-up)', () => {
    expect(guessExercise(clip(t => pose({ tilt: 75 + 5 * wave(t) })), 1000, 1000).kind).toBe('lying');
  });
  it('calls standing with straight knees upper-body', () => {
    expect(guessExercise(clip(t => pose({ armUp: wave(t) })), 1000, 1000).kind).toBe('upper-body');
  });
  it('does not call a small knee dip a squat', () => {
    expect(guessExercise(clip(t => pose({ kneeBend: 45 * wave(t) })), 1000, 1000).kind).toBe('other');
  });
  it('says nothing when too few frames were tracked', () => {
    const few = clip(() => pose({})).map((s, i) => i < EXERCISE_POLICY.minFrames - 1 ? s : { ...s, tracking: { accepted: false } as never });
    expect(guessExercise(few, 1000, 1000).kind).toBe('unknown');
    expect(exerciseNotice('unknown')).toBeNull();
    expect(exerciseNotice('squat')).toBeNull();
    expect(exerciseNotice('lying')).toContain('目前只支援深蹲');
  });
});
