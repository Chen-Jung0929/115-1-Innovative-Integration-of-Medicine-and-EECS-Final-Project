import type { Landmark } from '../domain/analysis';
import { classifyView, nearSide } from './lateral';

/**
 * Whether the feet are fully in the picture (field report 2026-12-14: the start light came on while a desk hid
 * the toes, so the toe line was drawn on guessed points).
 *
 * A foot counts when its ankle, heel and toe each have visibility (and presence) ≥ 0.7 and lie inside the picture,
 * with none touching the bottom edge. 0.7 is stricter than the 0.5 used to draw a point: a desk covering the feet
 * of the 004 side clip left the Full model's near-foot points at 0.56–0.71 (Heavy 0.28–0.35), versus ≥ 0.87 uncovered,
 * so 0.5 still drew a toe line on guessed points.
 * A front view needs both feet. Side and oblique views need only the foot nearer the camera; the far foot is
 * normally behind the near leg. Full model on 12 public squat videos per view: near foot ≥ 0.7 in every sampled side
 * frame (far foot median 0.47); both feet ≥ 0.7 in 98 % of front frames.
 */
export const FEET_POLICY = { minConfidence: 0.7, bottomMargin: 0.015, minHoldMean: 0.75 } as const;
/*
 * minHoldMean: single frames of a covered foot still reached 0.7 in a live test, so the start also needs the
 * needed feet's visibility averaged over the 1.5 s hold to be ≥ 0.75. Full model, 1.5 s windows at 10 Hz:
 * covered 004 clip at most 0.59; uncovered 004 ≥ 0.88; public videos, 5th percentile side 0.88, oblique 0.86,
 * front (both feet) 0.75.
 */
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
/** Lowest visibility over the ankle, heel and toe of one foot (0 when a point is missing). */
export function footScore(landmarks: readonly Landmark[], foot: Foot): number {
  return Math.min(...FOOT[foot].map(i => { const v = landmarks[i]?.visibility; return Number.isFinite(v) ? v! : 0; }));
}

export function feetInView(landmarks: readonly Landmark[], width: number, height: number): { ok: boolean; needed: Foot[]; missing: Foot[]; score: number } {
  const view = classifyView(landmarks, width, height);
  const needed: Foot[] = view === 'side' || view === 'oblique' ? [nearSide(landmarks)] : ['left', 'right'];
  const missing = needed.filter(f => !footInView(landmarks, f));
  return { ok: missing.length === 0, needed, missing, score: Math.min(...needed.map(f => footScore(landmarks, f))) };
}

export const FEET_HINT = '請讓雙腳完整入鏡，並移開遮擋物';
