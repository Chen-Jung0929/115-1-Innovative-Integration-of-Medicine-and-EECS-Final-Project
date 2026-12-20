import { describe, expect, it } from 'vitest';
import { createLiveView, viewFromNumbers } from './liveView';
import { createStartTimer } from './livePosition';
import { READY_POLICY } from './live';

describe('live camera view', () => {
  it('a camera right on the side limit keeps one label through standing and squatting', () => {
    const view = createLiveView(), seen = new Set<string | null>();
    // Turn as measured on a side clip, moved onto the limit (70°): noise of ±2° around it.
    const yaw = [74, 71, 70.5, 69.6, 71, 69.8, 70.2, 69.5, 71, 69.9, 69.7, 70.4];
    for (let i = 0; i < 120; i++) { const v = view.update(i * 100, { ratio: 0.21 + (i % 3) * 0.01, yaw: yaw[i % yaw.length]! }); if (v) seen.add(v); }
    expect([...seen]).toEqual(['side']);
    expect(view.bent(0)).toBe('side');
    // Rising again looks more diagonal for a moment.
    for (let i = 0; i < 8; i++) expect(view.update(15000 + i * 100, { ratio: 0.24, yaw: 67 })).toBe('side');
  });
  it('a stalled picture does not give the limit a second chance', () => {
    const view = createLiveView();
    for (let t = 0; t <= 2000; t += 100) view.update(t, { ratio: 0.22, yaw: 71 });
    expect(view.bent(0)).toBe('side');
    view.pause(); expect(view.bent(0)).toBeNull();
    for (let t = 5000; t <= 6000; t += 100) view.update(t, { ratio: 0.23, yaw: 68 });
    expect(view.bent(0)).toBe('side');
    view.pause();
    for (let t = 9000; t <= 9700; t += 100) view.update(t, { ratio: 0.38, yaw: 65 });
    expect(view.bent(0)).toBe('side');
    view.reset();
    for (let t = 17000; t <= 18000; t += 100) view.update(t, { ratio: 0.23, yaw: 68 });
    expect(view.bent(0)).toBe('oblique');
  });
  it('turning the body changes the label', () => {
    const view = createLiveView();
    for (let t = 0; t <= 2000; t += 100) view.update(t, { ratio: 0.15, yaw: 80 });
    let v = view.update(2100, { ratio: 0.45, yaw: 45 }); expect(v).toBe('side');
    for (let t = 2200; t <= 3600; t += 100) v = view.update(t, { ratio: 0.45, yaw: 45 });
    expect(v).toBe('oblique');
    for (let t = 3700; t <= 6000; t += 100) v = view.update(t, { ratio: 0.75, yaw: 5 });
    expect(v).toBe('frontal');
  });
  const hold = (view: ReturnType<typeof createLiveView>, from: number, to: number, ratio: number, yaw: number) => {
    let v = null as ReturnType<typeof view.bent>;
    for (let t = from; t <= to; t += 100) v = view.update(t, { ratio, yaw: yaw + (t / 100 % 3) - 1 });
    return v;
  };
  it('the way someone walks in does not decide the label once they stand', () => {
    const left = createLiveView();
    expect(hold(left, 0, 3000, 0.4, 45)).toBe('oblique');
    for (let t = 3100; t <= 5000; t += 100) left.update(t, null);
    expect(hold(left, 5100, 8000, 0.22, 71.5)).toBe('side');
    const turned = createLiveView(); // Stays in the picture and turns to a side view close to the limit.
    expect(hold(turned, 0, 3000, 0.4, 45)).toBe('oblique');
    expect(hold(turned, 3100, 7000, 0.22, 71.5)).toBe('side');
    const front = createLiveView();
    expect(hold(front, 0, 3000, 0.5, 40)).toBe('oblique');
    expect(hold(front, 3100, 7000, 0.6, 16)).toBe('frontal');
  });
  it('measuring after a turn starts with the new direction on the label', () => {
    const views = { frontal: [0.75, 8], oblique: [0.45, 45], side: [0.15, 80], 'side near the limit': [0.22, 71.5] } as const;
    const turns = [['oblique', 'side'], ['oblique', 'frontal'], ['frontal', 'side'], ['side', 'frontal'], ['oblique', 'side near the limit']] as const;
    for (const [from, to] of turns) for (const turnMs of [300, 600, 1000]) {
      const view = createLiveView(), timer = createStartTimer(), a = views[from], b = views[to];
      let started: string | null = null;
      for (let t = 0; t <= 12000 && !started; t += 100) {
        const k = Math.min(1, Math.max(0, (t - 4000) / turnMs)), done = t - 4000 - turnMs;
        const label = view.update(t, { ratio: a[0] + (b[0] - a[0]) * k, yaw: a[1] + (b[1] - a[1]) * k });
        if (done < 0) continue;
        const r = timer.update(t, 'hold', 'hold', { ready: done >= READY_POLICY.holdMs, reason: 'ready', heldMs: done, feetClear: true } as never, view.changing() ? null : label);
        if (r.start) started = label;
      }
      expect(`${from} > ${to} in ${turnMs}: ${started}`).toBe(`${from} > ${to} in ${turnMs}: ${to.split(' ')[0]}`);
    }
  });
  it('while measuring, the body moving in each repetition does not change the label', () => {
    const run = (measuring: boolean) => {
      const view = createLiveView(), seen: (string | null)[] = [];
      hold(view, 0, 3000, 0.45, 40);
      // Raising the arms: for 1.8 s of every 4 s the shoulders look like facing the camera.
      for (let t = 3100; t <= 40000; t += 100) seen.push(view.update(t, t % 4000 < 2200 ? { ratio: 0.45, yaw: 40 } : { ratio: 0.62, yaw: 8 }, measuring));
      return seen.filter((v, i) => i > 0 && v !== seen[i - 1]).length;
    };
    expect(run(true)).toBe(0);
  });
  it('while measuring, someone who really turns gets the new label after some seconds', () => {
    const view = createLiveView(); hold(view, 0, 3000, 0.15, 80);
    let at: number | null = null;
    for (let t = 3100; t <= 12000; t += 100) if (view.update(t, { ratio: 0.75, yaw: 5 }, true) === 'frontal') at ??= t;
    expect(at).toBeGreaterThan(5500); expect(at).toBeLessThan(8000);
  });
  it('someone who turns and goes on squatting while measuring gets the new label', () => {
    for (const standMs of [500, 1000, 2000]) {
      const view = createLiveView(); hold(view, 0, 3000, 0.15, 80);
      let at: number | null = null;
      for (let t = 3100; t <= 60000 && at === null; t += 100) {
        const bent = (t - 3100) % (standMs + 1500) >= standMs;
        if ((bent ? view.bent(t) : view.update(t, { ratio: 0.75, yaw: 5 }, true)) === 'frontal') at = t;
      }
      expect(at).not.toBeNull(); expect(at).toBeLessThan(3100 + 22000);
    }
  });
  it('time spent bent does not count towards a change', () => {
    const view = createLiveView();
    hold(view, 0, 1100, 0.22, 72);
    for (let i = 0; i < 4; i++) { view.bent(1900 + i * 2000); expect(hold(view, 2000 + i * 2000, 2400 + i * 2000, 0.24, 67)).toBe('side'); }
  });
  it('after a stall a clearly different direction shows at once', () => {
    const view = createLiveView();
    expect(hold(view, 0, 3000, 0.15, 78)).toBe('side');
    view.pause();
    expect(hold(view, 6000, 6700, 0.75, 5)).toBe('frontal');
  });
  it('nothing is shown before 0.6 s or after the person has left for 0.6 s', () => {
    const view = createLiveView();
    expect(view.update(0, { ratio: 0.1, yaw: 80 })).toBeNull(); expect(view.update(500, { ratio: 0.1, yaw: 80 })).toBeNull();
    expect(view.update(600, { ratio: 0.1, yaw: 80 })).toBe('side');
    expect(view.update(700, null)).toBe('side'); expect(view.update(1300, null)).toBeNull();
  });
  it('first judgement uses the same limits as an uploaded clip', () => {
    expect(viewFromNumbers(0.29, 68)).toBe('oblique'); expect(viewFromNumbers(0.29, 71)).toBe('side'); expect(viewFromNumbers(0.09, 50)).toBe('side');
    // The side limit looks at the turn of the whole trunk, the frontal limit at the shoulders.
    expect(viewFromNumbers(0.28, 69, null, 1, 61)).toBe('oblique'); expect(viewFromNumbers(0.6, 10, null, 1, 25)).toBe('frontal');
    expect(viewFromNumbers(0.6, 10)).toBe('frontal'); expect(viewFromNumbers(0.6, 25)).toBe('oblique');
  });
});
