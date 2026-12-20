import { describe, expect, it } from 'vitest';
import type { Session } from '../domain/analysis';
import { toCsv } from '../export/csv';
import { wholeClipView } from '../motion/frontalTimeline';
import { sessionModelFlexion } from '../motion/modelAngles';
import { liftSession } from '../motion/world3d';
import { uploadShownAngles } from '../motion/shownAngles';
import { angleModel, blendedPose, facingPose, sidePose, squatClip } from '../test/squatClip';
import { matchFlexion, viewWarning } from './flexion';
import { compare, compareSquatSeries, comparisonCsv, extent, PROTOCOL_CHECK, COMPARABILITY_CHECK, type Selection } from './report';
import { adaptSession, importResearch } from './session';

const front = (id: string, deep: number) => squatClip(id, flex => facingPose(flex), deep, 720, 1280);
const side = (id: string, deep: number) => squatClip(id, sidePose, deep, 1000, 1000);
const choose = (session: Session | string): Selection => {
  const data = typeof session === 'string' ? importResearch(session) : adaptSession(session);
  return { data, interval: extent(data), origin: 'test' };
};
const reportOf = (a: Session, b: Session) => compare(choose(a), choose(b), 'knee.left', 'test', { method: 'auto-squat' });

const blended = (id: string, camera: string, depth = 1) => { const { pose, width, height } = blendedPose(camera); return squatClip(id, flex => pose(flex * depth), 100, width, height); };
const withModel = (session: Session): Selection => { const s = choose(session); return { ...s, data: { ...s.data, angleModel } }; };

describe('squats off the side view use the angle model, as on the upload page (ADR-170)', () => {
  it('gives exactly the upload page numbers for the same analysis, knee and hip', () => {
    const a = blended('a', 'squats1 Cam2'), W = 720, H = 1280, model = sessionModelFlexion(angleModel, a.samples, W, H);
    expect(model.size).toBe(a.samples.length);
    const shown = uploadShownAngles(a.samples, W, H, { view: 'frontal', poses: null, model, bend: () => true });
    for (const joint of ['knee', 'hip'] as const) {
      const r = compare(withModel(a), withModel(blended('b', 'squats1 Cam2', .8)), `${joint}.left`);
      expect(r.before.measurement).toEqual({ definition: `${joint}-flexion-angle-model-from-standing-v1`, method: 'angle-model-change-from-standing-v1', space: 'model-estimated-from-standing' });
      r.before.samples.forEach((s, i) => expect(s.valueDeg).toBe(shown.get(a.samples[i]!.sampleIndex)![joint].left));
      expect(shown.get(21)!.source).toBe('model');
      expect(r.before.stats.maxDeg!).toBeGreaterThan(60); expect(r.change.peakDeg!).toBeLessThan(-5);
    }
  });
  it('is used only when it read both clips, and never for two side views', () => {
    const space = (a: Selection, b: Selection) => compare(a, b, 'knee.left').after.measurement.space;
    const a = blended('a', 'squats1 Cam2'), b = blended('b', 'squats1 Cam2', .8);
    expect(space(withModel(a), withModel(b))).toBe('model-estimated-from-standing');
    expect(space(withModel(a), choose(b))).toBe('model-estimated-3d');
    expect(space(withModel(side('c', 80)), withModel(side('d', 80)))).toBe('image-plane-2d');
    expect(viewWarning(null, null, 'model')).not.toContain('僅供參考');
  });
});

