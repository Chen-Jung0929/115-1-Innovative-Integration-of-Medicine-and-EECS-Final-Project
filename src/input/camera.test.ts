import { describe, expect, it, vi } from 'vitest';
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
      }) as unknown as HTMLVideoElement;
      const controller = new AbortController();
      const opening = openCamera(video, 'user', controller.signal);
      await vi.advanceTimersByTimeAsync(1);
      expect(video.srcObject).toBe(stream);
      expect(vi.getTimerCount()).toBe(1);
      controller.abort();
      await expect(opening).rejects.toMatchObject({ name: 'AbortError' });
      expect(vi.getTimerCount()).toBe(0);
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
