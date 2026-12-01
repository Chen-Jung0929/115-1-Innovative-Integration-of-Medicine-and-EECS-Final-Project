import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Landmark, Sample } from '../domain/analysis';
import { parseEnhancerWeights, type EnhancerMeta } from '../biomechanics/pelvisEnhancer';
import { clampBody, createLiveBaseline, createPelvicTracker, sessionPelvicTilt, sessionPelvicTiltAsync, standingBaseline } from './pelvicTilt';
import { makeSample } from '../test/fixtures';

const meta = JSON.parse(readFileSync(resolve('public/enhancer/meta.json'), 'utf8')) as EnhancerMeta;
const bin = readFileSync(resolve('public/enhancer/weights.bin'));
const weights = parseEnhancerWeights(meta, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
const fx = JSON.parse(readFileSync(resolve('src/test/fixtures/pelvisEnhancer.synthetic.json'), 'utf8')) as { fps: number; indices: number[]; world: number[][][]; scale: number; tiltDeg: number[] };
const frame = (t: number): Landmark[] => { const lm: Landmark[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.9 })); fx.indices.forEach((i, k) => { lm[i] = { ...lm[i]!, world: fx.world[t]![k] as [number, number, number] }; }); return lm; };
const body = { heightCm: 172, massKg: 66 };
// Knee proxy: 180 - interior. Frames near the start/end of the synthetic squat are "standing" (depth ≈ 0).
const knee = (t: number) => { const d = 0.5 * (1 - Math.cos(2 * Math.PI * (t / fx.fps) / 1.5)); return 180 - 90 * d; };
const sample = (t: number, extra: Partial<Sample> = {}): Sample => makeSample({ sampleIndex: t, sourceTimeMs: t * 1000 / fx.fps, requestedTimeMs: t * 1000 / fx.fps, landmarks: frame(t), left: { valid: true, rawAngleDeg: knee(t), invalidReasons: [] }, right: { valid: true, rawAngleDeg: knee(t), invalidReasons: [] }, ...extra });

describe('pelvic tilt change from standing (ADR-101)', () => {
  it('standing baseline: median of near-knee ≤ 20° samples, relaxed to 35°, null below 3', () => {
    expect(standingBaseline([{ tilt: 10, knee: 5 }, { tilt: 12, knee: 10 }, { tilt: 30, knee: 90 }, { tilt: 11, knee: 15 }])).toBe(11);
    expect(standingBaseline([{ tilt: 10, knee: 30 }, { tilt: 14, knee: 25 }, { tilt: 12, knee: 33 }, { tilt: 50, knee: 90 }])).toBe(12);
    expect(standingBaseline([{ tilt: 10, knee: 5 }, { tilt: 30, knee: 90 }])).toBeNull();
  });
  it('10 Hz samples stepped at 60 Hz by interpolation stay close to the 60 Hz result', () => {
    const full = createPelvicTracker(weights, body, fx.scale, false), sparse = createPelvicTracker(weights, body, fx.scale, false);
    const ref = fx.world.map((_, t) => full.push(t * 1000 / fx.fps, { landmarks: frame(t) })!);
    let worst = 0;
    for (let t = 0; t < fx.world.length; t += 6) { const v = sparse.push(t * 1000 / fx.fps, { landmarks: frame(t) })!; if (t >= 12) worst = Math.max(worst, Math.abs(v - ref[t]!)); }
    expect(worst).toBeLessThan(1.5);
  });
  it('session series: change is relative to the standing frames, shown only in side view, never 0 for missing', async () => {
    const samples = fx.world.map((_, t) => sample(t));
    const m = sessionPelvicTilt(samples, weights, body, () => true);
    const standing = samples.filter(s => 180 - (s.left as { rawAngleDeg: number }).rawAngleDeg <= 20).map(s => m.get(s.sampleIndex)!.changeDeg!);
    const sorted = [...standing].sort((a, b) => a - b);
    expect(Math.abs(sorted.length % 2 ? sorted[(sorted.length - 1) / 2]! : (sorted[sorted.length / 2 - 1]! + sorted[sorted.length / 2]!) / 2)).toBeLessThan(1e-9);
    expect(m.get(45)!.changeDeg).toBeGreaterThan(5); // deepest frame: pelvis tilts forward relative to standing
    const notSide = sessionPelvicTilt(samples, weights, body, () => false);
    expect(notSide.get(45)).toEqual({ changeDeg: null, reason: 'not-side' });
    const async = await sessionPelvicTiltAsync(samples, weights, body, () => true);
    expect(async!.get(45)!.changeDeg).toBeCloseTo(m.get(45)!.changeDeg!, 9);
  });
  it('untracked samples and missing world points are null with a reason; no standing frames → baseline pending', () => {
    const samples = fx.world.map((_, t) => sample(t));
    samples[30] = { ...samples[30]!, tracking: { ...samples[30]!.tracking, accepted: false } };
    samples[31] = { ...samples[31]!, landmarks: samples[31]!.landmarks.map(p => ({ x: p.x, y: p.y, visibility: p.visibility })) };
    const m = sessionPelvicTilt(samples, weights, body, () => true);
    expect(m.get(30)).toEqual({ changeDeg: null, reason: 'not-tracked' });
    expect(m.get(31)).toEqual({ changeDeg: null, reason: 'missing-landmark' });
    const deep = fx.world.map((_, t) => sample(t, { left: { valid: true, rawAngleDeg: 90, invalidReasons: [] }, right: { valid: true, rawAngleDeg: 90, invalidReasons: [] } }));
    expect(sessionPelvicTilt(deep, weights, body, () => true).get(10)).toMatchObject({ changeDeg: null, reason: 'baseline-pending' });
  });
  it('live baseline waits for 3 standing side-view samples, then reports the change', () => {
    const b = createLiveBaseline();
    expect(b.update(10, 5, true)).toBeNull();
    expect(b.update(12, 5, true)).toBeNull();
    expect(b.update(11, 5, true)).toBe(0);
    expect(b.update(20, 80, true)).toBe(9);
    expect(b.update(20, 80, false)).toBeNull();
  });
  it('priming: a constant pose gives a stable tilt from the first sample after a (re)start', () => {
    const tr = createPelvicTracker(weights, body, fx.scale);
    const vals = [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000].map(t => tr.push(t, { landmarks: frame(0) })!);
    expect(Math.max(...vals) - Math.min(...vals)).toBeLessThan(0.5);
    const cold = createPelvicTracker(weights, body, fx.scale, false);
    const coldVals = [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000].map(t => cold.push(t, { landmarks: frame(0) })!);
    expect(Math.max(...coldVals) - Math.min(...coldVals)).toBeGreaterThan(1);
  });
  it('samples rejected by human review never get a value', () => {
    const samples = fx.world.map((_, t) => sample(t));
    samples[40] = { ...samples[40]!, review: { label: 'wrong-target', identityId: 'B', reviewerId: 'r' } };
    expect(sessionPelvicTilt(samples, weights, body, () => true).get(40)).toEqual({ changeDeg: null, reason: 'not-tracked' });
  });
  it('body size defaults and clamps', () => {
    expect(clampBody({})).toEqual({ heightCm: 170, massKg: 65 });
    expect(clampBody({ heightCm: 400, massKg: 5 })).toEqual({ heightCm: 230, massKg: 20 });
  });
});
