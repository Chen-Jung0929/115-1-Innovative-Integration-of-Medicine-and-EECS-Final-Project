import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createViewHold, livePill, StatusPill, uploadPill } from './StatusPill';
import { frontalTimeline, type FrontalFrame } from '../motion/frontalTimeline';
import { humanPose, makeSample } from '../test/fixtures';

const pose = humanPose();
for (const [i, x, y] of [[29, .42, .95], [30, .58, .95], [31, .4, .97], [32, .6, .97]] as const) pose[i] = { x, y, visibility: 1 };
const frame: FrontalFrame = { ...frontalTimeline([0, 1, 2, 3, 4, 5].map(i => makeSample({ sampleIndex: i, sourceTimeMs: i * 200, requestedTimeMs: i * 200, landmarks: pose })), 100, 100)[5]!, cues: [] };
const ok = { valid: true as const, value: 0, invalidReasons: [] as [] };
const cue = (text: string) => ({ id: text, page: 1, text, parts: [] }) as unknown as FrontalFrame['cues'][number];
const pill = (o: Partial<Parameters<typeof uploadPill>[0]> = {}) => uploadPill({ view: 'frontal', frame, notice: null, checks: true, ...o });

it('green only when the checks ran on this frame and found nothing', () => {
  expect(pill()).toEqual({ tone: 'ok', text: '✓ 正面拍攝・姿勢沒有超出範圍' });
  expect(pill({ frame: { ...frame, baseline: { ...frame.baseline, state: 'searching' } as FrontalFrame['baseline'] } })!.tone).toBe('wait');
  expect(pill({ frame: { ...frame, tracked: false } })!.tone).toBe('wait');
  expect(pill({ frame: { ...frame, manual: true, approximate: true } })!.tone).toBe('warn');
  expect(pill({ notice: { cause: 'feet-cut', blocking: false, locked: false, text: '' } })).toMatchObject({ tone: 'warn', text: '⚠ 腳沒有完整入鏡' });
  expect(pill({ notice: { cause: 'no-person', blocking: true, locked: false, text: '' } })!.tone).toBe('wait');
  const gap = { valid: false as const, value: null, invalidReasons: ['missing-landmark'] as ['missing-landmark'] };
  expect(pill({ frame: { ...frame, metrics: { ...frame.metrics, kneeToe: { left: ok, right: gap } } } })).toMatchObject({ tone: 'wait', detail: '有部位看不清楚，暫不判斷' });
  expect(pill({ frame: { ...frame, metrics: { ...frame.metrics, pelvisTilt: gap } } })!.tone).toBe('wait');
  const side: FrontalFrame = { ...frame, view: 'side', lateral: { side: 'left', kneeForward: ok, trunkLean: ok, tibiaLean: ok, hipDepth: ok } };
  expect(pill({ view: 'side', frame: side })).toEqual({ tone: 'ok', text: '✓ 側面拍攝・姿勢沒有超出範圍' });
  expect(pill({ view: 'side', frame: { ...side, lateral: { ...side.lateral!, kneeForward: { valid: false, value: null, invalidReasons: ['missing-landmark'] } } } })!.tone).toBe('wait');
  expect(pill({ checks: false })).toEqual({ tone: 'wait', text: '正面拍攝' });
});
it('names the first problem in plain words and counts the rest', () => {
  expect(pill({ frame: { ...frame, cues: [cue('上身往右傾（頭偏離中線）')] } })).toEqual({ tone: 'bad', text: '⚠ 上身往右傾', detail: '正面拍攝' });
  expect(pill({ frame: { ...frame, cues: [{ ...cue('髖關節連線往右傾（兩側髖關節不等高）'), id: 'pelvis' }] } })!.text).toBe('⚠ 兩邊髖部不一樣高');
  expect(pill({ frame: { ...frame, cues: [cue('膝蓋超過腳尖太多'), cue('上身前傾太多')] } })!.text).toBe('⚠ 膝蓋超過腳尖太多，等 2 項');
});
it('an oblique or unclear angle is orange and says what to do, whatever the checks found', () => {
  for (const view of ['oblique', null] as const) for (const cues of [[], [cue('上身前傾太多')]]) {
    const p = pill({ view, frame: { ...frame, cues } })!;
    expect(p).toMatchObject({ tone: 'warn', detail: '請轉成正側面或正面再拍' });
    expect(p.text).toContain('數字僅供參考');
  }
  expect(livePill('oblique').text).toBe('⚠ 斜角拍攝・數字僅供參考');
  expect(livePill('side')).toEqual({ tone: 'ok', text: '✓ 側面拍攝・角度可以' });
  expect(renderToStaticMarkup(<StatusPill pill={livePill('oblique')} />)).toContain('status-pill warn');
  expect(renderToStaticMarkup(<StatusPill pill={null} />)).toBe('');
});
it('live: shows and switches a view only after it holds 600 ms', () => {
  const hold = createViewHold(), at = (...steps: [number, Parameters<typeof hold.update>[1]][]) => steps.map(([t, v]) => hold.update(t, v));
  expect(at([0, 'oblique'], [300, 'side'], [800, 'side'], [900, 'side'])).toEqual([null, null, null, 'side']);
  expect(at([1000, 'oblique'], [1100, 'side'], [1200, 'oblique'], [1700, 'oblique'], [1800, 'oblique'])).toEqual(['side', 'side', 'side', 'side', 'oblique']);
  expect(at([1900, null], [2500, null])).toEqual(['oblique', null]);
  at([2600, 'side'], [3200, 'side']); hold.reset();
  expect(hold.update(3300, 'side')).toBeNull();
});
