import { hasBuiltInHeavy, modelBytes } from './mediapipe';
import { heavyCapacity, loadHeavyWorker } from './sequential';
import { preparePoseRuntime } from './workerRuntime';

// Like the model cache, this is per tab. Only a button click creates a job.
// No frames, camera, inference engines or analysis sessions belong here.
type Status = 'idle' | 'failed' | 'ready' | { detail: string; amount: string };
let status: Status = 'idle';
let active: { controller: AbortController; done: Promise<void> } | undefined;
const listeners = new Set<() => void>();

export function preloadStatus(): Status {
  // The normal analysis path can also populate this cache, replace it with a
  // local model, or evict the bytes on an engine failure.
  return !active && hasBuiltInHeavy() ? 'ready' : status;
}

export function subscribePreload(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function publish(next: Status) {
  status = next;
  for (const listener of listeners) listener();
}

export function startHeavyPreload() {
  if (active || hasBuiltInHeavy()) return;
  const controller = new AbortController();
  const { signal } = controller;
  const update = (detail: string, amount: string) => {
    if (!signal.aborted) publish({ detail, amount });
  };
  const background = heavyCapacity();
  const done = Promise.all([
    modelBytes(null, signal, true, 'heavy', update),
    background ? preparePoseRuntime(signal) : undefined,
    background ? loadHeavyWorker().catch(() => undefined) : undefined,
  ]).then(() => {
    if (signal.aborted) return;
    active = undefined;
    publish('idle');
  });
  active = { controller, done };
  publish({ detail:'正在預載 Heavy', amount:'' });
  // Unattended failures offer a retry. A joined analysis receives the same error.
  void done.catch(() => {
    if (signal.aborted) return;
    controller.abort();
    active = undefined;
    publish('failed');
  });
}

export function cancelHeavyPreload() {
  if (!active) return;
  active.controller.abort();
  active = undefined;
  publish('idle');
}

/** An explicit Heavy analysis takes over a pending download, including cancellation. */
export async function joinHeavyPreload(signal: AbortSignal, progress: (detail: string) => void) {
  signal.throwIfAborted();
  const job = active;
  if (!job) return;
  const cancel = () => { if (active === job) cancelHeavyPreload(); };
  const report = () => { if (active === job && typeof status === 'object') progress(status.detail); };
  signal.addEventListener('abort', cancel, { once:true });
  const unsubscribe = subscribePreload(report);
  try {
    report();
    await job.done;
    signal.throwIfAborted();
  } finally {
    unsubscribe();
    signal.removeEventListener('abort', cancel);
  }
}
