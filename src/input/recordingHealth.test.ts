import { describe, expect, it } from 'vitest';
import { createStallMonitor, recordingFormat, stallAdvice } from './recordingHealth';

describe('live recording health', () => {
  it('counts gaps longer than the threshold between shown camera frames', () => {
    const m = createStallMonitor(400);
    let t = 0;
    for (let i = 0; i < 90; i++) m.frame(t += 33); // past the start-up grace
    m.frame(t += 1480); // the 1.5 s hold from the field report
    for (let i = 0; i < 30; i++) m.frame(t += 33);
    const h = m.summary();
    expect(h.stalls).toBe(1);
    expect(h.longestStallMs).toBe(1480);
    expect(h.shownFps).toBeGreaterThan(20);
    expect(stallAdvice(h, true)).toContain('預覽有 1 次停頓');
    expect(stallAdvice(h, true)).toContain('請先核對原片');
    expect(stallAdvice(h, true)).toContain('最長 1.5 秒');
    expect(stallAdvice(h, true)).toContain('同時錄含骨架影片');
    expect(stallAdvice(h, false)).not.toContain('骨架');
  });
  it('ignores the recorder start-up hold in the first two seconds', () => {
    const m = createStallMonitor();
    m.frame(0); m.frame(300); m.frame(1400);
    for (let t = 1433; t < 5000; t += 33) m.frame(t);
    expect(m.summary().stalls).toBe(0);
  });
  it('stays quiet for a smooth recording', () => {
    const m = createStallMonitor();
    for (let i = 0; i < 100; i++) m.frame(i * 33);
    expect(stallAdvice(m.summary(), true)).toBeNull();
  });
  it('names the container, size and camera rate', () => {
    expect(recordingFormat('video/mp4;codecs=avc1', 1280, 720, 30)).toBe('MP4 · 1280×720 · 鏡頭每秒 30 格');
    expect(recordingFormat('video/webm', 640, 480, null)).toBe('WebM · 640×480');
  });
});
