import { describe, expect, it } from 'vitest';
import { defaultChartMetric, flexionSource, primarySource } from './primaryAngle';

describe('primarySource (ADR-113)', () => {
  it('keeps the 2D angle for side clips even when a 3D value exists', () => {
    expect(primarySource('side', 95)).toBe('2d');
  });
  it('uses the 3D skeleton angle for frontal and oblique clips', () => {
    expect(primarySource('frontal', 105)).toBe('3d');
    expect(primarySource('oblique', 0)).toBe('3d');
  });
  it('falls back to 2D when there is no 3D value, and only then for an unknown view (ADR-171)', () => {
    expect(primarySource('frontal', null)).toBe('2d');
    expect(primarySource('oblique', undefined)).toBe('2d');
    expect(primarySource('frontal', Number.NaN)).toBe('2d');
    expect(primarySource(null, 100)).toBe('3d');
    expect(primarySource(null, null)).toBe('2d');
  });
});

describe('defaultChartMetric', () => {
  it('shows 3D curves for frontal/oblique clips with 3D points, else 2D', () => {
    expect(defaultChartMetric('frontal', true)).toBe('knee3d');
    expect(defaultChartMetric('oblique', true)).toBe('knee3d');
    expect(defaultChartMetric('side', true)).toBe('knee');
    expect(defaultChartMetric('frontal', false)).toBe('knee');
    expect(defaultChartMetric(null, true)).toBe('knee3d');
  });
  it('ADR-119: follows the big number, so model clips default to the model curve except in side view', () => {
    for (const view of ['frontal', 'oblique', null] as const) {
      expect(defaultChartMetric(view, true, true)).toBe('kneeModel');
      expect(flexionSource(view, true, 10)).toBe('model');
    }
    expect(defaultChartMetric('side', true, true)).toBe('knee');
    expect(defaultChartMetric('frontal', true, false)).toBe('knee3d');
  });
});

describe('flexionSource (ADR-114, squat uploads)', () => {
  it('every view but side uses the model when the clip has model values (ADR-115)', () => {
    expect(flexionSource('oblique', true, 50)).toBe('model');
    expect(flexionSource('frontal', true, 50)).toBe('model');
    expect(flexionSource('frontal', true, null)).toBe('model');
    expect(flexionSource('side', true, 50)).toBe('2d');
    expect(flexionSource(null, true, 50)).toBe('model');
    expect(flexionSource(undefined, true, null)).toBe('model');
  });
  it('falls back to ADR-113 when the clip has no model values', () => {
    expect(flexionSource('oblique', false, 50)).toBe('3d');
    expect(flexionSource('frontal', false, 50)).toBe('3d');
    expect(flexionSource('oblique', false, null)).toBe('2d');
    expect(flexionSource(null, false, 50)).toBe('3d');
  });
});
