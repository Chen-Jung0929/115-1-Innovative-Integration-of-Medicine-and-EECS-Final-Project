/** Engineering-only repetition detector on valid knee observations, 2D or 3D. No angles are changed. */
// Hold times sit below whole 10 Hz steps (2 samples = 100 ms, 3 = 200 ms) because real steps jitter down to ~83 ms.
export const AUTO_SQUAT_POLICY = {
  version: 'squat-knee-reps-v5', baselineQuantile: 0.15, minExcursionDeg: 20, topBandDeg: 8,
  edgeTopBandDeg: 16, edgeStillDeg: 2, edgeStandMs: 150, minStandMs: 60, minPhaseMs: 300, maxPhaseMs: 10000, peakBandDeg: 1.5, minTurnDeg: 10,
} as const;

interface Observation {
  sourceTimeMs: number; valueDeg: number | null; gapBefore: boolean;
  trackingState?: string; trackingReasons?: readonly string[]; invalidReasons?: readonly string[];
}

/** Why one side of a counted squat is not a full standing position: 'unseen' = tracking or the
 * clip starts/ends before the stance is visible; 'no-stand' = consecutive squats without standing up. */
export type OpenEdge = 'unseen' | 'no-stand';
export interface SquatEvents {
  startMs: number; bottomMs: number; endMs: number;
  /** Present only when a side is not an observed stance. Peak flexion is still valid; ROM is not. */
  incomplete?: { start?: OpenEdge; end?: OpenEdge };
}

/** Why a stretch of the clip did not become a counted squat. Times are source times in ms. */
// v5 no longer produces 'short-stand', 'no-return' or 'unclear-bottom'; they stay so older exports still read.
export type ExclusionKind = 'tracking-gap' | 'too-shallow' | 'cut-off' | 'short-stand' | 'no-return' | 'unclear-bottom' | 'phase-duration';
export interface ExcludedSegment { startMs: number; endMs: number; kind: ExclusionKind; reason: string }
interface Detection { repetitions: SquatEvents[]; skippedSegments: number; excluded: ExcludedSegment[]; reason?: string }
const no = (reason: string, skippedSegments = 0, excluded: ExcludedSegment[] = []): Detection =>
  ({ repetitions:[], skippedSegments, excluded, reason });
const sec = (ms: number) => (ms / 1000).toFixed(1);
const GAP_REPORT_MS = 300;
function gapReason(state: string | undefined, reasons: readonly string[]): string {
  if (state === 'MANUAL_REVIEW_REQUIRED' || reasons.includes('identity-uncertain'))
    return '無法確認是同一個人（畫面裡可能還有其他人），這段不計算';
  if (state === 'LOST' || reasons.includes('target-lost')) return '畫面中找不到受測者，這段不計算';
  return '膝蓋關節點不夠清楚，這段不計算';
}

/** Readable one-line summary of excluded stretches, earliest first. */
export function describeExclusions(excluded: readonly ExcludedSegment[], limit = 6): string[] {
  const lines = excluded.map(e => `${sec(e.startMs)}–${sec(e.endMs)} 秒：${e.reason}`);
  return lines.length > limit ? [...lines.slice(0, limit), `另有 ${lines.length - limit} 段未列出（完整清單在匯出的 JSON）。`] : lines;
}

