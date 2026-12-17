import { useSyncExternalStore } from 'react';
import { loadFullAsset, savedFullSet } from '../pose/fullAssets';
import { modelBytes } from '../pose/mediapipe';
import { preparePoseRuntime } from '../pose/workerRuntime';
import { loadEnhancerWeights } from './enhancerAsset';
import { loadAngleStudent, loadPelvisStudent } from './studentAsset';

// A page-level job survives switching between upload and camera. Opening
// either view only subscribes: no input, camera permission or graph is needed.
const extras = ['pelvis', 'angles', 'meta', 'weights'] as const;
const total = extras.length + 2; // Full, four auxiliary files and the runtime
type State = 'idle' | 'ready' | 'memory' | 'failed' | { done: number; amount: string };
let state: State = 'idle';
let active: AbortController | undefined;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function publish(next: State) {
  state = next;
  listeners.forEach(listener => listener());
}
function cancel() {
  active?.abort();
  active = undefined;
  publish('idle');
}

async function prepare() {
  if (active) return;
  const controller = new AbortController();
  const { signal } = controller;
  active = controller;
  let done = 0, amount = '';
  const update = () => { if (!signal.aborted) publish({ done, amount }); };
  const count = <T,>(value: T) => { done++; update(); return value; };
  update();
  try {
    const [full] = await Promise.all([
      modelBytes(null, signal, true, 'full', (_, received) => { amount = received; update(); })
        .then(asset => { amount = ''; return count(asset); }),
      preparePoseRuntime(signal).then(runtime => {
        if (!runtime) throw new Error('Runtime unavailable');
        count(runtime);
      }),
      ...extras.map(key => loadFullAsset(key, signal).then(count)),
    ]);
    signal.throwIfAborted();
    // Parse the already verified bytes through the same loaders used for
    // the camera and video. No private observations enter the preload.
    await Promise.all([loadPelvisStudent('full'), loadAngleStudent('full'), loadEnhancerWeights()]);
    if (!signal.aborted) publish(savedFullSet(full.id) ? 'ready' : 'memory');
  } catch {
    if (!signal.aborted) {
      controller.abort();
      publish('failed');
    }
  } finally {
    if (active === controller) active = undefined;
  }
}

export function FullPreload() {
  const status = useSyncExternalStore<State>(subscribe, () => state, () => 'idle');
  const loading = typeof status === 'object';
  const ready = status === 'ready' || status === 'memory';
  return <div className="full-preload">
    <span role="status" className={ready ? 'small full-ready' : 'small muted'}>
      {loading ? `準備中 ${status.done}/${total}` : status === 'failed' ? '預載未完成' :
        ready ? 'Full 與團隊模型已就緒' : ''}
      {status === 'memory' && '（僅本分頁）'}
    </span>
    {loading && status.amount && <span className="small muted">Full · {status.amount}</span>}
    {!ready && <button type="button" className="secondary" onClick={loading ? cancel : prepare}
      title={loading ? '停止預載' : '預載 Full 與團隊模型，無需鏡頭權限'}>
      {loading ? '取消預載' : status === 'failed' ? '重試預載' : '準備量測'}
    </button>}
  </div>;
}

export function PreparationHelp() {
  return <p>按「準備量測」可預載 Full、團隊模型與辨識程式，不會要求鏡頭權限。此功能只快取已驗證的公開模型。若瀏覽器無法儲存，請保留這個分頁。也可直接開始量測或分析。</p>;
}
