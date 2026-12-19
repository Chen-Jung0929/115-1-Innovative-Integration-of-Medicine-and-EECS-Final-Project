import { expect, it } from 'vitest';
import type { Sample } from '../domain/analysis';
import { CHART_METRICS, FLEX_MIN, trunkCurveName } from './AngleChart';

it('ADR-100: flexion axis starts at 0 unless a signed value dips below it, then extends in 10° steps', () => {
  expect(FLEX_MIN(0)).toBe(0);
  expect(FLEX_MIN(9.3)).toBe(0);
  expect(FLEX_MIN(-0.4)).toBe(-10);
  expect(FLEX_MIN(-12)).toBe(-20);
  expect(FLEX_MIN(Number.NaN)).toBe(0);
  expect(CHART_METRICS.knee.domain[0]).toBe(FLEX_MIN);
  expect(CHART_METRICS.hip.domain[0]).toBe(FLEX_MIN);
  expect(CHART_METRICS.knee3d.domain[0]).toBe(0); // experimental 3D stays unsigned
});

it('ADR-181: the trunk curve says where it was read, also when a clip holds both and when the 3D part is not drawn', () => {
  const samples = [0, 1, 2].map(sampleIndex => ({ sampleIndex, tracking: { accepted: true } })) as Sample[];
  expect(trunkCurveName(samples, 'side')).toBe('上身前傾');
  expect(trunkCurveName(samples, 'oblique')).toBe('上身前傾（3D 估計）');
  expect(trunkCurveName(samples, () => 'oblique')).toBe('上身前傾（3D 估計）');
  const mixed = (s: Sample) => s.sampleIndex ? 'oblique' as const : 'side' as const;
  expect(trunkCurveName(samples, mixed)).toBe('上身前傾（部分是 3D 估計）');
  expect(trunkCurveName(samples, mixed, s => s.sampleIndex === 0)).toBe('上身前傾（3D 估計）'); // the push-up part has no value
});
