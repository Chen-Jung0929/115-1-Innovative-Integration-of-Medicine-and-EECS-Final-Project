/**
 * ADR-109: coarse person silhouette from MediaPipe's pose segmentation mask, kept per sample so the estimated
 * ASIS/PSIS/C7 can be checked against the body outline. Pure functions (no MediaPipe, no browser APIs).
 *
 * Stored as a bitmask on a grid `w` cells wide (rows keep the frame's aspect ratio), row-major, LSB first, base64.
 * Cell (i, j) covers normalised x in [i/w, (i+1)/w) and y in [j/h, (j+1)/h) of the full source frame.
 */
import type { Silhouette } from '../domain/analysis';
import type { Point } from './knee';

export const SILHOUETTE_POLICY = {
  definition: 'pose-segmentation-grid-v1',
  /** Grid width in cells (≈ 1–2 cm on a person filling the frame height). */
  width: 64,
  /** Mask confidence above which a cell counts as the person. */
  threshold: 0.5,
  /** A point outside the silhouette is moved to the nearest body cell only if it is within this many cells; else left as is. */
  maxSnapCells: 8,
} as const;

const b64 = (bytes: Uint8Array): string => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), c => c.charCodeAt(0));

/** Downsamples a row-major confidence mask (maskW × maskH, values 0..1) by reading each cell's centre pixel. */
export function encodeSilhouette(mask: ArrayLike<number>, maskW: number, maskH: number, w: number = SILHOUETTE_POLICY.width): Silhouette | null {
  if (!(maskW > 0 && maskH > 0) || mask.length < maskW * maskH) return null;
  const h = Math.max(1, Math.round(w * maskH / maskW));
  const bytes = new Uint8Array(Math.ceil(w * h / 8));
  let any = false;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const x = Math.min(maskW - 1, Math.floor((i + 0.5) * maskW / w)), y = Math.min(maskH - 1, Math.floor((j + 0.5) * maskH / h));
    if (mask[y * maskW + x]! > SILHOUETTE_POLICY.threshold) { const k = j * w + i; bytes[k >> 3]! |= 1 << (k & 7); any = true; }
  }
  return any ? { w, h, bits: b64(bytes) } : null;
}

export interface SilhouetteGrid { w: number; h: number; on(i: number, j: number): boolean }
const decoded = new WeakMap<Silhouette, SilhouetteGrid>();
export function decodeSilhouette(s: Silhouette): SilhouetteGrid | null {
  const hit = decoded.get(s); if (hit) return hit;
  let bytes: Uint8Array;
  try { bytes = unb64(s.bits); } catch { return null; }
  if (!(s.w > 0 && s.h > 0) || bytes.length < Math.ceil(s.w * s.h / 8)) return null;
  const g = { w: s.w, h: s.h, on: (i: number, j: number) => i >= 0 && j >= 0 && i < s.w && j < s.h && ((bytes[(j * s.w + i) >> 3]! >> ((j * s.w + i) & 7)) & 1) === 1 };
  decoded.set(s, g);
  return g;
}

/**
 * Keeps a point (video pixels) inside the body: unchanged when its cell is body; otherwise moved to the closest point of
 * the nearest body cell (so it lands on the outline, where skin markers such as PSIS sit). `moved` tells whether it was
 * adjusted; `outside` stays true when no body cell is within maxSnapCells (point left where it was).
 */
export function keepInside(s: Silhouette | undefined, p: Point, width: number, height: number): { point: Point; moved: boolean; outside: boolean } {
  const g = s ? decodeSilhouette(s) : null;
  if (!g || !(width > 0 && height > 0)) return { point: p, moved: false, outside: false };
  const cw = width / g.w, ch = height / g.h;
  const ci = Math.floor(p.x / cw), cj = Math.floor(p.y / ch);
  if (g.on(ci, cj)) return { point: p, moved: false, outside: false };
  let best: Point | null = null, bestD = Infinity;
  const R = SILHOUETTE_POLICY.maxSnapCells;
  for (let j = cj - R; j <= cj + R; j++) for (let i = ci - R; i <= ci + R; i++) {
    if (!g.on(i, j)) continue;
    // Closest point of that cell's rectangle, nudged a hair inside so it tests as body.
    const x = Math.min(Math.max(p.x, i * cw + 1e-6 * cw), (i + 1) * cw - 1e-6 * cw), y = Math.min(Math.max(p.y, j * ch + 1e-6 * ch), (j + 1) * ch - 1e-6 * ch);
    const d = (x - p.x) ** 2 + (y - p.y) ** 2;
    if (d < bestD) { bestD = d; best = { x, y }; }
  }
  if (!best || Math.sqrt(bestD) > R * Math.max(cw, ch)) return { point: p, moved: false, outside: true };
  return { point: best, moved: true, outside: false };
}
