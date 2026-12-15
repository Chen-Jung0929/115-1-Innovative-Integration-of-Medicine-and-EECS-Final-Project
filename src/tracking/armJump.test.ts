import { describe, expect, it } from 'vitest';
import type { Landmark } from '../domain/analysis';
import { createArmJumpGuard } from './armJump';

// 1000×1000 picture. Body shifted by dy (whole-body motion). Trunk 0.3 high, shoulders 0.1 apart.
function pose(leftElbow: [number, number], o: { leftWrist?: [number, number]; dy?: number; right?: [[number, number], [number, number]] } = {}): Landmark[] {
  const dy = o.dy ?? 0, v = 0.99;
  const l: Landmark[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: v }));
  const at = (i: number, x: number, y: number) => { l[i] = { x, y: y + dy, visibility: v }; };
  at(11, 0.45, 0.3); at(12, 0.55, 0.3); at(23, 0.47, 0.6); at(24, 0.53, 0.6);
  const lw = o.leftWrist ?? [leftElbow[0], leftElbow[1] - 0.1];
  at(13, ...leftElbow); at(15, ...lw);
  const [re, rw] = o.right ?? [[0.6, 0.4], [0.6, 0.5]];
  at(14, ...re); at(16, ...rw);
  return l;
}
const up: [number, number] = [0.45, 0.12], chest: [number, number] = [0.5, 0.42];
// A jump big enough to be caught even when two reference steps have passed (2 × 0.6 scale).
const far: [number, number] = [0.55, 0.75];
const run = (frames: Landmark[][], step = 100) => { const g = createArmJumpGuard(1000, 1000); return frames.map((f, i) => g.observe(f, i * step, true).left); };

