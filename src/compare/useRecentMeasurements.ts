import { useCallback, useState } from 'react';
import type { Session } from '../domain/analysis';
import { adaptSession, type ComparisonInput } from './session';

/** Preserve just the last ten measurement snapshots across file and camera changes. */
export function useRecentMeasurements() {
  const [recent, setRecent] = useState<ComparisonInput[]>([]);
  const [notice, setNotice] = useState('');
  const remember = useCallback((session: Session) => {
    const id = session.metadata.sessionId;
    try {
      const data = adaptSession(session);
      setRecent(previous => [data, ...previous.filter(r => r.source.sessionId !== id)].slice(0, 10));
      setNotice('');
    } catch (error) {
      // An unsupported recording may still be viewed and exported by its own panel.
      setRecent(previous => previous.filter(r => r.source.sessionId !== id));
      setNotice(`量測 ${id} 無法加入比較。${error instanceof Error ? error.message : ''}`);
    }
  }, []);
  return { recent, notice, remember };
}
