import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Landmark } from '../domain/analysis';
import { createLstm, enhancerInput, parseEnhancerWeights, pelvisMarkers, sagittalTilt, shoulderAnkle, upWorld, worldScale, type EnhancerMeta } from './pelvisEnhancer';
import { createPelvicTracker } from '../motion/pelvicTilt';

const meta = JSON.parse(readFileSync(resolve('public/enhancer/meta.json'), 'utf8')) as EnhancerMeta;
const bin = readFileSync(resolve('public/enhancer/weights.bin'));
const weights = parseEnhancerWeights(meta, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
// Synthetic squat-like sequence (no participant data) with expected outputs from the Python numpy port.
const fx = JSON.parse(readFileSync(resolve('src/test/fixtures/pelvisEnhancer.synthetic.json'), 'utf8')) as {
  fps: number; heightM: number; massKg: number; indices: number[]; world: number[][][]; scale: number; expected: Record<'RASIS' | 'LASIS' | 'RPSIS' | 'LPSIS', number[][]>; tiltDeg: number[];
};
const frames: Landmark[][] = fx.world.map(f => { const lm: Landmark[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.9 })); fx.indices.forEach((i, k) => { lm[i] = { ...lm[i]!, world: f[k] as [number, number, number] }; }); return lm; });

describe('marker-enhancer TypeScript port (ADR-101)', () => {
  it('weights file has the expected layout (4 × LSTM128 + dense 105)', () => {
    expect(weights.layers.map(l => [l.input, l.units])).toEqual([[47, 128], [128, 128], [128, 128], [128, 128]]);
    expect(weights.out).toBe(105);
  });
  it('anthropometric scale matches the Python port', () => {
    expect(worldScale(frames.map(f => shoulderAnkle(upWorld(f)!)), fx.heightM)).toBeCloseTo(fx.scale, 10);
  });
  it('pelvis markers match the Python port to < 0.1 mm on every frame', () => {
    const lstm = createLstm(weights);
    let worst = 0;
    frames.forEach((f, t) => {
      const { x, midHip } = enhancerInput(upWorld(f)!, fx.scale, fx.heightM, fx.massKg, weights);
      const m = pelvisMarkers(lstm.step(x), midHip, fx.heightM);
      for (const k of ['RASIS', 'LASIS', 'RPSIS', 'LPSIS'] as const) worst = Math.max(worst, Math.hypot(...m[k].map((v, d) => v - fx.expected[k][t]![d]!)));
      expect(sagittalTilt(m)).toBeCloseTo(fx.tiltDeg[t]!, 3);
    });
    expect(worst).toBeLessThan(1e-4); // metres
  });
  it('tracker at the model rate (60 Hz input) reproduces the same tilt sequence', () => {
    const tr = createPelvicTracker(weights, { heightCm: fx.heightM * 100, massKg: fx.massKg }, fx.scale, false); // no priming: same cold start as the Python run
    frames.forEach((f, t) => expect(tr.push(t * 1000 / fx.fps, { landmarks: f })).toBeCloseTo(fx.tiltDeg[t]!, 3));
  });
  it('a missing world point restarts the sequence and returns null (never 0)', () => {
    const tr = createPelvicTracker(weights, { heightCm: 170, massKg: 65 }, 1);
    const broken: Landmark[] = frames[0]!.map((p, i) => i === 23 ? { x: p.x, y: p.y, visibility: p.visibility } : p);
    expect(tr.push(0, { landmarks: broken })).toBeNull();
    expect(tr.push(16, { landmarks: frames[0]! })).not.toBeNull();
  });
});
