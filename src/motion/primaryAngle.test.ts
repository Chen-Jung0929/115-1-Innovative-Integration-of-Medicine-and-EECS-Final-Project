import { describe, expect, it } from 'vitest';
import { defaultChartMetric, primarySource } from './primaryAngle';

describe('primarySource (ADR-109)', () => {
  it('keeps the 2D angle for side clips even when a 3D value exists', () => {
    expect(primarySource('side', 95)).toBe('2d');
  });
  it('uses the 3D skeleton angle for frontal and oblique clips', () => {
    expect(primarySource('frontal', 105)).toBe('3d');
    expect(primarySource('oblique', 0)).toBe('3d');
  });
  it('falls back to 2D when there is no 3D value or the view is unknown', () => {
    expect(primarySource('frontal', null)).toBe('2d');
    expect(primarySource('oblique', undefined)).toBe('2d');
    expect(primarySource('frontal', Number.NaN)).toBe('2d');
    expect(primarySource(null, 100)).toBe('2d');
    expect(primarySource(undefined, 100)).toBe('2d');
  });
});

describe('defaultChartMetric', () => {
  it('shows 3D curves for frontal/oblique clips with 3D points, else 2D', () => {
    expect(defaultChartMetric('frontal', true)).toBe('knee3d');
    expect(defaultChartMetric('oblique', true)).toBe('knee3d');
    expect(defaultChartMetric('side', true)).toBe('knee');
    expect(defaultChartMetric('frontal', false)).toBe('knee');
    expect(defaultChartMetric(null, true)).toBe('knee');
  });
});
