import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';

/** Keep the only video, overlays and controls in one surface (including on iOS). */
export function VideoReview({ video, duration, time, disabled, onSeek, samples, children }: {
  video: RefObject<HTMLVideoElement | null>; duration: number | undefined; time: number;
  disabled: boolean; onSeek: (seconds: number) => void; samples?: ReactNode; children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [playError, setPlayError] = useState(false);
  const surface = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const eligible = !!duration && !disabled;
  const large = eligible && expanded;

  useEffect(() => {
    const media = video.current;
    if (!media) return;
    const sync = () => { setPlaying(!media.paused && !media.ended); };
    const reset = () => { sync(); setPlayError(false); };
    const events = ['play', 'pause', 'ended', 'emptied'] as const;
    events.forEach(e => media.addEventListener(e, reset));
    return () => events.forEach(e => media.removeEventListener(e, reset));
  }, [video]);

  useEffect(() => {
    if (!eligible) setExpanded(false);
  }, [eligible]);

  async function play() {
    const media = video.current;
    if (!media) return;
    if (media.paused || media.ended) {
      try { await media.play(); setPlayError(false); }
      catch (error) { if (!(error instanceof DOMException && error.name === 'AbortError')) setPlayError(true); }
    } else media.pause();
  }

  return <div ref={surface} className={'video-review' + (large ? ' is-expanded' : '')}
    role={large ? 'dialog' : undefined} aria-modal={large || undefined} aria-label={large ? '放大影片檢查' : undefined}
    onKeyDown={e => {
      if (!large) return;
      if (e.key === 'Escape') { e.preventDefault(); setExpanded(false); toggle.current?.focus(); }
      if (e.key === 'Tab') {
        const controls = surface.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])');
        if (!controls?.length) return;
        const first = controls[0], last = controls[controls.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
      }
    }}>
    {children}
    {eligible && <div className="review-controls">
      <button ref={toggle} className="secondary" type="button" onClick={() => setExpanded(v => !v)}>{large ? '退出放大檢查' : '放大檢查（含疊圖）'}</button>
      <button className="secondary" type="button" onClick={() => void play()}>{playing ? '暫停影片' : '播放影片'}</button>
      <label>影片時間<input aria-label="影片時間（秒）" type="range" min={0} max={Math.max(0, duration - 0.001)} step="any"
        value={Math.min(Math.max(0, duration - 0.001), Math.max(0, time))} onChange={e => onSeek(Number(e.target.value))} /></label>
    </div>}
    {playError && <p role="alert">無法播放所選影片。請重試播放，或換一支影片。</p>}
    {samples}
  </div>;
}
