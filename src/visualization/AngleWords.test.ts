import { describe, expect, it } from 'vitest';
import type { Landmark } from '../domain/analysis';
import { humanPose, makeSample } from '../test/fixtures';
import { angleWords, type AngleTexts } from './AngleWords';
import { placeWords, type Word } from './OverlayWords';
import { anglesFor, DEFAULT_ANGLES, PICTURE_ANGLES, type AngleId } from './pictureAngles';

const W = 720, H = 1280, v = (x: number, y: number): Landmark => ({ x, y, visibility: 1 });
const ALL = new Set(Object.keys(PICTURE_ANGLES) as AngleId[]);
/** Facing the camera: the person's left leg is on the right of the picture. */
const facing = (hipY = .55, kneeY = .7) => {
  const p = humanPose();
  for (const [i, x, y] of [[11, .6, .3], [12, .4, .3], [13, .68, .42], [14, .32, .42], [23, .55, hipY], [24, .45, hipY], [25, .57, kneeY], [26, .43, kneeY], [27, .57, .85], [28, .43, .85]] as const) p[i] = v(x, y);
  return p;
};
const sideways = () => {
  const p = facing();
  for (const i of [11, 13, 23, 25, 27, 29, 31]) p[i] = { ...p[i]!, x: .5, visibility: 1 };
  for (const i of [12, 14, 24, 26, 28, 30, 32]) p[i] = { ...p[i]!, x: .5, visibility: .6 };
  return p;
};
/** A number has no name on the picture; here its subject is put in front. */
const full = (w: Word) => `${w.about ? `${w.about} ` : ''}${w.text}`;
const legs: AngleTexts = { knee: { left: '85°', right: '84°' }, hip: { left: '89°', right: '−2°' } };
const texts = (p: Landmark[], angles: AngleTexts, chosen: ReadonlySet<AngleId>, view: 'side' | 'frontal' | 'oblique') => angleWords(makeSample({ landmarks: p }), angles, chosen, W, H, view).map(full);
const put = (p: Landmark[]) => placeWords([{ words: angleWords(makeSample({ landmarks: p }), legs, ALL, W, H, 'frontal'), marks: [23, 24, 25, 26].map(i => ({ x: p[i]!.x * W, y: p[i]!.y * H })) }], t => t.length * 16, W, H, 4);

