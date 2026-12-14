/** One real image per time slot. The clock is the decoded presentation time, not the slot. */
export const GRID_POLICY = 'nearest-pts-half-period-v1' as const;

interface TimedFrame { timestamp: number; close(): void }

/**
 * Input timestamps are in seconds. At 10 Hz a slot spans [target - 50 ms, target + 50 ms).
 * Never copy an image into two slots, bridge empty slots, or reorder the source.
 * A callback borrows its image only for the duration of the synchronous call.
 */
export async function sampleOnGrid<T extends TimedFrame>(
  frames: AsyncIterable<T>, hz: number, count: number,
  read: (frame: T, index: number, sourceTimeMs: number) => void,
): Promise<void> {
  if (!Number.isFinite(hz) || hz <= 0 || !Number.isSafeInteger(count) || count < 1) throw new Error('Invalid grid');
  let selected: { frame: T; index: number; us: number; distance: number } | undefined;
  let last = -1;
  function emit() {
    if (!selected) return;
    const { frame, index, us } = selected;
    selected = undefined;
    try { read(frame, index, us / 1000); }
    finally { frame.close(); }
  }
  try {
    for await (const frame of frames) {
      try {
        const us = Math.round(frame.timestamp * 1_000_000);
        if (!Number.isSafeInteger(us) || us < 0 || us < last) throw new Error('Invalid source clock');
        if (us === last) continue;
        last = us;
        const slot = us * hz;
        const index = Math.floor((slot + 500_000) / 1_000_000);
        if (index >= count) break;
        if (selected && index !== selected.index) emit();
        const distance = Math.abs(slot - index * 1_000_000);
        if (!selected || distance < selected.distance) {
          selected?.frame.close();
          selected = { frame, index, us, distance };
        }
      } finally {
        if (selected?.frame !== frame) frame.close();
      }
    }
    emit();
  } finally {
    selected?.frame.close();
  }
}
