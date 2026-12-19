import { describe, expect, it } from 'vitest';
import type { Landmark } from '../domain/analysis';
import { humanPose, makeSample } from '../test/fixtures';
import { angleArcs, createSteadyNumbers, NUMBER_UPDATE_MS } from './angleArcs';
import { angleWords, type AngleTexts } from './AngleWords';
import { placeWords } from './OverlayWords';
import { PICTURE_ANGLES, type AngleId } from './pictureAngles';

const S = 1000, ALL = new Set(Object.keys(PICTURE_ANGLES) as AngleId[]);
/** From the side, facing right, left leg nearer: trunk 45° forward, thigh level, shank upright; so hip 135°, knee 90°. */
const squat = () => {
  const p = humanPose(), put = (i: number, x: number, y: number) => { for (const s of [0, 1]) p[i + s] = { x, y, visibility: s ? .6 : 1 } as Landmark; };
  put(11, .5, .3); put(23, .3, .5); put(25, .5, .5); put(27, .5, .7); put(29, .48, .72); put(31, .56, .72);
  return makeSample({ landmarks: p });
};
const angles: AngleTexts = { knee: { left: '90°', right: '88°' }, hip: { left: '135°' }, trunk: '45°', shank: { side: 'left', text: '0°' } };
const open = (a: { from: { x: number; y: number }; to: { x: number; y: number } }) => Math.round(Math.acos(a.from.x * a.to.x + a.from.y * a.to.y) * 180 / Math.PI);

describe('the arc at the joint (ADR-185)', () => {
  it('opens as wide as the number says: from a straight leg, or from upright; one leg only from the side', () => {
    const arcs = angleArcs(squat(), angles, ALL, S, S, 5, 'side');
    expect(arcs.map(a => [a.id, a.side, open(a)])).toEqual([['knee', 'left', 90], ['hip', 'left', 135], ['trunk', undefined, 45]]);
  });
  it('none from the front, for what is not chosen, or without a number', () => {
    expect(angleArcs(squat(), angles, ALL, S, S, 5, 'frontal')).toEqual([]);
    expect(angleArcs(squat(), angles, new Set(['hip']), S, S, 5, 'side').map(a => a.id)).toEqual(['hip']);
    expect(angleArcs(squat(), { knee: { left: 'N/A' }, trunk: null }, ALL, S, S, 5, 'side')).toEqual([]);
  });
  it('belongs to its number: a number left out, or written by a red warning, takes the arc with it', () => {
    const s = squat(), words = angleWords(s, angles, ALL, S, S, 'side', angleArcs(s, angles, ALL, S, S, 5, 'side'));
    expect(words.filter(w => w.arc).map(w => [w.about, w.arc!.id])).toEqual([['左髖', 'hip'], ['左膝', 'knee'], ['上身前傾', 'trunk']]);
    const red = placeWords([{ words, marks: [], hides: ['上身前傾'] }, { words: [{ text: '上身前傾 45°', at: { x: 700, y: 300 }, align: 'left', level: 'alert' }], marks: [] }], t => t.length * 14, S, S, 5);
    expect(red.flatMap(p => p.word.arc?.id ?? [])).not.toContain('trunk');
  });
});

describe('numbers while the picture moves', () => {
  it('change about four times a second, at once when far off or missing, and after a jump back', () => {
    const steady = createSteadyNumbers(), at = (text: string, now: number) => steady({ trunk: text }, now).trunk;
    expect(at('10°', 1000)).toBe('10°');
    expect(at('12°', 1000 + NUMBER_UPDATE_MS - 1)).toBe('10°');
    expect(at('12°', 1000 + NUMBER_UPDATE_MS)).toBe('12°');
    expect(at('−4°', 1260)).toBe('−4°');
    expect(at('N/A', 1270)).toBeNull();
    expect(at('−3°', 1280)).toBe('−3°');
    expect(at('1°', 0)).toBe('1°');
  });
});