describe('angles beside the body (ADR-185)', () => {
  it('writes the page\'s own numbers, each on the outer side of its leg', () => {
    const words = angleWords(makeSample({ landmarks: facing() }), legs, ALL, W, H, 'frontal');
    expect(words.map(w => [full(w), Math.sign(w.at.x - w.part!.x)])).toEqual([['左髖 89°', 1], ['右髖 −2°', -1], ['左膝 85°', 1], ['右膝 84°', -1]]);
  });
  it('from the side writes the nearer half of the body only', () => {
    expect(texts(sideways(), { ...legs, elbow: { left: '90°', right: '70°' } }, ALL, 'side')).toEqual(['左髖 89°', '左膝 85°', '左手肘 90°']);
  });
  it('a body lying along the picture: each number is nearest to its own joint', () => {
    const p = facing();
    for (const s of [0, 1]) for (const [i, x, y] of [[11, .2, .5], [13, .24, .58], [23, .45, .53], [25, .62, .56], [27, .8, .58], [29, .82, .58], [31, .8, .6]] as const) p[i + s] = { ...v(x, y), visibility: s ? .6 : 1 };
    const words = angleWords(makeSample({ landmarks: p }), { ...legs, elbow: { left: '42°' }, 'body-line': '1°' }, ALL, W, H, 'side');
    const out = placeWords([{ words, marks: [] }], t => t.length * 16, W, H, 4);
    expect(out.map(q => full(q.word)).sort()).toEqual(['左膝 85°', '左手肘 42°', '身體直線 1°', '左髖 89°'].sort());
    for (const q of out) {
      if (q.word.text.startsWith('身體')) continue;
      const away = (i: number) => { const x = p[i]!.x * W, y = p[i]!.y * H; return Math.hypot(Math.max(q.x - x, 0, x - q.x - q.w), Math.max(q.y - y, 0, y - q.y - q.h)); };
      const own = q.word.about === '左膝' ? 25 : q.word.about === '左髖' ? 23 : 13;
      for (const o of [11, 13, 23, 25]) if (o !== own) expect(away(own), q.word.text).toBeLessThan(away(o));
    }
  });
  it('writes the chosen ones only', () => {
    const all: AngleTexts = { ...legs, trunk: '46°', pelvis: '+5°', shank: { side: 'left', text: '20°' } };
    expect(texts(facing(), all, ALL, 'oblique')).toEqual(['左髖 89°', '右髖 −2°', '左膝 85°', '右膝 84°', '上身前傾 46°', '小腿前傾 20°', '骨盆 +5°']);
    expect(texts(facing(), all, new Set(['trunk']), 'oblique')).toEqual(['上身前傾 46°']);
    expect(texts(facing(), all, new Set(), 'oblique')).toEqual([]);
  });
  it('leaves out what has no number, the side that is not shown, and a person who is not tracked', () => {
    const s = makeSample({ landmarks: facing() });
    expect(angleWords(s, { knee: { left: 'N/A', right: '84°' }, hip: { right: null }, trunk: 'N/A', pelvis: null, shank: null }, ALL, W, H, 'oblique').map(full)).toEqual(['右膝 84°']);
    expect(angleWords({ ...s, tracking: { ...s.tracking, accepted: false } }, legs, ALL, W, H, 'frontal')).toEqual([]);
    expect(angleWords(undefined, legs, ALL, W, H, 'frontal')).toEqual([]);
  });
  it('standing: all four are placed; however tight the pose, none ends up nearer to the other leg than to its own joint', () => {
    expect(put(facing())).toHaveLength(4);
    for (const [hip, knee] of [[.6, .7], [.66, .7], [.68, .69]] as const) {
      const p = facing(hip, knee);
      for (const w of put(p)) {
        const away = (i: number) => { const x = p[i]!.x * W, y = p[i]!.y * H; return Math.hypot(Math.max(w.x - x, 0, x - w.x - w.w), Math.max(w.y - y, 0, y - w.y - w.h)); };
        const left = w.word.about!.startsWith('左'), own = (w.word.about!.includes('髖') ? 23 : 25) + (left ? 0 : 1);
        for (const other of left ? [24, 26] : [23, 25]) expect(away(own), w.word.text).toBeLessThanOrEqual(away(other));
      }
    }
  });
});

describe('the skeleton stays in sight', () => {
  const hits = (a: { x: number; y: number }, b: { x: number; y: number }, q: { x: number; y: number; w: number; h: number }) => Array.from({ length: 101 }, (_, i) => i / 100).some(t => {
    const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t; return x > q.x + 2 && x < q.x + q.w - 2 && y > q.y + q.h * .15 && y < q.y + q.h * .85;
  });
  it('no number covers a line of the skeleton, from standing to a deep squat', () => {
    for (const [hip, knee] of [[.55, .7], [.6, .7], [.66, .7]] as const) {
      const p = facing(hip, knee), words = angleWords(makeSample({ landmarks: p }), { ...legs, trunk: '46°', shank: { side: 'left', text: '20°' }, pelvis: '+5°' }, ALL, W, H, 'oblique');
      const out = placeWords([{ words, marks: [] }], t => t.length * 16, W, H, 4);
      expect(out.length).toBeGreaterThan(3);
      for (const q of out) for (const [a, b] of q.word.clear!) expect(hits(a, b, q), q.word.text).toBe(false);
    }
  });
});

