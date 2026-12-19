import { describe, expect, it } from 'vitest';
import type { Landmark } from '../domain/analysis';
import { drawBodyReferences } from '../visualization/BodyReferenceOverlay';
import { makeSample } from '../test/fixtures';
import { clipLines, createLiveLines, obliqueLines } from './liveLines';

const W = 1000, H = 1000;
const pose = (points: Record<number, [number, number]>, visibility = 1): Landmark[] => Array.from({ length: 33 }, (_, i) => ({ x: points[i]?.[0] ?? 0.5, y: points[i]?.[1] ?? 0.2, visibility }));
/** Front view, the person's left on the right of the picture; `down` lowers the trunk, `step` moves the feet. */
const front = (down = 0, step = 0) => pose({ 11: [.6, .3 + down], 12: [.4, .3 + down], 23: [.56, .55 + down], 24: [.44, .55 + down],
  25: [.56 + step, .72], 26: [.44 + step, .72], 27: [.56 + step, .88], 28: [.44 + step, .88], 29: [.56 + step, .9], 30: [.44 + step, .9], 31: [.58 + step, .92], 32: [.42 + step, .92] });
/** Side view facing right; both sides overlap. `drift` pulls the toe back, as the model does low in a squat. */
const side = (bend = 0, drift = 0) => { const p: Record<number, [number, number]> = {}; for (const o of [0, 1]) { p[11 + o] = [.5 + bend, .3 + bend]; p[23 + o] = [.5 - bend, .55 + bend]; p[25 + o] = [.5 + bend, .72]; p[27 + o] = [.5, .88]; p[29 + o] = [.47, .9]; p[31 + o] = [.56 - drift, .92]; } return pose(p); };
const run = (step: ReturnType<typeof createLiveLines>, from: number, to: number, p: Landmark[] | null, view: 'frontal' | 'side' | 'oblique') => { let r = null as ReturnType<typeof step>; for (let t = from; t <= to; t += 100) r = step(t, p, view); return r; };

