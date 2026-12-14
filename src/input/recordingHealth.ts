/**
 * Recording health for the live camera (field report 2026-12-14: a laptop webcam recording held one picture
 * for up to 1.5 s). When the page's main thread is busy, the camera preview and the browser's recorder both
 * stop receiving pictures, so long gaps between preview frame callbacks are a cheap stand-in for gaps in the
 * recorded file. The check only reports; it never changes the recording.
 */
export const STALL_THRESHOLD_MS = 400;
/**
 * Starting the browser's recorder holds the camera for about one second (measured 0.8–1.4 s on a desktop
 * Chrome, with and without the skeleton copy, MP4 or WebM; none without recording). That happens before
 * anyone starts moving, so it is not reported.
 */
export const STARTUP_GRACE_MS = 2000;

export interface RecordingHealth {
  /** Gaps longer than STALL_THRESHOLD_MS between two shown camera frames. */
  stalls: number;
  longestStallMs: number;
  /** Shown camera frames per second over the whole recording (null when too short to tell). */
  shownFps: number | null;
}

export function createStallMonitor(thresholdMs = STALL_THRESHOLD_MS, graceMs = STARTUP_GRACE_MS) {
  let first: number | null = null, last: number | null = null, frames = 0, stalls = 0, longest = 0;
  return {
    /** Call once per shown camera frame with a wall-clock time in ms (performance.now()). */
    frame(wallMs: number) {
      if (last !== null) {
        const gap = wallMs - last;
        if (gap > thresholdMs && last - first! >= graceMs) { stalls++; longest = Math.max(longest, gap); }
      } else first = wallMs;
      last = wallMs; frames++;
    },
    summary(): RecordingHealth {
      const spanS = first !== null && last !== null ? (last - first) / 1000 : 0;
      return { stalls, longestStallMs: Math.round(longest), shownFps: spanS >= 1 ? Math.round(((frames - 1) / spanS) * 10) / 10 : null };
    },
  };
}

/** Plain advice for the recording row, or null when nothing looked wrong. */
export function stallAdvice(h: RecordingHealth, skeletonRecorded: boolean): string | null {
  if (!h.stalls) return null;
  const longest = (h.longestStallMs / 1000).toFixed(1);
  return `錄影時電腦太忙，畫面有 ${h.stalls} 處卡住超過 ${STALL_THRESHOLD_MS / 1000} 秒（最長 ${longest} 秒），回放會看到跳格。` +
    `建議關閉其他程式或分頁後重錄${skeletonRecorded ? '；也可以關掉「同時錄含骨架影片」再試' : ''}。`;
}

/** Short description of what the browser actually recorded, e.g. "MP4 · 1280×720 · 每秒 30 格". */
export function recordingFormat(mime: string, width: number, height: number, cameraFps: number | null): string {
  const kind = mime.startsWith('video/mp4') ? 'MP4' : mime.startsWith('video/webm') ? 'WebM' : '影片';
  return [kind, `${width}×${height}`, cameraFps ? `鏡頭每秒 ${Math.round(cameraFps)} 格` : null].filter(Boolean).join(' · ');
}
