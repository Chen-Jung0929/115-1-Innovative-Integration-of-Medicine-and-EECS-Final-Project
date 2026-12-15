import { describe, expect, it } from 'vitest';
import type { Landmark, Sample } from '../domain/analysis';
import { drawGuides, liveGuideFrame } from './GuideOverlay';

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

/** Records each text with the x-flip in force, every line with its on-screen x, and the save/restore depth. */
function recorder() {
  const texts: { t: string; flipped: boolean }[] = [], xs: number[] = [], stack: { f: number; o: number }[] = [];
  let m = { f: 1, o: 0 };
  const own: Record<string, unknown> = {
    save: () => stack.push(m), restore: () => { m = stack.pop()!; },
    translate: (x: number) => { m = { f: m.f, o: m.o + m.f * x }; }, scale: (x: number) => { m = { f: m.f * x, o: m.o }; },
    fillText: (t: string) => texts.push({ t, flipped: m.f < 0 }), moveTo: (x: number) => xs.push(m.o + m.f * x),
    measureText: (t: string) => ({ width: t.length * 5 }),
  };
  const ctx = new Proxy(own, { get: (o, k) => k in o ? o[k as string] : () => undefined, set: () => true }) as unknown as CanvasRenderingContext2D;
  return { ctx, texts, xs, depth: () => stack.length };
}
const draw = (landmarks: Landmark[], mirrored = false) => {
  const r = recorder(), s = sample(landmarks);
  drawGuides(r.ctx, s, liveGuideFrame(s, 300, 400), 300, 400, mirrored);
  return r;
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
  it('mirrored: lines are flipped, words are not, and the canvas state is restored', () => {
    const a = draw(pose(true)), b = draw(pose(true), true);
    expect(a.xs.length).toBeGreaterThan(0);
    expect(b.xs).toHaveLength(a.xs.length);
    b.xs.forEach((x, i) => expect(x).toBeCloseTo(300 - a.xs[i]!, 6));
    expect(b.texts.length).toBeGreaterThan(0); expect(b.texts.some(x => x.flipped)).toBe(false);
    expect([a.depth(), b.depth()]).toEqual([0, 0]);
  });
  it('feet held while the raw heel and toe swap (ADR-152): the words follow the drawn points, not the raw leans', () => {
    const raw = pose(true); [raw[29], raw[31]] = [raw[31]!, raw[29]!]; [raw[30], raw[32]] = [raw[32]!, raw[30]!];
    const r = recorder();
    drawGuides(r.ctx, sample(pose(true)), liveGuideFrame(sample(raw), 300, 400), 300, 400);
    const said = (t: { t: string }[]) => t.map(x => x.t).filter(x => x.includes('多前傾'));
    expect(said(r.texts)).toEqual(said(draw(pose(true)).texts));
    expect(said(r.texts)).toHaveLength(1);
  });
  it('a raised arm that jumped (ADR-151) gives no hand line and does not move the centre of mass', () => {
    const p = pose(true); for (const i of [13, 14, 15, 16]) p[i] = v(0.7, 0.2);
    const run = (armJump?: { left: boolean; right: boolean }) => { const r = recorder(), s = sample(p); if (armJump) s.tracking = { ...s.tracking, armJump } as typeof s.tracking; drawGuides(r.ctx, s, liveGuideFrame(s, 300, 400), 300, 400); return r.texts.map(x => x.t); };
    expect(run().some(t => t.includes('手'))).toBe(true);
    const off = run({ left: true, right: true });
    expect(off.some(t => t.includes('手'))).toBe(false); expect(off.some(t => t.includes('重心'))).toBe(false);
  });
  it('swapped heel and toe points: nothing is drawn, state still restored', () => {
    const p = pose(true); [p[29], p[31]] = [p[31]!, p[29]!]; [p[30], p[32]] = [p[32]!, p[30]!];
    const r = draw(p, true);
    expect(r.texts).toHaveLength(0); expect(r.xs).toHaveLength(0); expect(r.depth()).toBe(0);
  });
});
