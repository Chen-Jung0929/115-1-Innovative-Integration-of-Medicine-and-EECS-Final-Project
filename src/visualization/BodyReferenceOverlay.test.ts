import { describe, expect, it } from 'vitest';
import type { Landmark } from '../domain/analysis';
import { humanPose, makeSample } from '../test/fixtures';
import { acrossTrunkRatio, drawBodyReferences, offFeet, referenceView } from './BodyReferenceOverlay';
import { viewRatio } from '../biomechanics/lateral';

const v = (x: number, y: number): Landmark => ({ x, y, visibility: 1 });
const pose = (ls: Landmark, rs: Landmark, lh: Landmark, rh: Landmark) => { const p = humanPose(); p[11] = ls; p[12] = rs; p[23] = lh; p[24] = rh; return p; };

describe('names of the body lines', () => {
  const ink = new Proxy({}, { get: () => () => undefined, set: () => true }) as CanvasRenderingContext2D;
  const names = (p: Landmark[]) => drawBodyReferences(ink, makeSample({ landmarks: p }), 100, 100).map(w => w.text);
  it('names exactly the lines drawn for that view', () => {
    expect(names(pose(v(.60, .30), v(.40, .30), v(.57, .60), v(.43, .60)))).toEqual(['肩線', '髖關節連線', '身體中線']);
    expect(names(pose(v(.50, .30), v(.51, .30), v(.50, .60), v(.51, .60)))).toEqual(['上身']);
    const hidden = pose({ ...v(.60, .30), visibility: 0 }, v(.40, .30), v(.57, .60), v(.43, .60));
    expect(names(hidden)).toEqual(['髖關節連線']);
  });
});

describe('reference-line view for any movement (ADR-141)', () => {
  it('a push-up filmed side-on (body horizontal, shoulders spread along it) is a side view', () => {
    // Shoulders 0.12 apart along the body (perspective), hips 0.32 further along: the upright rule reads it as not side.
    const p = pose(v(.30, .50), v(.42, .51), v(.62, .49), v(.74, .50));
    expect(viewRatio(p, 100, 100)!).toBeGreaterThan(0.3);
    expect(acrossTrunkRatio(p, 100, 100)!).toBeLessThan(0.1);
    expect(referenceView(p, 100, 100)).toBe('side');
  });
  it('a lying body seen a little from above (ratio just over the side limit) is still a side view', () => {
    const p = pose(v(.30, .46), v(.31, .56), v(.62, .48), v(.63, .58)); // ≈0.31 across a horizontal trunk
    expect(acrossTrunkRatio(p, 100, 100)!).toBeGreaterThan(0.3);
    expect(referenceView(p, 100, 100)).toBe('side');
  });
  it('a lying body seen from the head end or above, shoulders wide across the trunk, is not side', () => {
    const p = pose(v(.30, .35), v(.32, .65), v(.62, .40), v(.64, .60)); // ≈0.9 across the trunk
    expect(referenceView(p, 100, 100)).toBe('frontal');
  });
  it('an upright body reads the same as the usual ratio', () => {
    const p = pose(v(.40, .30), v(.60, .30), v(.43, .60), v(.57, .60));
    expect(acrossTrunkRatio(p, 100, 100)!).toBeCloseTo(viewRatio(p, 100, 100)!, 6);
    expect(referenceView(p, 100, 100)).not.toBe('side');
  });
  it('an upright side view stays side', () => {
    const p = pose(v(.50, .30), v(.51, .30), v(.50, .60), v(.51, .60));
    expect(referenceView(p, 100, 100)).toBe('side');
  });
});

describe('a frame without a person', () => {
  it('is not lying down, and does not throw (the key under the video asks this on every frame)', () => {
    expect(offFeet([], 100, 100)).toBe(false);
    expect(referenceView([], 100, 100)).toBeNull();
  });
});
