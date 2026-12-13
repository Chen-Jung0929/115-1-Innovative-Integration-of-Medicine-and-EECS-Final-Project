import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';

interface VideoReviewProps {
  video: RefObject<HTMLVideoElement | null>;
  duration: number | undefined;
  time: number;
  disabled: boolean;
  onSeek: (seconds: number) => void;
  samples: ((expanded: boolean) => ReactNode) | undefined;
  status: ReactNode;
  children: (expanded: boolean) => ReactNode;
}

/** Resize the existing video and canvas together so the decoded frame stays in place. */
export function VideoReview({ video, duration, time, disabled, onSeek, samples, status, children }: VideoReviewProps) {
  const [expanded, setExpanded] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [playError, setPlayError] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const canExpand = !!duration && !disabled;
  const isLarge = canExpand && expanded;
  const lastSeekTime = Math.max(0, (duration ?? 0) - 0.001);

  useEffect(() => {
    const media = video.current;
    if (!media) return;
    const sync = () => {
      setPlaying(!media.paused && !media.ended);
      setPlayError(false);
    };
    const events = ['play', 'pause', 'ended', 'emptied'] as const;
    events.forEach(event => media.addEventListener(event, sync));
    return () => events.forEach(event => media.removeEventListener(event, sync));
  }, [video]);

  useEffect(() => {
    if (!canExpand) setExpanded(false);
  }, [canExpand]);

  useEffect(() => {
    if (isLarge) toggle.current?.focus({ preventScroll: true });
  }, [isLarge]);

  async function togglePlayback() {
    const media = video.current;
    if (!media) return;
    if (!media.paused && !media.ended) {
      media.pause();
      return;
    }
    try {
      await media.play();
      setPlayError(false);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setPlayError(true);
    }
  }

  return <div className={isLarge ? 'video-review is-expanded' : 'video-review'}
    role={isLarge ? 'dialog' : undefined}
    aria-modal={isLarge || undefined}
    aria-label={isLarge ? '放大影片檢查' : undefined}
    onKeyDown={event => {
      if (!isLarge) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        setExpanded(false);
        toggle.current?.focus();
      }
      if (event.key !== 'Tab') return;
      const controls = event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)');
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }}>
    {children(isLarge)}
    {canExpand && <div className="review-controls">
      <button ref={toggle} className="secondary" type="button" aria-expanded={isLarge} onClick={() => setExpanded(!isLarge)}>
        {isLarge ? '退出放大檢查' : '放大檢查（含疊圖）'}
      </button>
      {isLarge && <>
        <button className="secondary" type="button" onClick={() => void togglePlayback()}>{playing ? '暫停影片' : '播放影片'}</button>
        <label>影片時間<input aria-label="影片時間（秒）" type="range" min={0} max={lastSeekTime} step="any"
          value={Math.min(lastSeekTime, Math.max(0, time))} onChange={event => onSeek(Number(event.target.value))} />
          <span>{time.toFixed(3)} 秒</span>
        </label>
      </>}
    </div>}
    {isLarge && playError && <p role="alert">無法播放所選影片，請再試一次。</p>}
    {samples?.(isLarge)}
    {status}
  </div>;
}
