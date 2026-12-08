import { useEffect, useRef, useState } from 'react';
import { durationLabel, MEASURE_WINDOW_MS, remainingSeconds, STALE_PROGRESS_MS, type ProgressMark } from './analysisTiming';

export function AnalysisProgress({phase, done, total, next}: {phase:string;done:number;total:number;next?:string}) {
  const start = useRef(performance.now());
  const checkpoints = useRef<ProgressMark[]>([]);
  const current = useRef('');
  const visibility = useRef(document.visibilityState);
  const [now, setNow] = useState(start.current);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [sampleAge, setSampleAge] = useState(0);
  const [hidden, setHidden] = useState(visibility.current !== 'visible');

  useEffect(() => {
    const nextKey = phase + ':' + total;
    if (current.current !== nextKey || (checkpoints.current.at(-1)?.done ?? -1) > done) checkpoints.current = [];
    current.current = nextKey;
    const t = performance.now();
    if (visibility.current === 'visible' && total > 0 && (checkpoints.current.at(-1)?.done ?? -1) < done) {
      const previous = checkpoints.current.at(-1);
      checkpoints.current = previous && t-previous.at >= STALE_PROGRESS_MS ? [] :
        checkpoints.current.filter(p=>t-p.at <= MEASURE_WINDOW_MS);
      checkpoints.current.push({ at:t,done });
    }
    setSampleAge(checkpoints.current.length ? t-checkpoints.current.at(-1)!.at : 0);
    setRemaining(remainingSeconds(checkpoints.current,total,t));
  },[phase,done,total]);

  useEffect(() => {
    function resetVisibility() {
      visibility.current = document.visibilityState;
      checkpoints.current = [];
      setHidden(visibility.current !== 'visible');
      setRemaining(null); setSampleAge(0); setNow(performance.now());
    }
    document.addEventListener('visibilitychange',resetVisibility);
    const timer = setInterval(()=>{
      const t = performance.now();
      setNow(t);
      const last = checkpoints.current.at(-1);
      const age = last ? t-last.at : 0;
      setSampleAge(age);
      if (age >= STALE_PROGRESS_MS) setRemaining(null);
    },500);
    return ()=>{ clearInterval(timer); document.removeEventListener('visibilitychange',resetVisibility); };
  },[]);

  const estimate = remaining !== null && !hidden && sampleAge < STALE_PROGRESS_MS;
  return <section className="analysis-time-panel" aria-label="分析時間">
    <h3>分析時間</h3>
    <p role="status">{phase || '正在準備分析'}</p>
    <div className="analysis-time-metrics">
      <span>已用 {durationLabel((now-start.current)/1000)}</span>
      {total > 0 && <span>已處理 {done}／{total} 個取樣位置</span>}
    </div>
    <progress aria-label="分析進度" max={total || 1} value={total ? Math.min(done,total) : undefined}/>
    <p className="small">
      {hidden ? '分頁在背景，瀏覽器可能暫停；回到畫面後重新估時。'
        : sampleAge >= STALE_PROGRESS_MS ? '最近沒有新進度，暫不估時。可再等一下或取消重試。'
        : estimate ? `本階段約還需 ${durationLabel(Math.max(5,Math.ceil(remaining / 5) * 5))}`
        : total > 0 && done >= total ? '取樣完成，系統正在整理結果。' : '準備完成並累積足夠取樣後才顯示預估時間。'}
      {next ? ' ' + next : ''}
    </p>
    <p className="small muted">請保留此分頁，背景或鎖屏不保證繼續。重新整理或關閉不會保留這次進度。</p>
  </section>;
}
