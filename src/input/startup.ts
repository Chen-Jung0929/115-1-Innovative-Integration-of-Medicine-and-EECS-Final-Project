/**
 * Browser device requests and SDK factories do not accept an AbortSignal.
 * Stop waiting on cancellation or timeout, but still dispose of a late result.
 */
export function waitForStartup<T>(task: Promise<T>, signal: AbortSignal, ms: number, timeout: Error,
  releaseLate?: (value: T) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    let waiting = true;
    const timer = setTimeout(() => fail(timeout), ms);
    const cancel = () => fail(signal.reason);
    function cleanup() {
      waiting = false;
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
    }
    function fail(reason: unknown) {
      if (!waiting) return;
      cleanup();
      reject(reason);
    }
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
    void task.then(value => {
      if (!waiting) { releaseLate?.(value); return; }
      cleanup();
      resolve(value);
    }, fail);
  });
}
