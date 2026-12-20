import { CHECK_VIEW_POLICY, LATERAL_POLICY, type ViewKind } from '../biomechanics/lateral';

/**
 * Live camera: which side the camera sees, shown on the status label (ADR-172, live-view-v1). Judged only while the person
 * is upright, on the median of the last 2 s, so one noisy frame near a limit decides nothing. Once the same view has been
 * seen on a person who stands still in that direction, it changes only when the numbers pass the limit by a margin: a camera
 * placed right on a limit must not flip between two labels, because the pelvis markers and the source of the angles follow
 * the label. While measuring, the camera stays put and the body moves: raising the arms, curling or sitting up turns the
 * shoulders in every repetition. A view then changes only after `measuringChangeMs` of upright time without one frame
 * that agrees with the label; bent time does not count, but does not start the count again either.
 * Someone walking in or turning has not settled, so the plain limits apply until they stand.
 */
export const LIVE_VIEW_POLICY = {
  version: 'live-view-v1', windowMs: 2000, firstMs: 600, lostMs: 600, changeMs: 1000, measuringChangeMs: 3000, maxStepMs: 300, ratioMargin: 0.06, yawMarginDeg: 6,
  /** Settled = over a full window the shoulder turn varied less than this (10th to 90th percentile). */
  settledYawDeg: 14, settledRatio: 0.15,
} as const;

/** `yaw`: turn of the shoulder line, for frontal. `turn`: turn of the whole trunk, for side; the same as `yaw` when left out. */
export interface ViewNumbers { ratio: number; yaw: number | null; turn?: number | null }

/** Same limits as `classifyCheckView`, on given numbers; `kept` moves each limit away from that view, `times` the margin. */
export function viewFromNumbers(ratio: number, yaw: number | null, kept: ViewKind | null = null, times = 1, turn: number | null = yaw): ViewKind {
  const p = LIVE_VIEW_POLICY, r = kept === null ? 0 : p.ratioMargin * times, y = kept === null ? 0 : p.yawMarginDeg * times;
  const keepSide = kept === 'side' ? 1 : -1, keepFrontal = kept === 'frontal' ? 1 : -1;
  const narrow = ratio <= LATERAL_POLICY.sideMaxRatio + keepSide * r;
  const turned = turn === null || ratio <= CHECK_VIEW_POLICY.sideSureRatio + keepSide * r || turn >= CHECK_VIEW_POLICY.sideMinTurnDeg - keepSide * y;
  if (narrow) return turned ? 'side' : 'oblique';
  if (yaw !== null) return yaw < LATERAL_POLICY.frontalMaxYawDeg + keepFrontal * y ? 'frontal' : 'oblique';
  return ratio >= LATERAL_POLICY.frontalMinRatio - keepFrontal * r ? 'frontal' : 'oblique';
}

const at = (sorted: number[], share: number) => sorted[Math.round((sorted.length - 1) * share)]!;
const order = (v: number[]) => [...v].sort((a, b) => a - b);
const spread = (v: number[]) => { const s = order(v); return s.length ? at(s, 0.9) - at(s, 0.1) : 0; };

export function createLiveView() {
  // `settled` outlives a stalled picture (the camera has usually not moved), but not a person who left.
  let shown: ViewKind | null = null, settled: ViewKind | null = null, seen: ({ t: number } & ViewNumbers)[] = [], lostSince: number | null = null, other: { view: ViewKind; heldMs: number } | null = null, lastT = -Infinity, inSegment = false;
  const clear = () => { shown = null; other = null; seen = []; lostSince = null; };
  return {
    /** One upright frame; null numbers when nobody usable is in the picture. */
    update(t: number, numbers: ViewNumbers | null, measuring = false): ViewKind | null {
      if (!numbers) {
        lostSince ??= t;
        if (t - lostSince >= LIVE_VIEW_POLICY.lostMs) { const since = lostSince; clear(); settled = null; lostSince = since; }
        return shown;
      }
      lostSince = null; inSegment = measuring;
      const step = Math.min(Math.max(0, t - lastT), LIVE_VIEW_POLICY.maxStepMs); lastT = t;
      seen = [...seen.filter(s => t - s.t <= LIVE_VIEW_POLICY.windowMs), { t, ...numbers }];
      const age = t - seen[0]!.t;
      if (shown === null && age < LIVE_VIEW_POLICY.firstMs) return null;
      const yaws = seen.flatMap(s => s.yaw === null ? [] : [s.yaw]), ratios = seen.map(s => s.ratio);
      const ratio = at(order(ratios), 0.5), yaw = yaws.length * 2 > seen.length ? at(order(yaws), 0.5) : null;
      const turns = seen.flatMap(s => { const v = s.turn === undefined ? s.yaw : s.turn; return v === null ? [] : [v]; }), turn = turns.length * 2 > seen.length ? at(order(turns), 0.5) : null;
      const steady = spread(yaws) <= LIVE_VIEW_POLICY.settledYawDeg && spread(ratios) <= LIVE_VIEW_POLICY.settledRatio;
      // Turning on the spot: what was settled no longer holds.
      if (!steady && age >= LIVE_VIEW_POLICY.changeMs) settled = null;
      if (measuring && shown !== null) settled = shown;
      let now = viewFromNumbers(ratio, yaw, settled, 1, turn);
      // A few frames after a stall change it only when they are far past the limit: a body starting to bend shifts the numbers.
      if (settled !== null && now !== settled && age < LIVE_VIEW_POLICY.changeMs) now = viewFromNumbers(ratio, yaw, settled, 2, turn);
      // A clear turn changes the label at once; numbers just past a limit must last.
      if (shown === null || now === shown || (!measuring && viewFromNumbers(ratio, yaw, shown, 1, turn) !== shown)) other = null;
      else if (other?.view !== now) { other = { view: now, heldMs: 0 }; return shown; }
      else if ((other.heldMs += step) < (measuring ? LIVE_VIEW_POLICY.measuringChangeMs : LIVE_VIEW_POLICY.changeMs)) return shown;
      else other = null;
      if (steady && age >= LIVE_VIEW_POLICY.windowMs * 0.9) settled = now;
      return shown = now;
    },
    /** A bent or lying frame keeps the view; that person is not lost. */
    bent(t: number) { lostSince = null; lastT = t; if (!inSegment) other = null; return shown; },
    /** Another view is waiting to replace the label: measuring must not start yet. */
    changing: () => other !== null,
    /** The picture stalled: show nothing until the person has been seen again. */
    pause: clear,
    /** A new camera start. */
    reset() { clear(); settled = null; },
  };
}
