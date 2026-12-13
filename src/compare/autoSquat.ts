/** Engineering-only repetition detector on valid 2D knee observations. No angles are changed. */
export const AUTO_SQUAT_POLICY = {
  version: 'squat-knee-reps-v3', baselineQuantile: 0.15, minExcursionDeg: 20, topBandDeg: 8,
  minStandMs: 180, minPhaseMs: 300, maxPhaseMs: 6000, peakBandDeg: 1.5,
} as const;

interface Observation {
  sourceTimeMs: number; valueDeg: number | null; gapBefore: boolean;
  trackingState?: string; trackingReasons?: readonly string[];
}

export interface SquatEvents {
  startMs: number; bottomMs: number; endMs: number;
}

interface Detection { repetitions: SquatEvents[]; skippedSegments: number; reason?: string }
const no = (reason: string, skippedSegments = 0): Detection => ({ repetitions:[], skippedSegments, reason });

export function detectSquats(samples: readonly Observation[], kind: 'interior' | 'flexion', hz: number): Detection {
  if (!Number.isFinite(hz) || hz < 4) return no('取樣頻率不足或未知。');
  const p = AUTO_SQUAT_POLICY;
  const runs: { t: number; flex: number }[][] = [];
  let run: { t: number; flex: number }[] = [];
  function split() { if (run.length) runs.push(run); run = []; }
  for (const s of samples) {
    const breaks = s.gapBefore || s.trackingReasons?.some(r => r.startsWith('restart-after-'));
    if (breaks) split();
    if (s.valueDeg === null || !Number.isFinite(s.valueDeg) || s.valueDeg < 0 || s.valueDeg > 180 ||
        s.trackingState === 'MANUAL_REVIEW_REQUIRED') { split(); continue; }
    run.push({ t: s.sourceTimeMs, flex: kind === 'interior' ? 180 - s.valueDeg : s.valueDeg });
  }
  split();
  const curves = runs.map(points => points.map((v, i) => {
    const a = points[i-1], b = points[i+1];
    const flex = a && b && b.t - a.t <= 600 ? [a.flex, v.flex, b.flex].sort((x,y) => x-y)[1]! : v.flex;
    return { ...v, flex };
  }));
  const all = curves.flatMap(r => r.map(v => v.flex)).sort((a,b) => a-b);
  if (all.length < 7) return no('有效膝角取樣不足。');
  const base = all[Math.floor((all.length - 1) * p.baselineQuantile)]!;
  const top = base + p.topBandDeg, minimum = base + p.minExcursionDeg;
  const detected: SquatEvents[] = [];
  let skipped = 0;
  let skippedCompound = false;
  for (const points of curves) {
    // Each contiguous interval above the top band is a potential squat excursion.
    for (let i = 0; i < points.length;) {
      if (points[i]!.flex <= top) { i++; continue; }
      const from = i;
      let peak = i;
      let valley = points[i]!.flex;
      let compound = false;
      while (i < points.length && points[i]!.flex > top) {
        const flex = points[i]!.flex;
        const peakFlex = points[peak]!.flex;
        // A second excursion without an observed return to the standing band is ambiguous.
        if (peakFlex - valley >= p.minExcursionDeg && flex - valley >= p.minExcursionDeg) compound = true;
        if (flex > peakFlex) { peak = i; valley = flex; }
        else valley = Math.min(valley, flex);
        i++;
      }
      if (points[peak]!.flex < minimum) continue;
      const start = from - 1, end = i;
      if (compound) { skippedCompound = true; skipped++; continue; }
      if (start < 0 || end >= points.length) { skipped++; continue; }
      let before = start, after = end;
      while (before > 0 && points[before-1]!.flex <= top) before--;
      while (after+1 < points.length && points[after+1]!.flex <= top) after++;
      // Boundary holds establish a visible start/return. Between reps an observed top
      // turnaround is enough; do not require a pause after every rep.
      if ((before === 0 && points[start]!.t - points[before]!.t < p.minStandMs) ||
          (after === points.length-1 && points[after]!.t - points[end]!.t < p.minStandMs)) {
        skipped++; continue;
      }
      // Center one contiguous near-maximum plateau, never bridge a later separate peak.
      const cut = points[peak]!.flex - p.peakBandDeg;
      let lo = peak, hi = peak;
      while (lo > from && points[lo-1]!.flex >= cut) lo--;
      while (hi+1 < end && points[hi+1]!.flex >= cut) hi++;
      if (points.slice(from, lo).some(v => v.flex >= cut) || points.slice(hi+1, end).some(v => v.flex >= cut)) {
        skipped++; continue;
      }
      const mid = (points[lo]!.t + points[hi]!.t) / 2;
      let center = lo;
      while (center < hi && Math.abs(points[center+1]!.t - mid) < Math.abs(points[center]!.t - mid)) center++;
      const startMs = points[start]!.t, bottomMs = points[center]!.t, endMs = points[end]!.t;
      if ([bottomMs - startMs, endMs - bottomMs].some(d => d < p.minPhaseMs || d > p.maxPhaseMs)) {
        skipped++; continue;
      }
      detected.push({ startMs, bottomMs, endMs });
    }
  }
  if (detected.length) return { repetitions:detected, skippedSegments:skipped };
  if (skippedCompound) return no('深蹲之間未確認站回，無法分開計次。', skipped);
  if (skipped) return no('有追蹤缺口、起訖站姿不足或最低點不明確，無法辨識出完整深蹲。',skipped);
  return no('未從膝角找到完整的下降與站回；請確認取景、側別與影片範圍。');
}
