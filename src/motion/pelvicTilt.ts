/**
 * Experimental "pelvic tilt change from standing" (ADR-101). Display/export only, derived from saved landmarks;
 * not persisted, schema unchanged. Video and camera both use createPelvicTracker + standing baseline below.
 *
 * The enhancer LSTM was trained at 60 Hz; samples arrive at 5–10 Hz, so world landmarks are linearly
 * interpolated between consecutive accepted samples and the model is stepped at 60 Hz (off-repo check on
 * mocap data: 10 Hz → 60 Hz interpolation changed the change-from-standing MAE by ≤ 0.4°).
 */
import type { Sample } from '../domain/analysis';
import { createLstm, enhancerInput, ENHANCER_POLICY, pelvisMarkers, sagittalTilt, shoulderAnkle, upWorld, worldScale, type EnhancerWeights, type Vec3 } from '../biomechanics/pelvisEnhancer';
import { flexionProxy } from '../biomechanics/knee';
import { nearSide } from '../biomechanics/lateral';
import { OFFLINE_CALIBRATION, STANDING_MAX_KNEE_FLEXION_DEG } from './frontalTimeline';

export const PELVIC_TILT_POLICY = {
  definition: 'pelvic-tilt-change-from-standing-v1',
  /** A gap longer than this (or a rejected sample) restarts the model sequence. */
  maxGapMs: 500,
  /** After a (re)start the LSTM is primed with this many 60 Hz steps on the first frame (≈1 s) so the first values are not cold-start outputs (review: ~2.8° drift over the first second otherwise). */
  primeSteps: 60,
  /** Live: the scale uses at most this many recent samples (≈60 s at 10 Hz). */
  maxScaleSamples: 600,
  /** Whole-clip computation yields to the browser after this much work (ms). */
  sliceMs: 8,
  /** Optional body size; the result barely depends on it (off-repo: ≤ 0.3° across 155–196 cm, 50–93 kg). */
  defaultHeightCm: 170,
  defaultMassKg: 65,
  minHeightCm: 100, maxHeightCm: 230, minMassKg: 20, maxMassKg: 250,
} as const;

export interface BodySize { heightCm: number; massKg: number }
export const clampBody = (b: Partial<BodySize>): BodySize => ({
  heightCm: Number.isFinite(b.heightCm) ? Math.min(Math.max(b.heightCm!, PELVIC_TILT_POLICY.minHeightCm), PELVIC_TILT_POLICY.maxHeightCm) : PELVIC_TILT_POLICY.defaultHeightCm,
  massKg: Number.isFinite(b.massKg) ? Math.min(Math.max(b.massKg!, PELVIC_TILT_POLICY.minMassKg), PELVIC_TILT_POLICY.maxMassKg) : PELVIC_TILT_POLICY.defaultMassKg,
});

/**
 * Steps the enhancer through a stream of samples. `scale` fixed (offline: whole clip) or null to use the running
 * 95th percentile of the samples seen so far (live). Returns the absolute sagittal tilt (internal only) or null.
 */
