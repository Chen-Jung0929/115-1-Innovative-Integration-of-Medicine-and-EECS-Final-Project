import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Landmark, Sample } from '../domain/analysis';
import { fitWorldToImage, FIT_LANDMARKS, project, type Affine } from './pelvisProjection';
import { parseEnhancerWeights, type EnhancerMeta } from './pelvisEnhancer';
import { createPelvicTracker, pelvisAtTime, type PelvicPoint } from '../motion/pelvicTilt';
import { makeSample } from '../test/fixtures';

const W = 810, H = 1440;
const A: Affine = [[420, 30, -60, 405], [-15, 410, 25, 700]];
/** Landmarks whose image position is exactly A · world (normalized by the frame size). */
function posed(world: Record<number, [number, number, number]>, visibility = 0.9): Landmark[] {
  const lm: Landmark[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.1 }));
  for (const [k, w] of Object.entries(world)) { const p = project(A, w); lm[Number(k)] = { x: p.x / W, y: p.y / H, visibility, world: w }; }
  return lm;
}
const body: Record<number, [number, number, number]> = {
  11: [0.02, -0.5, 0.1], 12: [-0.02, -0.5, -0.12], 23: [0.0, 0.0, 0.09], 24: [0.0, 0.0, -0.09], 25: [0.05, 0.42, 0.1], 26: [0.06, 0.41, -0.1],
  27: [0.0, 0.84, 0.1], 28: [0.01, 0.83, -0.1], 29: [-0.05, 0.88, 0.1], 30: [-0.05, 0.88, -0.1], 31: [0.15, 0.9, 0.1], 32: [0.15, 0.9, -0.1],
};

describe('world → image projection for the estimated pelvis points (ADR-103)', () => {
  it('recovers an exact affine camera and projects a new point onto the right pixel', () => {
    const fit = fitWorldToImage(posed(body), W, H)!;
    const q: [number, number, number] = [0.12, -0.05, 0.08]; // a point that is not one of the fitted landmarks (≈ ASIS)
    const want = project(A, q), got = project(fit, q);
    expect(Math.hypot(got.x - want.x, got.y - want.y)).toBeLessThan(3); // pixels (depth ridge bias only)
  });
  it('side view: only near-side points visible (almost no depth spread) still projects near-side points closely', () => {
    const near = Object.fromEntries(Object.entries(body).filter(([k]) => Number(k) % 2 === 1)) as Record<number, [number, number, number]>;
    const lm = posed(near); // odd indices = left side only (6 points)
    const fit = fitWorldToImage(lm, W, H)!;
    const q: [number, number, number] = [0.12, -0.05, 0.1]; // same depth as the near side
    const want = project(A, q), got = project(fit, q);
    expect(Math.hypot(got.x - want.x, got.y - want.y)).toBeLessThan(2);
  });
  it('side view with noisy model depth: the depth ridge keeps the projected point near the truth', () => {
    const near = Object.fromEntries(Object.entries(body).filter(([k]) => Number(k) % 2 === 1)) as Record<number, [number, number, number]>;
    const lm = posed(near);
    // Depth noise of a few cm on the world points only (image points stay true), like MediaPipe's side-view depth.
    const noise = [0.04, -0.03, 0.05, -0.04, 0.03, -0.05];
    let k = 0;
    const noisy = lm.map((p, i) => p.world && i % 2 === 1 ? { ...p, world: [p.world[0], p.world[1], p.world[2] + noise[k++ % noise.length]!] as [number, number, number] } : p);
    const fit = fitWorldToImage(noisy, W, H)!;
    const q: [number, number, number] = [0.12, -0.05, 0.1];
    const want = project(A, q), got = project(fit, q);
    expect(Math.hypot(got.x - want.x, got.y - want.y)).toBeLessThan(15); // pixels on an 810 × 1440 frame
  });
  it('too few confident points → null (nothing is drawn)', () => {
    const lm = posed(body).map((p, i) => FIT_LANDMARKS.slice(0, 7).includes(i as never) ? { ...p, visibility: 0.2 } : p);
    expect(fitWorldToImage(lm, W, H)).toBeNull();
  });
  it('tracker returns the pelvis points in MediaPipe world coordinates, next to the hip landmarks', () => {
    const meta = JSON.parse(readFileSync(resolve('public/enhancer/meta.json'), 'utf8')) as EnhancerMeta;
    const bin = readFileSync(resolve('public/enhancer/weights.bin'));
    const weights = parseEnhancerWeights(meta, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
    const fx = JSON.parse(readFileSync(resolve('src/test/fixtures/pelvisEnhancer.synthetic.json'), 'utf8')) as { indices: number[]; world: number[][][] };
    const lm: Landmark[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.9 }));
    fx.indices.forEach((i, k) => { lm[i] = { ...lm[i]!, world: fx.world[0]![k] as [number, number, number] }; });
    const tr = createPelvicTracker(weights, { heightCm: 172, massKg: 66 });
    expect(tr.lastPelvis()).toBeNull();
    tr.push(0, { landmarks: lm });
    const p = tr.lastPelvis()!;
    const hipMid = [0, 1, 2].map(d => (lm[23]!.world![d]! + lm[24]!.world![d]!) / 2);
    const asisMid = [0, 1, 2].map(d => (p.LASIS[d]! + p.RASIS[d]!) / 2);
    expect(Math.hypot(...asisMid.map((v, d) => v - hipMid[d]!))).toBeLessThan(0.2); // metres, same frame as the landmarks
    expect(p.LASIS[1]).toBeLessThan(hipMid[1]! + 0.05); // MediaPipe y points down: ASIS is not far below the hip joints
  });
  it('display interpolation follows smoothedSample rules and falls back to the shown sample', () => {
    const s0 = makeSample({ sampleIndex: 0, sourceTimeMs: 0 }), s1 = makeSample({ sampleIndex: 1, sourceTimeMs: 100 });
    const pt = (x: number) => ({ RASIS: [x, 0, 0], LASIS: [x, 0, 0], RPSIS: [x, 0, 0], LPSIS: [x, 0, 0] }) as NonNullable<PelvicPoint['pelvis']>;
    const map = new Map<number, PelvicPoint>([[0, { changeDeg: 0, reason: null, pelvis: pt(0) }], [1, { changeDeg: 0, reason: null, pelvis: pt(1) }]]);
    expect(pelvisAtTime([s0, s1], map, 25, s0, 150)!.RASIS[0]).toBeCloseTo(0.25, 9);
    expect(pelvisAtTime([s0, s1], map, 25, s0, 50)!.RASIS[0]).toBe(0); // gap too long: the shown sample's own points
    const untracked: Sample = { ...s1, tracking: { ...s1.tracking, accepted: false } };
    expect(pelvisAtTime([s0, untracked], map, 25, s0, 150)!.RASIS[0]).toBe(0);
  });
});
