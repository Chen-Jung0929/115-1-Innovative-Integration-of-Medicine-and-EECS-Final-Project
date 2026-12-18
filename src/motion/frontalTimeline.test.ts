import { describe, expect, it } from 'vitest';
import { frontalImpossible, frontalTimeline, kneeToeView, occludedSide, sagittalView, shankLean } from './frontalTimeline';
import { humanPose, makeSample } from '../test/fixtures';
import type { Landmark } from '../domain/analysis';
const v = (x: number, y: number): Landmark => ({ x, y, visibility: 1 });
function pose(lean = 0): Landmark[] {
  const p = humanPose();
  p[2] = v(.48 - lean, .1); p[5] = v(.52 - lean, .1); p[0] = v(.5 - lean, .12);
  p[11] = v(.4 - lean, .2); p[12] = v(.6 - lean, .2);
  p[29] = v(.42, .95); p[30] = v(.58, .95); p[31] = v(.4, .97); p[32] = v(.6, .97);
  return p;
}
const at = (i: number, landmarks: Landmark[], extra = {}) => makeSample({ sampleIndex: i, sourceTimeMs: i * 200, requestedTimeMs: i * 200, landmarks, ...extra });

describe('frontal timeline over analysed samples', () => {
  it('locks the baseline after standing, then prompts a sustained left trunk lean', () => {
    const samples = [0, 1, 2, 3, 4, 5].map(i => at(i, pose())).concat([6, 7, 8].map(i => at(i, pose(.08))));
    const t = frontalTimeline(samples, 100, 100);
    expect(t[3]!.calibration).toBe('whole-video'); // before the 1 s lock, the whole-video standing calibration is used
    expect(t[4]!.baseline).toMatchObject({ state: 'locked', x: 50 });
    expect(t[4]!.calibration).toBe('standing-lock');
    expect(t[5]!.cues).toEqual([]);
    expect(t[6]!.cues).toEqual([]); // first leaning sample: still debouncing
    expect(t[7]!.cues.map(c => c.text)).toEqual(['上身往左傾（頭偏離中線）']);
    expect(t[8]!.baseline.x).toBe(50); // the line did not follow the body
  });
  it('rejected subject or human review never feeds the baseline or prompts', () => {
    const rejected = { ...makeSample().tracking, accepted: false, identity: 'target-lost' as const };
    const t = frontalTimeline([0, 1, 2, 3, 4, 5, 6].map(i => at(i, pose(.08), { tracking: rejected })), 100, 100);
    expect(t.every(f => f.baseline.state === 'searching' && f.cues.length === 0)).toBe(true);
    expect(t[0]!.metrics.trunkSide.invalidReasons).toEqual(['target-lost']);
  });
  it('head cut off by the frame: no head check or head neutral, the other checks still calibrate (ADR-085)', () => {
    const cut = (lean = 0) => { const p = pose(lean); for (const i of [0, 2, 5]) p[i] = { ...p[i]!, y: .01 }; return p; };
    const t = frontalTimeline([0, 1, 2, 3, 4, 5].map(i => at(i, cut())).concat([6, 7, 8].map(i => at(i, cut(.08)))), 100, 100);
    expect(t[5]!.calibration).toBe('standing-lock');
    expect(t[5]!.metrics.head.invalidReasons).toEqual(['out-of-frame']);
    expect(t[5]!.metrics.trunkSide.valid).toBe(true);
    expect(t[8]!.cues.map(c => c.id)).toContain('trunk');
    expect(t.flatMap(f => f.cues).some(c => c.id === 'head')).toBe(false);
  });
  it('a sideways step relocks: no stale or whole-video baseline, no shift prompts until standing still again', () => {
    const stepped = () => { const p = pose(); for (const i of [11, 12, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 0, 2, 5]) p[i] = { ...p[i]!, x: p[i]!.x + .2 }; return p; };
    const t = frontalTimeline([0, 1, 2, 3, 4, 5].map(i => at(i, pose())).concat([6, 7, 8, 9, 10].map(i => at(i, stepped()))), 100, 100);
    expect(t[5]!.baseline.state).toBe('locked');
    expect(t[10]!.baseline.state).toBe('searching'); // feet moved > 0.35 hip widths for ≥ 600 ms
    expect(t[6]!.footAway).toBe(true); // ADR-102: old position drawn faded while waiting
    expect(t[5]!.footAway).toBe(false);
    expect(t[10]!.calibration).toBeNull();
    expect(t.slice(6).flatMap(f => f.cues).some(c => c.id === 'shift' || c.id === 'head')).toBe(false);
  });
  it('an identity lock forgets the standing reference', () => {
    const locked = { ...makeSample().tracking, accepted: false, state: 'MANUAL_REVIEW_REQUIRED' as const, identity: 'identity-uncertain' as const };
    const t = frontalTimeline([0, 1, 2, 3, 4, 5].map(i => at(i, pose())).concat([at(6, pose(), { tracking: locked }), at(7, pose())]), 100, 100);
    expect(t[5]!.baseline.state).toBe('locked');
    expect(t[7]!.baseline.state).toBe('searching');
    expect(t[7]!.neutral).toBeNull();
  });
  it('keeps the analysed sample index for each frame', () => {
    const t = frontalTimeline([at(1, pose()), at(0, pose())], 100, 100);
    expect(t.map(f => f.sampleIndex)).toEqual([0, 1]);
  });
  it('default baseline = standing trunk midline, not the heel midpoint (asymmetric stance)', () => {
    const asym = () => { const p = pose(); p[29] = v(.46, .95); p[30] = v(.62, .95); return p; }; // heels centre at .54
    const samples = [0, 1, 2, 3, 4, 5].map(i => at(i, asym()));
    const trunk = frontalTimeline(samples, 100, 100);
    expect(trunk[5]!.baseline.x).toBeCloseTo(50, 8);
    expect(trunk[5]!.cues).toEqual([]);
    const heel = frontalTimeline(samples, 100, 100, 'heel-midpoint');
    expect(heel[5]!.baseline.x).toBeCloseTo(54, 8);
  });
  it('does not calibrate while squatting', () => {
    const bent = { valid: true as const, rawAngleDeg: 120, invalidReasons: [] as [] };
    const t = frontalTimeline([0, 1, 2, 3, 4, 5].map(i => at(i, pose(), { left: bent, right: bent })), 100, 100);
    expect(t.every(f => f.baseline.state === 'searching')).toBe(true);
  });
  it('an oblique view is not judged (frontal checks and knee check N/A)', () => {
    const oblique = () => { const p = pose(); p[11] = v(.45, .2); p[12] = v(.55, .2); return p; }; // shoulder/torso = 0.33
    const t = frontalTimeline([0, 1, 2, 3, 4, 5].map(i => at(i, oblique())), 100, 100);
    expect(t[5]!.metrics.trunkSide.invalidReasons).toEqual(['unsupported-view']);
    expect(t[5]!.metrics.kneeToe.left.invalidReasons).toEqual(['unsupported-view']);
    expect(t[5]!.cues).toEqual([]);
  });

  it('oblique closer to side: checked with the side checks and marked reference-only', () => {
    const oblique = () => { const p = pose(); p[11] = v(.45, .2); p[12] = v(.55, .2); return p; }; // ratio 0.33
    const on = frontalTimeline([0, 1, 2, 3, 4, 5].map(i => at(i, oblique())), 100, 100, 'standing-trunk', true);
    expect(on[5]!.view).toBe('side');
    expect(on[5]!.approximate).toBe(true);
    expect(on[5]!.lateral).not.toBeNull();
    expect(on.every(f => f.footHold === null)).toBe(true); // ADR-152: foot hold only in true side views
  });
  it('ADR-166: a clip just inside the side ratio but not turned side-on is checked as oblique, without a knee-inward prompt', () => {
    const turned = (half: number, deg: number) => {
      const r = deg * Math.PI / 180, p = pose(); p[25] = v(.5, .7); // left knee far inside its toe
      p[11] = { ...v(.5 - half, .2), world: [-Math.cos(r), 0, -Math.sin(r)] }; p[12] = { ...v(.5 + half, .2), world: [Math.cos(r), 0, Math.sin(r)] };
      return p;
    };
    const bent = { valid: true as const, rawAngleDeg: 110, invalidReasons: [] as [] };
    const run = (p: Landmark[], choice: 'auto' | 'frontal' = 'auto') => frontalTimeline([0, 1, 2, 3, 4, 5].map(i => at(i, p)).concat([6, 7, 8].map(i => at(i, p, { left: bent, right: bent }))), 100, 100, 'standing-trunk', true, choice)[8]!;
    expect(run(turned(.0435, 61))).toMatchObject({ view: 'side', clipView: 'oblique', approximate: true });
    expect(run(turned(.0435, 80))).toMatchObject({ view: 'side', clipView: 'side', approximate: false });
    const half = frontalTimeline([0, 1, 2, 3, 4, 5].map(i => at(i, turned(.0435, i % 2 ? 61 : 80))), 100, 100, 'standing-trunk', true);
    expect(half.every(f => f.clipView === 'oblique' && f.approximate)).toBe(true); // side by ratio, but the turn agrees on only half
    expect(run(turned(.08, 45))).toMatchObject({ view: 'frontal', approximate: true });
    expect(run(turned(.08, 45)).cues.map(c => c.id)).not.toContain('knee-left');
    expect(run(turned(.08, 45), 'frontal').cues.map(c => c.id)).toContain('knee-left'); // chosen by hand: still checked
    const impossible = run(turned(.0435, 61), 'frontal'); // chosen by hand, but too side-on for the frontal lines
    expect(frontalImpossible(impossible)).toBe(true);
    expect(impossible.cues.map(c => c.id)).not.toContain('knee-left');
    expect([run(turned(.08, 45)), run(turned(.0435, 61)), impossible, run(turned(.08, 45), 'frontal'), run(turned(.0435, 80))].map(kneeToeView)).toEqual(['oblique', 'oblique', 'oblique', 'frontal', 'side']);
  });
  it('ADR-168: pelvis and shank are shown obliquely too, marked by the detected view, and an oblique shank never prompts', () => {
    const view = (half: number, choice: 'auto' | 'side' | 'frontal' = 'auto') => sagittalView(frontalTimeline([0, 1, 2, 3, 4, 5].map(i => at(i, (() => { const p = pose(); p[11] = v(.5 - half, .2); p[12] = v(.5 + half, .2); return p; })())), 100, 100, 'standing-trunk', true, choice)[5]!);
    expect([view(.02), view(.05), view(.08), view(.1), view(.08, 'side')]).toEqual(['side', 'oblique', 'oblique', null, 'oblique']);
    const s = at(0, pose());
    expect(shankLean(s, 100, 100).tibiaLean.valid).toBe(true);
    expect(shankLean({ ...s, tracking: { ...s.tracking, accepted: false, identity: 'target-lost' } }, 100, 100).tibiaLean.valid).toBe(false);
    // Deep, trunk leaning more than an upright shank: only the trunk-against-shank prompt applies.
    const deep = () => { const p = pose(); p[11] = v(.6, .45); p[12] = v(.64, .45); p[23] = v(.4, .76); p[24] = v(.41, .76); p[25] = v(.5, .75); p[26] = v(.51, .75); p[27] = v(.5, .9); p[28] = v(.51, .9); p[29] = v(.47, .92); p[30] = v(.48, .92); p[31] = v(.56, .92); p[32] = v(.57, .92); return p; };
    const bent = { valid: true as const, rawAngleDeg: 80, invalidReasons: [] as [] };
    const ids = (half: number, choice: 'auto' | 'side' = 'auto') => frontalTimeline([0, 1, 2, 3, 4, 5, 6, 7].map(i => { const p = deep(); p[11] = v(.6 - half, .45); p[12] = v(.6 + half, .45); return at(i, p, { left: bent, right: bent }); }), 100, 100, 'standing-trunk', true, choice)[7]!.cues.map(c => c.id);
    expect(ids(.01)).toContain('trunk-tibia');
    expect(ids(.06)).not.toContain('trunk-tibia');
  });
  it('opt-in: an oblique clip closer to frontal is checked like a frontal one and marked reference-only', () => {
    const oblique = () => { const p = pose(); p[11] = v(.42, .2); p[12] = v(.58, .2); return p; };
    const off = frontalTimeline([0, 1, 2, 3, 4, 5].map(i => at(i, oblique())), 100, 100);
    expect(off[5]!.approximate).toBe(false);
    const on = frontalTimeline([0, 1, 2, 3, 4, 5].map(i => at(i, oblique())), 100, 100, 'standing-trunk', true);
    expect(on[5]!.view).toBe('frontal');
    expect(on[5]!.approximate).toBe(true);
    expect(on[5]!.baseline.state).toBe('locked');
    expect(on[5]!.metrics.trunkSide.valid).toBe(true);
    expect(on[5]!.metrics.kneeToe.left.valid).toBe(true);
  });
  it('tilts are relative to the standing calibration (natural shoulder tilt / rolled camera is not a fault)', () => {
    const tilted = (extra: number) => { const p = pose(); p[11] = v(.4, .2 + .2 * Math.tan((6 + extra) * Math.PI / 180)); return p; };
    const t = frontalTimeline([0, 1, 2, 3, 4, 5, 6].map(i => at(i, tilted(0))).concat([7, 8, 9].map(i => at(i, tilted(7)))), 100, 100);
    expect(t[3]!.calibration).toBe('whole-video');
    expect(Math.abs(t[3]!.metrics.shoulderTilt.value ?? 99)).toBeLessThan(3); // relative to the standing samples, not to 0°
    expect(t[4]!.neutral!.shoulderTilt).toBeCloseTo(6, 6);
    expect(t[6]!.metrics.shoulderTilt.value).toBeCloseTo(0, 6);
    expect(t[6]!.cues).toEqual([]);
    expect(t[9]!.metrics.shoulderTilt.value).toBeCloseTo(7, 6);
    expect(t[9]!.cues.map(c => c.text)).toEqual(['左肩比較低（兩肩不平）']);
  });
});

