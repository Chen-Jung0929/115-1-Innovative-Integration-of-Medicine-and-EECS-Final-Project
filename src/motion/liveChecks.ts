import type { Sample } from '../domain/analysis';
import type { ScalarValue } from '../domain/measurement';
import { measureFrontal } from '../biomechanics/frontal';
import { flexionProxy } from '../biomechanics/knee';
import { measureLateral, nearSide, type ViewKind } from '../biomechanics/lateral';
import { gateReason } from '../tracking/gate';
import { FOOT_POINTS, createFootHold, withHeldFoot } from './footHold';
import { CUE_POLICY, createCueTracker, instantCues, lateralCues, mergeSideCues, type Cue } from './frontalCues';
import { gatedFrontal, relative } from './frontalTimeline';
import type { LiveLines } from './liveLines';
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
 * Squat prompts on the live camera (ADR-168, 175): the same rules, limits and hold time as an uploaded clip. The shoulder (side)
 * and the head, shoulders, trunk and pelvis (frontal) are judged against how this person stood, so they wait for the standing
 * baseline and pause while the feet are away from it. Nothing is judged obliquely, and nothing before the person has started
 * to go down. "No prompt" therefore does not mean that every check passed.
 */
export function createLiveChecks(width: number, height: number, holdFeet = true) {
  const tracker = createCueTracker(), footHold = createFootHold(width, height), shankTrust = createShankTrust(width, height);
  return (s: Sample, view: ViewKind | null, lines: LiveLines | null = null): Cue[] => {
    const usable = s.tracking.accepted, knee = { left: flexionProxy(s.left), right: flexionProxy(s.right) };
    const near = usable && view === 'side' ? nearSide(s.landmarks) : null;
    const hold = footHold.observe({ timeMs: s.sourceTimeMs, landmarks: s.landmarks, side: holdFeet ? near : null, nearFlexDeg: near ? knee[near] : null });
    const shankOk = shankTrust(s.sourceTimeMs, s.landmarks, near, near ? knee[near] : null);
    let now: Cue[] = [];
    if (near && !gateReason(s.tracking, [near]) && (knee[near] ?? 0) >= CUE_POLICY.kneeMinFlexionDeg) {
      const raw = measureLateral(s.landmarks, width, height);
      const feet = hold ? { ...hold, points: hold.points.filter(q => q.index !== FOOT_POINTS[hold.side][0]) } : null;
      const m = feet ? { ...raw, kneeForward: measureLateral(withHeldFoot(s.landmarks, feet), width, height).kneeForward } : raw;
      const ahead = lines?.side?.shoulderAhead ?? null, none = { valid: false, value: null, invalidReasons: ['baseline-pending' as const] } satisfies ScalarValue;
      const plumb = ahead === null ? null : { ear: none, hip: none, shoulder: { valid: true as const, value: ahead, invalidReasons: [] as [] } };
      now = lateralCues(m, knee[near], plumb).filter(c => shankOk || c.id !== 'trunk-tibia');
    } else if (usable && view === 'frontal') {
      const base = lines?.neutral && lines.baseline && !lines.baseline.old ? lines.baseline : null;
      const m = gatedFrontal(measureFrontal(s.landmarks, width, height, base?.x ?? null), s);
      now = instantCues(relative(m, base && lines!.lowered ? lines!.neutral! : null), knee);
    }
    return mergeSideCues(tracker.update(s.sourceTimeMs, now));
  };
}
