import type { Landmark } from '../domain/analysis';
import { sourcePoints, type Point } from '../biomechanics/knee';

/**
 * Is the person squatting, seen from the front? (ADR-157)
 *
 * From the front a bent knee points at the camera, so the 2D knee angle stays near straight: it passed 30° in only a
 * fifth of the samples where it mattered. The hips do come down, so both must be clearly lower than usual:
 * - hip height above the ankles in the picture (moving the arms does not change it), and
 * - the same in shoulder widths (stepping away from the camera does not change it).
 * "Usual" is the 85th percentile of the last 20 s, so one noisy sample does not set it. On 7 lab people this held for
 * none of the samples with knees under 20°, 78 % at 45° or more and 93 % at 60° or more (motion capture), and for
 * 0.4 % of the samples of 100 clips of people standing and lifting dumbbells.
 * Causal; someone who has not stood up yet counts as standing, as does one who stays down for most of 20 s.
 */
export const FRONTAL_SQUAT_POLICY = { version: 'frontal-hip-drop-v2', hipHeight: 0.85, hipHeightShoulders: 0.95, usualPercentile: 0.85, windowMs: 20_000 } as const;

const percentile = (v: number[], q: number) => [...v].sort((a, b) => a - b)[Math.round((v.length - 1) * q)]!;

export function createFrontalSquat(width: number, height: number, policy = FRONTAL_SQUAT_POLICY) {
  let recent: { timeMs: number; h: number; rel: number }[] = [];
  return (timeMs: number, landmarks: readonly Landmark[], frontal: boolean): boolean => {
    if (!frontal) { recent = []; return false; }
    recent = recent.filter(r => r.timeMs < timeMs && timeMs - r.timeMs <= policy.windowMs);
    const p = sourcePoints(landmarks, [11, 12, 23, 24, 27, 28], width, height);
    if (typeof p === 'string') return false;
    const [ls, rs, lh, rh, la, ra] = p as [Point, Point, Point, Point, Point, Point];
    const h = (la.y + ra.y - lh.y - rh.y) / 2, rel = h / Math.hypot(ls.x - rs.x, ls.y - rs.y);
    if (!Number.isFinite(rel)) return false;
    recent.push({ timeMs, h, rel });
    const usual = (key: 'h' | 'rel') => percentile(recent.map(r => r[key]), policy.usualPercentile);
    return h < policy.hipHeight * usual('h') && rel < policy.hipHeightShoulders * usual('rel');
  };
}