describe('side view in the timeline', () => {
  const sidePose = (lean = 0): Landmark[] => {
    const p = humanPose();
    p[11] = v(.5 + lean, .3); p[12] = v(.51 + lean, .3); p[23] = v(.5, .6); p[24] = v(.51, .6);
    p[25] = v(.5, .75); p[26] = v(.51, .75); p[27] = v(.5, .9); p[28] = v(.51, .9);
    p[29] = v(.47, .92); p[30] = v(.48, .92); p[31] = v(.56, .92); p[32] = v(.57, .92);
    return p;
  };
  it('detects the side view and prompts sustained forward trunk lean without needing a baseline', () => {
    const t = frontalTimeline([0, 1, 2].map(i => at(i, sidePose(.4))), 100, 100);
    expect(t.every(f => f.view === 'side' && f.baseline.state === 'searching')).toBe(true);
    expect(t[0]!.lateral!.trunkLean.value).toBeGreaterThan(45);
    expect(t[1]!.cues.map(c => c.text)).toEqual(['上身前傾太多']);
  });
  it('side baseline: locks through the ankle after ~1 s standing still, stays put, prompts shoulder far forward', () => {
    const bent = { valid: true as const, rawAngleDeg: 110, invalidReasons: [] as [] };
    const samples = [0, 1, 2, 3, 4, 5].map(i => at(i, sidePose())).concat([6, 7, 8].map(i => at(i, sidePose(.1), { left: bent, right: bent })));
    const t = frontalTimeline(samples, 100, 100);
    expect(t[0]!.sideCalibration).toBe('whole-video'); // before the live lock, the upright moments of the clip
    expect(t[4]!.sideBaseline).toMatchObject({ state: 'locked', x: 50 });
    expect(t[4]!.sideCalibration).toBe('standing-lock');
    expect(t[4]!.sidePlumb!.shoulder.value).toBeCloseTo(0, 8);
    expect(t[8]!.sideBaseline.x).toBe(50);
    expect(t[8]!.sidePlumb!.shoulder.value).toBeCloseTo(10 / 15, 8);
    // Knee 70°, hip above the knee: not the bottom of the squat, so the ADR-098 trunk–shin check does not apply.
    expect(t[7]!.cues.map(c => c.text)).toEqual(['肩膀比基準線前面很多（上身太往前）']);
  });
  const bentK = { valid: true as const, rawAngleDeg: 110, invalidReasons: [] as [] };
  const halfK = { valid: true as const, rawAngleDeg: 155, invalidReasons: [] as [] };
  /** Side pose with the whole near/far leg moved sideways by dx (normalized), i.e. the foot moved. */
  const moved = (dx: number, lean = 0) => sidePose(lean).map((q, i) => i >= 25 && i <= 32 ? { ...q, x: q.x + dx } : q);
  it('ADR-152: after standing, the near foot is held for knee-past-toe and drawing; shank lean stays raw', () => {
    // Squat frames: the near (left) foot drifts 5 px back toward the heel side; knee 110°.
    const drift = () => sidePose().map((q, i) => [27, 29, 31].includes(i) ? { ...q, x: q.x - .05 } : q);
    const t = frontalTimeline([0, 1, 2, 3, 4].map(i => at(i, sidePose())).concat([5, 6].map(i => at(i, drift(), { left: bentK, right: bentK }))), 100, 100);
    expect(t[3]!.footHold).toBeNull();
    expect(t[4]!.footHold?.side).toBe('left');
    expect(t[6]!.footHold?.points.map(p => p.x)).toEqual([.5, .47, .56]);
    // held toe (56), not the drifted 51; the shank that scales it stays raw (knee 50,75 → ankle 45,90)
    expect(t[6]!.lateral!.kneeForward.value).toBeCloseTo((50 - 56) / Math.hypot(5, 15), 8);
    expect(t[6]!.lateral!.tibiaLean.value).toBeCloseTo(Math.atan2(5, 15) * 180 / Math.PI, 8); // raw ankle (45), not the held 50 (which would give 0°)
  });
  it('ADR-152: the hold waits for 5 straight-knee samples of the near leg', () => {
    const t = frontalTimeline([0, 1, 2].map(i => at(i, sidePose(), { left: bentK, right: bentK })).concat([3, 4, 5, 6, 7].map(i => at(i, sidePose()))), 100, 100);
    expect(t.slice(0, 7).every(f => f.footHold === null)).toBe(true);
    expect(t[7]!.footHold).not.toBeNull();
  });
  it('ADR-152: no foot hold when the caller turns it off (Heavy sessions)', () => {
    const t = frontalTimeline([0, 1, 2, 3, 4, 5].map(i => at(i, sidePose())), 100, 100, undefined, undefined, undefined, false);
    expect(t.every(f => f.footHold === null)).toBe(true);
  });
  it('side baseline: no whole-video line when no single stance holds ≥ 60% of the upright samples', () => {
    // Alternating stand / squat (no live 1 s lock); the stands are split between two foot positions 0.67 shank apart.
    const t = frontalTimeline([0, 1, 2, 3, 4, 5, 6, 7].map(i => i % 2 ? at(i, moved(i < 4 ? 0 : .1)) : at(i, sidePose(), { left: bentK, right: bentK })), 100, 100);
    expect(t.every(f => f.sideBaseline.state === 'searching' && f.sideCalibration === null)).toBe(true);
  });
  it('side baseline: whole-video line from ≤ 35° samples when fewer than 3 are ≤ 20°', () => {
    const t = frontalTimeline([0, 1, 2, 3, 4, 5].map(i => at(i, sidePose(), i % 2 ? { left: halfK, right: halfK } : { left: bentK, right: bentK })), 100, 100);
    expect(t.every(f => f.sideCalibration === 'whole-video' && f.sideBaseline.x === 50)).toBe(true);
  });
  it('side baseline: the whole-video line stays drawn, but offsets are not measured while the ankle is off it by more than 0.08 shank', () => {
    const t = frontalTimeline([0, 1, 2, 3, 4, 5].map(i => at(i, sidePose(), i % 2 ? {} : { left: bentK, right: bentK })).concat([at(6, moved(.02), { left: bentK, right: bentK })]), 100, 100);
    expect(t[5]!.sidePlumb!.shoulder.valid).toBe(true);
    expect(t[6]!.sideCalibration).toBe('whole-video');
    expect(t[6]!.sidePlumb!.shoulder.invalidReasons).toEqual(['baseline-pending']); // 2 px / 15 px = 0.13 shank
    // ADR-102: the overlay draws the line faded while the foot is off it.
    expect(t[5]!.sideFootAway).toBe(false);
    expect(t[6]!.sideFootAway).toBe(true);
  });
  it('side baseline: the foot moving pauses the offsets, relocks at the new place, never falls back to the whole-video line', () => {
    const t = frontalTimeline([0, 1, 2, 3, 4, 5].map(i => at(i, sidePose())).concat([6, 7, 8, 9, 10, 11, 12, 13, 14].map(i => at(i, moved(.05)))), 100, 100);
    expect(t[5]!.sideBaseline).toMatchObject({ state: 'locked', x: 50 });
    expect(t[6]!.sideBaseline.x).toBe(50); // 5 px = 0.33 shank away, waiting out 600 ms
    expect(t[6]!.sideFootAway).toBe(true); // ADR-102: drawn faded as the old position
    expect(t[9]!.sideFootAway).toBe(false); // searching: no line at all
    expect(t[6]!.sidePlumb!.shoulder.invalidReasons).toEqual(['baseline-pending']);
    expect(t[9]!.sideBaseline.state).toBe('searching');
    expect(t[9]!.sideCalibration).toBeNull();
    expect(t[13]!.sideBaseline.state).toBe('locked');
    expect(t[13]!.sideBaseline.x).toBeCloseTo(55, 8);
  });
  it('side baseline: a possible person change forgets the line and waits for a new standing lock', () => {
    const locked = { ...makeSample().tracking, accepted: false, state: 'MANUAL_REVIEW_REQUIRED' as const, identity: 'identity-uncertain' as const };
    const t = frontalTimeline([0, 1, 2, 3, 4].map(i => at(i, sidePose())).concat([at(5, sidePose(), { tracking: locked }), at(6, sidePose())]), 100, 100);
    expect(t[4]!.sideBaseline.state).toBe('locked');
    expect(t[6]!.sideBaseline.state).toBe('searching');
    expect(t[6]!.sideCalibration).toBeNull();
  });
  it('side prompts: adding the trunk lean to "shoulder in front of the ankle line" merges them without the prompt disappearing', () => {
    const t = frontalTimeline([0, 1, 2, 3, 4, 5].map(i => at(i, sidePose()))
      .concat([6, 7].map(i => at(i, sidePose(.1), { left: bentK, right: bentK })), [8, 9].map(i => at(i, sidePose(.4), { left: bentK, right: bentK }))), 100, 100);
    expect(t[7]!.cues.map(c => c.text)).toEqual(['肩膀比基準線前面很多（上身太往前）']);
    expect(t[8]!.cues.map(c => c.text)).toEqual(['肩膀比基準線前面很多（上身太往前）']); // lean still debouncing, forward prompt stays
    expect(t[9]!.cues.map(c => c.text)).toEqual(['上身前傾太多（肩膀也比基準線前面很多）']);
  });
  it('a frontal clip never draws a side baseline', () => {
    const t = frontalTimeline([0, 1, 2, 3, 4, 5].map(i => at(i, pose())), 100, 100);
    expect(t.every(f => f.sideBaseline.state === 'searching' && f.sidePlumb === null && f.sideCalibration === null)).toBe(true);
  });
  it('upright side view gives no prompt', () => {
    const t = frontalTimeline([0, 1, 2].map(i => at(i, sidePose())), 100, 100);
    expect(t[2]!.view).toBe('side'); expect(t[2]!.cues).toEqual([]);
  });
  it('a clip that never stands still for 1 s still gets a baseline from its upright moments', () => {
    const bent = { valid: true as const, rawAngleDeg: 110, invalidReasons: [] as [] };
    const up = { valid: true as const, rawAngleDeg: 172, invalidReasons: [] as [] };
    // Alternating squat / brief stand every 200 ms: the live 1 s lock never happens.
    const t = frontalTimeline([0, 1, 2, 3, 4, 5, 6, 7].map(i => at(i, pose(), i % 2 ? { left: up, right: up } : { left: bent, right: bent })), 100, 100);
    expect(t.every(f => f.calibration === 'whole-video' && f.baseline.x !== null)).toBe(true);
    expect(t[0]!.metrics.trunkSide.valid).toBe(true);
  });
  it('fixed camera: one view for the clip; mixed clips use a 600 ms hold', () => {
    const oblique = () => { const p = pose(); p[11] = v(.45, .2); p[12] = v(.55, .2); return p; };
    const blip = frontalTimeline([0, 1, 2, 3, 4, 5, 6, 7].map(i => at(i, i === 6 ? oblique() : pose())), 100, 100);
    expect(blip[6]!.view).toBe('frontal');
    // Half frontal, half oblique: no whole-clip view, so the 600 ms hold decides per sample.
    const turn = frontalTimeline([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => at(i, i >= 5 ? oblique() : pose())), 100, 100);
    expect(turn[6]!.view).toBe('frontal'); // still within the 600 ms hold
    expect(turn[8]!.view).toBe('oblique');
    // Mostly frontal clip with a few oblique-looking frames scattered: the whole clip is frontal.
    const fixedCam = frontalTimeline([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => at(i, [3, 4, 5].includes(i) ? oblique() : pose())), 100, 100);
    expect(fixedCam.every(f => f.view === 'frontal')).toBe(true);
  });
  it('the clip view is judged while upright, so a deep squat does not make a diagonal camera look frontal', () => {
    const oblique = () => { const p = pose(); p[11] = v(.45, .2); p[12] = v(.55, .2); return p; };
    const bent = { valid: true as const, rawAngleDeg: 100, invalidReasons: [] as [] };
    // 4 upright oblique samples, 6 squatting samples that happen to look frontal.
    const t = frontalTimeline([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => i < 4 ? at(i, oblique()) : at(i, pose(), { left: bent, right: bent })), 100, 100);
    expect(t[0]!.clipView).toBe('oblique');
    expect(t.every(f => f.view === 'oblique')).toBe(true);
  });
});

