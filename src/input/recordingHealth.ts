/**
 * Recording health for the live camera (field report 2026-12-14: a laptop webcam recording held one picture
 * for up to 1.5 s). When the page's main thread is busy, the camera preview and the browser's recorder both
 * may stop receiving pictures. Preview stalls suppress measurements and annotate the skeleton copy.
 * They are not proof that the original video has missing frames. The raw recording stays untouched.
 */
export const STALL_THRESHOLD_MS = 400;
/**
 * Starting the browser's recorder holds the camera for about one second (measured 0.8–1.4 s on a desktop
 * Chrome, with and without the skeleton copy, MP4 or WebM; none without recording). That happens before
 * anyone starts moving, so it is not reported.
 */
export const STARTUP_GRACE_MS = 2000;

export interface RecordingHealth {
  /** Gaps longer than STALL_THRESHOLD_MS, including a pending one when stopped. */
  stalls: number;
  longestStallMs: number;
  /** Shown camera frames per second over the whole recording (null when too short to tell). */
  shownFps: number | null;
  endedDuringStall?: boolean;
}

/** One per camera stream. Recording is optional. Never advance the watchdog on a repeated or older frame. */
export function createStallMonitor(thresholdMs = STALL_THRESHOLD_MS, graceMs = STARTUP_GRACE_MS, openedMs?: number) {
  let first: number | null = null, last: number | null = null, frames = 0, stalls = 0, longest = 0;
  let lastMediaMs = -Infinity, measured = false;
  function stalledMs(nowMs: number) {
    if (last === null || first === null) {
      return openedMs !== undefined && nowMs - openedMs > graceMs + thresholdMs ? nowMs - openedMs : 0;
    }
    const elapsed = nowMs - last;
    return elapsed > thresholdMs && (measured || last - first >= graceMs || nowMs - first > graceMs + thresholdMs) ? elapsed : 0;
  }
  return {
    /** Once angles exist the recorder startup grace must not mask a stall. */
    measuring() { measured = true; },
    stalledMs,
    /** Returns null for stale frames, otherwise the wall-clock gap ending at this new frame (0 if continuous). */
    frame(wallMs: number, mediaMs = wallMs): number | null {
      if (!Number.isFinite(mediaMs) || mediaMs <= lastMediaMs) return null;
      const gap = stalledMs(wallMs);
      if (gap) { stalls++; longest = Math.max(longest, gap); }
      lastMediaMs = mediaMs;
      first ??= wallMs;
      last = wallMs; frames++;
      return gap;
    },
    summary(stopWallMs?: number): RecordingHealth {
      const tail = stopWallMs === undefined ? 0 : stalledMs(stopWallMs);
      const spanS = first !== null && last !== null ? (last - first) / 1000 : 0;
      return { stalls: stalls + (tail ? 1 : 0), longestStallMs: Math.round(Math.max(longest, tail)),
        ...(tail ? { endedDuringStall: true } : {}), shownFps: spanS >= 1 ? Math.round(((frames - 1) / spanS) * 10) / 10 : null };
    },
  };
}

/** Plain advice for the recording row, or null when nothing looked wrong. */
export function stallAdvice(h: RecordingHealth, skeletonRecorded: boolean): string | null {
  if (!h.stalls) return null;
  const longest = (h.longestStallMs / 1000).toFixed(1);
  if (h.endedDuringStall) return `影格中斷，停止前未接回。預覽共停頓 ${h.stalls} 次，最長 ${longest} 秒。請核對原片與最後量測，必要時重錄。`;
  return `錄影預覽有 ${h.stalls} 次停頓超過 ${STALL_THRESHOLD_MS / 1000} 秒（最長 ${longest} 秒）。請先核對原片。` +
    `若動作中斷，重錄前可關閉其他程式${skeletonRecorded ? '或關掉「同時錄含骨架影片」' : ''}。`;
}

/** Short description of what the browser actually recorded, e.g. "MP4 · 1280×720 · 每秒 30 格". */
export function recordingFormat(mime: string, width: number, height: number, cameraFps: number | null): string {
  const kind = mime.startsWith('video/mp4') ? 'MP4' : mime.startsWith('video/webm') ? 'WebM' : '影片';
  return [kind, `${width}×${height}`, cameraFps ? `鏡頭每秒 ${Math.round(cameraFps)} 格` : null].filter(Boolean).join(' · ');
}