describe('arm jump guard (ADR-151)', () => {
  it('flags a one-sample elbow drop from the raised arm to the chest and trusts the arm when it comes back', () => {
    expect(run([pose(up), pose([0.45, 0.14]), pose(chest), pose([0.45, 0.13])])).toEqual([false, false, true, false]);
  });
  it('does not flag an arm that moves with the whole body (squat)', () => {
    expect(run([pose([0.4, 0.45]), pose([0.4, 0.45], { dy: 0.1 }), pose([0.4, 0.45], { dy: 0.2 }), pose([0.4, 0.45], { dy: 0.3 })])).toEqual([false, false, false, false]);
  });
  it('hides both samples of a two-sample jump and shows the correct sample after it', () => {
    expect(run([pose(up), pose(far), pose(far), pose(up)])).toEqual([false, true, true, false]);
  });
  it('accepts a new place only after three agreeing samples (all three hidden)', () => {
    expect(run([pose(far), pose(up), pose([0.45, 0.13]), pose([0.45, 0.14]), pose([0.45, 0.14])])).toEqual([false, true, true, true, false]);
  });
  it('flags a wrist jump even when the elbow stays, also with both elbows close together', () => {
    const close = { right: [[0.47, 0.13], [0.47, 0.03]] as [[number, number], [number, number]] };
    expect(run([pose(up, { leftWrist: [0.45, 0.02], ...close }), pose(up, { leftWrist: [0.5, 0.5], ...close })])).toEqual([false, true]);
  });
  it('does not flag a left/right arm label swap (same picture)', () => {
    const a = pose([0.3, 0.45], { leftWrist: [0.3, 0.6], right: [[0.7, 0.45], [0.7, 0.6]] });
    const b = pose([0.7, 0.45], { leftWrist: [0.7, 0.6], right: [[0.3, 0.45], [0.3, 0.6]] });
    const g = createArmJumpGuard(1000, 1000);
    g.observe(a, 0, true);
    expect(g.observe(b, 100, true)).toEqual({ left: false, right: false });
    expect(g.observe(b, 200, true)).toEqual({ left: false, right: false });
  });
  it('skips a sample without hips (keeps the history) but restarts after a non-accepted sample or a long gap', () => {
    const g = createArmJumpGuard(1000, 1000);
    g.observe(pose(up), 0, true);
    const noHip = pose(up); noHip[23] = { ...noHip[23]!, visibility: 0.1 };
    expect(g.observe(noHip, 100, true).left).toBe(false);
    expect(g.observe(pose(far), 200, true).left).toBe(true);
    const h = createArmJumpGuard(1000, 1000);
    h.observe(pose(up), 0, true); h.observe(pose(up), 100, false);
    expect(h.observe(pose(chest), 200, true).left).toBe(false);
    expect(h.observe(pose(up), 1000, true).left).toBe(false);
  });
  it('ignores a hidden elbow and keeps the history', () => {
    const g = createArmJumpGuard(1000, 1000);
    g.observe(pose(up), 0, true);
    const hidden = pose(chest); hidden[13] = { ...hidden[13]!, visibility: 0.1 };
    expect(g.observe(hidden, 100, true).left).toBe(false);
    // the trusted arm is now two steps old, so the allowance doubles: the chest is allowed, the hips are not
    const h2 = createArmJumpGuard(1000, 1000);
    h2.observe(pose(up), 0, true); h2.observe(hidden, 100, true);
    expect(h2.observe(pose([0.5, 0.65]), 200, true).left).toBe(true);
    expect(g.observe(pose(chest), 200, true).left).toBe(false);
  });
  // Straight arm 1.1 body scales long (scale = trunk 0.3), raised from hanging to overhead in 1 s, seen from the side.
  const raise = (t: number, jumpAt?: number) => {
    const th = Math.PI * Math.min(1, Math.max(0, t / 1000)), r = 0.33;
    const at = (f: number): [number, number] => [0.45 + f * r * Math.sin(th), 0.3 + f * r * Math.cos(th)];
    return t === jumpAt ? pose(far) : pose(at(0.5), { leftWrist: at(1) });
  };
  it('does not flag a normal one-second arm raise at 5, 7.5 or 10 samples per second', () => {
    for (const step of [200, 133, 100]) {
      const g = createArmJumpGuard(1000, 1000), flags: boolean[] = [];
      for (let t = -200; t <= 1200; t += step) flags.push(g.observe(raise(t), t, true).left);
      expect(flags.every(f => !f)).toBe(true);
    }
  });
  it('does not flag a realistic one-second raise (slow start, fast middle, slow end) at 5, 7.5 or 10 per second', () => {
    const smooth = (t: number) => { const u = Math.min(1, Math.max(0, t / 1000)); return 1000 * (u - Math.sin(2 * Math.PI * u) / (2 * Math.PI)); };
    for (const step of [200, 133, 100]) {
      const g = createArmJumpGuard(1000, 1000), flags: boolean[] = [];
      for (let t = -200; t <= 1600; t += step) flags.push(g.observe(raise(smooth(t)), t, true).left);
      expect(flags.every(f => !f)).toBe(true);
    }
  });
  it('at 10 per second, one jump during a raise hides only that sample', () => {
    const g = createArmJumpGuard(1000, 1000), flags: boolean[] = [];
    for (let t = 0; t <= 1000; t += 100) flags.push(g.observe(raise(t, 500), t, true).left);
    expect(flags).toEqual([false, false, false, false, false, true, false, false, false, false, false]);
  });
  it('keeps hiding a mid-size jump (1.2 scale) that stays for two samples (a third agreeing sample confirms it), at 5, 7.5 and 10 per second', () => {
    // wrist and elbow both moved 0.36 (1.2 scale) down from the raised arm
    const mid = pose([0.45, 0.48], { leftWrist: [0.45, 0.38] });
    for (const step of [100, 133, 200]) for (const k of [1, 2]) {
      const frames = [pose(up), pose(up), ...Array.from({ length: k }, () => mid), pose(up), pose(up)];
      const g = createArmJumpGuard(1000, 1000), flags = frames.map((f, i) => g.observe(f, i * step, true).left);
      const caught = step === 200 ? [] : Array.from({ length: k }, () => true);
      if (step !== 200) expect(flags).toEqual([false, false, ...caught, false, false]);
      else expect(flags).toEqual(frames.map(() => false)); // 5 per second allows 1.6 scale: documented miss
    }
  });
  it('at 5 per second, a jump during a raise hides a large jump (arm overhead to the hips) only for that sample, and the arm is shown again', () => {
    const g = createArmJumpGuard(1000, 1000), flags: boolean[] = [];
    for (let t = 0; t <= 1200; t += 200) flags.push(g.observe(raise(t, 1000), t, true).left);
    expect(flags).toEqual([false, false, false, false, false, true, false]);
  });
  it('trusts a new arm that keeps moving after three continuous samples', () => {
    const g = createArmJumpGuard(1000, 1000);
    g.observe(pose(far), 0, true);
    const flags = [100, 200, 300, 400].map(t => g.observe(raise(1000 - (400 - t) * 0.5), t, true).left);
    expect(flags).toEqual([true, true, true, false]);
  });
  it('treats a NaN elbow as hidden', () => {
    const g = createArmJumpGuard(1000, 1000);
    g.observe(pose(up), 0, true);
    const bad = pose(up); bad[13] = { ...bad[13]!, x: Number.NaN };
    expect(g.observe(bad, 100, true)).toEqual({ left: false, right: false });
    expect(g.observe(pose(far), 200, true).left).toBe(true);
  });
});