export function createPelvicTracker(weights: EnhancerWeights, body: BodySize, fixedScale: number | null = null, prime: boolean = true) {
  const H = body.heightCm / 100, M = body.massKg;
  const lstm = createLstm(weights);
  let prev: { t: number; w: Vec3[] } | null = null;
  const dists: number[] = [];
  let lastScale = 1;
  const stepAt = (w: readonly Vec3[], scale: number) => { lastScale = scale; const { x, midHip } = enhancerInput(w, scale, H, M, weights); return pelvisMarkers(lstm.step(x), midHip, H); };
  let last: PelvisWorld | null = null;
  return {
    reset() { lstm.reset(); prev = null; last = null; },
    /** Pelvis points of the last successful push, back in MediaPipe world coordinates (drawing only, ADR-103). */
    lastPelvis(): PelvisWorld | null { return last; },
    /** timeMs: source time; returns tilt (deg) or null when this sample cannot be used (sequence restarts). */
    push(timeMs: number, sample: Pick<Sample, 'landmarks'> | null): number | null {
      const w = sample ? upWorld(sample.landmarks) : null;
      if (!w) { lstm.reset(); prev = null; last = null; return null; }
      if (fixedScale === null) { dists.push(shoulderAnkle(w)); if (dists.length > PELVIC_TILT_POLICY.maxScaleSamples) dists.shift(); }
      const scale = fixedScale ?? worldScale(dists, H);
      let markers;
      if (!prev || !(timeMs > prev.t) || timeMs - prev.t > PELVIC_TILT_POLICY.maxGapMs) {
        lstm.reset();
        if (prime) for (let k = 1; k < PELVIC_TILT_POLICY.primeSteps; k++) stepAt(w, scale);
        markers = stepAt(w, scale);
      } else {
        const n = Math.max(1, Math.round((timeMs - prev.t) * ENHANCER_POLICY.rateHz / 1000));
        const a = prev.w;
        for (let k = 1; k <= n; k++) {
          const f = k / n;
          const wi = k === n ? w : w.map((p, i) => p ? [a[i]![0] + (p[0] - a[i]![0]) * f, a[i]![1] + (p[1] - a[i]![1]) * f, a[i]![2] + (p[2] - a[i]![2]) * f] as Vec3 : p);
          markers = stepAt(wi, scale);
        }
      }
      prev = { t: timeMs, w };
      const back = (p: Vec3): Vec3 => [p[0] / lastScale, -p[1] / lastScale, -p[2] / lastScale];
      last = { RASIS: back(markers!.RASIS), LASIS: back(markers!.LASIS), RPSIS: back(markers!.RPSIS), LPSIS: back(markers!.LPSIS) };
      return sagittalTilt(markers!);
    },
  };
}

/** Near-side knee flexion proxy (unsigned, the same quantity the standing checks use), or null. */
export function nearKneeFlexion(s: Sample): number | null {
  return flexionProxy(s[nearSide(s.landmarks)]);
}
/** Final angles invalidated by human review (wrong / mixed / uncertain target) must not yield a value (AGENTS.md). */
const usable = (s: Sample) => s.tracking.accepted && (!s.review || s.review.label === 'correct-target');

/** Standing reference: median tilt of samples whose near knee is ≤ 20° (≤ 35° if fewer than 3), same rule as the offline standing calibration. */
export function standingBaseline(points: readonly { tilt: number; knee: number | null }[]): number | null {
  for (const max of [STANDING_MAX_KNEE_FLEXION_DEG, OFFLINE_CALIBRATION.relaxedMaxKneeFlexionDeg]) {
    const v = points.filter(p => p.knee !== null && p.knee <= max).map(p => p.tilt).sort((a, b) => a - b);
    if (v.length >= OFFLINE_CALIBRATION.minSamples) return v.length % 2 ? v[(v.length - 1) / 2]! : (v[v.length / 2 - 1]! + v[v.length / 2]!) / 2;
  }
  return null;
}

export type PelvicReason = 'not-side' | 'not-tracked' | 'missing-landmark' | 'baseline-pending';
/** Estimated pelvis points in MediaPipe world coordinates (x right, y down, metres): drawing only, never a measurement. */
export type PelvisWorld = Record<'RASIS' | 'LASIS' | 'RPSIS' | 'LPSIS', Vec3>;
export interface PelvicPoint { changeDeg: number | null; reason: PelvicReason | null; pelvis?: PelvisWorld }

/**
 * Whole clip (uploaded video or a saved live segment): change-from-standing per sample index.
 * isSide(sample) decides where the value is shown (side view only); the model still runs on every accepted
 * sample so its sequence stays continuous. A tracking identity lock starts a new segment with its own baseline.
 */
function* sessionCore(samples: readonly Sample[], weights: EnhancerWeights, body: BodySize, isSide: (s: Sample) => boolean, out: Map<number, PelvicPoint>): Generator<void, void, void> {
  const H = body.heightCm / 100;
  const accepted = samples.filter(s => usable(s) && upWorld(s.landmarks));
  const scale = worldScale(accepted.map(s => shoulderAnkle(upWorld(s.landmarks)!)), H);
  const tracker = createPelvicTracker(weights, body, scale);
  const t = (s: Sample) => s.decode.timeBasis === 'presentation' ? s.sourceTimeMs : s.requestedTimeMs;
  let seg: { s: Sample; tilt: number; knee: number | null; side: boolean; pelvis: PelvisWorld }[] = [];
  const flush = () => {
    const base = standingBaseline(seg.filter(p => p.side));
    for (const p of seg) out.set(p.s.sampleIndex, !p.side ? { changeDeg: null, reason: 'not-side' } : base === null ? { changeDeg: null, reason: 'baseline-pending', pelvis: p.pelvis } : { changeDeg: p.tilt - base, reason: null, pelvis: p.pelvis });
    seg = [];
  };
  let t0 = Date.now();
  for (const s of samples) {
    if (Date.now() - t0 > PELVIC_TILT_POLICY.sliceMs) { yield; t0 = Date.now(); }
    if (s.tracking.state === 'MANUAL_REVIEW_REQUIRED') { flush(); tracker.reset(); }
    if (!usable(s)) { tracker.reset(); out.set(s.sampleIndex, { changeDeg: null, reason: 'not-tracked' }); continue; }
    const tilt = tracker.push(t(s), s);
    if (tilt === null) { out.set(s.sampleIndex, { changeDeg: null, reason: 'missing-landmark' }); continue; }
    seg.push({ s, tilt, knee: nearKneeFlexion(s), side: isSide(s), pelvis: tracker.lastPelvis()! });
  }
  flush();
}

