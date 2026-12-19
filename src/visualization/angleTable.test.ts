import { describe, expect, it } from 'vitest';
import { humanPose, makeSample } from '../test/fixtures';
import { angleRows, createAngleTable, TABLE_UPDATE_MS, type AngleRow } from './angleTable';
import { anglesFor, PICTURE_ANGLES, type AngleId } from './pictureAngles';

const ALL = new Set(Object.keys(PICTURE_ANGLES) as AngleId[]), sample = makeSample({ landmarks: humanPose() });
const angles = { knee: { left: '85°', right: '84°' }, hip: { left: '89°', right: 'N/A' }, trunk: '46°', shank: null, pelvis: '+5°' };
const row = (v: string): AngleRow[] => [{ name: '膝', cells: [v] }];

describe('the angles while the picture moves (ADR-185)', () => {
  it('lists left and right, with a dash for what is missing now, and leaves out what this direction never has', () => {
    expect(angleRows(angles, ALL, anglesFor('oblique', { pelvis: true }), sample, false)).toEqual([
      { name: '膝', cells: ['85°', '84°'] }, { name: '髖', cells: ['89°', '–'] }, { name: '上身前傾', cells: ['46°'] }, { name: '小腿前傾', cells: ['–'] }, { name: '骨盆變化', cells: ['+5°'] }]);
    expect(angleRows({ ...angles, trunk: 'N/A' }, ALL, anglesFor('frontal'), sample, false).map(r => r.name)).toEqual(['膝', '髖']);
    expect(angleRows(angles, new Set(['trunk']), anglesFor('side'), sample, true)).toEqual([{ name: '上身前傾', cells: ['46°'] }]);
  });
  it('one number per joint from the side; one leg only says which', () => {
    expect(angleRows(angles, new Set(['knee']), ['knee'], sample, true)[0]!.cells).toHaveLength(1);
    expect(angleRows({ knee: { right: '84°' } }, new Set(['knee']), ['knee'], sample, false)).toEqual([{ name: '右膝', cells: ['84°'] }]);
  });
  it('new numbers about four times a second; at once when the choice changes or the clip jumps back', () => {
    const t = createAngleTable();
    expect(t.rows(row('10°'), 1000)).toEqual(row('10°'));
    expect(t.rows(row('11°'), 1000 + TABLE_UPDATE_MS - 1)).toEqual(row('10°'));
    expect(t.rows(row('12°'), 1000 + TABLE_UPDATE_MS)).toEqual(row('12°'));
    expect(t.rows([...row('13°'), { name: '髖', cells: ['1°'] }], 1300)).toHaveLength(2);
    expect(t.rows(row('14°'), 0)).toEqual(row('14°'));
  });
  it('leaves as soon as the body reaches it, does not hop back, and stays put for a second', () => {
    const t = createAngleTable(), places = [0, 100, 200, 300].map(x => ({ x, y: 0, w: 50, h: 50 }));
    const on = (x: number) => [[{ x: x + 10, y: 10 }, { x: x + 20, y: 20 }] as const];
    expect(t.place(places, [], [], 0).x).toBe(0);
    expect(t.place(places, on(0), [], 100).x).toBe(100);
    expect(t.place(places, [], [], 600).x).toBe(100);
    expect(t.place(places, on(100), [], 700).x).toBe(100);
    expect(t.place(places, on(100), [], 1200).x).toBe(200);
    expect(t.place(places, on(0), [], 5000).x).toBe(200);
  });
  it('starts in a corner free of the body and of the status label', () => {
    const places = [0, 100, 200, 300].map(x => ({ x, y: 0, w: 50, h: 50 }));
    expect(createAngleTable().place(places, [[{ x: 10, y: 10 }, { x: 20, y: 20 }]], [places[1]!], 0).x).toBe(200);
  });
});
