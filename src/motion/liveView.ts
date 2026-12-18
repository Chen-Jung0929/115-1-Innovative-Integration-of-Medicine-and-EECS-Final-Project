import { CHECK_VIEW_POLICY, LATERAL_POLICY, type ViewKind } from '../biomechanics/lateral';

/**
 * Live camera: which side the camera sees, shown on the status label (ADR-172, live-view-v1). Judged only while the person
 * stands, on the median of the last 2 s, so one noisy frame near a limit decides nothing. A view already shown changes only
 * when the numbers pass the limit by a margin: a camera placed right on a limit must not flip between two labels, because
 * the pelvis markers and the source of the angles follow the label.
 */
export const LIVE_VIEW_POLICY = { version: 'live-view-v1', windowMs: 2000, firstMs: 600, lostMs: 600, changeMs: 1000, ratioMargin: 0.06, yawMarginDeg: 6 } as const;

/** Same limits as `classifyCheckView`, on given numbers; `shown` moves each limit away from the view already shown. */
export function viewFromNumbers(ratio: number, yaw: number | null, shown: ViewKind | null = null): ViewKind {
  const p = LIVE_VIEW_POLICY, r = shown === null ? 0 : p.ratioMargin, y = shown === null ? 0 : p.yawMarginDeg;
  const keepSide = shown === 'side' ? 1 : -1, keepFrontal = shown === 'frontal' ? 1 : -1;
  const narrow = ratio <= LATERAL_POLICY.sideMaxRatio + keepSide * r;
  const turned = yaw === null || ratio <= CHECK_VIEW_POLICY.sideSureRatio + keepSide * r || yaw >= CHECK_VIEW_POLICY.sideMinYawDeg - keepSide * y;
  if (narrow) return turned ? 'side' : 'oblique';
  if (yaw !== null) return yaw < LATERAL_POLICY.frontalMaxYawDeg + keepFrontal * y ? 'frontal' : 'oblique';
  return ratio >= LATERAL_POLICY.frontalMinRatio - keepFrontal * r ? 'frontal' : 'oblique';
}

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };

export function createLiveView() {
  // `last` outlives a stalled picture or a person stepping out: the camera has usually not moved, so the margin still applies.
  let shown: ViewKind | null = null, last: ViewKind | null = null, seen: { t: number; ratio: number; yaw: number | null }[] = [], lostSince: number | null = null;
  return {
    /** One standing frame; null numbers when nobody usable is in the picture. */
    update(t: number, numbers: { ratio: number; yaw: number | null } | null): ViewKind | null {
      if (!numbers) {
        lostSince ??= t;
        if (t - lostSince >= LIVE_VIEW_POLICY.lostMs) { shown = null; seen = []; }
        return shown;
      }
      lostSince = null;
      seen = [...seen.filter(s => t - s.t <= LIVE_VIEW_POLICY.windowMs), { t, ...numbers }];
      if (shown === null && t - seen[0]!.t < LIVE_VIEW_POLICY.firstMs) return null;
      const yaws = seen.flatMap(s => s.yaw === null ? [] : [s.yaw]);
      const now = viewFromNumbers(median(seen.map(s => s.ratio)), yaws.length * 2 > seen.length ? median(yaws) : null, last);
      // A few frames after a stall are not enough to change it: a body starting to bend turns the numbers for a moment.
      return shown = last = last !== null && now !== last && t - seen[0]!.t < LIVE_VIEW_POLICY.changeMs ? last : now;
    },
    /** A bent frame keeps the view; a person who is bent is not lost. */
    bent() { lostSince = null; return shown; },
    /** The picture stalled: show nothing until the person has been seen again. */
    pause() { shown = null; seen = []; lostSince = null; },
    /** A new camera start. */
    reset() { shown = last = null; seen = []; lostSince = null; },
  };
}
