import type { Sample } from '../domain/analysis';
import { measureFrontal } from '../biomechanics/frontal';
import { flexionProxy } from '../biomechanics/knee';
import { measureLateral, nearSide, type ViewKind } from '../biomechanics/lateral';
import { gateReason } from '../tracking/gate';
import { FOOT_POINTS, createFootHold, withHeldFoot } from './footHold';
import { CUE_POLICY, createCueTracker, instantCues, lateralCues, mergeSideCues, type Cue } from './frontalCues';
import { gatedFrontal } from './frontalTimeline';
import { createShankTrust } from './shankTrust';

/** A prompt at the bottom of a squat can last a fraction of a second: keep it on the picture long enough to be read (暫定). */
export const CUE_SHOW_MS = 1500;
export function createCueShow(showMs = CUE_SHOW_MS) {
  let shown: Cue[] = [], since = 0;
  return (timeMs: number, cues: Cue[]): Cue[] => {
    if (cues.length) { if (cues[0]!.id !== shown[0]?.id) since = timeMs; shown = cues; }
    else if (timeMs - since >= showMs) shown = [];
    return shown;
  };
}

/**
 * ADR-168: squat prompts on the live camera. The same rules, limits and hold time as an uploaded clip, but only those that need
 * no standing baseline: knee past the toes and trunk lean (side), knee inward (frontal). Nothing is judged obliquely, or before
 * a knee is bent. "No prompt" therefore does not mean that every check passed.
 */
export function createLiveChecks(width: number, height: number, holdFeet = true) {
  const tracker = createCueTracker(), footHold = createFootHold(width, height), shankTrust = createShankTrust(width, height);
  return (s: Sample, view: ViewKind | null): Cue[] => {
    const usable = s.tracking.accepted, knee = { left: flexionProxy(s.left), right: flexionProxy(s.right) };
    const near = usable && view === 'side' ? nearSide(s.landmarks) : null;
    const hold = footHold.observe({ timeMs: s.sourceTimeMs, landmarks: s.landmarks, side: holdFeet ? near : null, nearFlexDeg: near ? knee[near] : null });
    const shankOk = shankTrust(s.sourceTimeMs, s.landmarks, near, near ? knee[near] : null);
    let now: Cue[] = [];
    if (near && !gateReason(s.tracking, [near]) && (knee[near] ?? 0) >= CUE_POLICY.kneeMinFlexionDeg) {
      const raw = measureLateral(s.landmarks, width, height);
      const feet = hold ? { ...hold, points: hold.points.filter(q => q.index !== FOOT_POINTS[hold.side][0]) } : null;
      const m = feet ? { ...raw, kneeForward: measureLateral(withHeldFoot(s.landmarks, feet), width, height).kneeForward } : raw;
      now = lateralCues(m, knee[near]).filter(c => shankOk || c.id !== 'trunk-tibia');
    } else if (usable && view === 'frontal') {
      now = instantCues(gatedFrontal(measureFrontal(s.landmarks, width, height, null), s), knee).filter(c => c.id.startsWith('knee-'));
    }
    return mergeSideCues(tracker.update(s.sourceTimeMs, now));
  };
}
