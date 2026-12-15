import { describe, expect, it } from 'vitest';
import type { Landmark, Sample } from '../domain/analysis';
import { drawGuides, heldGuides, liveGuideFrame } from './GuideOverlay';

const v = (x: number, y: number, visibility = 1): Landmark => ({ x, y, visibility });

/** Side view facing image right, left side near. `deep`: thighs about level; else standing. */
function pose(deep: boolean): Landmark[] {
  const p: Landmark[] = Array.from({ length: 33 }, () => v(0.5, 0.2, 0.2));
  const K = deep ? v(0.56, 0.72) : v(0.5, 0.7), H = deep ? v(0.38, 0.73) : v(0.49, 0.5), S = deep ? v(0.58, 0.5) : v(0.5, 0.25);
  for (const o of [0, 1]) {
    p[7 + o] = v(S.x + 0.02, S.y - 0.08); p[11 + o] = S; p[13 + o] = v(S.x + 0.02, S.y + 0.1); p[15 + o] = v(S.x + 0.05, S.y + 0.18);
    p[23 + o] = H; p[25 + o] = K; p[27 + o] = v(0.49, 0.9); p[29 + o] = v(0.46, 0.92); p[31 + o] = v(0.56, 0.93);
  }
  return p;
}
const sample = (landmarks: Landmark[]) => ({ landmarks, sourceTimeMs: 0, tracking: { accepted: true }, left: { valid: false }, right: { valid: false } }) as unknown as Sample;

/** Records every line with its on-screen x, and the save/restore depth. */
function recorder() {
  const xs: number[] = [], stack: { f: number; o: number }[] = [];
  let m = { f: 1, o: 0 };
  const own: Record<string, unknown> = {
    save: () => stack.push(m), restore: () => { m = stack.pop()!; },
    translate: (x: number) => { m = { f: m.f, o: m.o + m.f * x }; }, scale: (x: number) => { m = { f: m.f * x, o: m.o }; },
    moveTo: (x: number) => xs.push(m.o + m.f * x),
    measureText: (t: string) => ({ width: t.length * 5 }),
  };
  const ctx = new Proxy(own, { get: (o, k) => k in o ? o[k as string] : () => undefined, set: () => true }) as unknown as CanvasRenderingContext2D;
  return { ctx, xs, depth: () => stack.length };
}
const draw = (landmarks: Landmark[], mirrored = false) => {
  const r = recorder(), s = sample(landmarks);
  const entry = drawGuides(r.ctx, s, liveGuideFrame(s, 300, 400), 300, 400, { mirrored });
  return { ...r, texts: entry.words.map(w => ({ t: w.text, x: w.at.x, align: w.align })) };
};

