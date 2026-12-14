import { describe, expect, it } from 'vitest';
import { activityFeatures, classifyFeatures, FEATURE_NAMES, recogniseActivity, type ActivityModel } from './activityModel';
import { ACTIVITY_MODEL } from './activityWeights';

describe('exercise recognition model', () => {
  it('shipped weights match the feature list', () => {
    const d = FEATURE_NAMES.length;
    expect(ACTIVITY_MODEL.mean).toHaveLength(d);
    expect(ACTIVITY_MODEL.scale).toHaveLength(d);
    expect(ACTIVITY_MODEL.weights.every(row => row.length === d)).toBe(true);
    expect(ACTIVITY_MODEL.weights).toHaveLength(ACTIVITY_MODEL.labels.length);
  });
  it('does not guess when the body was rarely found', () => {
    expect(activityFeatures([{ sourceTimeMs: 0, landmarks: null }], 100, 100)).toBeNull();
    expect(recogniseActivity([], 100, 100, ACTIVITY_MODEL)).toBeNull();
  });
  it('returns no activity below the confidence floor', () => {
    const flat: ActivityModel = { labels: ['squat', 'push-up'], mean: [0], scale: [1], weights: [[0], [0]], bias: [0, 0], minProbability: .6 };
    expect(classifyFeatures([1], flat)).toMatchObject({ activity: null, probability: .5 });
    const sure: ActivityModel = { ...flat, bias: [3, 0] };
    expect(classifyFeatures([1], sure).activity).toBe('squat');
  });
  it('reads a standing person who bends the knees deeply and stands up as squat-like rather than an arm exercise', () => {
    const frames = Array.from({ length: 80 }, (_, i) => {
      const depth = (1 - Math.cos(i / 80 * 4 * 2 * Math.PI)) / 2; // four bend-and-return cycles
      const hipY = .5 + .12 * depth, kneeX = .5 + .1 * depth;
      const l = Array.from({ length: 33 }, () => ({ x: .5, y: .3, visibility: 1 }));
      for (const s of [0, 1]) {
        l[11 + s] = { x: .48 + .06 * depth, y: .22 + .12 * depth, visibility: 1 };
        l[13 + s] = { x: .52 + .06 * depth, y: .36 + .12 * depth, visibility: 1 };
        l[15 + s] = { x: .58 + .06 * depth, y: .36 + .12 * depth, visibility: 1 };
        l[23 + s] = { x: .5 - .08 * depth, y: hipY, visibility: 1 };
        l[25 + s] = { x: kneeX, y: .7, visibility: 1 };
        l[27 + s] = { x: .5, y: .9, visibility: 1 };
      }
      return { sourceTimeMs: i * 100, landmarks: l };
    });
    const g = recogniseActivity(frames, 540, 960, ACTIVITY_MODEL)!;
    const legs = (g.probabilities.squat ?? 0) + (g.probabilities['sit-to-stand'] ?? 0);
    expect(legs).toBeGreaterThan(g.probabilities['bicep-curl'] ?? 0);
    expect(legs).toBeGreaterThan(g.probabilities['shoulder-press'] ?? 0);
  });
});
