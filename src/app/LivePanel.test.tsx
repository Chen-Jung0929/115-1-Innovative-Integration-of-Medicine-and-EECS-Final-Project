import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createLiveKeep, keepWithinBudget, LivePanel, liveStatus, perfText, waitStatus, type CameraRecording } from './LivePanel';
import { createPerformanceRecorder } from '../motion/livePerformance';
import { availableForComparison } from '../compare/useVideoSources';
import { MAX_VIDEO_BYTES } from '../input/video';
import { MAX_DURATION_SECONDS } from '../domain/analysis';
import { makeSample } from '../test/fixtures';
describe('live camera panel', () => {
  it('starts with the camera off and states that frames stay on the device', () => {
    const html = renderToStaticMarkup(<LivePanel model={null} side="both" onSide={() => {}} disabled={false} />);
    expect(html).toContain('開啟鏡頭'); expect(html).toContain('不會上傳'); expect(html).toContain('N/A');
    expect(html).not.toContain('<button>停止</button>');
  });
  it('shows how to film from the side, the front and a diagonal', () => {
    const html = renderToStaticMarkup(<LivePanel model={null} side="both" onSide={() => {}} disabled={false} />);
    expect(html).toContain('怎麼拍最準'); expect(html).toContain('正側面'); expect(html).toContain('貼身長褲');
    expect(html).toContain('從正面拍'); expect(html).toContain('從正面或斜前方拍都可以');
  });
  it('explains states in plain words, including hands-free waiting', () => {
    const locked = makeSample({ tracking: { ...makeSample().tracking, state: 'MANUAL_REVIEW_REQUIRED', accepted: false } });
    expect(liveStatus(locked)).toContain('已結束');
    expect(waitStatus(null)).toContain('自動開始');
    expect(waitStatus({ ready: false, heldMs: 0, reason: 'not-full-body' })).toContain('全身');
    expect(waitStatus({ ready: false, heldMs: 0, reason: 'multiple-people' })).toContain('只留一個人');
    expect(waitStatus({ ready: false, heldMs: 700, reason: 'holding' })).toContain('站好不動');
    expect(liveStatus(undefined)).toContain('請站進畫面');
    expect(liveStatus(makeSample())).toBe('量測中');
  });
  it('shows measured performance, labels presentation-based latency as an estimate, and never invents numbers', () => {
    const r = createPerformanceRecorder({ userAgent: 't', delegate: 'CPU', width: 640, height: 360, warmUpMs: 0, sourceClockOffsetMs: 0 });
    expect(perfText(r.summary())).toContain('N/A');
    r.frame(0, 1); r.frame(1000, 31); r.sample(0, 25, 50, 'presentation-callback');
    const text = perfText(r.summary());
    expect(text).toContain('（估計）'); expect(text).toContain('掉幀 29'); expect(text).toContain('推論中位數 25 ms');
  });
  it('offers only finished originals within both comparison limits, never a skeleton substitute', () => {
    const blob = new Blob(['synthetic'], { type: 'video/webm' });
    const full: CameraRecording = { id: 'first', startedAt: 10, endedAt: 10 + MAX_DURATION_SECONDS * 1000,
      raw: blob, skeleton: blob, status: 'done' };
    expect(availableForComparison(full)).toBe(true);
    const oversized = new Blob(['test']);
    Object.defineProperty(oversized, 'size', { value: MAX_VIDEO_BYTES + 1 });
    const excluded: Partial<CameraRecording>[] = [
      { status: 'recording' }, { status: 'processing' }, { raw: null }, { raw: new Blob() },
      { endedAt: null }, { endedAt: full.endedAt! + 1 }, { raw: oversized },
    ];
    for (const patch of excluded) expect(availableForComparison({ ...full, ...patch })).toBe(false);
    const keep = createLiveKeep();
    const view = () => renderToStaticMarkup(<LivePanel model={null} side="both" onSide={() => {}}
      disabled={false} keep={keep} onCompare={() => {}} />);
    keep.setRecordings([{ ...full, raw: null }]);
    expect(view()).toContain('沒有可用原片');
    expect(view()).not.toContain('>設為前測</button>');
    keep.setRecordings([full]);
    expect(view()).toContain('>設為前測</button>');
    expect(view()).toContain('>設為後測</button>');
  });
  it('offers a way to review an unmeasured take only when the original is ready', () => {
    const keep = createLiveKeep();
    const raw = new Blob(['synthetic'], { type: 'video/webm' });
    const take: CameraRecording = { id: 'take', startedAt: 0, endedAt: 4000, status: 'done', raw, skeleton: raw };
    const view = () => renderToStaticMarkup(<LivePanel model={null} side="both" onSide={() => {}}
      disabled={false} keep={keep} onFullAnalysis={() => {}} />);
    keep.setRecordings([{ ...take, status: 'processing' }]);
    expect(view()).not.toContain('沒有開始量測');
    keep.setRecordings([{ ...take, raw: null }]);
    expect(view()).not.toContain('沒有開始量測');
    keep.links = { first: { recordingId: 'previous', offsetMs: 1600 } };
    keep.setRecordings([take]);
    expect(view()).toContain('這次沒有開始量測，所以沒有標線。按「單片分析」檢查原片。');
    keep.links.second = { recordingId: take.id, offsetMs: 1550 };
    expect(view()).not.toContain('沒有開始量測');
  });
  it('releases the oldest finished recordings over the memory budget, never the newest or one still in progress', () => {
    const rec = (id: string, mb: number, status: CameraRecording['status'] = 'done'): CameraRecording =>
      ({ id, startedAt: 0, endedAt: 1, status, raw: new Blob([new Uint8Array(mb * 1024)]), skeleton: null });
    const kept = (list: CameraRecording[], budgetKb: number) => keepWithinBudget(list, budgetKb * 1024).map(r => r.id);
    expect(kept([rec('new', 300), rec('mid', 200), rec('old', 200)], 600)).toEqual(['new', 'mid']);
    expect(kept([rec('huge', 900), rec('old', 10)], 600)).toEqual(['huge']);
    expect(kept([rec('new', 500), rec('busy', 500, 'processing')], 600)).toEqual(['new', 'busy']);
  });
});
