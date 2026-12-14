import type { Landmark } from '../domain/analysis';
import { classifyView, nearSide } from './lateral';

/**
 * Whether the feet are fully in the picture (field report 2026-12-14: the start light came on while a desk hid
 * the toes, so the toe line was drawn on guessed points).
 *
 * A foot counts when its ankle, heel and toe are each confident (visibility/presence ≥ 0.5, the same bar as every
 * drawn point) and lie inside the picture, with the toe/heel not touching the bottom edge.
 * Front and oblique views need both feet. A side view needs only the foot nearer the camera: the far foot is
 * hidden behind the near leg in a normal side shot (Full model on 12 public side squat videos: far-foot
 * visibility median 0.47, near foot ≥ 0.7 in every sampled frame).
 */
export const FEET_POLICY = { minConfidence: 0.5, bottomMargin: 0.015 } as const;
const FOOT = { left: [27, 29, 31], right: [28, 30, 32] } as const;
export type Foot = keyof typeof FOOT;

export function footInView(landmarks: readonly Landmark[], foot: Foot): boolean {
  return FOOT[foot].every(i => {
    const p = landmarks[i];
    if (!p || ![p.x, p.y, p.visibility].every(Number.isFinite)) return false;
    if (p.visibility < FEET_POLICY.minConfidence || (p.presence !== undefined && p.presence < FEET_POLICY.minConfidence)) return false;
    return p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1 - FEET_POLICY.bottomMargin;
  });
}

/** Feet the view needs, and which of them are not clearly visible. */
export function feetInView(landmarks: readonly Landmark[], width: number, height: number): { ok: boolean; needed: Foot[]; missing: Foot[] } {
  const needed: Foot[] = classifyView(landmarks, width, height) === 'side' ? [nearSide(landmarks)] : ['left', 'right'];
  const missing = needed.filter(f => !footInView(landmarks, f));
  return { ok: missing.length === 0, needed, missing };
}

export const FEET_HINT = '請讓雙腳完整入鏡，並移開遮擋物';
