import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cameraConstraints, cameraErrorMessage, cameraUnavailableReason, facingFromLabel, openCamera, pickCamera } from './camera';
describe('camera input adapter', () => {
  it('releases a late permission grant without interrupting a newer preview or requesting a second camera', async () => {
    const stop = vi.fn();
    const stale = { getTracks: () => [{ stop }] } as unknown as MediaStream;
    let grant!: (stream: MediaStream) => void;
    const getUserMedia = vi.fn(() => new Promise<MediaStream>(resolve => { grant = resolve; }));
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    try {
      const current = {} as MediaStream;
      const video = { srcObject: current, pause: vi.fn() } as unknown as HTMLVideoElement;
      const controller = new AbortController();
      const old = openCamera(video, 'user', controller.signal);
      controller.abort();
      grant(stale);
      await expect(old).rejects.toMatchObject({ name: 'AbortError' });
      expect(stop).toHaveBeenCalledTimes(1);
      expect(getUserMedia).toHaveBeenCalledTimes(1);
      expect(video.srcObject).toBe(current);
      expect(video.pause).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });
  it('releases the track and cancels the first-frame timer if preparation is stopped after permission', async () => {
    vi.useFakeTimers();
    const stop = vi.fn();
    const track = { stop, getSettings: () => ({ facingMode: 'user' }) };
    const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => stream } });
    try {
      const video = Object.assign(new EventTarget(), {
        srcObject: null, play: vi.fn(async () => {}), pause: vi.fn(), videoWidth: 0, videoHeight: 0,
        requestVideoFrameCallback: vi.fn(() => 1), cancelVideoFrameCallback: vi.fn(),
      }) as unknown as HTMLVideoElement;
      const controller = new AbortController();
      const opening = openCamera(video, 'user', controller.signal);
      await vi.advanceTimersByTimeAsync(1);
      expect(video.srcObject).toBe(stream);
      expect(vi.getTimerCount()).toBe(1);
      controller.abort();
      await expect(opening).rejects.toMatchObject({ name: 'AbortError' });
      expect(vi.getTimerCount()).toBe(0);
      expect(video.cancelVideoFrameCallback).toHaveBeenCalledWith(1);
      expect(video.srcObject).toBeNull();
      expect(stop).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); vi.useRealTimers(); }
  });
  it('requests video only, with ideal (not exact) facing so laptops without a rear camera still work', () => {
    const c = cameraConstraints('environment');
    expect(c.audio).toBe(false);
    expect((c.video as MediaTrackConstraints).facingMode).toEqual({ ideal: 'environment' });
  });
  it('explains insecure origins before anything else', () => {
    expect(cameraUnavailableReason({ isSecureContext: false, hasMediaDevices: true, hasFrameCallback: true })).toContain('https');
    expect(cameraUnavailableReason({ isSecureContext: true, hasMediaDevices: false, hasFrameCallback: true })).toContain('不支援鏡頭');
    expect(cameraUnavailableReason({ isSecureContext: true, hasMediaDevices: true, hasFrameCallback: true })).toBeNull();
  });
  it('maps browser permission and device errors to plain messages', () => {
    expect(cameraErrorMessage(new DOMException('x', 'NotAllowedError'))).toContain('權限');
    expect(cameraErrorMessage(new DOMException('x', 'NotFoundError'))).toContain('找不到');
    expect(cameraErrorMessage(new DOMException('x', 'NotReadableError'))).toContain('其他程式');
    expect(cameraErrorMessage(new Error('boom'))).toContain('boom');
  });
  it('uses an exact camera id when one is chosen (tablets that ignore facingMode)', () => {
    const v = cameraConstraints('environment', 'cam-2').video as MediaTrackConstraints;
    expect(v.deviceId).toEqual({ exact: 'cam-2' });
    expect(v.facingMode).toBeUndefined();
  });
  it('reads camera direction from common labels (iPad, Android, Chinese)', () => {
    expect(facingFromLabel('Back Camera')).toBe('environment');
    expect(facingFromLabel('camera2 0, facing back')).toBe('environment');
    expect(facingFromLabel('後置相機')).toBe('environment');
    expect(facingFromLabel('Front Camera')).toBe('user');
    expect(facingFromLabel('FaceTime HD Camera')).toBe('user');
    expect(facingFromLabel('USB Camera')).toBeNull();
  });
  it('picks a camera for any device with two or more cameras, without checking device type', () => {
    const ipad = [{ deviceId: 'f', label: 'Front Camera' }, { deviceId: 'b', label: 'Back Camera' }, { deviceId: 'u', label: 'Back Ultra Wide Camera' }];
    expect(pickCamera(ipad, 'environment', 'f')?.deviceId).toBe('b');
    expect(pickCamera(ipad, 'user', 'b')?.deviceId).toBe('f');
    const pro = [{ deviceId: 'uw', label: 'Back Ultra Wide Camera' }, { deviceId: 'tr', label: 'Back Triple Camera' }, { deviceId: 'b', label: 'Back Camera' }, { deviceId: 'f', label: 'Front Camera' }];
    expect(pickCamera(pro, 'environment', 'f')?.deviceId).toBe('b'); // not the ultra-wide listed first
    expect(pickCamera([{ deviceId: 'uw', label: 'Back Ultra Wide Camera' }, { deviceId: 'f', label: 'Front Camera' }], 'environment', 'f')?.deviceId).toBe('uw');
    const unlabeled = [{ deviceId: 'a', label: '' }, { deviceId: 'z', label: '' }];
    expect(pickCamera(unlabeled, 'environment', 'a')?.deviceId).toBe('z');
    expect(pickCamera([{ deviceId: 'a', label: '' }], 'environment', 'a')).toBeNull();
  });
});