describe('standing lines of the live picture', () => {
  it('front: the baseline locks after standing still, stays while squatting, and fades then goes when the feet move', () => {
    const step = createLiveLines(W, H);
    expect(run(step, 0, 300, front(), 'frontal')!.baseline).toBeNull();
    const locked = run(step, 400, 1200, front(), 'frontal')!;
    expect(locked.baseline!.x).toBeCloseTo(500); expect(locked.baseline!.old).toBe(false);
    expect(locked.toes.map(t => [Math.round(t.x), t.out])).toEqual([[580, 1], [420, -1]]);
    expect(run(step, 1300, 3000, front(.1), 'frontal')!.baseline!.x).toBeCloseTo(500);
    expect(run(step, 3100, 3300, front(0, .2), 'frontal')!.baseline!.old).toBe(true);
    expect(run(step, 3400, 3800, front(0, .2), 'frontal')!.baseline).toBeNull();
  });
  it('side: through the ankle; the toe line stays on the standing toe when the point slips', () => {
    const step = createLiveLines(W, H), a = run(step, 0, 1500, side(), 'side')!;
    expect(a.baseline!.x).toBeCloseTo(500); expect(a.toes).toHaveLength(1); expect(a.toes[0]!.out).toBe(1);
    expect(run(step, 1600, 2500, side(.1, .04), 'side')!.toes[0]!.x).toBeCloseTo(560);
    // The larger pose model keeps its raw toe, as on the upload page.
    const raw = createLiveLines(W, H, false); run(raw, 0, 1500, side(), 'side');
    expect(run(raw, 1600, 2500, side(.1, .04), 'side')!.toes[0]!.x).toBeCloseTo(520);
  });
  it('oblique: baseline and toe lines, but no standing values to judge against', () => {
    const turned = front().map((p, i) => i === 11 ? { ...p, x: .55 } : i === 12 ? { ...p, x: .45 } : i === 23 ? { ...p, x: .52 } : i === 24 ? { ...p, x: .48 } : p);
    const a = run(createLiveLines(W, H), 0, 1500, turned, 'oblique')!;
    expect(a.baseline!.x).toBeCloseTo(500); expect(a.toes).toHaveLength(2);
    expect(a).not.toHaveProperty('neutral'); expect(a).not.toHaveProperty('standing'); expect(a.side).toBeUndefined();
    const ink = new Proxy({}, { get: () => () => undefined, set: () => true }) as CanvasRenderingContext2D;
    expect(drawBodyReferences(ink, makeSample({ landmarks: turned }), W, H, 'oblique', a).map(w => w.text)).toEqual(['基準線', '腳尖線', '肩線', '髖關節連線', '身體中線', '大腿', '小腿']);
    const samples = Array.from({ length: 16 }, (_, i) => makeSample({ sampleIndex: i, sourceTimeMs: i * 100, landmarks: turned }));
    for (const i of [0, 15]) expect(obliqueLines(samples, W, H).get(i)!.baseline!.x).toBeCloseTo(500);
    // Half a second of standing is too short to lock; the whole clip still gives the line.
    expect(obliqueLines(samples.slice(0, 6), W, H).get(2)!.baseline!.x).toBeCloseTo(500);
    expect(obliqueLines(samples.slice(0, 3), W, H).get(2)!.baseline).toBeNull();
  });
  it('standing oblique first does not change what a front view is compared with', () => {
    const tilted = front().map((p, i) => i === 11 ? { ...p, x: .56, y: p.y + .02 } : i === 12 ? { ...p, x: .44 } : p);
    const step = createLiveLines(W, H); run(step, 0, 3000, tilted, 'oblique');
    const a = run(step, 3100, 7000, front(), 'frontal')!;
    expect(a.standing!.shoulderDeg).toBeCloseTo(0, 3); expect(a.neutral).toBeDefined();
    expect(run(step, 7100, 7300, front(.15), 'frontal')!.lowered).toBe(true);
  });
  it('no person: no lines; a hidden foot has no toe line', () => {
    const step = createLiveLines(W, H);
    expect(step(1600, null, 'frontal')).toBeNull();
    const hidden = front().map((p, i) => i === 31 ? { ...p, visibility: .6 } : p);
    expect(step(1700, hidden, 'frontal')!.toes.map(t => Math.round(t.x))).toEqual([420]);
  });
  it('front: keeps the standing slope of the shoulder and hip lines', () => {
    const tilted = front().map((p, i) => i === 11 ? { ...p, y: p.y + .02 } : p), step = createLiveLines(W, H);
    expect(step(0, tilted, 'frontal')!.standing).toBeUndefined();
    const a = run(step, 100, 1500, tilted, 'frontal')!.standing!, deg = Math.atan2(.02, .2) * 180 / Math.PI;
    expect(a.shoulderDeg).toBeCloseTo(deg, 1); expect(a.hipDeg).toBeCloseTo(0, 3);
    expect(run(step, 1600, 2500, front(.1), 'frontal')!.standing!.shoulderDeg).toBeCloseTo(deg, 1);
  });
  it('side: writes the same trunk lean as the card, and where shoulder and knee are', () => {
    const ink = new Proxy({}, { get: () => () => undefined, set: () => true }) as CanvasRenderingContext2D;
    const step = createLiveLines(W, H); run(step, 0, 1500, side(), 'side');
    const p = side(.1), lines = run(step, 1600, 2000, p, 'side')!, shank = Math.hypot(.1, .16);
    expect(lines.side!.shoulderAhead).toBeCloseTo(.1 / shank, 2); expect(lines.side!.kneePast).toBeCloseTo(.04 / shank, 2);
    const sample = { ...makeSample({ landmarks: p }), liveAngles: { view: 'side' as const, source: '2d' as const, knee: { left: 60, right: 60 }, hip: { left: 60, right: 60 }, trunkLean: 38.4, shankLean: null } };
    const words = (blue: boolean) => drawBodyReferences(ink, sample, W, H, 'side', lines, blue).map(w => w.text);
    expect(words(true)).toEqual(['基準線', '腳尖線', '垂直線', `肩在線前 ${Math.round(10 / shank)}%`, `膝超過腳尖 ${Math.round(4 / shank)}%`, '上身前傾 38°', '小腿']);
    expect(words(false)).toEqual(['上身前傾 38°', '小腿']);
    const j = { valid: true, state: 'TRACKED', reasons: [] }, lost = { ...sample, tracking: { ...sample.tracking, accepted: true, joints: { left: { ...j, valid: false, state: 'RECOVERING' }, right: { ...j, valid: false, state: 'RECOVERING' } } } } as unknown as typeof sample;
    expect(drawBodyReferences(ink, lost, W, H, 'side', lines).map(w => w.text)).toEqual(['基準線', '腳尖線', '垂直線', '上身前傾 38°', '小腿']);
    // Leaning more than 45° while squatting keeps every line; a body lying down has none.
    const reach = (dx: number) => ({ ...sample, landmarks: p.map((q, i) => i <= 16 ? { ...q, x: q.x + dx } : q) });
    expect(drawBodyReferences(ink, reach(.25), W, H, 'side', lines).map(w => w.text)).toEqual(expect.arrayContaining(['基準線', '小腿']));
    expect(drawBodyReferences(ink, { ...sample, landmarks: p.map(q => ({ ...q, x: q.y, y: q.x })) }, W, H, 'side', lines).map(w => w.text)).not.toContain('基準線');
    // The feet have just moved: nothing is compared with the old line.
    const moved = p.map(q => ({ ...q, x: q.x + .3 }));
    expect(step(2100, moved, 'side')!.side!.shoulderAhead).toBeNull();
  });
  it('turned while the label has not followed yet: no lines', () => {
    const step = createLiveLines(W, H); run(step, 0, 1500, front(), 'frontal');
    const turned = front().map((p, i) => i === 11 ? { ...p, x: .55 } : i === 12 ? { ...p, x: .45 } : p); // Shoulder/torso 0.4.
    expect(step(1600, turned, 'frontal')).toBeNull();
    expect(step(1700, front(), 'frontal')!.baseline!.x).toBeCloseTo(500);
    const other = createLiveLines(W, H); run(other, 0, 1500, side(), 'side');
    expect(other(1600, front(), 'side')).toBeNull();
  });
  it('an uploaded clip of any movement gets the live lines, and its trunk number from the side (ADR-180)', () => {
    const ink = new Proxy({}, { get: () => () => undefined, set: () => true }) as CanvasRenderingContext2D;
    const clip = (p: Landmark[]) => Array.from({ length: 16 }, (_, i) => makeSample({ sampleIndex: i, sourceTimeMs: i * 100, landmarks: p }));
    expect(clipLines(clip(front()), W, H, 'frontal').get(15)!.baseline!.x).toBeCloseTo(500);
    // High knees: from the front the lifted leg does not look bent, but it is not standing.
    const lifted = front(); lifted[25] = { ...lifted[25]!, y: .6 }; lifted[27] = { ...lifted[27]!, y: .74 }; lifted[29] = { ...lifted[29]!, y: .76 }; lifted[31] = { ...lifted[31]!, y: .78 };
    expect(clipLines(clip(lifted), W, H, 'frontal').get(15)!.baseline).toBeNull();
    const p = side(.1), lines = clipLines(clip(p), W, H, 'side').get(15)!;
    expect(drawBodyReferences(ink, makeSample({ landmarks: p }), W, H, 'side', lines, true, { trunk: 38 }).map(w => w.text)).toContain('上身前傾 38°');
    expect(drawBodyReferences(ink, makeSample({ landmarks: p }), W, H, 'side', lines, true, { trunk: null }).map(w => w.text)).toContain('上身');
  });
  it('draws what it names, and nothing extra without the lines', () => {
    const ink = new Proxy({}, { get: () => () => undefined, set: () => true }) as CanvasRenderingContext2D;
    const step = createLiveLines(W, H), p = front(), lines = run(step, 0, 1500, p, 'frontal'), sample = makeSample({ landmarks: p });
    const names = (l: typeof lines) => drawBodyReferences(ink, sample, W, H, 'frontal', l).map(w => w.text);
    expect(names(lines)).toEqual(['基準線', '腳尖線', '肩線', '髖關節連線', '身體中線']);
    expect(names(null)).toEqual(['肩線', '髖關節連線', '身體中線']);
    // An uploaded clip of any movement but a squat (ADR-180): the legs too.
    expect(drawBodyReferences(ink, sample, W, H, 'frontal', lines, true, { trunk: null }).map(w => w.text)).toEqual(['基準線', '腳尖線', '肩線', '髖關節連線', '身體中線', '大腿', '小腿']);
    expect(drawBodyReferences(ink, sample, W, H, 'frontal', lines, false).map(w => w.text)).toEqual(['肩線', '髖關節連線', '身體中線']);
    expect(names({ ...lines!, baseline: { ...lines!.baseline!, old: true } })).not.toContain('基準線');
  });
});
