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
    const words: Word[] = [{ ...word('基準線', 120, 15, 'name'), slides: true }, word('肩線', 100, 60, 'name'), word('上身側傾', 60, 50, 'alert')];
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
  it('a word on a slanted line slides along the line when its spot is taken (ADR-165)', () => {
    const blocker = word('上身側傾', 200, 300, 'alert', 'center'), lean: Word = { ...word('上身前傾 49°', 200, 300, 'alert', 'center'), slope: 1 };
    const p = place([blocker], [lean]).find(q => q.word.text === '上身前傾 49°')!;
    const dy = p.y + p.h / 2 - 300, dx = p.x + p.w / 2 - 200;
    expect(Math.abs(dy)).toBeGreaterThan(0); expect(dx).toBeCloseTo(dy, 0);
  });
});
