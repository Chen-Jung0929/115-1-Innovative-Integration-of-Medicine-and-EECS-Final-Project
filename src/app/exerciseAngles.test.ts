import { describe, expect, it } from 'vitest';
import { exerciseReadings, exerciseView } from './exerciseAngles';

function pose(points: Record<number, [number, number]>, visibility = 1) {
  const l = Array.from({ length: 33 }, () => ({ x: .5, y: .5, visibility }));
  for (const [i, [x, y]] of Object.entries(points)) l[+i] = { x, y, visibility };
  return l;
}
const value = (rows: ReturnType<typeof exerciseReadings>, id: string) => rows.find(r => r.id === id)?.value;

describe('exercise-specific 2D readouts', () => {
  it('leaves squat and sit-to-stand to their own readouts', () => {
    expect(exerciseReadings('squat', pose({}), 100, 100)).toEqual([]);
    expect(exerciseReadings('sit-to-stand', pose({}), 100, 100)).toEqual([]);
  });
  it('elbow bend: straight arm 0°, right angle 90°', () => {
    const rows = exerciseReadings('bicep-curl', pose({ 11: [.5, .2], 13: [.5, .4], 15: [.5, .6], 12: [.6, .2], 14: [.6, .4], 16: [.8, .4], 23: [.5, .6], 24: [.6, .6] }), 100, 100);
    expect(value(rows, 'elbow-left')).toBe(0);
    expect(value(rows, 'elbow-right')).toBe(90);
    expect(value(rows, 'arm-left')).toBe(0);
  });
  it('a jumped elbow gives no arm reading for that side only (ADR-151)', () => {
    const pts = pose({ 11: [.5, .2], 13: [.5, .4], 15: [.5, .6], 12: [.6, .2], 14: [.6, .4], 16: [.8, .4], 23: [.5, .6], 24: [.6, .6] });
    const rows = exerciseReadings('shoulder-press', pts, 100, 100, 'side', { left: true, right: false });
    expect(value(rows, 'elbow-left')).toBeNull();
    expect(value(rows, 'arm-left')).toBeNull();
    expect(rows.find(r => r.id === 'elbow-left')?.note).toBe('這一格手肘或手腕點突然跳開，不判斷');
    expect(value(rows, 'elbow-right')).toBe(90);
  });
  it('push-up body line says whether the hips sag', () => {
    const sag = exerciseReadings('push-up', pose({ 11: [.2, .5], 12: [.2, .5], 23: [.5, .58], 24: [.5, .58], 27: [.8, .5], 28: [.8, .5] }), 100, 100);
    expect(value(sag, 'body-line')).toBeGreaterThan(10);
    expect(sag.find(r => r.id === 'body-line')?.note).toBe('臀部往下沉');
  });
  it('side bend reports size and on-screen direction', () => {
    const rows = exerciseReadings('side-bend', pose({ 11: [.45, .3], 12: [.75, .3], 23: [.5, .6], 24: [.6, .6] }), 100, 100);
    expect(value(rows, 'side-lean')).toBe(9);
    expect(rows[0]?.note).toBe('往畫面右邊彎');
  });
  it('does not report a side bend from a side view, or a forward lean from a front view', () => {
    const side = exerciseReadings('side-bend', pose({ 11: [.3, .45], 12: [.32, .45], 23: [.6, .6], 24: [.62, .6] }), 100, 100);
    expect(side[0]).toMatchObject({ value: null, note: '只在正面拍攝時顯示' });
    const front = exerciseReadings('bent-over-row', pose({ 11: [.4, .3], 12: [.7, .3], 23: [.45, .6], 24: [.65, .6] }), 100, 100);
    expect(front[0]).toMatchObject({ value: null, note: '只在側面拍攝時顯示' });
  });
  it('goes by the view written on the picture; an oblique clip has no forward or side lean', () => {
    const wide = pose({ 11: [.4, .3], 12: [.7, .3], 23: [.45, .6], 24: [.65, .6] }), oblique = exerciseView('oblique', 'front');
    expect([oblique, exerciseView('frontal', 'side'), exerciseView(null, 'side')]).toEqual(['oblique', 'front', 'side']);
    expect(exerciseReadings('bent-over-row', wide, 100, 100, oblique)[0]).toMatchObject({ value: null, note: '只在側面拍攝時顯示' });
    expect(exerciseReadings('side-bend', wide, 100, 100, oblique)[0]).toMatchObject({ value: null, note: '只在正面拍攝時顯示' });
  });
  it('shows N/A when the joints are not clearly visible', () => {
    const rows = exerciseReadings('bicep-curl', pose({}, .2), 100, 100);
    expect(rows.every(r => r.value === null)).toBe(true);
  });
});

describe('readout guards from review', () => {
  it('side bend is not judged while bending forward', () => {
    const rows = exerciseReadings('side-bend', pose({ 11: [.15, .6], 12: [.35, .4], 23: [.5, .6], 24: [.6, .6] }), 100, 100);
    expect(rows[0]).toMatchObject({ value: null, note: '上身沒有直立（可能正在彎腰），這一格不判斷' });
  });
  it('upper-arm drift for curls needs a side view', () => {
    const rows = exerciseReadings('bicep-curl', pose({ 11: [.4, .3], 12: [.7, .3], 13: [.38, .45], 14: [.72, .45], 15: [.38, .6], 16: [.72, .6], 23: [.45, .6], 24: [.65, .6] }), 100, 100);
    expect(rows.find(r => r.id === 'arm-left')).toMatchObject({ value: null, note: '正面拍攝時不顯示' });
  });
});

describe('front-view elbows', () => {
  it('hides elbow bend from the front except for the shoulder press', () => {
    const front = pose({ 11: [.4, .3], 12: [.7, .3], 13: [.38, .45], 14: [.72, .45], 15: [.38, .5], 16: [.72, .5], 23: [.45, .6], 24: [.65, .6] });
    expect(exerciseReadings('bicep-curl', front, 100, 100).find(r => r.id === 'elbow-left')).toMatchObject({ value: null, note: '正面拍攝時不顯示' });
    expect(exerciseReadings('shoulder-press', front, 100, 100).find(r => r.id === 'elbow-left')?.value).not.toBeNull();
  });
});
