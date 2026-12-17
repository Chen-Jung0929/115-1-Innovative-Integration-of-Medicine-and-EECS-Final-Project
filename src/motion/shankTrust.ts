import type { Landmark } from '../domain/analysis';
import { sourcePoints, type Point } from '../biomechanics/knee';

/**
 * Is the near shank (knee → ankle) believable in this side-view sample? (ADR-157)
 *
 * In a squat the foot stays put and the shank keeps roughly its standing length in the picture. In dark clips the
 * ankle point jumps at the bottom, and the shank lean then says the opposite from one sample to the next. A sample is
 * not trusted when the ankle is further from its last standing place, or the shank much shorter or longer than when
 * standing. The limits are just outside everything measured on 14 well-lit lab clips (OpenCap LabValidation, side
 * camera, deepest part): length 0.71–1.26 of standing, ankle moved at most 0.27 shank. After a bad sample the shank is
 * trusted again only when it has been good for `recoverMs`, so line and number do not blink while the point jumps.
 * Causal. Without a standing reference yet, the sample is trusted (nothing to compare with).
 */
export const SHANK_TRUST_POLICY = { version: 'shank-trust-v1', standMaxFlexDeg: 20, standSamples: 5, minLength: 0.7, maxLength: 1.3, ankleMovedShank: 0.35, recoverMs: 500 } as const;

const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1]!;

export function createShankTrust(width: number, height: number, policy = SHANK_TRUST_POLICY) {
  let side: 'left' | 'right' | null = null, standing: { ankle: Point; length: number }[] = [], lastMs = -Infinity, badMs = -Infinity;
  return (timeMs: number, landmarks: readonly Landmark[], near: 'left' | 'right' | null, nearFlexDeg: number | null): boolean => {
    if (timeMs < lastMs || (near && near !== side)) { standing = []; side = near; badMs = -Infinity; }
    lastMs = timeMs;
    if (!near) return true;
    const p = sourcePoints(landmarks, near === 'left' ? [25, 27] : [26, 28], width, height);
    if (typeof p === 'string') { badMs = timeMs; return false; }
    const [knee, ankle] = p as [Point, Point], length = Math.hypot(knee.x - ankle.x, knee.y - ankle.y);
    if (nearFlexDeg !== null && nearFlexDeg <= policy.standMaxFlexDeg) {
      standing = [...standing, { ankle, length }].slice(-policy.standSamples);
      badMs = -Infinity;
      return true;
    }
    if (standing.length < policy.standSamples) return true;
    const ref = median(standing.map(s => s.length)), x = median(standing.map(s => s.ankle.x)), y = median(standing.map(s => s.ankle.y));
    if (!(length >= policy.minLength * ref && length <= policy.maxLength * ref && Math.hypot(ankle.x - x, ankle.y - y) <= policy.ankleMovedShank * ref)) badMs = timeMs;
    return timeMs - badMs >= policy.recoverMs;
  };
}