describe('guide overlay', () => {
  it('the live frame is judged from the sample alone', () => {
    const f = liveGuideFrame(sample(pose(true)), 300, 400);
    expect(f.view).toBe('side'); expect(f.lateral).not.toBeNull(); expect(f.tracked).toBe(true);
  });
  it('trunk–shank words only low in the squat', () => {
    expect(draw(pose(false)).texts.some(x => x.t.includes('多前傾'))).toBe(false);
    expect(draw(pose(true)).texts.some(x => x.t.includes('多前傾'))).toBe(true);
  });
  it('mirrored: lines and word places are flipped (the letters are drawn later, unflipped), and the canvas state is restored', () => {
    const a = draw(pose(true)), b = draw(pose(true), true);
    expect(a.xs.length).toBeGreaterThan(0);
    expect(b.xs).toHaveLength(a.xs.length);
    b.xs.forEach((x, i) => expect(x).toBeCloseTo(300 - a.xs[i]!, 6));
    expect(b.texts.length).toBeGreaterThan(0);
    b.texts.forEach((w, i) => { expect(w.x).toBeCloseTo(300 - a.texts[i]!.x, 6); expect(w.align).not.toBe(a.texts[i]!.align); });
    expect([a.depth(), b.depth()]).toEqual([0, 0]);
  });
  it('feet held while the raw heel and toe swap (ADR-152): the words follow the drawn points, not the raw leans', () => {
    const raw = pose(true); [raw[29], raw[31]] = [raw[31]!, raw[29]!]; [raw[30], raw[32]] = [raw[32]!, raw[30]!];
    const r = recorder();
    const { words } = drawGuides(r.ctx, sample(pose(true)), liveGuideFrame(sample(raw), 300, 400), 300, 400);
    const said = (t: { t: string }[]) => t.map(x => x.t).filter(x => x.includes('多前傾'));
    expect(said(words.map(w => ({ t: w.text })))).toEqual(said(draw(pose(true)).texts));
    expect(words.filter(w => w.text.includes('多前傾'))).toHaveLength(1);
  });
  it('a raised arm that jumped (ADR-151) gives no hand line and does not move the centre of mass', () => {
    const p = pose(true); for (const i of [13, 14, 15, 16]) p[i] = v(0.7, 0.2);
    const run = (armJump?: { left: boolean; right: boolean }) => { const r = recorder(), s = sample(p); if (armJump) s.tracking = { ...s.tracking, armJump } as typeof s.tracking; return drawGuides(r.ctx, s, liveGuideFrame(s, 300, 400), 300, 400).words.map(w => w.text); };
    expect(run().some(t => t.includes('手'))).toBe(true);
    const off = run({ left: true, right: true });
    expect(off.some(t => t.includes('手'))).toBe(false); expect(off.some(t => t.includes('重心'))).toBe(false);
  });
  it('swapped heel and toe points: nothing is drawn, state still restored', () => {
    const p = pose(true); [p[29], p[31]] = [p[31]!, p[29]!]; [p[30], p[32]] = [p[32]!, p[30]!];
    const r = draw(p, true);
    expect(r.texts).toHaveLength(0); expect(r.xs).toHaveLength(0); expect(r.depth()).toBe(0);
  });
  it('a remark needs 200 ms before it is shown, so one noisy sample does not flash', () => {
    const seq = [false, true, false, true, true, true].map((deep, i) => { const s = { ...sample(pose(deep)), sampleIndex: i, sourceTimeMs: i * 100 } as Sample; return { sample: s, frame: liveGuideFrame(s, 300, 400) }; });
    const held = heldGuides(seq, 300, 400), has = (i: number) => [...held.get(i)!.keys!].some(t => t.includes('多前傾'));
    expect([0, 1, 2, 3, 4, 5].map(has)).toEqual([false, false, false, false, false, true]);
  });
  it('a remark that was shown is drawn until the hold lets go', () => {
    const near = pose(true); for (const i of [11, 12]) near[i] = v(0.492, 0.5); // trunk about 4° from the shank: inside every limit
    const seq = [true, true, true, false, false, false, false, false].map((off, i) => { const s = { ...sample(off ? pose(true) : near), sampleIndex: i, sourceTimeMs: i * 100 } as Sample; return { sample: s, frame: liveGuideFrame(s, 300, 400) }; });
    const held = heldGuides(seq, 300, 400), r = recorder();
    const drawn = seq.map(({ sample, frame }, i) => drawGuides(r.ctx, sample, frame, 300, 400, { held: held.get(i) }).words.some(w => w.text.includes('上身多前傾')));
    expect([...held.values()].map(h => h.keys!.size > 0)).toEqual([false, false, true, true, true, true, false, false]);
    expect(drawn).toEqual([false, false, true, true, true, true, false, false]);
  });
  it('the number is the median of the last 0.3 s, so one noisy sample does not change it', () => {
    const noisy = pose(true); for (const i of [11, 12]) noisy[i] = v(0.7, 0.6);
    const seq = [0, 0, 0, 0, 1, 0].map((bad, i) => { const s = { ...sample(bad ? noisy : pose(true)), sampleIndex: i, sourceTimeMs: i * 100 } as Sample; return { sample: s, frame: liveGuideFrame(s, 300, 400) }; });
    const held = heldGuides(seq, 300, 400), r = recorder();
    const said = seq.map(({ sample, frame }, i) => drawGuides(r.ctx, sample, frame, 300, 400, { held: held.get(i) }).words.find(w => w.text.includes('多前傾'))?.text);
    expect(said[3]).toBeDefined(); expect(said[4]).toBe(said[3]); expect(said[5]).toBe(said[3]);
  });
  it('an ankle point that jumps at the bottom of the squat: no shank remark there', () => {
    const jumped = pose(true); for (const i of [27, 28]) jumped[i] = v(0.75, 0.9);
    const seq = [0, 0, 0, 0, 0, 1, 1, 1, 1].map((bad, i) => { const s = { ...sample(bad ? jumped : pose(false)), left: { valid: true, rawAngleDeg: bad ? 80 : 178 }, right: { valid: true, rawAngleDeg: bad ? 80 : 178 }, sampleIndex: i, sourceTimeMs: i * 100 } as unknown as Sample; return { sample: s, frame: liveGuideFrame(s, 300, 400) }; });
    const held = heldGuides(seq, 300, 400), r = recorder();
    expect(seq.map((_, i) => held.get(i)!.shankOk)).toEqual([true, true, true, true, true, false, false, false, false]);
    for (const [i, { sample, frame }] of seq.entries()) expect(drawGuides(r.ctx, sample, frame, 300, 400, { held: held.get(i) }).words).toEqual([]);
  });
  it('someone off centre is only named while squatting (checked against force plates in squats)', () => {
    const p: Landmark[] = Array.from({ length: 33 }, () => v(0.6, 0.3));
    for (const [l, r, y, half] of [[7, 8, 0.15, 0.03], [11, 12, 0.3, 0.12], [13, 14, 0.42, 0.13], [15, 16, 0.5, 0.13], [23, 24, 0.55, 0.06], [25, 26, 0.7, 0.07], [27, 28, 0.88, 0.1], [29, 30, 0.9, 0.1], [31, 32, 0.93, 0.1]] as const) { const x = y > 0.6 ? 0.5 : 0.58; p[l] = v(x + half, y); p[r] = v(x - half, y); }
    const words = (kneeDeg: number) => { const s = { ...sample(p), left: { valid: true, rawAngleDeg: kneeDeg }, right: { valid: true, rawAngleDeg: kneeDeg } } as unknown as Sample; return drawGuides(recorder().ctx, s, { view: 'frontal', lateral: null, tracked: true, approximate: false }, 300, 400).words.map(w => w.text); };
    expect(words(120)).toContain('重心偏左腳'); expect(words(178)).not.toContain('重心偏左腳');
  });
  it('side view never calls anyone off balance, whatever the foot points say', () => {
    const p = pose(true); for (const i of [29, 30, 31, 32]) p[i] = v(p[i]!.x + 0.3, p[i]!.y);
    expect(draw(p).texts.some(x => x.t.includes('重心'))).toBe(false);
  });
});
