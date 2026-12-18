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
const pill = (o: Partial<Parameters<typeof uploadPill>[0]> = {}) => uploadPill({ view: 'frontal', frame, notice: null, checks: true, flexion: 'model', ...o });

it('green only when the checks ran on this frame and found nothing', () => {
  expect(pill()).toEqual({ tone: 'ok', text: '✓ 姿勢沒有超出範圍', detail: '正面拍攝' });
  expect(pill({ frame: { ...frame, baseline: { ...frame.baseline, state: 'searching' } as FrontalFrame['baseline'] } })!.tone).toBe('wait');
  expect(pill({ frame: { ...frame, tracked: false } })!.tone).toBe('wait');
  expect(pill({ frame: { ...frame, manual: true, approximate: true } })).toEqual({ tone: 'warn', text: '⚠ 正面拍攝・檢查方式不符', detail: '請把「檢查方式」改成自動判斷' });
  expect(pill({ notice: { cause: 'feet-cut', blocking: false, locked: false, text: '' } })).toMatchObject({ tone: 'warn', text: '⚠ 腳沒有完整入鏡' });
  expect(pill({ notice: { cause: 'no-person', blocking: true, locked: false, text: '' } })!.tone).toBe('wait');
  const gap = { valid: false as const, value: null, invalidReasons: ['missing-landmark'] as ['missing-landmark'] };
  expect(pill({ frame: { ...frame, metrics: { ...frame.metrics, kneeToe: { left: ok, right: gap } } } })).toMatchObject({ tone: 'wait', detail: '有部位看不清楚，暫不判斷' });
  expect(pill({ frame: { ...frame, metrics: { ...frame.metrics, pelvisTilt: gap } } })!.tone).toBe('wait');
  const side: FrontalFrame = { ...frame, view: 'side', sideBaseline: frame.baseline, lateral: { side: 'left', kneeForward: ok, trunkLean: ok, tibiaLean: ok, hipDepth: ok } };
  expect(pill({ view: 'side', frame: side })).toEqual({ tone: 'ok', text: '✓ 姿勢沒有超出範圍', detail: '側面拍攝' });
  expect(pill({ view: 'side', frame: { ...side, lateral: { ...side.lateral!, kneeForward: { valid: false, value: null, invalidReasons: ['missing-landmark'] } } } })!.tone).toBe('wait');
  expect(pill({ view: 'side', frame: { ...side, lateral: { ...side.lateral!, hipDepth: { ...ok, value: .2 } } } })!.detail).toBe('側面拍攝・蹲得夠深');
  expect(pill({ view: 'side', frame: { ...side, sideBaseline: { state: 'searching' } as FrontalFrame['sideBaseline'] } })).toMatchObject({ tone: 'ok', detail: '側面拍攝・肩膀位置還沒判斷' });
  expect(pill({ view: 'side', frame: { ...side, sideFootAway: true } })!.detail).toContain('腳移動了');
  expect(pill({ checks: false })).toEqual({ tone: 'wait', text: '正面拍攝' });
});
it('names the first problem in plain words, then everything else that was found', () => {
  expect(pill({ frame: { ...frame, cues: [{ ...cue('上身往右傾（頭偏離中線）'), id: 'trunk' }] } })).toEqual({ tone: 'bad', text: '⚠ 上身往右傾', detail: '正面拍攝・頭偏離中線' });
  expect(pill({ frame: { ...frame, cues: [{ ...cue('髖關節連線往右傾（兩側髖關節不等高）'), id: 'pelvis' }] } })!.text).toBe('⚠ 兩邊髖部不一樣高');
  expect(pill({ frame: { ...frame, cues: [cue('膝蓋超過腳尖太多'), cue('上身前傾太多')] } })).toEqual({ tone: 'bad', text: '⚠ 膝蓋超過腳尖太多', detail: '正面拍攝・還有：上身前傾太多' });
  expect(pill({ frame: { ...frame, manual: true, cues: [cue('上身前傾太多')] }, notice: { cause: 'feet-cut', blocking: false, locked: false, text: '' } })!.detail).toBe('正面拍攝（手動）・腳沒有完整入鏡');
  expect(livePill('side', [cue('上身前傾太多')])).toEqual({ tone: 'bad', text: '⚠ 上身前傾太多', detail: '側面拍攝' });
  expect(livePill('oblique', [cue('上身前傾太多')])!.tone).toBe('wait');
  // Never green, and the fix comes first, while the person is not found or is cut off.
  expect(livePill('side', [], { cause: 'no-person', blocking: true })).toMatchObject({ tone: 'wait', text: '看不到人' });
  expect(livePill(null, [], { cause: 'no-person', blocking: true })!.tone).toBe('wait');
  expect(livePill(null)).toBeNull();
  for (const view of ['side', 'oblique'] as const) expect(livePill(view, [], { cause: 'feet-cut', blocking: false })).toEqual({ tone: 'warn', text: '⚠ 腳沒有完整入鏡', detail: '請往後退，讓腳跟入鏡' });
  expect(livePill('side', [cue('上身前傾太多')], { cause: 'feet-cut', blocking: false })).toEqual({ tone: 'bad', text: '⚠ 上身前傾太多', detail: '側面拍攝・腳沒有完整入鏡' });
  expect(pill({ frame: undefined })!.text).toBe('這一格沒有分析結果');
  expect(pill({ frame: { ...frame, cues: [{ ...cue('髖關節連線往右傾（兩側髖關節不等高）'), id: 'pelvis' }] } })!.detail).toBe('正面拍攝・右邊比較低');
  expect(pill({ frame: { ...frame, cues: [cue('頭偏離中線（往左）'), { ...cue('髖關節連線往左傾（兩側髖關節不等高）'), id: 'pelvis' }] } })!.detail).toContain('還有：兩邊髖部不一樣高，左邊比較低');
});
it('an uploaded oblique or unclear clip is neutral: where the angles come from, no posture result', () => {
  for (const view of ['oblique', null] as const) for (const cues of [[], [cue('上身前傾太多')]]) for (const [flexion, says] of [['model', '由模型估計'], ['3d', '3D 估計'], ['2d', '僅供參考']] as const) {
    const p = pill({ view, flexion, frame: { ...frame, cues } })!;
    expect(p).toMatchObject({ tone: 'wait', text: view ? '斜角拍攝' : '看不出拍攝方向' });
    expect(p.detail).toContain(says);
    expect(p.detail).not.toContain('上身前傾');
  }
  // Live: names the angle only. No angle is called right or wrong, and nobody is told to turn.
  expect(livePill('side')).toEqual({ tone: 'wait', text: '側面拍攝' });
  expect(livePill('frontal')).toEqual({ tone: 'wait', text: '正面拍攝' });
  // The second line is the same on both pages.
  for (const flexion of ['model', '3d'] as const) expect(livePill('oblique', [], null, flexion)).toEqual(pill({ view: 'oblique', flexion }));
  expect(livePill('oblique')!.detail).toBeUndefined();
  expect(renderToStaticMarkup(<StatusPill pill={livePill('oblique')} />)).toContain('status-pill wait');
  expect(renderToStaticMarkup(<StatusPill pill={null} />)).toBe('');
});
it('live: says when a side squat is deep enough, next to a prompt too, and never from another angle', () => {
  expect(livePill('side', [], null, '2d', true)).toEqual({ tone: 'wait', text: '側面拍攝', detail: '蹲得夠深' });
  expect(livePill('side', [cue('上身前傾太多')], null, '2d', true)!.detail).toBe('側面拍攝・蹲得夠深');
  expect(livePill('frontal', [], null, 'model', true)!.detail).toBeUndefined();
});
it('live: shows and switches a view only after it holds 600 ms', () => {
  const hold = createViewHold(), at = (...steps: [number, Parameters<typeof hold.update>[1]][]) => steps.map(([t, v]) => hold.update(t, v));
  expect(at([0, 'oblique'], [300, 'side'], [800, 'side'], [900, 'side'])).toEqual([null, null, null, 'side']);
  expect(at([1000, 'oblique'], [1100, 'side'], [1200, 'oblique'], [1700, 'oblique'], [1800, 'oblique'])).toEqual(['side', 'side', 'side', 'side', 'oblique']);
  expect(at([1900, null], [2500, null])).toEqual(['oblique', null]);
  at([2600, 'side'], [3200, 'side']); hold.reset();
  expect(hold.update(3300, 'side')).toBeNull();
});
