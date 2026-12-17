import { afterEach, describe, expect, it, vi } from 'vitest';
import { pickRecorderMime, startCanvasRecorder, startRecorder, videoExtension } from './recorder';
describe('segment video recorder', () => {
  it('prefers MP4 where supported (Safari, iPad) and falls back to WebM (Chrome)', () => {
    expect(pickRecorderMime(t => t.startsWith('video/mp4'))).toBe('video/mp4;codecs=avc1');
    expect(pickRecorderMime(t => t === 'video/webm;codecs=vp8')).toBe('video/webm;codecs=vp8');
    expect(pickRecorderMime(() => false)).toBe('');
    expect(pickRecorderMime(() => { throw new Error('x'); })).toBe('');
  });
  it('names the file by container', () => {
    expect(videoExtension('video/mp4;codecs=avc1')).toBe('mp4');
    expect(videoExtension('video/webm;codecs=vp9')).toBe('webm');
  });
});

describe('recording track ownership', () => {
  afterEach(() => vi.unstubAllGlobals());
  function fixture() {
    const stop = vi.fn();
    const stream = { getTracks: () => [{ stop }] } as unknown as MediaStream;
    const canvas = { captureStream: () => stream } as unknown as HTMLCanvasElement;
    return { stop, stream, canvas };
  }
  class Encoder {
    static isTypeSupported() { return true; }
    ondataavailable?: (e: { data: Blob }) => void;
    onstop?: () => void;
    start() {}
    stop() {
      queueMicrotask(() => {
        this.ondataavailable?.({ data:new Blob(['last chunk']) });
        this.onstop?.();
      });
    }
  }
  it('releases the overlay track immediately, keeps the final bytes and leaves the camera to its owner', async () => {
    vi.stubGlobal('MediaRecorder', Encoder);
    const overlay = fixture(), camera = fixture();
    const raw = startRecorder(camera.stream), copy = startCanvasRecorder(overlay.canvas);
    const pending = copy?.stop();
    expect(overlay.stop).toHaveBeenCalledTimes(1);
    expect(await (await pending)?.text()).toBe('last chunk');
    expect(await (await raw?.stop())?.text()).toBe('last chunk');
    expect(camera.stop).not.toHaveBeenCalled();
  });
  it('releases the extra track if the second encoder cannot start', () => {
    vi.stubGlobal('MediaRecorder', class extends Encoder { start() { throw new Error('no encoder'); } });
    const overlay = fixture();
    expect(startCanvasRecorder(overlay.canvas)).toBeNull();
    expect(overlay.stop).toHaveBeenCalledTimes(1);
  });
  it('treats a rejected canvas capture as optional', () => {
    const canvas = { captureStream() { throw new DOMException('disabled', 'NotSupportedError'); } };
    expect(startCanvasRecorder(canvas as unknown as HTMLCanvasElement)).toBeNull();
  });
});
