import { describe, expect, it } from 'vitest';
import { activityFeatures, classifyFeatures, FEATURE_NAMES, plausible, recogniseActivity, recogniseSegments, modelRuleAt, segmentAt, squatRuleAt, type ActivityModel, type ActivitySegment } from './activityModel';
import { ACTIVITY_MODEL } from './activityWeights';

describe('exercise recognition model', () => {
  it('shipped weights match the feature list', () => {
    const d = FEATURE_NAMES.length;
    expect(ACTIVITY_MODEL.mean).toHaveLength(d);
    expect(ACTIVITY_MODEL.scale).toHaveLength(d);
    const hidden = ACTIVITY_MODEL.hidden!;
    expect(hidden.weights.every(row => row.length === d)).toBe(true);
    expect(hidden.bias).toHaveLength(hidden.weights.length);
    expect(ACTIVITY_MODEL.weights.every(row => row.length === hidden.weights.length)).toBe(true);
    expect(ACTIVITY_MODEL.bias).toHaveLength(ACTIVITY_MODEL.labels.length);
    expect(ACTIVITY_MODEL.weights).toHaveLength(ACTIVITY_MODEL.labels.length);
  });
  it('does not guess when the body was rarely found', () => {
    expect(activityFeatures([{ sourceTimeMs: 0, landmarks: null }], 100, 100)).toBeNull();
    expect(recogniseActivity([], 100, 100, ACTIVITY_MODEL)).toBeNull();
  });
  it('returns no activity below the confidence floor', () => {
    const flat: ActivityModel = { labels: ['bicep-curl', 'push-up'], mean: [0], scale: [1], weights: [[0], [0]], bias: [0, 0], minProbability: .6 };
    expect(classifyFeatures([1], flat)).toMatchObject({ activity: null, probability: .5 });
    const sure: ActivityModel = { ...flat, bias: [3, 0] };
    expect(classifyFeatures([1], sure).activity).toBe('bicep-curl');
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

describe('body-mechanics guard', () => {
  const x = (kneeRange: number, shoulderTravel: number) => {
    const v = new Array(FEATURE_NAMES.length).fill(0);
    v[FEATURE_NAMES.indexOf('knee.p10')] = 170 - kneeRange; v[FEATURE_NAMES.indexOf('knee.p90')] = 170;
    v[FEATURE_NAMES.indexOf('shoulderHeight.p10')] = 2.5 - shoulderTravel; v[FEATURE_NAMES.indexOf('shoulderHeight.p90')] = 2.5;
    return v;
  };
  it('a deep knee bend with the whole body lowering is a leg exercise, whatever the arms do', () => {
    expect(plausible(x(30, .7), 'squat')).toBe(true);
    expect(plausible(x(30, .7), 'side-bend')).toBe(false);
    expect(plausible(x(30, .7), 'bicep-curl')).toBe(false);
  });
  it('knees and shoulders that barely move are not a squat or sit-to-stand', () => {
    expect(plausible(x(5, .2), 'squat')).toBe(false);
    expect(plausible(x(5, .2), 'sit-to-stand')).toBe(false);
    expect(plausible(x(5, .2), 'bicep-curl')).toBe(true);
  });
});


describe('segments', () => {
  // A person standing still; the knee is pushed forward (bent) from `bendFromMs` on.
  const frames = (ms: number, bendFromMs = Infinity) => Array.from({ length: ms / 100 }, (_, i) => {
    const bent = i * 100 >= bendFromMs, jitter = (i % 7) * .001;
    const l = Array.from({ length: 33 }, () => ({ x: .5, y: .3, visibility: 1 }));
    for (const s of [0, 1]) {
      l[11 + s] = { x: .45 + .1 * s, y: .25 + jitter, visibility: 1 }; l[13 + s] = { x: .45 + .1 * s, y: .38, visibility: 1 };
      l[15 + s] = { x: .45 + .1 * s, y: .5, visibility: 1 }; l[23 + s] = { x: .47 + .06 * s, y: .5, visibility: 1 };
      l[25 + s] = { x: (bent ? .6 : .47) + .06 * s, y: .7, visibility: 1 }; l[27 + s] = { x: .47 + .06 * s, y: .9, visibility: 1 };
    }
    return { sourceTimeMs: i * 100, landmarks: l };
  });
  const k = FEATURE_NAMES.indexOf('knee.mean');
  const model: ActivityModel = { labels: ['bicep-curl', 'push-up'], mean: FEATURE_NAMES.map(() => 0), scale: FEATURE_NAMES.map(() => 1),
    weights: [FEATURE_NAMES.map((_, j) => j === k ? .2 : 0), FEATURE_NAMES.map(() => 0)], bias: [-30, 0], minProbability: .5 };
  it('a short recording is one segment', () => {
    const segs = recogniseSegments(frames(6000), 100, 100, model);
    expect(segs).toHaveLength(1);
    expect(segs[0]!.activity).toBe('bicep-curl');
  });
  it('a recording that changes exercise half-way is split near the change', () => {
    const segs = recogniseSegments(frames(40000, 20000), 100, 100, model);
    expect(segs.map(s => s.activity)).toEqual(['bicep-curl', 'push-up']);
    expect(Math.abs(segs[1]!.startMs - 20000)).toBeLessThanOrEqual(4000);
    expect(segmentAt(segs, 5000)!.activity).toBe('bicep-curl');
    expect(segmentAt(segs, 35000)!.activity).toBe('push-up');
    expect(segmentAt(segs, 99999)!.activity).toBe('push-up');
  });
  it('reads unnamed standing by the squat rule when the clip has squats, and keeps other exercises apart', () => {
    const seg = (startMs: number, activity: 'squat' | 'bicep-curl' | null) => ({ startMs, endMs: startMs + 10000, activity, probability: 1 });
    const at = (parts: Parameters<typeof seg>[1][], usedLive = false) => parts.map((_, i) => squatRuleAt(parts.map((a, k) => seg(k * 10000, a)), i * 10000 + 1, usedLive));
    expect(at([null, 'squat', 'bicep-curl'])).toEqual([true, true, false]);
    expect(at([null, 'bicep-curl'])).toEqual([false, false]);
    expect(at([null, 'bicep-curl'], true)).toEqual([true, false]);
    expect(squatRuleAt([], 0)).toBe(false);
    expect(squatRuleAt([], 0, true)).toBe(true);
  });
  it('the angle model reads the movements it learned and nothing else', () => {
    const at = (parts: ActivitySegment['activity'][], usedLive = false) => parts.map((_, i) => modelRuleAt(parts.map((activity, k) => ({ startMs: k * 10000, endMs: k * 10000 + 10000, activity, probability: 1 })), i * 10000 + 1, usedLive));
    expect(at(['squat', 'sit-to-stand', 'walking', 'lunge', 'leg-raise', 'arm-raise', 'jump-landing'])).toEqual(Array(7).fill(true));
    expect(at(['push-up', 'bicep-curl', 'shoulder-press', 'bent-over-row', null], false)).toEqual(Array(5).fill(false));
    expect(at([null, 'lunge', 'push-up'])).toEqual([true, true, false]); // standing before the lunges does not switch source
    expect(at(['push-up', null], true)).toEqual([false, true]);
    expect(modelRuleAt([], 0)).toBe(false);
  });
  it('a hidden layer clips below zero before the output layer', () => {
    const m: ActivityModel = { labels: ['bicep-curl', 'push-up'], mean: [1], scale: [2], hidden: { weights: [[1], [-1]], bias: [0, 0] }, weights: [[4, 0], [0, 4]], bias: [0, 0], minProbability: .5 };
    expect(classifyFeatures([3], m).activity).toBe('bicep-curl'); // standardised 1 → hidden [1, 0]
    expect(classifyFeatures([-1], m).activity).toBe('push-up');
  });
  it('a walk seen from the front may keep its name although the knees hardly bend in the picture', () => {
    const still = FEATURE_NAMES.map(() => 0);
    expect(plausible(still, 'walking')).toBe(true);
    for (const a of ['squat', 'sit-to-stand', 'lunge', 'jump-landing'] as const) expect(plausible(still, a)).toBe(false);
  });
  it('no body, no segments', () => {
    expect(recogniseSegments([], 100, 100, model)).toEqual([]);
  });
});
