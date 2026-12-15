import type { Landmark } from '../domain/analysis';
import { sourcePoints, type Point } from '../biomechanics/knee';

/**
 * Is the person squatting, seen from the front? (ADR-157)
 *
 * From the front a bent knee points at the camera, so the 2D knee angle stays near straight: it passed 30° in only a
 * fifth of the samples where it mattered. The hips do come down: hip height above the ankles, in shoulder widths (so
 * stepping nearer or further does not count), against the highest of the last ten seconds. On 7 lab people below 92 %
 * was true for 0.2 % of the samples with knees under 20° and for 96 % of those at 45° or more (motion capture).
 * Causal; someone who has not stood up yet counts as standing.
 */
export const FRONTAL_SQUAT_POLICY = { version: 'frontal-hip-drop-v1', squatHeight: 0.92, windowMs: 10_000 } as const;

export function createFrontalSquat(width: number, height: number, policy = FRONTAL_SQUAT_POLICY) {
  let recent: { timeMs: number; h: number }[] = [];
  return (timeMs: number, landmarks: readonly Landmark[], frontal: boolean): boolean => {
    if (!frontal) { recent = []; return false; }
    recent = recent.filter(r => r.timeMs < timeMs && timeMs - r.timeMs <= policy.windowMs);
    const p = sourcePoints(landmarks, [11, 12, 23, 24, 27, 28], width, height);
    if (typeof p === 'string') return false;
    const [ls, rs, lh, rh, la, ra] = p as [Point, Point, Point, Point, Point, Point];
    const h = (la.y + ra.y - lh.y - rh.y) / 2 / Math.hypot(ls.x - rs.x, ls.y - rs.y);
    if (!Number.isFinite(h)) return false;
    recent.push({ timeMs, h });
    return h < policy.squatHeight * Math.max(...recent.map(r => r.h));
  };
}
