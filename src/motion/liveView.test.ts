import { describe, expect, it } from 'vitest';
import { createLiveView, viewFromNumbers } from './liveView';

describe('live camera view', () => {
  it('a camera right on the side limit keeps one label through standing and squatting', () => {
    const view = createLiveView(), seen = new Set<string | null>();
    // Shoulder turn as measured on a side clip placed on the limit (65°): noise of ±2° around it.
    const yaw = [69, 66, 65.5, 64.6, 66, 64.8, 65.2, 64.5, 66, 64.9, 64.7, 65.4];
    for (let i = 0; i < 120; i++) { const v = view.update(i * 100, { ratio: 0.21 + (i % 3) * 0.01, yaw: yaw[i % yaw.length]! }); if (v) seen.add(v); }
    expect([...seen]).toEqual(['side']);
    expect(view.bent()).toBe('side');
    // Rising again looks more diagonal for a moment.
    for (let i = 0; i < 8; i++) expect(view.update(15000 + i * 100, { ratio: 0.24, yaw: 62 })).toBe('side');
  });
  it('a stalled picture does not give the limit a second chance', () => {
    const view = createLiveView();
    for (let t = 0; t <= 2000; t += 100) view.update(t, { ratio: 0.22, yaw: 66 });
    view.pause(); expect(view.bent()).toBeNull();
    for (let t = 5000; t <= 6000; t += 100) view.update(t, { ratio: 0.23, yaw: 63 });
    expect(view.bent()).toBe('side');
    view.pause();
    for (let t = 9000; t <= 9700; t += 100) view.update(t, { ratio: 0.45, yaw: 45 });
    expect(view.bent()).toBe('side');
    view.reset();
    for (let t = 17000; t <= 18000; t += 100) view.update(t, { ratio: 0.23, yaw: 63 });
    expect(view.bent()).toBe('oblique');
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
  it('nothing is shown before 0.6 s or after the person has left for 0.6 s', () => {
    const view = createLiveView();
    expect(view.update(0, { ratio: 0.1, yaw: 80 })).toBeNull(); expect(view.update(500, { ratio: 0.1, yaw: 80 })).toBeNull();
    expect(view.update(600, { ratio: 0.1, yaw: 80 })).toBe('side');
    expect(view.update(700, null)).toBe('side'); expect(view.update(1300, null)).toBeNull();
  });
  it('first judgement uses the same limits as an uploaded clip', () => {
    expect(viewFromNumbers(0.29, 61)).toBe('oblique'); expect(viewFromNumbers(0.29, 66)).toBe('side'); expect(viewFromNumbers(0.19, 50)).toBe('side');
    expect(viewFromNumbers(0.6, 10)).toBe('frontal'); expect(viewFromNumbers(0.6, 25)).toBe('oblique');
  });
});
