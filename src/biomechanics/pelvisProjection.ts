/**
 * Drawing only (ADR-103): place the estimated pelvis points (MediaPipe world coordinates) on the video.
 * Per frame, a least-squares affine map world (x, y, z, 1) → image pixels is fitted on the body landmarks that
 * have both a confident image point and a world point. The estimated points are then projected with it.
 * Not a measurement: no number is derived from the projected points.
 */
import type { Landmark } from '../domain/analysis';
import type { Point } from './knee';
import type { Vec3 } from './pelvisEnhancer';

/** Shoulders, hips, knees, ankles, heels, toes. */
export const FIT_LANDMARKS = [11, 12, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32] as const;
/**
 * ridgeDepth: ridge on the depth (z) coefficient as a fraction of the x/y spread. In a side view only the near-side
 * points are confident and their depth differs by a few cm of model noise, so an unregularized depth term fits noise.
 */
export const PROJECTION_POLICY = { minVisibility: 0.5, minPoints: 6, ridge: 1e-6, ridgeDepth: 0.05 } as const;
/** Row-major 2×4: u = A[0]·[x y z 1], v = A[1]·[x y z 1] (pixels). */
export type Affine = [[number, number, number, number], [number, number, number, number]];

function solve3(M: number[][], b: number[]): number[] | null {
  const a = M.map((r, i) => [...r, b[i]!]);
  for (let c = 0; c < 3; c++) {
    let p = c; for (let r = c + 1; r < 3; r++) if (Math.abs(a[r]![c]!) > Math.abs(a[p]![c]!)) p = r;
    if (Math.abs(a[p]![c]!) < 1e-12) return null;
    [a[c], a[p]] = [a[p]!, a[c]!];
    for (let r = 0; r < 3; r++) if (r !== c) { const f = a[r]![c]! / a[c]![c]!; for (let k = c; k < 4; k++) a[r]![k]! -= f * a[c]![k]!; }
  }
  return a.map((r, i) => r[3]! / r[i]!);
}

/** Fits the world → image affine map for one frame, or null when too few usable points. */
export function fitWorldToImage(landmarks: readonly Landmark[], width: number, height: number): Affine | null {
  const rows: { w: Vec3; u: number; v: number }[] = [];
  for (const i of FIT_LANDMARKS) {
    const p = landmarks[i];
    if (!p?.world || !p.world.every(Number.isFinite) || !(p.visibility >= PROJECTION_POLICY.minVisibility) || ![p.x, p.y].every(Number.isFinite)) continue;
    rows.push({ w: p.world, u: p.x * width, v: p.y * height });
  }
  if (rows.length < PROJECTION_POLICY.minPoints) return null;
  const n = rows.length;
  // Centre first so the intercept separates and the ridge acts on the real spread, not on the mean offset.
  const mw = [0, 1, 2].map(d => rows.reduce((s, r) => s + r.w[d]!, 0) / n);
  const mu = rows.reduce((s, r) => s + r.u, 0) / n, mv = rows.reduce((s, r) => s + r.v, 0) / n;
  const XtX = [0, 1, 2].map(() => [0, 0, 0]), Xtu = [0, 0, 0], Xtv = [0, 0, 0];
  for (const r of rows) {
    const x = [r.w[0] - mw[0]!, r.w[1] - mw[1]!, r.w[2] - mw[2]!];
    for (let i = 0; i < 3; i++) { Xtu[i]! += x[i]! * (r.u - mu); Xtv[i]! += x[i]! * (r.v - mv); for (let j = 0; j < 3; j++) XtX[i]![j]! += x[i]! * x[j]!; }
  }
  const spread = (XtX[0]![0]! + XtX[1]![1]!) / 2 || 1;
  XtX[0]![0]! += PROJECTION_POLICY.ridge * spread; XtX[1]![1]! += PROJECTION_POLICY.ridge * spread;
  XtX[2]![2]! += PROJECTION_POLICY.ridgeDepth * spread;
  const a = solve3(XtX, Xtu), b = solve3(XtX, Xtv);
  if (!a || !b || ![...a, ...b].every(Number.isFinite)) return null;
  const c = (k: number[], m: number) => m - k[0]! * mw[0]! - k[1]! * mw[1]! - k[2]! * mw[2]!;
  return [[a[0]!, a[1]!, a[2]!, c(a, mu)], [b[0]!, b[1]!, b[2]!, c(b, mv)]];
}

export function project(A: Affine, p: Vec3): Point {
  return { x: A[0][0] * p[0] + A[0][1] * p[1] + A[0][2] * p[2] + A[0][3], y: A[1][0] * p[0] + A[1][1] * p[1] + A[1][2] * p[2] + A[1][3] };
}
