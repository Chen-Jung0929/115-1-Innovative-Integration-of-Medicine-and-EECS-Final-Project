import { describe, expect, it } from 'vitest';
import { createLiveAnalyzer, createReadyGate, dueForSample, liveSession, LIVE_SAMPLING_HZ, READY_POLICY } from './live';
import { fullFrameSelection } from '../input/singleSubject';
import { humanPose } from '../test/fixtures';
import { toCsv } from '../export/csv';
import { kneeAngle } from '../biomechanics/knee';
import { createPerformanceRecorder } from './livePerformance';
import { createLiveGapLog, inLiveGap } from './liveGaps';
const info = (selection: ReturnType<typeof fullFrameSelection>) => ({ width: 640, height: 360, selection, displayMirrored: true, startedAt: 0, modelPreparationMs: 0, appVersion: 'test', model: { packageVersion: 'x', assetId: 'local-task-file', assetSha256: 'abc', delegate: 'CPU' } });
describe('live camera analysis', () => {
  it('preserves measured samples, splits a recovered gap and records a terminal gap without inventing angles', () => {
    const selection = fullFrameSelection(640, 360);
    const a = createLiveAnalyzer(640, 360, selection);
    const log = createLiveGapLog(400);
    log.record(undefined, 700);
    for (const t of [0, 100, 200, 300]) a.step([humanPose()], t);
    const before = structuredClone(a.samples.at(-1)!);
    log.record(before, 400);
    log.record(before, 881.5);
    const after = a.step([], 1100)!;
    log.record(after, 1200);
    const session = liveSession(a.samples, info(selection), 2350);
    expect(toCsv(session)).not.toContain('gap_policy_version');
    session.liveFrameGaps = log.finish(session.samples);
    expect(session.liveFrameGaps).toHaveLength(2);
    expect(session.liveFrameGaps[0]).toMatchObject({ afterSourceTimeMs: 300, resumeSourceTimeMs: 1100, wallDurationMs: 881.5, valid: false });
    expect(session.liveFrameGaps[1]).toMatchObject({ afterSourceTimeMs: 1100, resumeSourceTimeMs: null, valid: false });
    expect([300, 301, 1099, 1100, 1101].map(t => inLiveGap(session.liveFrameGaps, t))).toEqual([false, true, true, false, true]);
    expect(session.samples).toHaveLength(5);
    expect(session.samples[3]).toEqual(before);
    expect(after.left.valid).toBe(false);
    const [header, ...data] = toCsv(session).trim().split('\r\n').map(line => [...line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g)].map(m => m[1]!));
    const rows = data.map(cells => {
      expect(cells).toHaveLength(header!.length);
      return Object.fromEntries(header!.map((key, i) => [key, cells[i]]));
    });
    expect(rows.filter(r => r.joint === 'knee')).toHaveLength(10);
    expect(rows[4 * 7]).toMatchObject({ joint: 'camera_frame_gap', gap_after_sample_index: '3', gap_after_source_time_ms: '300',
      gap_resume_source_time_ms: '1100', gap_wall_duration_ms: '881.5', gap_threshold_ms: '400', gap_policy_version: 'live-frame-gap-v1',
      sample_index: '', source_time_ms: '', clinical_flexion_deg: '', metric_value: '', raw_angle_deg: '',
      valid: 'false', auto_valid: 'false', invalid_reason: 'camera-frame-stall' });
    expect(rows.at(-1)).toMatchObject({ joint: 'camera_frame_gap', gap_resume_source_time_ms: '', gap_after_sample_index: '4', valid: 'false' });
  });
  it('rate-limits presented frames to the live sampling rate without reusing old poses', () => {
    expect(dueForSample(null, 0)).toBe(true);
    expect(dueForSample(0, 33)).toBe(false);
    expect(dueForSample(0, 99.9)).toBe(true); // 3 frames at 30 fps
    expect(dueForSample(0, Number.NaN)).toBe(false);
    expect(LIVE_SAMPLING_HZ).toBeGreaterThanOrEqual(5);
  });
  it('uses the same knee angle and QC gates as uploaded video', () => {
    const live = createLiveAnalyzer(640, 360, fullFrameSelection(640, 360));
    const out = [0, 100, 200, 300].map(t => live.step([humanPose()], t)!);
    const ready = out.at(-1)!;
    expect(ready.tracking.accepted).toBe(true);
    expect(ready.left).toEqual(kneeAngle(humanPose(), 'left', 640, 360));
    expect(ready.decode.timeBasis).toBe('presentation');
    expect(ready.requestedTimeMs).toBe(ready.sourceTimeMs);
  });
  it('drops duplicate or backwards timestamps instead of sending them to the model', () => {
    const live = createLiveAnalyzer(640, 360, fullFrameSelection(640, 360));
    expect(live.step([humanPose()], 100)).not.toBeNull();
    expect(live.step([humanPose()], 100)).toBeNull();
    expect(live.step([humanPose()], 50)).toBeNull();
    expect(live.samples).toHaveLength(1);
  });
  it('bridges a page stall of up to 3 s while the same person stands with planted feet', () => {
    const live = createLiveAnalyzer(640, 360, fullFrameSelection(640, 360));
    for (let t = 0; t <= 1000; t += 250) live.step([humanPose()], t);
    const after = live.step([humanPose()], 3500)!;
    expect(after.tracking.state).not.toBe('MANUAL_REVIEW_REQUIRED');
    expect(after.tracking.reasons).toContain('observation-gap-bridged-planted-feet');
    for (let t = 3750; t <= 4500; t += 250) live.step([humanPose()], t);
    expect(live.samples.at(-1)!.tracking.accepted).toBe(true);
  });
  it('keeps knee angles on a slow device (a pose every 400 ms)', () => {
    const live = createLiveAnalyzer(640, 360, fullFrameSelection(640, 360));
    const out = [0, 400, 800, 1200, 1600, 2000].map(t => live.step([humanPose()], t)!);
    expect(out.slice(2).every(s => s.left.valid && s.right.valid)).toBe(true);
  });
  it('still ends the segment after a longer stall, or when someone stands somewhere else', () => {
    const long = createLiveAnalyzer(640, 360, fullFrameSelection(640, 360));
    for (let t = 0; t <= 1000; t += 250) long.step([humanPose()], t);
    expect(long.step([humanPose()], 4500)!.tracking.state).toBe('MANUAL_REVIEW_REQUIRED');
    const moved = createLiveAnalyzer(640, 360, fullFrameSelection(640, 360));
    for (let t = 0; t <= 1000; t += 250) moved.step([humanPose()], t);
    expect(moved.step([humanPose(.3)], 2500)!.tracking.state).toBe('MANUAL_REVIEW_REQUIRED');
  });
  it('a second person in view stops measurement and stays locked until a new live segment', () => {
    const selection = fullFrameSelection(640, 360);
    const live = createLiveAnalyzer(640, 360, selection);
    for (let t = 0; t <= 500; t += 100) live.step([humanPose()], t);
    const crowded = live.step([humanPose(), humanPose(-.3)], 600)!;
    expect(crowded.left.valid).toBe(false);
    expect(crowded.tracking.state).toBe('MANUAL_REVIEW_REQUIRED');
    for (let t = 700; t <= 1500; t += 100) expect(live.step([humanPose()], t)!.tracking.accepted).toBe(false);
    const fresh = createLiveAnalyzer(640, 360, selection);
    for (let t = 0; t <= 300; t += 100) fresh.step([humanPose()], t);
    expect(fresh.samples.at(-1)!.left.valid).toBe(true);
  });
  it('packages a live segment as a camera session that exports to the existing CSV', () => {
    const selection = fullFrameSelection(640, 360);
    const live = createLiveAnalyzer(640, 360, selection);
    for (let t = 1000; t <= 1400; t += 100) live.step([humanPose()], t);
    const session = liveSession(live.samples, info(selection), 5000);
    expect(session.metadata.inputKind).toBe('camera');
    expect(session.metadata.inferenceMirrored).toBe(false);
    expect(session.metadata.displayMirrored).toBe(true);
    expect(session.durationMs).toBe(400);
    expect(session.sourceFilename).toBe('live-camera');
    expect(toCsv(session).trim().split('\r\n')).toHaveLength(1 + 5 * 7); // per sample: 2 knee, 2 hip, trunk, 2 knee-toe, as for uploads
    expect(session.livePerformance).toBeUndefined();
    const perf = createPerformanceRecorder({ userAgent: 'test', delegate: 'CPU', width: 640, height: 360, warmUpMs: 1, sourceClockOffsetMs: 1000 }).summary();
    expect(liveSession(live.samples, info(selection), 5000, perf).livePerformance?.sourceClockOffsetMs).toBe(1000);
    expect(session.cameraPitch).toBeUndefined(); // optional field, schema not bumped
    expect(liveSession(live.samples, info(selection), 5000, undefined, { deg: 12, source: 'device-orientation', readings: 30 }).cameraPitch?.deg).toBe(12);
  });
});
describe('hands-free ready gate', () => {
  it('starts only after one still, full-body person has been seen for the hold time', () => {
    const gate = createReadyGate(640, 360);
    const results = [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1100, 1200, 1300, 1400, 1500].map(t => gate.observe([humanPose()], t));
    expect(results.slice(0, -1).every(r => !r.ready)).toBe(true);
    expect(results.at(-1)!.ready).toBe(true);
    expect(READY_POLICY.holdMs).toBe(1500);
  });
  it('restarts the hold when the person moves, is partly out of view, or someone else appears', () => {
    const gate = createReadyGate(640, 360);
    for (let t = 0; t <= 1000; t += 100) gate.observe([humanPose()], t);
    expect(gate.observe([humanPose(.2)], 1100).reason).toBe('moving');
    expect(gate.observe([humanPose(.2), humanPose(-.3)], 1200).reason).toBe('multiple-people');
    const cut = humanPose(.2); cut[25]!.visibility = .1; cut[26]!.visibility = .1;
    expect(gate.observe([cut], 1300).reason).toBe('not-full-body');
    const hiddenToe = humanPose(.2); hiddenToe[32]!.visibility = .1; // a desk in front of the right toe
    expect(gate.observe([hiddenToe], 1350).reason).toBe('feet-not-visible');
    // Single frames of a covered foot can pass 0.7; the hold average must still reach 0.75 for a clear-feet start.
    const borderline = humanPose(.2); borderline[31]!.visibility = .71; borderline[32]!.visibility = .71;
    const g2 = createReadyGate(640, 360);
    const seen = [0,100,200,300,400,500,600,700,800,900,1000,1100,1200,1300,1400,1500].map(t => g2.observe([borderline], t));
    expect(seen.some(r => r.ready)).toBe(false);
    expect(seen.at(-1)!.reason).toBe('feet-not-visible');
    expect(gate.observe([], 1400).reason).toBe('no-person');
    for (let t = 1500; t < 3000; t += 100) expect(gate.observe([humanPose(.2)], t).ready).toBe(false);
    expect(gate.observe([humanPose(.2)], 3000).ready).toBe(true);
  });
  it('one jittery foot frame does not restart the hold', () => {
    const gate = createReadyGate(640, 360);
    const jitter = humanPose(); jitter[32]!.visibility = .3;
    const r = [0,100,200,300,400,500,600,700,800,900,1000,1100,1200,1300,1400,1500].map(t => gate.observe([t === 700 ? jitter : humanPose()], t));
    expect(r[7]!.reason).toBe('feet-not-visible');
    expect(r.at(-1)).toMatchObject({ ready: true, feetClear: true });
  });
  it('starts without clear feet after standing still long enough, and names the unclear foot', () => {
    const gate = createReadyGate(640, 360);
    const covered = humanPose(); covered[31]!.visibility = .4; covered[32]!.visibility = .4;
    let last;
    for (let t = 0; t < READY_POLICY.feetFallbackMs; t += 100) {
      last = gate.observe([covered], t);
      expect(last.ready).toBe(false);
    }
    expect(last!.reason).toBe('feet-not-visible');
    expect(last!.missingFeet?.length).toBeGreaterThan(0);
    expect(gate.observe([covered], READY_POLICY.feetFallbackMs)).toMatchObject({ ready: true, feetClear: false });
  });
  it('a slow device (a pose every 400 ms) can still hold still and start', () => {
    const gate = createReadyGate(640, 360);
    const r = [0, 400, 800, 1200, 1600, 2000, 2400, 2800].map(t => gate.observe([humanPose()], t));
    expect(r.at(-1)!.ready).toBe(true);
  });
  it('a long gap between frames does not count as standing still', () => {
    const gate = createReadyGate(640, 360);
    gate.observe([humanPose()], 0);
    expect(gate.observe([humanPose()], 2000).ready).toBe(false);
  });
});