describe('before/after bending uses the same source rule as the other pages (ADR-170)', () => {
  it('front clips: 3D finds the squats and their change, which the 2D picture cannot show', () => {
    const a = front('a', 70), b = front('b', 90);
    expect(Math.min(...a.samples.map(s => s.left.rawAngleDeg!))).toBeGreaterThan(160); // the stored 2D angle hardly moves
    const r = reportOf(a, b);
    expect([r.before.view, r.before.measurement.space, r.after.measurement.space]).toEqual(['frontal', 'model-estimated-3d', 'model-estimated-3d']);
    expect(Math.abs(r.before.stats.maxDeg! - 70)).toBeLessThan(8);
    expect(Math.abs(r.squatSet!.medianPeakFlexionChangeDeg! - 20)).toBeLessThan(6);
    expect(r.before.stats.minDeg!).toBeLessThan(15); // standing is about 0°, not 180°
    expect(r.warnings).toContain(PROTOCOL_CHECK); expect(r.warnings).not.toContain(COMPARABILITY_CHECK);
  });

  it('side clips keep the 2D angle, shown as bending', () => {
    const a = side('a', 70), r = reportOf(a, side('b', 90));
    expect([r.before.view, r.before.measurement.space]).toEqual(['side', 'image-plane-2d']);
    expect(r.before.stats.maxDeg).toBeCloseTo(180 - Math.min(...a.samples.map(s => s.left.rawAngleDeg!)), 6);
    expect(r.squatSet!.medianPeakFlexionChangeDeg).toBeCloseTo(20, 0);
    expect(r.flexionProxyChangeDeg).toBeCloseTo(20, 0);
  });

  it('different directions: both in 3D, with a plain warning', () => {
    const r = reportOf(side('a', 80), front('b', 80));
    expect([r.before.measurement.definition, r.after.measurement.definition]).toEqual(Array(2).fill('knee-flexion-hybrid-3d-v1'));
    expect(Math.abs(r.squatSet!.medianPeakFlexionChangeDeg!)).toBeLessThan(10);
    expect(r.warnings.join()).toContain('前測是側面拍攝、後測是正面拍攝');
    const [header, before] = comparisonCsv(r).trim().split('\r\n').map(l => l.split('","'));
    expect(before![header!.indexOf('shooting_view')]).toBe('side');
    expect(viewWarning(null, 'side', '2d')).toMatch(/^前測看不出拍攝方向/); expect(viewWarning(null, null, '2d')).toMatch(/^前測和後測看不出/);
    expect(viewWarning('oblique', 'oblique', '3d')).toBeNull(); expect(viewWarning(undefined, 'side', null)).toBeNull();
  });

  it('a file without 3D points keeps its stored interior angles, and so does its partner', () => {
    const old = side('a', 70);
    for (const s of old.samples) for (const p of s.landmarks) delete p.world;
    const r = compare(choose(JSON.stringify(old)), choose(side('b', 90)), 'knee.left');
    expect([r.before.measurement.definition, r.after.measurement.definition]).toEqual(Array(2).fill('knee-image-interior-v1'));
    expect([r.before.view, r.after.view]).toEqual(['unknown', 'unknown']);
    expect(r.warnings).toContain(COMPARABILITY_CHECK);
  });

  it('an invalid knee stays missing in 3D, and matching twice changes nothing', () => {
    const a = front('a', 80), bad = a.samples[15]!;
    bad.left = { valid: false, rawAngleDeg: null, invalidReasons: ['low-confidence'] };
    const pair = matchFlexion(adaptSession(a), adaptSession(front('b', 80)));
    expect(pair[0].frames[15]!.angles['knee.left']).toEqual({ valueDeg: null, invalidReasons: ['low-confidence'] });
    expect(pair[0].frames[15]!.angles['knee.right']!.valueDeg).toBeGreaterThan(20);
    expect(matchFlexion(...pair)).toEqual(pair);
  });

  it('hip follows the same rule; trunk lean is compared from the side only', () => {
    const f = choose(front('a', 80)), s = choose(side('b', 80));
    expect(compare(f, f, 'hip.left').before.measurement.definition).toBe('hip-flexion-hybrid-3d-v1');
    expect(compare(s, s, 'trunkLean.midline').before.stats.maxDeg).toBeCloseTo(16, 0);
    expect(() => compare(s, f, 'trunkLean.midline')).toThrow(/只能比較側面拍攝/);
  });

  it('the upload CSV, the compare page and the 3D skeleton give the same numbers for one clip', () => {
    const a = front('a', 80), W = 720, H = 1280, { poses } = liftSession(a.samples, W, H);
    const shown = uploadShownAngles(a.samples, W, H, { view: wholeClipView(a.samples, W, H), poses, model: null, bend: () => true });
    const set = compareSquatSeries(choose(a), choose(front('b', 80)), 'knee.left').reportFor();
    for (const s of set.before.samples) expect(shown.get(a.samples.find(x => x.sourceTimeMs === s.sourceTimeMs)!.sampleIndex)!.knee.left).toBe(s.valueDeg);
    const [header, ...rows] = toCsv(a, { shown }).trim().split('\r\n').map(l => l.slice(1, -1).split('","'));
    rows.forEach(r => expect(r).toHaveLength(header!.length));
    const at = (joint: string) => { const r = rows.filter(x => x[header!.indexOf('joint')] === joint)[40]!; return Object.fromEntries(header!.map((h, i) => [h, r[i]])); };
    expect(at('knee')).toMatchObject({ shown_source: '3d', shown_view: 'frontal' });
    expect(at('trunk_lean').shown_deg).toBe(''); // measured, but not shown from the front
    const from = uploadShownAngles(side('c', 80).samples, 1000, 1000, { view: 'side', poses: null, model: null, bend: () => true }).get(21)!;
    expect(from).toMatchObject({ source: '2d', shankLean: { side: 'left' } }); expect(from.trunkLean).toBeCloseTo(16, 0);
    // A clip with a push-up before the squat: the leans go only where the body is off its feet (ADR-180).
    const mixed = uploadShownAngles(side('c', 80).samples, 1000, 1000, { view: 'side', poses: null, model: null, bend: () => true, lying: s => s.sampleIndex < 20 });
    expect(mixed.get(19)).toMatchObject({ trunkLean: null, shankLean: null }); expect(mixed.get(19)!.hip.left).not.toBeNull();
    expect(mixed.get(21)).toEqual(from);
    // An oblique trunk read on the picture is exported as 2D, not by its view (ADR-181).
    const clip = side('c', 80), by = (v: 'side' | 'oblique') => toCsv(clip, { shown: uploadShownAngles(clip.samples, 1000, 1000, { view: 'oblique', poses: null, model: null, bend: () => true, trunkView: () => v }) });
    const source = (csv: string) => { const [head, ...lines] = csv.trim().split('\r\n').map(l => l.slice(1, -1).split('","')); return new Set(lines.filter(l => l[head!.indexOf('joint')] === 'trunk_lean' && l[head!.indexOf('shown_deg')]).map(l => l[head!.indexOf('shown_source')])); };
    expect([...source(by('side'))]).toEqual(['2d']); expect(source(by('oblique')).has('2d')).toBe(false);
  });
});