export function detectSquats(samples: readonly Observation[], kind: 'interior' | 'flexion', hz: number): Detection {
  if (!Number.isFinite(hz) || hz < 4) return no('取樣頻率不足或未知。');
  const p = AUTO_SQUAT_POLICY;
  const excluded: ExcludedSegment[] = [];
  const runs: { t: number; flex: number }[][] = [];
  let run: { t: number; flex: number }[] = [];
  // An open stretch of unusable samples: when it started and why.
  let gap: { startMs: number; state?: string; reasons: string[] } | null = null;
  function split() { if (run.length) runs.push(run); run = []; }
  function closeGap(endMs: number) {
    if (gap && endMs - gap.startMs >= GAP_REPORT_MS)
      excluded.push({ startMs:gap.startMs, endMs, kind:'tracking-gap', reason:gapReason(gap.state, gap.reasons) });
    gap = null;
  }
  let previousMs: number | null = null;
  for (const s of samples) {
    const breaks = s.gapBefore || s.trackingReasons?.some(r => r.startsWith('restart-after-'));
    if (breaks) split();
    if (s.gapBefore && previousMs !== null && !gap)
      excluded.push({ startMs:previousMs, endMs:s.sourceTimeMs, kind:'tracking-gap',
        reason:`取樣跳了 ${sec(s.sourceTimeMs - previousMs)} 秒（影片在這裡沒有讀到畫面），這段不計算` });
    previousMs = s.sourceTimeMs;
    if (s.valueDeg === null || !Number.isFinite(s.valueDeg) || s.valueDeg < (kind === 'flexion' ? -90 : 0) || s.valueDeg > 180 ||
        s.trackingState === 'MANUAL_REVIEW_REQUIRED') {
      split();
      gap ??= { startMs:s.sourceTimeMs, reasons:[] };
      if (s.trackingState && s.trackingState !== 'TRACKING') gap.state ??= s.trackingState;
      gap.reasons.push(...(s.invalidReasons ?? []), ...(s.trackingReasons ?? []));
      continue;
    }
    closeGap(s.sourceTimeMs);
    run.push({ t: s.sourceTimeMs, flex: kind === 'interior' ? 180 - s.valueDeg : s.valueDeg });
  }
  const last = samples[samples.length - 1];
  if (last) closeGap(last.sourceTimeMs);
  split();
  const curves = runs.map(points => points.map((v, i) => {
    const a = points[i-1], b = points[i+1];
    const flex = a && b && b.t - a.t <= 600 ? [a.flex, v.flex, b.flex].sort((x,y) => x-y)[1]! : v.flex;
    return { ...v, flex };
  }));
  const all = curves.flatMap(r => r.map(v => v.flex)).sort((a,b) => a-b);
  if (all.length < 7) return no('有效膝角取樣不足。', 0, excluded);
  const base = all[Math.floor((all.length - 1) * p.baselineQuantile)]!;
  const top = base + p.topBandDeg, minimum = base + p.minExcursionDeg;
  const detected: SquatEvents[] = [];
  let skipped = 0;
  let firstIssue: string | undefined;
  // Explain only the observed edge of the continuous run. A gap does not establish
  // why tracking stopped, or whether the person actually finished the movement.
  function boundaryIssue(t: number, edge: 'start' | 'end') {
    const start = edge === 'start';
    const interrupted = start ? t > samples[0]!.sourceTimeMs : t < samples[samples.length - 1]!.sourceTimeMs;
    const i = samples.findIndex(point => point.sourceTimeMs === t);
    const gap = interrupted && samples[start ? i : i + 1]?.gapBefore;
    const where = interrupted ? `${(t / 1000).toFixed(2)} 秒附近量測中斷${gap ? '（取樣缺口）' : ''}，` : '';
    return where + (start ? '未確認下蹲前的站姿。' : '未確認起身後站穩。');
  }
  for (const points of curves) {
    // Each contiguous interval above the top band is a potential squat excursion.
    for (let i = 0; i < points.length;) {
      if (points[i]!.flex <= top) { i++; continue; }
      const from = i;
      let peak = i;
      while (i < points.length && points[i]!.flex > top) { if (points[i]!.flex > points[peak]!.flex) peak = i; i++; }
      const fromMs = points[Math.max(from - 1, 0)]!.t, toMs = points[Math.min(i, points.length - 1)]!.t;
      const skip = (k: ExclusionKind, reason: string) => {
        skipped++; excluded.push({ startMs:fromMs, endMs:toMs, kind:k, reason });
      };
      if (points[peak]!.flex < minimum) {
        excluded.push({ startMs:fromMs, endMs:toMs, kind:'too-shallow',
          reason:`膝蓋只多彎約 ${Math.round(points[peak]!.flex - base)}°，未達 ${p.minExcursionDeg}°，不算一次深蹲` });
        continue;
      }
      // Consecutive squats without standing up: split at the straightest knee between two bottoms
      // that each rise at least minExcursionDeg above it (the same test v3 used to reject them).
      const cuts: number[] = [];
      for (let k = from, pk = from, vl = -1; k < i; k++) {
        const f = points[k]!.flex;
        if (vl < 0) { if (f > points[pk]!.flex) pk = k; else if (points[pk]!.flex - f >= p.minExcursionDeg) vl = k; }
        else if (f < points[vl]!.flex) vl = k;
        else if (f - points[vl]!.flex >= p.minExcursionDeg) { cuts.push(vl); pk = k; vl = -1; }
      }
      const argmax = (lo: number, hi: number) => { let m = lo; for (let k = lo; k < hi; k++) if (points[k]!.flex > points[m]!.flex) m = k; return m; };
      // Stance holds are searched outward from the first and the last bottom, never across a split.
      const firstPeak = argmax(from, cuts[0] ?? i), lastPeak = argmax(cuts[cuts.length - 1] ?? from, i);
      let start = from - 1, end = i;
      // At either edge of a continuous run, a nearly still, slightly bent stance (within
      // edgeTopBandDeg of the baseline) also counts as the visible start/return: people often
      // begin a clip with soft knees. Use the hold nearest the squat. Movement slower than about
      // edgeStillDeg per edgeStandMs cannot be told apart from a stance.
      const edgeTop = base + p.edgeTopBandDeg;
      const softHold = (step: 1 | -1) => {
        for (let j = (step < 0 ? firstPeak : lastPeak) + step; j >= 0 && j < points.length; j += step) {
          let lo = Infinity, hi = -Infinity;
          for (let k = j; k >= 0 && k < points.length; k += step) {
            const { flex, t } = points[k]!;
            lo = Math.min(lo, flex); hi = Math.max(hi, flex);
            if (flex > edgeTop || hi - lo > p.edgeStillDeg) break;
            if (Math.abs(t - points[j]!.t) >= p.edgeStandMs) return j;
          }
        }
        return null;
      };
      let before = Math.max(start, 0), after = Math.min(end, points.length - 1);
      while (before > 0 && points[before-1]!.flex <= top) before--;
      while (after+1 < points.length && points[after+1]!.flex <= top) after++;
      // Boundary holds establish a visible start/return. Between reps an observed top
      // turnaround is enough; do not require a pause after every rep.
      let shortStart = start >= 0 && before === 0 && points[start]!.t - points[0]!.t < p.minStandMs;
      let shortEnd = end < points.length && after === points.length-1 && points[after]!.t - points[end]!.t < p.minStandMs;
      const softStart = start < 0 || shortStart ? softHold(-1) : null;
      const softEnd = end >= points.length || shortEnd ? softHold(1) : null;
      if (softStart !== null) { start = softStart; shortStart = false; }
      if (softEnd !== null) { end = softEnd; shortEnd = false; }
      // A side without a visible stance still gives a usable bottom (peak flexion), but not a full
      // range of motion. Keep the squat and mark that side, unless neither side shows a stance.
      let startKind: OpenEdge | undefined, endKind: OpenEdge | undefined;
      if (start < 0 || shortStart) { startKind = 'unseen'; if (start < 0) start = from; }
      if (end >= points.length || shortEnd) { endKind = 'unseen'; if (end >= points.length) end = i - 1; }
      if (startKind && endKind) {
        firstIssue ??= boundaryIssue(points[0]!.t, 'start');
        skip('cut-off', '看不到下蹲前的站姿，也看不到站回，無法確認是一次深蹲');
        continue;
      }
      // A soft stance already sits above the baseline, so measure the movement from that stance.
      const softFlex = Math.max(softStart === null ? -Infinity : points[start]!.flex, softEnd === null ? -Infinity : points[end]!.flex);
      const bounds = [start, ...cuts, end];
      for (let n = 0; n + 1 < bounds.length; n++) {
        const lo = bounds[n]!, hi = bounds[n+1]!;
        const sKind = n === 0 ? startKind : 'no-stand', eKind = n + 2 === bounds.length ? endKind : 'no-stand';
        const segMs = { startMs:points[lo]!.t, endMs:points[hi]!.t };
        let top1 = lo;
        for (let k = lo; k <= hi; k++) if (points[k]!.flex > points[top1]!.flex) top1 = k;
        const peakFlex = points[top1]!.flex;
        if (peakFlex < minimum || peakFlex - softFlex < p.minExcursionDeg) {
          const ref = peakFlex < minimum ? base : softFlex;
          excluded.push({ ...segMs, kind:'too-shallow',
            reason:`膝蓋${ref === base ? '' : '比微彎的站姿'}只多彎約 ${Math.round(peakFlex - ref)}°，未達 ${p.minExcursionDeg}°，不算一次深蹲` });
          continue;
        }
        // Where the stance is not visible, the knee must still be seen turning at the bottom.
        if ((sKind === 'unseen' && peakFlex - points[lo]!.flex < p.minTurnDeg) ||
            (eKind === 'unseen' && peakFlex - points[hi]!.flex < p.minTurnDeg)) {
          firstIssue ??= sKind === 'unseen' ? boundaryIssue(points[0]!.t, 'start') : boundaryIssue(points[points.length - 1]!.t, 'end');
          skipped++; excluded.push({ ...segMs, kind:'cut-off', reason: sKind === 'unseen'
            ? '追蹤接上或影片開始時已經蹲在最低附近，看不到蹲底' : '蹲到最低附近時追蹤中斷或影片結束，看不到蹲底' });
          continue;
        }
        // The bottom is the middle of every near-deepest sample in this squat.
        const cut = peakFlex - p.peakBandDeg;
        const near: number[] = [];
        for (let k = lo; k <= hi; k++) if (points[k]!.flex >= cut) near.push(k);
        const mid = (points[near[0]!]!.t + points[near[near.length-1]!]!.t) / 2;
        let center = near[0]!;
        for (const k of near) if (Math.abs(points[k]!.t - mid) < Math.abs(points[center]!.t - mid)) center = k;
        const startMs = points[lo]!.t, bottomMs = points[center]!.t, endMs = points[hi]!.t;
        const down = bottomMs - startMs, up = endMs - bottomMs;
        // An unseen side has an unknown duration, so only check the sides that were observed.
        const bad = (d: number, kind?: OpenEdge) => kind !== 'unseen' && (d < p.minPhaseMs || d > p.maxPhaseMs);
        if (bad(down, sKind) || bad(up, eKind)) {
          firstIssue ??= `${(bottomMs / 1000).toFixed(2)} 秒附近的下蹲或起身時間超出對齊範圍。`;
          skipped++; excluded.push({ ...segMs, kind:'phase-duration',
            reason:`下蹲 ${sec(down)} 秒、起身 ${sec(up)} 秒，需介於 ${p.minPhaseMs / 1000}–${p.maxPhaseMs / 1000} 秒` });
          continue;
        }
        const incomplete = sKind || eKind ? { ...(sKind ? { start:sKind } : {}), ...(eKind ? { end:eKind } : {}) } : undefined;
        detected.push({ startMs, bottomMs, endMs, ...(incomplete ? { incomplete } : {}) });
      }
    }
  }
  excluded.sort((a, b) => a.startMs - b.startMs);
  if (detected.length) return { repetitions:detected, skippedSegments:skipped, excluded };
  if (firstIssue) return no(firstIssue, skipped, excluded);
  return no('未找到完整下蹲與站回，請確認取景和側別。', 0, excluded);
}
