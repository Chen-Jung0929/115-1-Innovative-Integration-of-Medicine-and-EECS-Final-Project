import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parsePelvisStudent } from '../biomechanics/pelvisStudent';
import type { Landmark } from '../domain/analysis';
import { accepted, makeSample } from '../test/fixtures';
import { createRecordingLayer, type RecordingStyle } from './recordingLayer';

const student = parsePelvisStudent(JSON.parse(readFileSync(resolve(__dirname, '../../public/student/pelvis-student-v5-full.json'), 'utf8')));
const poses: { what: string; W: number; H: number; landmarks: Landmark[] }[] =
  JSON.parse(readFileSync(resolve(__dirname, '../test/fixtures/pelvisStudent.v5-full.synthetic.json'), 'utf8'));
const style: RecordingStyle = { side: 'both', referenceLines: true, student };

function recording(view = 'Cam1') {
  const { W, H, landmarks } = poses.find(p => p.what.includes(view + ' standing'))!;
  const sample = makeSample({ landmarks });
  const noop = () => {};
  const context = {
    clearRect: vi.fn(), fillText: vi.fn(), arc: vi.fn(), measureText: (text: string) => ({ width: text.length * 16 }),
    save: noop, restore: noop, beginPath: noop, moveTo: noop, lineTo: noop, setLineDash: noop,
    stroke: noop, fill: noop, strokeText: noop,
  };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) });
  const draw = createRecordingLayer(W, H)!;
  return { sample, output: { drawImage: vi.fn() }, draw, context };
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
    const { sample, output, draw, context } = recording('Cam0');
    draw(output, sample, { ...style, student: undefined });
    expect(context.arc).toHaveBeenCalled();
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
