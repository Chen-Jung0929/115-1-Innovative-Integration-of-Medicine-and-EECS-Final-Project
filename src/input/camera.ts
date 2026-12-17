import { waitForStartup } from './startup';

/** Live camera input adapter. Only obtains frames; pose, angles and QC stay in shared core modules. */
export type Facing = 'user' | 'environment';

const GRANT_MS = 30_000;
const DEVICE_LIST_MS = 1_200;
const PREVIEW_MS = 5_000;
const REOPEN_PAUSES_MS = [250, 1000] as const;

export function cameraConstraints(facing: Facing, deviceId?: string): MediaStreamConstraints {
  // Ideal values only: the browser may pick a lower resolution/frame rate that the device supports.
  const size = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };
  // A chosen deviceId is exact: some tablets ignore an ideal facingMode and always return the front camera.
  return { audio: false, video: deviceId ? { deviceId: { exact: deviceId }, ...size } : { facingMode: { ideal: facing }, ...size } };
}

export type CameraInfo = { deviceId: string; label: string };

/** Guesses a camera's direction from its label (labels are only filled after camera permission). */
export function facingFromLabel(label: string): Facing | null {
  if (/back|rear|environment|world|後/i.test(label)) return 'environment';
  if (/front|user|facetime|selfie|前/i.test(label)) return 'user';
  return null;
}

/**
 * Picks the camera to use for a direction when the browser ignored facingMode. Prefers a label match, otherwise
 * any camera other than the one currently open. Device type (phone, tablet, laptop) is never checked: any device
 * with two or more cameras can switch.
 */
export function pickCamera(cameras: CameraInfo[], facing: Facing, currentId?: string): CameraInfo | null {
  const byLabel = cameras.filter(c => facingFromLabel(c.label) === facing);
  // iPhone / iPad Pro also list ultra-wide, telephoto and multi-lens cameras; the ultra-wide distorts 2D angles.
  const plain = byLabel.filter(c => !/ultra|tele|dual|triple|超廣角|望遠|雙鏡頭|三鏡頭/i.test(c.label));
  for (const group of [plain, byLabel]) {
    const pick = group.find(c => c.deviceId !== currentId) ?? group[0];
    if (pick) return pick;
  }
  return cameras.find(c => c.deviceId && c.deviceId !== currentId) ?? null;
}

export async function listCameras(): Promise<CameraInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter(d => d.kind === 'videoinput').map(d => ({ deviceId: d.deviceId, label: d.label }));
}

export function trackFacing(stream: MediaStream): Facing | null {
  const track = stream.getVideoTracks()[0];
  const setting = track?.getSettings?.().facingMode;
  if (setting === 'user' || setting === 'environment') return setting;
  return track ? facingFromLabel(track.label) : null;
}

function acquire(facing: Facing, signal: AbortSignal, deviceId?: string) {
  signal.throwIfAborted();
  return waitForStartup(navigator.mediaDevices.getUserMedia(cameraConstraints(facing, deviceId)), signal,
    GRANT_MS, new Error('等待鏡頭授權或裝置回應逾時，請確認瀏覽器權限後重新開啟。'),
    late => stopCamera(late, null));
}

/** Opens the requested direction; if the browser returned the other direction, retries with an explicit camera. */
async function requestStream(facing: Facing, signal: AbortSignal): Promise<MediaStream> {
  const first = await acquire(facing, signal);
  if (signal.aborted) return first; // openCamera releases a grant that arrived after cancellation.
  const got = trackFacing(first);
  if (got === facing) return first;
  // A device list is an optional hint. It must not block an already granted stream.
  const cameras = await waitForStartup(listCameras(), signal, DEVICE_LIST_MS, new Error('鏡頭清單逾時')).catch(() => []);
  if (signal.aborted) return first;
  if (cameras.length < 2) return first; // Only one camera (most laptops): use it whatever its direction.
  const currentId = first.getVideoTracks()[0]?.getSettings?.().deviceId;
  // Direction unknown and labels unknown: keep the browser's choice rather than guess.
  if (got === null && !cameras.some(c => facingFromLabel(c.label))) return first;
  const pick = pickCamera(cameras, facing, currentId);
  if (!pick || pick.deviceId === currentId) return first;
  first.getTracks().forEach(track => track.stop()); // Many tablets cannot open two cameras at once.
  try { return await acquire(facing, signal, pick.deviceId); }
  catch (error) {
    // Only fall back when the chosen device disappeared or no longer matches.
    if (!(error instanceof Error) || !['NotFoundError', 'OverconstrainedError'].includes(error.name)) throw error;
    return acquire(facing, signal);
  }
}

