import type { Session } from '../domain/analysis';
import { WorkerUnavailable, type WorkerMode } from '../pose/sequential';
import type { Role } from './alignment';

type Pair<T> = Record<Role, T>;
export type PairCache = Partial<Pair<{ file: File; session: Session }>>;

/** Only reuse an unchanged selected file when replacing the other one. A requested rerun is fresh. */
export function reusableSession(
  cached: PairCache[Role], file: File, hash: string, modelHash: string, hz: number,
): Session | undefined {
  const s = cached?.session;
  return cached?.file === file && s?.run?.sourceSha256 === hash && s.samplingHz === hz &&
    s.metadata.model.assetSha256 === modelHash ? s : undefined;
}

export async function runPair(
  run: (role: Role, mode: WorkerMode) => Promise<Session>,
  parallel: boolean, signal: AbortSignal, reuse: Partial<Pair<Session>>,
): Promise<Pair<Session>> {
  signal.throwIfAborted();
  if (!parallel || reuse.before || reuse.after) {
    const before = reuse.before ?? await run('before', 'auto');
    signal.throwIfAborted();
    const after = reuse.after ?? await run('after', 'auto');
    return { before, after };
  }
  // Full-frame workers are independent. If a codec is not supported, only restart its
  // own file. Legacy HTML media/MediaPipe setup must stay serial on the main thread.
  let fallback: Promise<Session> | undefined;
  const attempt = async (role: Role) => {
    try { return await run(role, 'require'); }
    catch (e) {
      if (!(e instanceof WorkerUnavailable)) throw e;
      const previous = fallback;
      fallback = (async () => {
        if (previous) await previous;
        signal.throwIfAborted();
        return run(role, 'off');
      })();
      return fallback;
    }
  };
  const [before,after] = await Promise.all([attempt('before'), attempt('after')]);
  signal.throwIfAborted();
  return { before, after };
}
