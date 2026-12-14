/** An estimate only for the currently measured sampling phase, never a promise for the whole job. */
export interface ProgressMark { at: number; done: number }
export const STALE_PROGRESS_MS = 8000;
export const MEASURE_WINDOW_MS = 12000;

export function remainingSeconds(marks: readonly ProgressMark[], total: number, now: number): number | null {
  const first = marks[0], last = marks.at(-1);
  if (!first || !last || total <= last.done || now - last.at >= STALE_PROGRESS_MS) return null;
  const time = last.at - first.at, frames = last.done - first.done;
  if (time < 1500 || frames < 5) return null;
  return (total - last.done) * time / frames / 1000;
}

export function durationLabel(seconds: number): string {
  if (seconds > 0 && seconds < 1) return '不到 1 秒';
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  return m ? `${m} 分 ${s % 60} 秒` : `${s} 秒`;
}