/** Returns a Traditional Chinese reason when this page cannot use a camera, otherwise null. */
export function cameraUnavailableReason(env: { isSecureContext: boolean; hasMediaDevices: boolean; hasFrameCallback: boolean }): string | null {
  if (!env.isSecureContext) return '瀏覽器只允許在 https 或本機 localhost 網址使用鏡頭。手機請改用 https 網址開啟。';
  if (!env.hasMediaDevices) return '此瀏覽器不支援鏡頭存取，請使用新版 Chrome、Edge 或 Safari。';
  if (!env.hasFrameCallback) return '此瀏覽器不支援精確的影格回呼，請使用新版 Chrome 或 Edge。';
  return null;
}

export function cameraErrorMessage(error: unknown): string {
  const name = error instanceof DOMException || error instanceof Error ? error.name : '';
  switch (name) {
    case 'NotAllowedError': case 'SecurityError': return '鏡頭權限被拒絕。請在瀏覽器網址列旁的權限設定允許使用鏡頭，再按一次開啟鏡頭。';
    case 'NotFoundError': case 'OverconstrainedError': return '找不到可用的鏡頭。請確認裝置有鏡頭，或改選另一個鏡頭方向。';
    case 'NotReadableError': return '鏡頭可能正被其他程式（例如視訊會議）使用，請關閉後再試。';
    case 'AbortError': return '瀏覽器中斷了鏡頭啟動，請重新開啟鏡頭。';
    default: return `無法開啟鏡頭：${error instanceof Error ? error.message : String(error)}`;
  }
}

/** Smallest frame side the tracker accepts (see checkedRoi). */
const MIN_FRAME_PX = 32;

class PreviewTimeout extends Error {}

// A playing preview can still have no frame callbacks, a frozen media clock
// or a 2 × 2 placeholder. Verify the same clock that live sampling uses
// before starting either recorder. Do not feed these probes into inference.
async function startPreview(video: HTMLVideoElement, stream: MediaStream, signal: AbortSignal) {
  let closed = false, pending: number | null = null;
  try {
    const ready = video.play().then(() => {
      if (closed || signal.aborted) return;
      return new Promise<void>(resolve => {
        let first: number | null = null;
        const check: VideoFrameRequestCallback = (_, { mediaTime }) => {
          pending = null;
          if (closed || signal.aborted || video.srcObject !== stream) return;
          if (video.readyState >= 2 && video.videoWidth >= MIN_FRAME_PX &&
              video.videoHeight >= MIN_FRAME_PX && Number.isFinite(mediaTime)) {
            first ??= mediaTime;
            if (mediaTime > first) { resolve(); return; }
          }
          pending = video.requestVideoFrameCallback(check);
        };
        pending = video.requestVideoFrameCallback(check);
      });
    });
    await waitForStartup(ready, signal, PREVIEW_MS, new PreviewTimeout('鏡頭沒有回傳畫面，請重試。'));
  } finally {
    closed = true;
    if (pending !== null) video.cancelVideoFrameCallback(pending);
  }
}

async function openOnce(video: HTMLVideoElement, facing: Facing, signal: AbortSignal): Promise<MediaStream> {
  const stream = await requestStream(facing, signal);
  // Late grants and play errors must never detach a newer attempt from the same video.
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    stopCamera(stream, video.srcObject === stream ? video : null);
  };
  signal.addEventListener('abort', release, { once: true });
  try {
    signal.throwIfAborted();
    video.muted = true; video.playsInline = true; video.srcObject = stream;
    await startPreview(video, stream, signal);
    signal.throwIfAborted();
    return stream;
  } catch (e) { release(); throw e; }
  finally { signal.removeEventListener('abort', release); }
}

function pauseBeforeRetry(ms: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, ms);
    function cancel() { clearTimeout(timer); reject(signal.reason); }
    signal.addEventListener('abort', cancel, { once:true });
  });
}

export async function openCamera(video: HTMLVideoElement, facing: Facing, signal: AbortSignal,
  onRetry?: (attempt: number) => void): Promise<MediaStream> {
  for (let attempt = 0; ; attempt++) {
    try { return await openOnce(video, facing, signal); }
    catch (error) {
      signal.throwIfAborted();
      // Drivers may still be releasing the previous take. Allow a longer
      // second pause only for transient device errors, never for permissions.
      const busy = (error instanceof Error || error instanceof DOMException) &&
        ['NotReadableError', 'AbortError'].includes(error.name);
      const pause = REOPEN_PAUSES_MS[attempt];
      if (pause === undefined || !(busy || (attempt === 0 && error instanceof PreviewTimeout))) throw error;
      onRetry?.(attempt + 1);
      await pauseBeforeRetry(pause, signal);
    }
  }
}

/** The device id of the camera a stream came from ('' when the browser does not say). */
export function streamDeviceId(stream: MediaStream | null): string {
  return stream?.getVideoTracks()[0]?.getSettings?.().deviceId ?? '';
}

export function stopCamera(stream: MediaStream | null, video: HTMLVideoElement | null): void {
  stream?.getTracks().forEach(track => track.stop());
  if (video) { video.pause(); video.srcObject = null; }
}
