import { CUE_POLICY } from './frontalCues';

/**
 * Steadies remarks that come and go with single noisy samples: one appears after it has held for the same time as the
 * prompts (CUE_POLICY.holdMs) and leaves after it has been gone that long. Feed samples in time order; going back in
 * time starts over. `present` gets what is shown so far, so it can apply a looser limit to it.
 */
export function createWordHold(holdMs: number = CUE_POLICY.holdMs) {
  const since = new Map<string, number>(), seen = new Map<string, number>();
  let shown: ReadonlySet<string> = new Set(), before = -Infinity;
  return (timeMs: number, present: (shown: ReadonlySet<string>) => Iterable<string>): ReadonlySet<string> => {
    if (timeMs < before) { since.clear(); seen.clear(); shown = new Set(); }
    before = timeMs;
    const now = new Set(present(shown)), next = new Set(shown);
    for (const w of now) { if (!since.has(w)) since.set(w, timeMs); seen.set(w, timeMs); if (timeMs - since.get(w)! >= holdMs) next.add(w); }
    for (const [w, last] of [...seen]) if (!now.has(w) && (!next.has(w) || timeMs - last >= holdMs)) { since.delete(w); seen.delete(w); next.delete(w); }
    return shown = next;
  };
}