describe('camera reopening', () => {
  function grant(facingMode = 'user') {
    const stop = vi.fn();
    const track = { stop, getSettings: () => ({ facingMode, deviceId: 'front' }) };
    return { stream: { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream, stop };
  }
  function setup(autoFrames = true) {
    let frameId = 0;
    const callbacks = new Map<number, VideoFrameRequestCallback>();
    const frame = (mediaTime: number) => {
      const callback = callbacks.get(frameId);
      callbacks.delete(frameId);
      callback?.(0, { mediaTime } as VideoFrameCallbackMetadata);
    };
    const video = Object.assign(new EventTarget(), {
      srcObject: null as MediaStream | null, readyState: 2, videoWidth: 640, videoHeight: 360,
      play: vi.fn(async () => {}), pause: vi.fn(),
      requestVideoFrameCallback: vi.fn((callback: VideoFrameRequestCallback) => {
        const id = ++frameId;
        callbacks.set(id, callback);
        if (autoFrames) void Promise.resolve().then(() => frame(id / 30));
        return id;
      }),
      cancelVideoFrameCallback: vi.fn((id: number) => { callbacks.delete(id); }),
    });
    const getUserMedia = vi.fn<() => Promise<MediaStream>>();
    const enumerateDevices = vi.fn<() => Promise<Partial<MediaDeviceInfo>[]>>();
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia, enumerateDevices } });
    const controller = new AbortController();
    const open = (retry?: () => void, facing: 'user' | 'environment' = 'user') =>
      openCamera(video as unknown as HTMLVideoElement, facing, controller.signal, retry);
    return { video, getUserMedia, enumerateDevices, controller, open, frame, callbacks };
  }

  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('recovers from a busy device once, without overlapping two previews', async () => {
    const { getUserMedia, open, video } = setup();
    const fresh = grant(), retry = vi.fn();
    getUserMedia.mockRejectedValueOnce(new DOMException('busy', 'NotReadableError')).mockResolvedValue(fresh.stream);
    const started = open(retry);
    await vi.advanceTimersByTimeAsync(249);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(started).resolves.toBe(fresh.stream);
    expect(video.play).toHaveBeenCalledTimes(1);
    expect(retry).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not acquire again after the user cancels the recovery pause', async () => {
    const { getUserMedia, controller, open } = setup();
    getUserMedia.mockRejectedValue(new DOMException('busy', 'AbortError'));
    const result = expect(open()).rejects.toMatchObject({ name:'AbortError' });
    await vi.advanceTimersByTimeAsync(10);
    controller.abort();
    await vi.advanceTimersByTimeAsync(300);
    await result;
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('returns a persistent device error after bounded backoff and leaves no pending timer', async () => {
    const { getUserMedia, open, video } = setup();
    getUserMedia.mockRejectedValue(new DOMException('busy', 'NotReadableError'));
    const retry = vi.fn();
    const failure = expect(open(retry)).rejects.toMatchObject({ name: 'NotReadableError' });
    await vi.advanceTimersByTimeAsync(1249);
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    await failure;
    expect(getUserMedia).toHaveBeenCalledTimes(3);
    expect(retry.mock.calls).toEqual([[1], [2]]);
    expect(video.srcObject).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not turn an initial device error followed by denial into another request', async () => {
    const { getUserMedia, open } = setup();
    getUserMedia.mockRejectedValueOnce(new DOMException('busy', 'NotReadableError'))
      .mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'));
    const failure = expect(open()).rejects.toMatchObject({ name:'NotAllowedError' });
    await vi.advanceTimersByTimeAsync(2000);
    await failure;
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('waits for a usable size after a 2 × 2 placeholder without reopening', async () => {
    const { getUserMedia, open, video, frame } = setup(false);
    const first = grant(), retry = vi.fn();
    getUserMedia.mockResolvedValue(first.stream);
    video.videoWidth = video.videoHeight = 2;
    const ready = vi.fn();
    const started = open(retry).then(ready);
    await vi.advanceTimersByTimeAsync(4500);
    frame(0); frame(0.1);
    await vi.advanceTimersByTimeAsync(1);
    expect(ready).not.toHaveBeenCalled();
    video.videoWidth = 640;
    video.videoHeight = 360;
    frame(0.2); frame(0.3);
    await started;
    expect(ready).toHaveBeenCalledWith(first.stream);
    expect(retry).not.toHaveBeenCalled();
    expect(first.stop).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not report playing as ready until this stream delivers advancing frame times', async () => {
    const { getUserMedia, open, video, frame, callbacks } = setup(false);
    const first = grant(), second = grant(), retry = vi.fn();
    getUserMedia.mockResolvedValueOnce(first.stream).mockResolvedValueOnce(second.stream);
    const started = open(retry);
    await vi.advanceTimersByTimeAsync(1);
    frame(8); frame(8); frame(7); frame(Number.NaN);
    await vi.advanceTimersByTimeAsync(4999);
    expect(first.stop).toHaveBeenCalledOnce();
    expect(video.cancelVideoFrameCallback).toHaveBeenCalledOnce();
    expect(callbacks.size).toBe(0);
    await vi.advanceTimersByTimeAsync(250);
    frame(0); frame(0.03);
    await expect(started).resolves.toBe(second.stream);
    expect(retry).toHaveBeenCalledOnce();
    expect(callbacks.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('bounds even a never-settling play() and ignores its late resolution after a retry', async () => {
    const { getUserMedia, open, video } = setup();
    const first = grant(), second = grant();
    let finish!: () => void;
    video.play.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    getUserMedia.mockResolvedValueOnce(first.stream).mockResolvedValueOnce(second.stream);
    const started = open();
    await vi.advanceTimersByTimeAsync(5000);
    expect(first.stop).toHaveBeenCalledTimes(1);
    expect(video.srcObject).toBeNull();
    await vi.advanceTimersByTimeAsync(250);
    await expect(started).resolves.toBe(second.stream);
    finish();
    await vi.advanceTimersByTimeAsync(1);
    expect(video.srcObject).toBe(second.stream);
    expect(second.stop).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops both unusable streams and reports an error instead of looping', async () => {
    const { getUserMedia, open, video, frame } = setup(false);
    const first = grant(), second = grant();
    getUserMedia.mockResolvedValueOnce(first.stream).mockResolvedValueOnce(second.stream);
    video.readyState = 0; // Old dimensions alone are not evidence of a new frame.
    const failure = expect(open()).rejects.toThrow('鏡頭沒有回傳畫面');
    await vi.advanceTimersByTimeAsync(1);
    frame(0); frame(0.1);
    await vi.advanceTimersByTimeAsync(12_000);
    await failure;
    expect([first.stop.mock.calls.length, second.stop.mock.calls.length]).toEqual([1, 1]);
    expect(video.srcObject).toBeNull();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('continues with an existing grant if enumerating optional cameras hangs', async () => {
    const { getUserMedia, enumerateDevices, open } = setup();
    const first = grant('');
    getUserMedia.mockResolvedValue(first.stream);
    enumerateDevices.mockReturnValue(new Promise(() => {}));
    const started = open();
    await vi.advanceTimersByTimeAsync(1200);
    await expect(started).resolves.toBe(first.stream);
    expect(first.stop).not.toHaveBeenCalled();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('releases a granted track when cancelled during enumeration, even if the list never arrives', async () => {
    const { getUserMedia, enumerateDevices, open, controller, video } = setup();
    const first = grant('');
    getUserMedia.mockResolvedValue(first.stream);
    enumerateDevices.mockReturnValue(new Promise(() => {}));
    const result = expect(open()).rejects.toMatchObject({ name:'AbortError' });
    await vi.advanceTimersByTimeAsync(1);
    expect(enumerateDevices).toHaveBeenCalledOnce();
    controller.abort();
    await result;
    expect(first.stop).toHaveBeenCalledOnce();
    expect(video.play).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not repeat a denied direction change or leave the first camera open', async () => {
    const { getUserMedia, enumerateDevices, open } = setup();
    const first = grant();
    enumerateDevices.mockResolvedValue(['Front', 'Back'].map(label => ({ label, kind:'videoinput', deviceId:label.toLowerCase() })));
    getUserMedia.mockResolvedValueOnce(first.stream).mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
    await expect(open(undefined, 'environment')).rejects.toMatchObject({ name:'NotAllowedError' });
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(first.stop).toHaveBeenCalledTimes(1);
  });

  it('does not request permission again on timeout and discards a late grant without detaching a newer camera', async () => {
    const { getUserMedia, open, video } = setup();
    const old = grant(), fresh = grant();
    let allow!: (s: MediaStream) => void;
    getUserMedia.mockReturnValueOnce(new Promise(resolve => { allow = resolve; })).mockResolvedValueOnce(fresh.stream);
    const failure = expect(open()).rejects.toThrow('授權或裝置回應逾時');
    await vi.advanceTimersByTimeAsync(30_000);
    await failure;
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    await expect(open()).resolves.toBe(fresh.stream);
    allow(old.stream);
    await vi.advanceTimersByTimeAsync(1);
    expect(old.stop).toHaveBeenCalledTimes(1);
    expect(fresh.stop).not.toHaveBeenCalled();
    expect(video.srcObject).toBe(fresh.stream);
    expect(video.pause).not.toHaveBeenCalled();
  });
});
