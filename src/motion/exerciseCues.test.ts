import { describe, expect, it } from 'vitest';
import type { Landmark, Sample } from '../domain/analysis';
import { sessionExerciseCues } from './exerciseCues';

const W = 1000, H = 1000, HZ = 10;
type P = [number, number];
const rad = (d: number) => d * Math.PI / 180;
function sample(i: number, points: Record<number, P>, over: Partial<Sample['tracking']> = {}): Sample {
  const landmarks = Array.from({ length: 33 }, (_, j): Landmark => ({ x: (points[j]?.[0] ?? 500) / W, y: (points[j]?.[1] ?? 500) / H, z: 0, visibility: points[j] ? (j % 2 ? .99 : .9) : .1 }) as Landmark);
  return { sampleIndex: i, sourceTimeMs: i * 1000 / HZ, landmarks, tracking: { accepted: true, ...over } } as unknown as Sample;
}
const both = (p: Record<number, P>) => Object.fromEntries(Object.entries(p).flatMap(([k, v]) => [[+k, v], [+k + 1, v]]));
/** Level body, 300 from shoulder to hip and from hip to ankle; `bend` lifts (+) or drops (−) the hip off the straight line. */
const pushUp = (bend: number, elbow: number, knee = 0): Record<number, P> => {
  const up = Math.sin(rad(bend / 2)) * 300, along = Math.cos(rad(bend / 2)) * 300, hip: P = [200 + along, 600 - up], ankle: P = [200 + 2 * along, 600];
  const mid: P = [(hip[0] + ankle[0]) / 2, (hip[1] + ankle[1]) / 2 + Math.tan(rad(knee / 2)) * 150];
  return both({ 11: [200, 600], 13: [200, 700], 15: [200 + 100 * Math.sin(rad(elbow)), 700 + 100 * Math.cos(rad(elbow))], 23: hip, 25: mid, 27: ankle });
};
/** Standing, facing right; trunk and upper arm against the vertical, forwards positive. */
const curl = (trunk: number, arm: number): Record<number, P> => {
  const s: P = [500 + 250 * Math.sin(rad(trunk)), 500 - 250 * Math.cos(rad(trunk))];
  return both({ 11: s, 13: [s[0] + 150 * Math.sin(rad(arm)), s[1] + 150 * Math.cos(rad(arm))], 23: [500, 500], 25: [500, 700], 27: [500, 900] });
};
const clip = (n: number, at: (t: number) => Record<number, P>) => Array.from({ length: n }, (_, i) => sample(i, at(i / HZ)));
const ids = (s: Sample[], exercise: string, view: 'side' | 'oblique' | 'frontal') => [...new Set([...sessionExerciseCues(s, () => exercise, view, W, H).values()].flat().map(c => c.id))];
const rep = (t: number) => 45 - 45 * Math.cos(t * Math.PI);

describe('push-up prompts (ADR-181)', () => {
  it('names a hip above or below the straight line, only beyond 20°', () => {
    expect(ids(clip(60, t => pushUp(30, rep(t))), 'push-up', 'side')).toEqual(['hips-up']);
    expect(ids(clip(60, t => pushUp(-30, rep(t))), 'push-up', 'side')).toEqual(['hips-down']);
    for (const bend of [0, 15, -15]) expect(ids(clip(60, t => pushUp(bend, rep(t))), 'push-up', 'side')).toEqual([]);
  });
  it('stays on the picture for at least half a second', () => {
    const cues = sessionExerciseCues(clip(60, t => pushUp(t >= 2 && t < 2.8 ? -30 : 0, rep(t))), () => 'push-up', 'side', W, H);
    expect(cues.size).toBeGreaterThanOrEqual(6);
  });
  it('is only judged from the side', () => {
    for (const view of ['oblique', 'frontal'] as const) expect(ids(clip(60, t => pushUp(30, rep(t))), 'push-up', view)).toEqual([]);
  });
  it('leaves out getting up after the last repetition, and a bent knee', () => {
    expect(ids(clip(80, t => t < 5 ? pushUp(0, rep(t)) : pushUp(40, 0)), 'push-up', 'side')).toEqual([]);
    expect(ids(clip(60, t => pushUp(30, rep(t), 80)), 'push-up', 'side')).toEqual([]);
  });
  it('does not react to a single odd frame', () => {
    expect(ids(clip(60, t => pushUp(Math.abs(t - 3) < .05 ? 60 : 0, rep(t))), 'push-up', 'side')).toEqual([]);
  });
});

describe('biceps curl prompts (ADR-181)', () => {
  const wave = (t: number, size: number) => size / 2 * Math.sin(t * Math.PI);
  it('names a swinging trunk and a moving upper arm', () => {
    expect(ids(clip(80, t => curl(wave(t, 18), wave(t, 18))), 'bicep-curl', 'side')).toEqual(['curl-swing']);
    expect(ids(clip(80, t => curl(0, 25 + wave(t, 45))), 'bicep-curl', 'oblique')).toEqual(['curl-arm']);
  });
  it('says nothing about a steady curl, or one that leans all the time', () => {
    expect(ids(clip(80, t => curl(wave(t, 8), wave(t, 20))), 'bicep-curl', 'side')).toEqual([]);
    expect(ids(clip(80, () => curl(15, 0)), 'bicep-curl', 'frontal')).toEqual([]);
  });
  it('front: names a lean away from the usual position', () => {
    expect(ids(clip(80, t => curl(t > 4 && t < 6 ? 14 : 0, 0)), 'bicep-curl', 'frontal')).toEqual(['curl-lean']);
  });
  it('picking up the weights is not a swing', () => {
    expect(ids(clip(80, t => curl(t < 2 ? 70 : 0, 0)), 'bicep-curl', 'side')).toEqual([]);
  });
  it('untracked frames and other exercises give nothing', () => {
    const lost = clip(80, t => curl(wave(t, 18), 0)).map(s => ({ ...s, tracking: { ...s.tracking, accepted: false } }));
    expect(ids(lost, 'bicep-curl', 'side')).toEqual([]);
    expect(ids(clip(80, t => curl(wave(t, 18), 0)), 'shoulder-press', 'side')).toEqual([]);
  });
});
