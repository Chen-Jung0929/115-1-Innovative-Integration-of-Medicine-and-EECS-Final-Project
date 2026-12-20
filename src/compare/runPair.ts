import type { Session } from '../domain/analysis';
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

/** One after the other: both read their frames through a video element and share the main thread. */
export async function runPair(run: (role: Role) => Promise<Session>, signal: AbortSignal, reuse: Partial<Pair<Session>>): Promise<Pair<Session>> {
  signal.throwIfAborted();
  const before = reuse.before ?? await run('before');
  signal.throwIfAborted();
  const after = reuse.after ?? await run('after');
  return { before, after };
}