describe('manual check type (ADR-098)', () => {
  const sidePose = (): Landmark[] => {
    const p = humanPose();
    p[11] = v(.5, .3); p[12] = v(.51, .3); p[23] = v(.5, .6); p[24] = v(.51, .6);
    p[25] = v(.5, .75); p[26] = v(.51, .75); p[27] = v(.5, .9); p[28] = v(.51, .9);
    p[29] = v(.47, .92); p[30] = v(.48, .92); p[31] = v(.56, .92); p[32] = v(.57, .92);
    return p;
  };
  const oblique = (): Landmark[] => { const p = pose(); p[11] = v(.44, .2); p[12] = v(.56, .2); return p; }; // ratio 0.4
  it('auto (default) keeps detection; the choice overrides it and flags a mismatch as reference only', () => {
    const auto = frontalTimeline([0, 1, 2].map(i => at(i, sidePose())), 100, 100);
    expect(auto.every(f => f.view === 'side' && !f.manual && !f.approximate)).toBe(true);
    const asSide = frontalTimeline([0, 1, 2].map(i => at(i, pose())), 100, 100, 'standing-trunk', false, 'side');
    expect(asSide.every(f => f.view === 'side' && f.manual && f.approximate)).toBe(true);
    const sameSide = frontalTimeline([0, 1, 2].map(i => at(i, sidePose())), 100, 100, 'standing-trunk', false, 'side');
    expect(sameSide.every(f => f.view === 'side' && f.manual && !f.approximate)).toBe(true);
  });
  it('manual frontal measures an oblique pose even with "oblique as reference" off', () => {
    const t = frontalTimeline([0, 1, 2].map(i => at(i, oblique())), 100, 100, 'standing-trunk', false, 'frontal');
    expect(t.every(f => f.view === 'frontal' && f.manual && f.approximate)).toBe(true);
    expect(t[2]!.metrics.pelvisTilt.invalidReasons).not.toContain('unsupported-view');
    const off = frontalTimeline([0, 1, 2].map(i => at(i, oblique())), 100, 100, 'standing-trunk', false);
    expect(off.every(f => f.view === 'oblique')).toBe(true);
  });
  it('an untracked sample stays unjudged whatever the choice', () => {
    const lost = { ...makeSample().tracking, accepted: false };
    const t = frontalTimeline([at(0, pose(), { tracking: lost })], 100, 100, 'standing-trunk', false, 'side');
    expect(t[0]!.view).toBeNull(); expect(t[0]!.manual).toBe(false);
  });
});

describe('occludedSide (side-view far limbs drawn faded in the 3D viewer)', () => {
  const dim = (side: 'left' | 'right') => { const p = pose(); for (const i of side === 'left' ? [11, 23, 25, 27, 29, 31] : [12, 24, 26, 28, 30, 32]) p[i] = { ...p[i]!, visibility: .1 }; return p; };
  it('is the side that is dim in most samples, only for side-view clips', () => {
    const s = [0, 1, 2].map(i => at(i, dim('right'))).concat(at(3, dim('left')));
    expect(occludedSide(s, 'side')).toBe('right');
    expect(occludedSide(s, 'frontal')).toBeNull();
    expect(occludedSide(s, 'oblique')).toBeNull();
    expect(occludedSide(s, null)).toBeNull();
  });
  it('ignores rejected samples and returns null when none are usable', () => {
    const rejected = { ...makeSample().tracking, accepted: false, identity: 'target-lost' as const };
    expect(occludedSide([0, 1].map(i => at(i, dim('left'), { tracking: rejected })), 'side')).toBeNull();
    expect(occludedSide([at(0, dim('left')), ...[1, 2, 3].map(i => at(i, dim('right'), { tracking: rejected }))], 'side')).toBe('left');
  });
});
