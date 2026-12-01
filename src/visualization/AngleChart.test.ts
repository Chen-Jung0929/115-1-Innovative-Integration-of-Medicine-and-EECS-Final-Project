import { expect, it } from 'vitest';
import { CHART_METRICS, FLEX_MIN } from './AngleChart';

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
