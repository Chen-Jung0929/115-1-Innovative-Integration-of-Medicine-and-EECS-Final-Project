import { describe, expect, it } from 'vitest';
import type { Landmark } from '../domain/analysis';
import { sideViewPose } from '../test/fixtures';
import type { ViewKind } from '../biomechanics/lateral';
import { toCsv } from '../export/csv';
import { fullFrameSelection } from '../input/singleSubject';
import { createLiveAnalyzer, liveSession } from './live';
import { createLiveAngles, LIVE_ANGLES_POLICY } from './liveAngles';

const W = 720, H = 1280, PX = 300;
/** Synthetic person facing the camera: thigh and shank bend in depth only, so the image hardly shows the bend. */
function facing(flex: number, kneeDepthError = 0, world = true): Landmark[] {
  const a = 0.4 * flex * Math.PI / 180, b = 0.6 * flex * Math.PI / 180;
  const P: [number, number, number][] = Array.from({ length: 33 }, () => [0, -1.4, 0]);
  for (const [s, x] of [[0, 0.1], [1, -0.1]] as const) {
    P[27 + s] = [x, -0.08, 0]; P[25 + s] = [x, -0.08 - 0.42 * Math.cos(a), -0.42 * Math.sin(a)];
    const k = P[25 + s]!, hip: [number, number, number] = [x, k[1] - 0.42 * Math.cos(b), k[2] + 0.42 * Math.sin(b)];
    P[23 + s] = hip; P[29 + s] = [x, 0, 0.05]; P[31 + s] = [x, 0, -0.15]; P[11 + s] = [x * 1.6, hip[1] - 0.5, hip[2]];
    for (const i of [13, 15, 17, 19, 21]) P[i + s] = [x * 2, hip[1] - 0.2, hip[2] - 0.1];
  }
  P[0] = [0, P[11]![1] - 0.25, P[11]![2]];
  const h = P[23]!;
  return P.map((p, i) => ({ x: 0.5 + p[0] * PX / W, y: 0.85 + p[1] * PX / H, visibility: 1, presence: 1,
    ...(world && { world: [p[0], p[1] - h[1], p[2] - h[2] - (i === 25 || i === 26 ? kneeDepthError : 0)] as [number, number, number] }) }));
}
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
    expect(last.liveAngles!.trunkLean).toBeNull(); // the picture cannot show the lean from here
  });

  it('side view keeps the 2D value', () => {
    for (const s of run(squat('side')).samples) {
      expect(s.liveAngles!.source).toBe('2d');
      expect(Math.abs(s.liveAngles!.knee.left!)).toBeCloseTo(180 - s.left.rawAngleDeg!, 5);
    }
  });

  it('leans: both from the side, shank only (reference) obliquely, none from the front', () => {
    const analyzer = createLiveAnalyzer(1000, 1000, fullFrameSelection(1000, 1000)), knee = createLiveAngles(1000, 1000);
    let last!: NonNullable<ReturnType<typeof analyzer.step>>;
    for (let i = 0; i < 5; i++) last = analyzer.step([sideViewPose({ kneeFlexDeg: 40, hipFlexDeg: 60, trunkLeanDeg: 30 })], i * 100)!;
    const side = knee.read(last, 400, 'side');
    expect(side).toMatchObject({ view: 'side', source: '2d', shankLean: { side: 'left' } });
    expect(side.trunkLean).toBeCloseTo(30, 0); expect(side.hip.left).toBeCloseTo(60, 0); expect(side.knee.left).toBeCloseTo(40, 0);
    expect(side.shankLean!.deg).toBeCloseTo(10, 0); // 60° hip − 30° trunk − 40° knee: knee 10° behind or ahead of the ankle
    expect(knee.read(last, 500, 'oblique')).toMatchObject({ trunkLean: null, shankLean: { side: 'left' } });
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
    expect(Number(side.shank.at(-1)!.live_shown_deg)).toBeCloseTo(side.shown!.deg, 6);
    expect(side.shank.at(-1)).toMatchObject({ side: 'left', metric_unit: 'deg', live_shown_source: '2d', live_shown_view: 'side' });
    expect(side.shank.at(-1)!.angle_definition_version).not.toContain('reference_only');
    expect(oblique.shank.at(-1)!.angle_definition_version).toContain('view=oblique;reference_only');
    expect(make('frontal').shank).toEqual([]);
  });

  it('CSV adds the shown angle with its source and leaves the 2D columns alone', () => {
    const session = run(squat('frontal'));
    const parse = (csv: string) => csv.replace('\uFEFF', '').trim().split('\r\n').map(l => l.slice(1, -1).split('","'));
    const [header, ...rows] = parse(toCsv(session)), col = (n: string) => header!.indexOf(n);
    rows.forEach(r => expect(r).toHaveLength(header!.length));
    const left = rows.filter(r => r[col('joint')] === 'knee' && r[col('side')] === 'left').at(-1)!;
    expect(Number(left[col('live_shown_deg')])).toBeCloseTo(session.samples.at(-1)!.liveAngles!.knee.left!, 6);
    expect(left[col('live_shown_source')]).toBe('3d');
    expect(Number(left[col('clinical_flexion_deg')])).toBeLessThan(20);
    const hip = rows.filter(r => r[col('joint')] === 'hip' && r[col('side')] === 'left').at(-1)!;
    expect(Number(hip[col('live_shown_deg')])).toBeCloseTo(session.samples.at(-1)!.liveAngles!.hip.left!, 6);
    const trunk = rows.filter(r => r[col('joint')] === 'trunk_lean').at(-1)!; // measured, but not shown from the front
    expect([trunk[col('live_shown_deg')], trunk[col('live_shown_source')], trunk[col('live_shown_view')]]).toEqual(['', '', 'frontal']);
    for (const s of session.samples) delete s.liveAngles;
    expect(parse(toCsv(session))[0]).toEqual(header!.slice(0, -4)); // uploads and older sessions are unchanged
  });
});
