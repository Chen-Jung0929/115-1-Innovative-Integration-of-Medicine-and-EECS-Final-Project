import { describe, expect, it } from 'vitest';
import { placeWords, type Word } from './OverlayWords';

const W = 400, H = 700, U = 2.5;
const word = (text: string, x: number, y: number, level: Word['level'], align: Word['align'] = 'left'): Word => ({ text, at: { x, y }, align, level });
const place = (...layers: Word[][]) => placeWords(layers.map(words => ({ words, marks: [] })), t => t.length * 12, W, H, U);
const apart = (a: { x: number; y: number; w: number; h: number }, b: typeof a) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;

describe('words on the video', () => {
  it('words of different layers wanting the same place never cover each other; the warning keeps its place', () => {
    const out = place([word('C7', 200, 300, 'name'), word('重心', 205, 305, 'name')], [word('上身多前傾 20°：偏髖出力', 200, 300, 'note')], [word('上身前傾 46°', 200, 302, 'alert')]);
    expect(out).toHaveLength(4);
    expect(out[0]!.word.level).toBe('alert'); expect(out[0]!.y + out[0]!.h / 2).toBeCloseTo(302, 6); expect(out[0]!.leader).toBe(false);
    out.forEach((a, i) => out.slice(i + 1).forEach(b => expect(apart(a, b), `${a.word.text} / ${b.word.text}`).toBe(true)));
  });
  it('stays inside the frame and above the video controls', () => {
    for (const p of place([word('膝超過腳尖 12%', 395, 690, 'alert'), word('基準線', 2, 1, 'name', 'right')])) {
      expect(p.x).toBeGreaterThanOrEqual(0); expect(p.x + p.w).toBeLessThanOrEqual(W); expect(p.y).toBeGreaterThanOrEqual(0); expect(p.y + p.h).toBeLessThanOrEqual(H * 0.92);
    }
  });
  it('keeps every word out from under the status label; the name of a vertical line starts just below it', () => {
    const pill = { x: 8, y: 8, w: 200, h: 60 };
    const words: Word[] = [{ ...word('基準線', 120, 15, 'name'), slides: true }, word('肩線', 215, 50, 'name'), word('上身側傾', 60, 50, 'alert')];
    const out = placeWords([{ words, marks: [] }], t => t.length * 12, W, H, U, pill);
    expect(out).toHaveLength(3);
    for (const p of out) expect(apart(p, pill), p.word.text).toBe(true);
    const line = out.find(p => p.word.slides)!;
    expect(line.x).toBeCloseTo(120, 6); expect(line.y).toBeLessThan(pill.y + pill.h + 10); expect(line.leader).toBe(false);
    // Beside the label there is room, so it stays at the top.
    expect(placeWords([{ words: [{ ...word('基準線', 300, 15, 'name'), slides: true }], marks: [] }], t => t.length * 12, W, H, U, pill)[0]!.y).toBeLessThan(10);
  });
  it('a hint is larger than the other words and still fits across a narrow picture', () => {
    const at = (unit: number) => placeWords([{ words: [word('請讓雙腳完整入鏡，並移開遮擋物', W / 2, H * .87, 'hint', 'center')], marks: [] }], t => t.length * unit * 5, W, H, unit)[0]!;
    for (const unit of [W / 170, W / 170 * 1.6]) { const p = at(unit); expect(p.w).toBeLessThan(W * .95); expect(p.x + p.w / 2).toBeCloseTo(W / 2, 0); expect(p.h).toBeGreaterThan(W / 170 * 7 * 1.5); }
  });
  it('avoids marks (joints, pelvis rings) when there is room beside them', () => {
    const [p] = placeWords([{ words: [word('重心', 200, 300, 'name')], marks: [{ x: 215, y: 300 }] }], t => t.length * 12, W, H, U);
    expect(apart(p!, { x: 215 - U, y: 300 - U, w: U * 2, h: U * 2 })).toBe(true);
  });
  it('a name that would end up by the shoulder line is left out (ADR-188)', () => {
    const hips: Word = { ...word('髖關節連線', 205, 300, 'name'), part: { x: 200, y: 300 } }, shoulder: Word = { ...word('肩線', 60, 250, 'name', 'right'), ends: [{ x: 70, y: 250 }, { x: 230, y: 250 }], part: { x: 70, y: 250 } };
    // Level with the hips and below them everything is taken.
    const at = (...words: Word[]) => placeWords([{ words, marks: [] }], t => t.length * 12, W, H, U, null, undefined, [{ x: 0, y: 280, w: W, h: 200 }]).some(p => p.word === hips);
    expect(at(hips)).toBe(true); expect(at(hips, shoulder)).toBe(false);
  });
  it('a word with a steady place moves by less than half its height, or is left out (ADR-188)', () => {
    const asis: Word = { ...word('ASIS', 200, 300, 'name'), point: true, first: true, drop: -1, part: { x: 188, y: 300 } }, h = U * 7, home = 300 - h * 1.5;
    const y = (below: number) => placeWords([{ words: [asis], marks: [] }], t => t.length * 12, W, H, U, null, undefined, [{ x: 0, y: below, w: W, h: 300 }])[0]?.y;
    expect(y(home + h + 1)).toBeCloseTo(home, 6); expect(home - y(home + h - 2)!).toBeLessThan(h / 2); expect(y(home)).toBeUndefined();
  });
  it('an angle that would find no room chooses before the names; the name gives way (ADR-188)', () => {
    const asis: Word = { ...word('ASIS', 200, 300, 'name'), point: true, first: true, part: { x: 188, y: 300 } }, spot = { x: 225, y: 300 };
    const angle: Word = { ...word('85°', 225, 300, 'name', 'center'), spots: [spot], part: { x: 200, y: 310 }, value: true };
    const out = place([asis], [angle]).map(p => p.word.text);
    expect(out).toContain('85°'); expect(place([asis]).map(p => p.word.text)).toEqual(['ASIS']);
  });
  it('a crowd of names drops some, never a warning', () => {
    const out = place([...Array.from({ length: 60 }, (_, i) => word(`線${i}`, 200, 300, 'name')), word('左膝往內', 200, 300, 'alert')]);
    expect(out.length).toBeLessThan(61); expect(out.some(p => p.word.text === '左膝往內')).toBe(true);
  });
  it('keeps every word near its part: a name with no free spot close by is left out, a moved word gets a leader (ADR-165)', () => {
    const out = place([word('上身前傾 46°', 200, 300, 'alert'), word('左膝往內', 200, 300, 'alert'), word('右膝往內', 200, 300, 'alert'), word('上身側傾', 200, 300, 'alert'), word('兩肩不平', 200, 300, 'alert')], [word('垂直線', 200, 300, 'name')]);
    const name = out.find(p => p.word.text === '垂直線');
    expect(name).toBeDefined(); expect(Math.abs(name!.y + name!.h / 2 - 300)).toBeLessThan(U * 7 * 3 + U * 7);
    out.filter(p => Math.hypot(Math.max(p.x - 200, 0, 200 - p.x - p.w), Math.max(p.y - 300, 0, 300 - p.y - p.h)) > U * 4).forEach(p => expect(p.leader, p.word.text).toBe(true));
  });
  it('a moved word points at its own part, and never through another word', () => {
    const part = { x: 200, y: 300 }, words: Word[] = ['ASIS', 'PSIS', 'C7'].map((t, i) => ({ ...word(t, 210 + i * 4, 300 + i * 10, 'name'), point: true, part: { x: 200 + i * 4, y: 300 + i * 10 } }));
    const out = place([{ ...word('肩在線前 51%', 208, 296, 'alert'), part }, ...words, { ...word('重心', 212, 306, 'name'), part: { x: 202, y: 306 } }]);
    for (const p of out.filter(q => q.leader)) {
      expect(Math.hypot(p.to!.x - p.word.part!.x, p.to!.y - p.word.part!.y)).toBeLessThan(U * 3.1);
      for (const q of out) if (q !== p) for (let i = 0; i <= 20; i++) expect(apart({ x: p.from!.x + (p.to!.x - p.from!.x) * i / 20, y: p.from!.y + (p.to!.y - p.from!.y) * i / 20, w: 0, h: 0 }, { x: q.x + 2, y: q.y + 2, w: q.w - 4, h: q.h - 4 }), `${p.word.text} / ${q.word.text}`).toBe(true);
    }
  });
  it('a value stays next to its slanted line, between the ends, or gets a leader', () => {
    const lean: Word = { ...word('上身前傾 49°', 200, 300, 'name', 'center'), slope: 0, run: 20, part: { x: 200, y: 300 } };
    const p = place([word('上身側傾', 200, 290, 'alert', 'center'), word('左膝往內', 200, 310, 'alert', 'center')], [lean]).find(q => q.word === lean);
    if (p) expect(Math.hypot(Math.max(p.x - 200, 0, 200 - p.x - p.w), Math.max(p.y - 320, 0, 280 - p.y - p.h)) <= U * 5 || p.leader).toBe(true);
  });
  it('a word on a slanted line slides along the line when its spot is taken (ADR-165)', () => {
    const blocker = word('上身側傾', 200, 300, 'alert', 'center'), lean: Word = { ...word('上身前傾 49°', 200, 300, 'alert', 'center'), slope: 1 };
    const p = place([blocker], [lean]).find(q => q.word.text === '上身前傾 49°')!;
    const dy = p.y + p.h / 2 - 300, dx = p.x + p.w / 2 - 200;
    expect(Math.abs(dy)).toBeGreaterThan(0); expect(dx).toBeCloseTo(dy, 0);
  });
  it('keeps its spot while it is nearly as good as another, and moves when another word needs it', () => {
    const spots = (memory?: Map<string, { left: number; k: number }>) => (dx: number, other: Word[] = []) => placeWords([{ words: [...other, { ...word('PSIS', 200, 300, 'name'), point: true, part: { x: 188, y: 300 } }], marks: [{ x: 215 + dx, y: 300 }] }], t => t.length * 12, W, H, U, null, memory);
    const free = spots(), held = spots(new Map()), where = (o: ReturnType<typeof free>) => { const p = o.find(q => q.word.text === 'PSIS')!; return [p.x, p.y]; };
    expect(where(free(0))).not.toEqual(where(free(60)));
    const start = where(held(0)); // Moved off the joint; it does not go back and forth with it.
    expect(start).not.toEqual(where(free(60)));
    for (const dx of [60, 0, 60, 0]) expect(where(held(dx))).toEqual(start);
    const [a, b] = held(60, [word('上身前傾 46°', 200, 300, 'alert')]);
    expect(apart(a!, b!)).toBe(true);
    // A joint comes under the word: every place it can come from, the word neither stays on it nor disappears while there is room.
    for (const point of [true, false]) for (let dx = -20; dx <= 60; dx += 5) for (let dy = -30; dy <= 30; dy += 5) {
      const memory = new Map(), put = (marks: { x: number; y: number }[]) => placeWords([{ words: [{ ...word('肩線', 200, 300, 'name'), part: { x: 188, y: 300 }, ...(point ? { point } : {}) }], marks }], t => t.length * 12, W, H, U, null, memory);
      const mark = { x: 200 + dx, y: 300 + dy }, covers = (q: { x: number; y: number; w: number; h: number }) => mark.x > q.x && mark.x < q.x + q.w && mark.y > q.y && mark.y < q.y + q.h;
      put([]); for (let i = 0; i < 5; i++) put([mark]);
      const now = put([mark]);
      expect(now, `${dx},${dy}`).toHaveLength(1); expect(covers(now[0]!), `${dx},${dy}`).toBe(false);
    }
  });
});
