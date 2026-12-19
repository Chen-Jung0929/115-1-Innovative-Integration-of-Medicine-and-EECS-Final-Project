import { describe, expect, it } from 'vitest';
import { trunkLeanFrom, trunkNumberHot } from './shownAngles';
import { sideViewPose } from '../test/fixtures';
import { angleModel, blendedPose, facingPose, squatClip } from '../test/squatClip';
import type { ViewKind } from '../biomechanics/lateral';
import { toCsv } from '../export/csv';
import { fullFrameSelection } from '../input/singleSubject';
import { createLiveAnalyzer, liveSession } from './live';
import { createLiveAngles, LIVE_ANGLES_POLICY } from './liveAngles';
import { sessionModelFlexion } from './modelAngles';

const W = 720, H = 1280, facing = facingPose;
const DEEP = 90;
/** 1.5 s standing hold, then the given poses at 10 Hz, as the live page does it. */
function run(frames: { flex: number; view: ViewKind | null }[], opts: { warm?: boolean; world?: boolean; depthError?: number } = {}) {
  const { warm = true, world = true, depthError = 0 } = opts, selection = fullFrameSelection(W, H);
  const knee = createLiveAngles(W, H), analyzer = createLiveAnalyzer(W, H, selection);
  if (warm) for (let i = 0; i < 16; i++) knee.warmUp(facing(0, depthError, world), 1000 + i * 100, i > 0);
  for (const [i, f] of frames.entries()) {
    const s = analyzer.step([facing(f.flex, depthError, world)], i * 100)!;
    s.liveAngles = knee.read(s, 2500 + i * 100, f.view); // the last standing frame is also the first measured one
  }
  return liveSession(analyzer.samples, { width: W, height: H, selection, displayMirrored: true, startedAt: 0, modelPreparationMs: 0, appVersion: 'test', model: { packageVersion: 'x', assetId: 'local-task-file', assetSha256: 'abc', delegate: 'CPU' } });
}
const squat = (view: ViewKind | null) => Array.from({ length: 21 }, (_, i) => ({ flex: Math.min(DEEP, i * 6), view }));

