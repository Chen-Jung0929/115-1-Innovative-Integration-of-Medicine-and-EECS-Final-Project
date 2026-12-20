import { describe, expect, it } from 'vitest';
import type { Landmark } from '../domain/analysis';
import { humanPose, makeSample } from '../test/fixtures';
import { createSteadyNumbers, NUMBER_UPDATE_MS } from './angleArcs';
import { angleWords, type AngleTexts } from './AngleWords';
import { placeWords, type Word } from './OverlayWords';
import { LEFT, RIGHT, TRUNK } from './overlayStyle';
import { PICTURE_ANGLES, type AngleId } from './pictureAngles';

const S = 1000, ALL = new Set(Object.keys(PICTURE_ANGLES) as AngleId[]);
/** From the side, facing right, left leg nearer: trunk 45° forward, thigh level, shank upright; so hip 135°, knee 90°. */
const squat = () => {
  const p = humanPose(), put = (i: number, x: number, y: number) => { for (const s of [0, 1]) p[i + s] = { x, y, visibility: s ? .6 : 1 } as Landmark; };
  put(11, .5, .3); put(23, .3, .5); put(25, .5, .5); put(27, .5, .7); put(29, .48, .72); put(31, .56, .72);
  return makeSample({ landmarks: p });
};
const angles: AngleTexts = { knee: { left: '90°', right: '88°' }, hip: { left: '135°' }, trunk: '45°', shank: { side: 'left', text: '0°' } };
const marks = (a = angles, chosen: ReadonlySet<AngleId> = ALL, view: 'side' | 'frontal' | 'oblique' = 'side') => angleWords(squat(), a, chosen, S, S, view, 5);
const open = ({ arc: a }: Word) => a && Math.round(Math.acos(a.from.x * a.to.x + a.from.y * a.to.y) * 180 / Math.PI);

describe('the arc at the joint (ADR-185)', () => {
  it('opens as wide as the number says: from a straight leg, or from upright; nearly straight, no arc', () => {
    expect(marks().map(w => [w.about, w.text, open(w)])).toEqual([['左髖', '135°', 135], ['左膝', '90°', 90], ['上身前傾', '45°', 45], ['小腿前傾', '0°', undefined]]);
  });
  it('right leg orange, left leg blue, trunk yellow; number and arc alike', () => {
    expect(marks().map(w => w.color)).toEqual([LEFT, LEFT, TRUNK, LEFT]);
    for (const w of marks()) if (w.arc) expect(w.arc.color).toBe(w.color);
    expect(marks({ knee: { right: '88°' } })[0]!.color).toBe(RIGHT);
  });
  it('the number is wanted in the opening, between the dashed line and the body', () => {
    for (const { about, at, part, arc } of marks().filter(w => w.arc)) {
      const d = { x: at.x - part!.x, y: at.y - part!.y }, l = Math.hypot(d.x, d.y), half = Math.cos(Math.acos(arc!.from.x * arc!.to.x + arc!.from.y * arc!.to.y) / 2);
      if (about !== '上身前傾') expect((d.x * arc!.from.x + d.y * arc!.from.y) / l, about).toBeGreaterThanOrEqual(half - 1e-6);
      expect(l).toBeGreaterThan(arc!.r);
    }
  });
  it('from an angle: arcs, with knee and hip numbers on the outer side of their own joint, trunk number above the hips', () => {
    const p = humanPose(), put = (i: number, x: number, y: number) => { p[i] = { x, y, visibility: 1 } as Landmark; };
    for (const [i, x, y] of [[11, .58, .3], [12, .48, .3], [23, .46, .5], [24, .38, .5], [25, .58, .6], [26, .44, .62], [27, .52, .75], [28, .38, .78]] as const) put(i, x, y);
    const words = angleWords(makeSample({ landmarks: p }), { ...angles, hip: { left: '88°', right: '86°' } }, new Set(['knee', 'hip', 'trunk']), S, S, 'oblique', 5);
    expect(words.map(w => [w.about, !!w.arc])).toEqual([['左髖', true], ['右髖', true], ['左膝', true], ['右膝', true], ['上身前傾', true]]);
    for (const w of words) for (const q of w.spots!.slice(0, 5)) if (w.about === '上身前傾') expect(q.y).toBeLessThan(500); else expect(Math.sign(q.x - w.part!.x), w.about).toBe(w.about!.startsWith('左') ? 1 : -1);
  });
  it('from the front: numbers for knee and hip, no arc', () => {
    const front = marks(angles, new Set(['knee', 'hip']), 'frontal');
    expect(front.map(w => w.text)).toEqual(['135°', '90°', '88°']);
    expect(front.some(w => w.arc)).toBe(false);
  });
  it('a number left out, or written by a red warning, takes its arc with it', () => {
    const red = placeWords([{ words: marks(), marks: [], hides: ['上身前傾'] }, { words: [{ text: '上身前傾 45°', at: { x: 700, y: 300 }, align: 'left', level: 'alert' }], marks: [] }], t => t.length * 14, S, S, 5);
    expect(red.some(p => p.word.color === TRUNK)).toBe(false);
    expect(marks({ knee: { left: 'N/A' }, trunk: null })).toEqual([]);
  });
});

describe('numbers while the picture moves', () => {
  const run = () => { const s = createSteadyNumbers(); return (text: string, now: number) => s.numbers({ trunk: text }, now).trunk; };
  it('the mean of about the last 0.3 s, a whole number, changed at most five times a second', () => {
    const at = run();
    expect(at('10°', 1000)).toBe('10°');
    expect(at('12°', 1100)).toBe('10°');
    expect(at('11°', 1000 + NUMBER_UPDATE_MS)).toBe('11°');
    expect(at('13°', 1300)).toBe('11°');
    expect(at('12°', 1400)).toBe('12°');
  });
  it('in a quick squat it does not trail the body by the length of the mean', () => {
    const at = run();
    let shown = '';
    for (let i = 0; i <= 8; i++) shown = at(`${i * 12}°`, i * 100)!;
    expect(Math.abs(parseFloat(shown) - 96)).toBeLessThanOrEqual(3);
  });
  it('gone at once when missing, nothing carried over a gap, a jump back or a cut', () => {
    const at = run();
    at('10°', 1000);
    expect(at('N/A', 1050)).toBeNull();
    expect(at('20°', 1100)).toBe('20°');
    expect(at('24°', 900)).toBe('24°');
    expect(at('90°', 950)).toBe('90°');
  });
  it('a cut seen in one angle starts all of them again', () => {
    const s = createSteadyNumbers();
    s.numbers({ knee: { left: '88°' }, trunk: '46°' }, 1000);
    expect(s.numbers({ knee: { left: '15°' }, trunk: '20°' }, 1050)).toMatchObject({ knee: { left: '15°' }, trunk: '20°' });
  });
  it('keeps the sign of a pelvis change', () => {
    const s = createSteadyNumbers();
    expect(s.numbers({ pelvis: '+5°' }, 0).pelvis).toBe('+5°');
    expect(s.numbers({ pelvis: '0°' }, 900).pelvis).toBe('0°');
  });
  it('a number changes sides only after the other side has held for a second', () => {
    const s = createSteadyNumbers();
    expect([[1, 0], [-1, 100], [1, 200], [-1, 300], [-1, 1200], [-1, 1300]].map(([sign, now]) => s.side('左膝', sign!, now!))).toEqual([1, 1, 1, 1, 1, -1]);
  });
});
