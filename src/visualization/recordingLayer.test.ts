import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parsePelvisStudent } from '../biomechanics/pelvisStudent';
import type { Landmark } from '../domain/analysis';
import { accepted, makeSample } from '../test/fixtures';
import { drawPelvis } from './PelvisOverlay';
import { createLiveOverlayFrames, createRecordingLayer, type RecordingStyle } from './recordingLayer';

const student = parsePelvisStudent(JSON.parse(readFileSync(resolve(__dirname, '../../public/student/pelvis-student-v5-full.json'), 'utf8')));
const poses: { what: string; W: number; H: number; landmarks: Landmark[] }[] =
  JSON.parse(readFileSync(resolve(__dirname, '../test/fixtures/pelvisStudent.v5-full.synthetic.json'), 'utf8'));
const style: RecordingStyle = { side: 'both', referenceLines: true, student };

function recording(view = 'Cam1') {
  const { W, H, landmarks } = poses.find(p => p.what.includes(view + ' standing'))!;
  const sample = makeSample({ landmarks });
  const noop = () => {};
  const circles: { x: number; y: number; radius: number; width: number }[] = [];
  const context = {
    lineWidth: 1,
    arc(x: number, y: number, radius: number) { circles.push({ x, y, radius, width: this.lineWidth }); },
    clearRect: vi.fn(), fillText: vi.fn(), measureText: (text: string) => ({ width: text.length * 16 }),
    save: noop, restore: noop, beginPath: noop, moveTo: vi.fn(), lineTo: vi.fn(), setLineDash: noop,
    stroke: noop, fill: noop, strokeText: noop,
  };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) });
  const annotate = createRecordingLayer(W, H)!;
  const next = createLiveOverlayFrames(W, H);
  const draw = (output: Parameters<typeof annotate>[0], item: typeof sample, style: RecordingStyle) => annotate(output, next(item), style);
  return { sample, output: { drawImage: vi.fn() }, draw, annotate, context, circles, W, H };
}

afterEach(() => vi.unstubAllGlobals());

describe('live annotated recording', () => {
  // ADR-140: side view draws ASIS, PSIS and C7; front and front-oblique (Cam2, Cam1) draw only both ASIS.
  it.each([
    ['Cam0', ['ASIS（估計）', 'C7（估計）', 'PSIS（估計）']],
    ['Cam1', ['ASIS（估計）', 'ASIS（估計）']],
    ['Cam2', ['ASIS（估計）', 'ASIS（估計）']],
  ] as const)('draws the Full labels for %s and reuses the layer between measurements', (view, labels) => {
    const { sample, output, draw, context } = recording(view);
    draw(output, sample, style);
    draw(output, sample, { ...style });
    expect(output.drawImage).toHaveBeenCalledTimes(2);
    expect(context.clearRect).toHaveBeenCalledTimes(1);
    expect(context.fillText.mock.calls.map(([text]) => text).sort()).toEqual([...labels]);
  });

  it('updates the same sample on model arrival or toggle, with no old points on missing data', () => {
    const { sample, output, draw, context, circles } = recording('Cam0');
    draw(output, sample, { ...style, student: undefined });
    expect(circles.length).toBeGreaterThan(0);
    expect(context.fillText).not.toHaveBeenCalled();
    draw(output, sample, style);
    expect(context.fillText).toHaveBeenCalledTimes(3);
    draw(output, sample, { ...style, referenceLines: false });
    expect(context.clearRect).toHaveBeenCalledTimes(3);
    expect(context.fillText).toHaveBeenCalledTimes(3);
    draw(output, sample, style);
    expect(context.fillText).toHaveBeenCalledTimes(6);
    draw(output, makeSample({ landmarks: sample.landmarks.map(({ world: _world, ...point }) => point) }), style);
    expect(context.clearRect).toHaveBeenCalledTimes(5);
    expect(context.fillText).toHaveBeenCalledTimes(6);
  });

  it('shares the held preview view and immediately follows a new segment in the same recording', () => {
    const { sample: front, annotate, output, context, W, H } = recording('Cam2');
    const side = makeSample({ landmarks: poses.find(p => p.what.includes('Cam0 standing'))!.landmarks });
    const first = createLiveOverlayFrames(W, H);
    const second = createLiveOverlayFrames(W, H);
    const labels = (frame: ReturnType<typeof first>) => {
      context.fillText.mockClear();
      annotate(output, frame, style);
      return context.fillText.mock.calls.map(([text]) => text).sort();
    };
    const two = ['ASIS（估計）', 'ASIS（估計）'], three = ['ASIS（估計）', 'C7（估計）', 'PSIS（估計）'];
    expect(labels(first(front))).toEqual(two);
    expect(labels(first({ ...side, sourceTimeMs: 100 }))).toEqual(two);
    // No recording draw for an intermediate preview. Both still honour the original 600 ms hold.
    expect(first({ ...side, sourceTimeMs: 600 }).pelvisView).toBe('frontal');
    expect(labels(first({ ...side, sourceTimeMs: 700 }))).toEqual(three);
    expect(labels(second({ ...front, sourceTimeMs: 0 }))).toEqual(two);
  });

  it('follows the camera angle named on the picture, whatever a single deep frame looks like', () => {
    const { sample: front, W, H } = recording('Cam2');
    const at = (ms: number) => ({ ...front, sourceTimeMs: ms }), next = createLiveOverlayFrames(W, H);
    expect(next(at(0), 'side').pelvisView).toBe('side');
    expect(next(at(5000), 'side').pelvisView).toBe('side');
    expect(next(at(5100), 'frontal').pelvisView).toBe('frontal');
    // Oblique from the front: the two-ASIS drawing, after the usual hold.
    const oblique = createLiveOverlayFrames(W, H);
    expect(oblique(at(0), 'side').pelvisView).toBe('side');
    expect(oblique(at(100), 'oblique').pelvisView).toBe('side');
    expect(oblique(at(800), 'oblique').pelvisView).toBe('frontal');
  });

  it('writes the chosen angles of the page, and redraws when the choice changes (ADR-185)', () => {
    const { sample, output, context, annotate } = recording('Cam0');
    const item = { ...sample, liveAngles: { view: 'side' as const, source: '2d' as const, knee: { left: 12, right: 14 }, hip: { left: 21, right: 23 }, trunkLean: 8, shankLean: { deg: 5, side: 'left' as const } } };
    const written = (angles: RecordingStyle['angles'], pelvis: string | null = null) => {
      context.fillText.mockClear();
      annotate(output, { sample: item, pelvisView: 'side', shown: 'side', pelvis }, { ...style, ...(angles && { angles }) });
      return context.fillText.mock.calls.map(([text]) => String(text)).filter(t => t.endsWith('°')).map(t => t.split(' ')[0]).sort();
    };
    expect(written(undefined)).toEqual([]);
    expect(written(new Set(['knee', 'hip', 'trunk']))).toEqual(['上身前傾', '膝', '髖'].sort());
    expect(written(new Set(['trunk']))).toEqual(['上身前傾']);
    expect(written(new Set(['pelvis']), '+3°')).toEqual(['骨盆變化']);
    expect(written(new Set(['pelvis']), 'N/A')).toEqual([]);
  });

  it('never composites a cached layer onto a rejected or manually invalidated observation', () => {
    const { sample, output, draw } = recording();
    draw(output, sample, style);
    draw(output, { ...sample, tracking: { ...accepted, accepted: false, state: 'LOST' } }, style);
    draw(output, { ...sample, tracking: { ...accepted, accepted: false, state: 'MANUAL_REVIEW_REQUIRED' } }, style);
    for (const label of ['wrong-target', 'mixed-landmarks', 'uncertain'] as const) {
      draw(output, { ...sample, review: { label, identityId: '', reviewerId: '' } }, style);
    }
    expect(output.drawImage).toHaveBeenCalledTimes(1);
    draw(output, { ...sample, sampleIndex: 2 }, style);
    expect(output.drawImage).toHaveBeenCalledTimes(2);
  });
});