describe('little room beside a bent knee (ADR-187)', () => {
  /** A deep squat from an angle: the other leg reaches in front of this one, its hip close to this knee. */
  const deep = facing();
  for (const [i, x, y] of [[23, .61, .77], [24, .5, .755], [25, .42, .77], [26, .27, .75], [27, .57, .93], [28, .39, .88], [29, .58, .95], [30, .4, .9], [31, .5, .96], [32, .33, .91]] as const) deep[i] = v(x, y);
  const at = (i: number) => ({ x: deep[i]!.x * W, y: deep[i]!.y * H });
  const place = (unit: number, width: number, extra: readonly { x: number; y: number }[] = []) => placeWords([{ words: angleWords(makeSample({ landmarks: deep }), legs, new Set<AngleId>(['knee', 'hip']), W, H, 'oblique', unit), marks: [...[23, 24, 25, 26, 27, 28].map(at), ...extra] }], t => t.length * width, W, H, unit).find(w => w.word.about === '左膝');
  it('is written at the usual and at a large text size, on its own leg', () => {
    for (const [unit, width] of [[4, 8], [5, 10], [6, 12], [7, 15]] as const) {
      const q = place(unit, width);
      expect(q, `${unit}`).toBeDefined();
      // Right of its own shin or at least of its knee, never over or past the other leg.
      expect(q!.x, `${unit}`).toBeGreaterThan(at(28).x);
      expect(q!.y, `${unit}`).toBeLessThan(at(27).y);
    }
  });
  it('the name of a nearby mark gives way to the number, whatever comes first', () => {
    const words = angleWords(makeSample({ landmarks: facing() }), legs, new Set<AngleId>(['hip']), W, H, 'oblique');
    const alone = placeWords([{ words, marks: [] }], t => t.length * 8, W, H, 4).find(q => q.word.about === '左髖')!;
    const name: Word = { text: 'ASIS', at: { x: alone.x, y: alone.y + alone.h / 2 }, align: 'left', level: 'name', point: true };
    const both = placeWords([{ words: [name], marks: [] }, { words, marks: [] }], t => t.length * 8, W, H, 4);
    expect(both.find(q => q.word.about === '左髖')).toMatchObject({ x: alone.x, y: alone.y });
  });
  it('a free place wins over a better one that is taken', () => {
    // Marks on the places beside the knee, none in the bend further down.
    const q = place(4, 8, [{ x: at(25).x + 30, y: at(25).y + 8 }]);
    expect(q).toBeDefined();
  });
  it('a nearly straight leg keeps to the places beside the knee', () => {
    const q = angleWords(makeSample({ landmarks: facing() }), legs, new Set<AngleId>(['knee']), W, H, 'oblique').find(w => w.about === '左膝')!;
    expect(q.spots!.some(s => s.inside)).toBe(false);
  });
});

describe('together with the names of the lines', () => {
  const word = (text: string, y: number, level: Word['level'] = 'name'): Word => ({ text, at: { x: 100, y }, align: 'left', level });
  const placed = (lines: Word[], angles: Word[]) => placeWords([{ words: lines, marks: [] }, { words: angles, marks: [], hides: ['上身前傾'] }], t => t.length * 12, W, H, 4).map(p => p.word.text);
  it('the number carries no name, so the name of its line stays', () => {
    expect(placed([word('身體中線', 200), word('肩線', 400)], [{ ...word('46°', 300), about: '上身前傾' }]).sort()).toEqual(['46°', '身體中線', '肩線'].sort());
  });
  it('the line layer\'s own trunk number goes when it is not chosen, but a red warning always stays, and only once', () => {
    expect(placed([word('上身前傾 46°', 200)], [])).toEqual([]);
    expect(placed([word('上身前傾 54°', 200, 'alert')], [])).toEqual(['上身前傾 54°']);
    expect(placed([word('上身前傾 54°', 200, 'alert')], [{ ...word('54°', 230), about: '上身前傾' }])).toEqual(['上身前傾 54°']);
  });
});

describe('what there is to choose', () => {
  it('offers only what the camera direction and the exercise have', () => {
    expect(anglesFor('frontal', { pelvis: true })).toEqual(['knee', 'hip']);
    expect(anglesFor('side', { pelvis: true })).toEqual(['knee', 'hip', 'trunk', 'shank', 'pelvis']);
    expect(anglesFor('oblique')).toEqual(['knee', 'hip', 'trunk', 'shank']);
    expect(anglesFor('side', { pelvis: true, lying: true, more: ['elbow', 'elbow', 'body-line'] })).toEqual(['knee', 'hip', 'elbow', 'body-line']);
    expect(anglesFor(null)).toEqual(['knee', 'hip']);
  });
  it('starts with knee, hip and trunk; shank and pelvis are off', () => {
    expect(DEFAULT_ANGLES).toEqual(['knee', 'hip', 'trunk']);
  });
});