describe('live angles (ADR-169)', () => {
  it.each(['frontal', 'oblique'] as const)('%s: shows the 3D bend the picture cannot show', view => {
    const last = run(squat(view)).samples.at(-1)!;
    expect(180 - last.left.rawAngleDeg!).toBeLessThan(20); // the stored 2D angle misses a 90° bend toward the camera
    expect(last.liveAngles!.source).toBe('3d');
    expect(Math.abs(last.liveAngles!.knee.left! - DEEP)).toBeLessThan(8);
    expect(Math.abs(last.liveAngles!.knee.right! - DEEP)).toBeLessThan(8);
    expect(Math.abs(last.liveAngles!.hip.left! - 0.6 * DEEP)).toBeLessThan(10); // trunk upright, thigh takes 60 %
    const trunk = last.liveAngles!.trunkLean; // upright; not read from the front
    if (view === 'frontal') expect(trunk).toBeNull(); else expect(trunk).toBeCloseTo(0, 0);
  });

  it('side view keeps the 2D value', () => {
    for (const s of run(squat('side')).samples) {
      expect(s.liveAngles!.source).toBe('2d');
      expect(Math.abs(s.liveAngles!.knee.left!)).toBeCloseTo(180 - s.left.rawAngleDeg!, 5);
    }
  });

  it('a trunk number is red from the side only, also while an oblique clip is checked with the side rules', () => {
    const cues = [{ id: 'trunk-forward' as const }];
    expect(trunkNumberHot('side', cues)).toBe(true); expect(trunkNumberHot('side', [])).toBe(false);
    for (const view of ['oblique', 'frontal', null] as const) expect(trunkNumberHot(view, cues)).toBe(false);
  });
  it('leans: both from the side and obliquely, none from the front; without 3D points an oblique trunk has none', () => {
    const analyzer = createLiveAnalyzer(1000, 1000, fullFrameSelection(1000, 1000)), knee = createLiveAngles(1000, 1000);
    let last!: NonNullable<ReturnType<typeof analyzer.step>>;
    for (let i = 0; i < 5; i++) last = analyzer.step([sideViewPose({ kneeFlexDeg: 40, hipFlexDeg: 60, trunkLeanDeg: 30 })], i * 100)!;
    const side = knee.read(last, 400, 'side');
    expect(side).toMatchObject({ view: 'side', source: '2d', shankLean: { side: 'left' } });
    expect(side.trunkLean).toBeCloseTo(30, 0); expect(side.hip.left).toBeCloseTo(60, 0); expect(side.knee.left).toBeCloseTo(40, 0);
    expect(side.shankLean!.deg).toBeCloseTo(10, 0); // 60° hip − 30° trunk − 40° knee: knee 10° behind or ahead of the ankle
    expect(knee.read(last, 500, 'oblique')).toMatchObject({ trunkLean: null, shankLean: { side: 'left' } });
    // Leaning 40° towards a point half-way to the camera: the picture shows less, the 3D points show 40° (ADR-179).
    const lean = 40 * Math.PI / 180, reach = Math.sin(lean) * Math.SQRT1_2, world = (i: number): [number, number, number] => i === 11 || i === 12 ? [(i === 11 ? .1 : -.1) + reach, -Math.cos(lean), reach] : [i % 2 ? .1 : -.1, 0, 0];
    const deep = { ...last, landmarks: last.landmarks.map((p, i) => ({ ...p, world: world(i) })) };
    expect(knee.read(deep, 520, 'oblique').trunkLean).toBeCloseTo(40, 6);
    expect(trunkLeanFrom('side', deep)).toBeCloseTo(30, 0); expect(trunkLeanFrom('frontal', deep)).toBeNull(); expect(trunkLeanFrom(null, deep)).toBeNull();
    expect(knee.read(last, 600, 'frontal')).toMatchObject({ trunkLean: null, shankLean: null });
    expect(knee.read({ ...last, tracking: { ...last.tracking, accepted: false } }, 700, 'oblique').shankLean).toBeNull();
  });

  it('the standing hold before the segment already corrects the first measured frame', () => {
    const first = (warm: boolean) => run([{ flex: 0, view: 'frontal' }], { warm, depthError: 0.05 }).samples[0]!.liveAngles!.knee.left!;
    expect(first(true)).toBeLessThan(first(false) - 5);
  });

  it('near the side limit the source does not flip back and forth', () => {
    const at = (views: (ViewKind | null)[]) => run(views.map(view => ({ flex: 0, view }))).samples.map(s => s.liveAngles!.source);
    const many = (n: number, v: ViewKind | null) => Array<ViewKind | null>(n).fill(v);
    expect(at([...many(3, 'side'), 'oblique'])).toEqual(['2d', '2d', '2d', '3d']);
    expect(new Set(at([...many(2, 'oblique'), ...many(15, 'side'), ...many(2, 'oblique'), ...many(15, 'side')]))).toEqual(new Set(['3d']));
    const back = LIVE_ANGLES_POLICY.backToSideMs / 100;
    expect(at(['oblique', ...many(back + 1, 'side')]).at(-1)).toBe('2d');
    expect(at(['frontal', null]).at(-1)).toBe('3d'); // an unknown angle keeps the last source
    expect(at(['oblique', 'side', ...many(back, null), 'side']).at(-1)).toBe('3d'); // only side frames in a row count
  });

  it('without 3D points it shows the 2D value and says so; an invalid knee shows nothing', () => {
    const s = run(squat('frontal'), { world: false }).samples.at(-1)!;
    expect(s.liveAngles).toMatchObject({ source: '2d' });
    const knee = createLiveAngles(W, H), bad = { ...run(squat('frontal')).samples.at(-1)! };
    bad.left = { valid: false, rawAngleDeg: null, invalidReasons: ['missing-landmark'] };
    expect(knee.read(bad, 0, 'frontal').knee.left).toBeNull();
    expect(knee.read({ ...bad, tracking: { ...bad.tracking, accepted: false }, right: bad.left }, 100, 'frontal')).toMatchObject({ source: '3d', knee: { left: null, right: null } }); // a lost person does not turn the label into a 2D warning
  });

  describe('team angle model off the side view (ADR-171)', () => {
    const { pose, width, height } = blendedPose('squats1 Cam2'), clip = squatClip('live', pose, 100, width, height);
    const play = (view: ViewKind | null, { weights = () => angleModel as typeof angleModel | null, holdFlex = 0, hold = 15 } = {}) => {
      const live = createLiveAngles(width, height, weights);
      for (let i = 0; i < hold; i++) live.warmUp(pose(holdFlex), i * 100, i > 0);
      return clip.samples.map(s => live.read(s, hold * 100 + s.sourceTimeMs, view));
    };
    it.each(['frontal', 'oblique'] as const)('%s: the same numbers as the upload and compare pages, for knee and hip', view => {
      const page = sessionModelFlexion(angleModel, clip.samples, width, height), shown = play(view);
      shown.forEach((a, i) => {
        const m = page.get(clip.samples[i]!.sampleIndex)!;
        expect(a.source).toBe('model');
        for (const [v, want] of [[a.knee.left, m.knee_L], [a.knee.right, m.knee_R], [a.hip.left, m.hip_L], [a.hip.right, m.hip_R]] as const) expect(v).toBeCloseTo(want, 6);
      });
      expect(Math.max(...shown.map(a => a.knee.left!))).toBeGreaterThan(60); expect(shown[0]!.knee.left).toBeCloseTo(0, 6);
    });
    it('only the side view stays 2D; a view that is not known yet follows the rule for the others', () => {
      expect(new Set(play('side').map(a => a.source))).toEqual(new Set(['2d'])); expect(new Set(play(null).map(a => a.source))).toEqual(new Set(['model']));
    });
    it('3D without weights, without a hold, or when the hold was a squat', () => {
      for (const o of [{ weights: () => null }, { hold: 0 }, { holdFlex: 80 }]) expect(new Set(play('frontal', o).map(a => a.source)), JSON.stringify(o)).toEqual(new Set(['3d']));
    });
    it('weights that arrive in the middle of a segment do not switch the source', () => {
      let n = 0; expect(new Set(play('frontal', { weights: () => n++ ? angleModel : null }).map(a => a.source))).toEqual(new Set(['3d']));
    });
    it('a lost person shows nothing and keeps the label; CSV says model', () => {
      const live = createLiveAngles(width, height, () => angleModel); for (let i = 0; i < 15; i++) live.warmUp(pose(0), i * 100, i > 0);
      const samples = clip.samples.map(s => ({ ...s, liveAngles: live.read(s, 1500 + s.sourceTimeMs, 'frontal') })), s = samples[20]!;
      expect(live.read({ ...s, tracking: { ...s.tracking, accepted: false } }, 99_000, 'frontal')).toMatchObject({ source: 'model', knee: { left: null, right: null }, hip: { left: null, right: null } });
      const csv = toCsv({ ...clip, samples }); expect(csv).toContain('"model","frontal","live-angles-2d-side-model-or-3d-else-v3;oblique-trunk=trunk-lean-world-vertical-v1"');
    });
  });

  it('CSV has the shank lean the page showed, marked when filmed obliquely', () => {
    const make = (view: ViewKind) => {
      const selection = fullFrameSelection(1000, 1000), analyzer = createLiveAnalyzer(1000, 1000, selection), angles = createLiveAngles(1000, 1000);
      for (let i = 0; i < 5; i++) { const s = analyzer.step([sideViewPose({ kneeFlexDeg: 40, hipFlexDeg: 60, trunkLeanDeg: 30 })], i * 100)!; s.liveAngles = angles.read(s, i * 100, view); }
      const session = liveSession(analyzer.samples, { width: 1000, height: 1000, selection, displayMirrored: true, startedAt: 0, modelPreparationMs: 0, appVersion: 'test', model: { packageVersion: 'x', assetId: 'local-task-file', assetSha256: 'abc', delegate: 'CPU' } });
      const [header, ...rows] = toCsv(session).replace('\uFEFF', '').trim().split('\r\n').map(l => l.slice(1, -1).split('","'));
      rows.forEach(r => expect(r).toHaveLength(header!.length));
      const shank = rows.filter(r => r[header!.indexOf('joint')] === 'shank_lean').map(r => Object.fromEntries(header!.map((h, i) => [h, r[i]])));
      return { shank, shown: session.samples.at(-1)!.liveAngles!.shankLean };
    };
    const side = make('side'), oblique = make('oblique');
    expect(side.shank).toHaveLength(5);
    expect(Number(side.shank.at(-1)!.shown_deg)).toBeCloseTo(side.shown!.deg, 6);
    expect(side.shank.at(-1)).toMatchObject({ side: 'left', metric_unit: 'deg', shown_source: '2d', shown_view: 'side' });
    expect(side.shank.at(-1)!.angle_definition_version).not.toContain('reference_only');
    expect(oblique.shank.at(-1)!.angle_definition_version).toMatch(/view=oblique$/);
    expect(make('frontal').shank).toEqual([]);
  });

  it('CSV adds the shown angle with its source and leaves the 2D columns alone', () => {
    const session = run(squat('frontal'));
    const parse = (csv: string) => csv.replace('\uFEFF', '').trim().split('\r\n').map(l => l.slice(1, -1).split('","'));
    const [header, ...rows] = parse(toCsv(session)), col = (n: string) => header!.indexOf(n);
    rows.forEach(r => expect(r).toHaveLength(header!.length));
    const left = rows.filter(r => r[col('joint')] === 'knee' && r[col('side')] === 'left').at(-1)!;
    expect(Number(left[col('shown_deg')])).toBeCloseTo(session.samples.at(-1)!.liveAngles!.knee.left!, 6);
    expect(left[col('shown_source')]).toBe('3d');
    expect(Number(left[col('clinical_flexion_deg')])).toBeLessThan(20);
    const hip = rows.filter(r => r[col('joint')] === 'hip' && r[col('side')] === 'left').at(-1)!;
    expect(Number(hip[col('shown_deg')])).toBeCloseTo(session.samples.at(-1)!.liveAngles!.hip.left!, 6);
    const trunk = rows.filter(r => r[col('joint')] === 'trunk_lean').at(-1)!; // measured, but not shown from the front
    expect([trunk[col('shown_deg')], trunk[col('shown_source')], trunk[col('shown_view')]]).toEqual(['', '', 'frontal']);
    for (const s of session.samples) delete s.liveAngles;
    expect(parse(toCsv(session))[0]).toEqual(header!.slice(0, -4)); // uploads and older sessions are unchanged
  });
});