describe('projected pelvis marker spacing', () => {
  it.each([false, true])('keeps both centres and a visible diagonal connector (mirror %s)', mirrored => {
    const { sample, context, circles } = recording();
    const ctx = document.createElement('canvas').getContext('2d')!;
    const asis = { x: 406, y: 408 }, psis = { x: 400, y: 400 }, c7 = { x: 410, y: 260 };
    drawPelvis(ctx, sample, { kind: 'side', asis, psis, c7, source: 'student' }, 1280, 720, mirrored);
    const x = (value: number) => mirrored ? 1280 - value : value;
    // The centres are 10 px apart. Even the outside of each dark outline
    // must stop before the midpoint. C7 keeps its independent radius.
    expect(circles).toHaveLength(6);
    for (const [index, circle] of circles.entries()) {
      const point = [asis, psis, c7][index % 3]!;
      expect([circle.x, circle.y]).toEqual([x(point.x), point.y]);
      if (point === c7) expect(circle.radius).toBeCloseTo(1280 / 170 * 3);
      else expect(circle.radius + circle.width / 2).toBeLessThan(5);
    }
    for (const pass of [0, 1]) {
      expect(context.moveTo.mock.calls[pass]).toEqual([x(401.5), 402]);
      expect(context.lineTo.mock.calls[pass]).toEqual([x(404.5), 406]);
    }
  });

  it('also fits the two frontal ASIS markers and keeps their outer labels', () => {
    const { sample, context, circles } = recording('Cam2');
    const ctx = document.createElement('canvas').getContext('2d')!;
    const asisLeft = { x: 648, y: 420 }, asisRight = { x: 632, y: 420 };
    drawPelvis(ctx, sample, { kind: 'frontal', asisLeft, asisRight, c7: null, source: 'student' }, 1280, 720);
    expect(circles.map(c => c.x)).toEqual([648, 632, 648, 632]);
    expect(circles.every(c => c.radius + c.width / 2 < 8)).toBe(true);
    const calls = context.fillText.mock.calls;
    expect(calls.map(([text]) => text)).toEqual(['ASIS（估計）', 'ASIS（估計）']);
    expect(calls[0]![1]).toBeLessThan(632);
    expect(calls[1]![1]).toBeGreaterThan(648);
  });

  it.each([0, .5])('retains both labels without inventing a direction for %s px separation', span => {
    const { sample, context, circles } = recording();
    const ctx = document.createElement('canvas').getContext('2d')!;
    const asis = { x: 400 + span, y: 400 }, psis = { x: 400, y: 400 };
    drawPelvis(ctx, sample, { kind: 'side', asis, psis, c7: null, source: 'student' }, 1280, 720);
    expect(circles.map(c => c.x)).toEqual([asis.x, psis.x, asis.x, psis.x]);
    expect(context.fillText.mock.calls.map(([text]) => text).sort()).toEqual(['ASIS（估計）', 'PSIS（估計）']);
    for (const [x, y] of context.moveTo.mock.calls) {
      expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
      expect(Math.hypot(x - psis.x, y - psis.y)).toBeGreaterThan(1); // Only label leaders.
    }
  });
});