/**
 * Whole clip (uploaded video or a saved live segment): change-from-standing per sample index.
 * isSide(sample) decides where the value is shown (side view only); the model still runs on every accepted
 * sample so its sequence stays continuous. A tracking identity lock starts a new segment with its own baseline.
 */
export function sessionPelvicTilt(samples: readonly Sample[], weights: EnhancerWeights, body: BodySize, isSide: (s: Sample) => boolean): Map<number, PelvicPoint> {
  const out = new Map<number, PelvicPoint>();
  for (const _ of sessionCore(samples, weights, body, isSide, out)) { /* run to completion */ }
  return out;
}

/** Same as sessionPelvicTilt, yielding to the browser every ~8 ms of work so long clips do not freeze the page. */
export async function sessionPelvicTiltAsync(samples: readonly Sample[], weights: EnhancerWeights, body: BodySize, isSide: (s: Sample) => boolean, signal?: AbortSignal): Promise<Map<number, PelvicPoint> | null> {
  const out = new Map<number, PelvicPoint>();
  for (const _ of sessionCore(samples, weights, body, isSide, out)) {
    await new Promise(r => setTimeout(r, 0));
    if (signal?.aborted) return null;
  }
  return out;
}

/**
 * Drawing only (ADR-103): estimated pelvis points at a display time, linearly moved between the two analysed samples
 * around it under the same conditions as smoothedSample (both tracked, both with points, gap <= maxGapMs); otherwise
 * the points of `base` (the sample being shown).
 */
export function pelvisAtTime(samples: readonly Sample[], points: ReadonlyMap<number, PelvicPoint>, timeMs: number, base: Sample | undefined, maxGapMs: number): PelvisWorld | undefined {
  if (!base) return undefined;
  const own = points.get(base.sampleIndex)?.pelvis;
  const t = (s: Sample) => s.decode.timeBasis === 'presentation' ? s.sourceTimeMs : s.requestedTimeMs;
  let prev: Sample | undefined, next: Sample | undefined;
  for (const s of samples) { if (t(s) <= timeMs) { if (!prev || t(s) > t(prev)) prev = s; } else if (!next || t(s) < t(next)) next = s; }
  if (!prev || !next || t(next) - t(prev) > maxGapMs || !prev.tracking.accepted || !next.tracking.accepted) return own;
  const a = points.get(prev.sampleIndex)?.pelvis, b = points.get(next.sampleIndex)?.pelvis;
  const k = (timeMs - t(prev)) / (t(next) - t(prev));
  if (!a || !b || !(k > 0 && k < 1)) return own;
  const lerp = (p: Vec3, q: Vec3): Vec3 => [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k, p[2] + (q[2] - p[2]) * k];
  return { RASIS: lerp(a.RASIS, b.RASIS), LASIS: lerp(a.LASIS, b.LASIS), RPSIS: lerp(a.RPSIS, b.RPSIS), LPSIS: lerp(a.LPSIS, b.LPSIS) };
}

/** Live: running standing baseline (median of standing samples seen so far in this segment). */
export function createLiveBaseline() {
  const pts: { tilt: number; knee: number | null }[] = [];
  return {
    reset() { pts.length = 0; },
    update(tilt: number, knee: number | null, side: boolean): number | null {
      if (side) pts.push({ tilt, knee });
      const base = standingBaseline(pts);
      return side && base !== null ? tilt - base : null;
    },
  };
}
