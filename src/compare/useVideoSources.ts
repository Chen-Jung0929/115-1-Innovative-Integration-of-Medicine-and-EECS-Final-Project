import { useEffect, useMemo, useState } from 'react';
import type { CameraRecording } from '../app/LivePanel';
import { MAX_DURATION_SECONDS } from '../domain/analysis';
import { recordingFile } from '../input/recorder';
import { checkFile, MAX_VIDEO_BYTES } from '../input/video';
import type { Role } from './alignment';

type ReadyRecording = CameraRecording & { status: 'done'; raw: Blob; endedAt: number };
export const availableForComparison = (r: CameraRecording): r is ReadyRecording =>
  r.status === 'done' && !!r.raw?.size && r.raw.size <= MAX_VIDEO_BYTES && r.endedAt !== null && r.endedAt >= r.startedAt &&
  r.endedAt - r.startedAt <= MAX_DURATION_SECONDS * 1000;

interface Clip { file: File; url: string; recordingId: string | null; aspect?: number }
type Pair<T> = Record<Role, T>;

/** Both screens edit the same two slots. A chosen file stays available even if the camera list rotates. */
export function useVideoSources() {
  const [clips, setClips] = useState<Pair<Clip | null>>({ before: null, after: null });
  const [errors, setErrors] = useState<Pair<string>>({ before: '', after: '' });
  const before = clips.before?.url, after = clips.after?.url;
  useEffect(() => () => { if (before) URL.revokeObjectURL(before); }, [before]);
  useEffect(() => () => { if (after) URL.revokeObjectURL(after); }, [after]);

  return useMemo(() => {
    function choose(role: Role, file: File | null, recordingId: string | null = null) {
      let clip: Clip | null = null, error = '';
      if (file) {
        try {
          checkFile(file);
          clip = { file, url: URL.createObjectURL(file), recordingId };
        } catch (e) {
          error = e instanceof Error ? e.message : '無法讀取影片，請重新選取。';
        }
      }
      setClips(prev => ({ ...prev, [role]: clip }));
      setErrors(prev => ({ ...prev, [role]: error }));
    }

    function assign(role: Role, recording: CameraRecording) {
      const other = role === 'before' ? 'after' : 'before';
      if (!availableForComparison(recording) || clips[other]?.recordingId === recording.id) return;
      if (clips[role]?.recordingId !== recording.id) {
        choose(role, recordingFile(recording.raw, recording.startedAt), recording.id);
      }
    }

    function setAspect(role: Role, url: string, aspect: number) {
      setClips(prev => {
        const current = prev[role];
        return current?.url === url && current.aspect !== aspect ? { ...prev, [role]: { ...current, aspect } } : prev;
      });
    }

    return { clips, errors, choose, assign, setAspect };
  }, [clips, errors]);
}
export type VideoSources = ReturnType<typeof useVideoSources>;
