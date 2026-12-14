import type { videoResultSummary } from './videoResultStatus';

export function VideoResultSummary({ result }: { result: ReturnType<typeof videoResultSummary> }) {
  return <aside className={result.intervals.length ? "result-summary incomplete" : "result-summary"} aria-labelledby="video-result-title">
    <h3 id="video-result-title">分析完成摘要</h3>
    <p>
      {result.usable > 0 ? `至少一側膝角有效 ${result.usable}／${result.total} 筆`
        : `沒有可用膝角（0／${result.total} 筆）`}
    </p>
    <p className="small">左膝有效 {result.left}／{result.total} 筆 · 右膝有效 {result.right}／{result.total} 筆 · 人物停判 {result.paused} 筆</p>
    {result.intervals.length > 0 && <details className="fold">
      <summary>查看停判與無有效膝角的區間（{result.intervals.length} 段）</summary>
      <p className="small muted">「人物停判」表示追蹤已鎖定。區間兩端為首末已記錄的取樣，可依取樣編號逐格回看。</p>
      <ul>{result.intervals.map(({ kind, first, last, count }) => {
        const start = (first.sourceTimeMs / 1000).toFixed(3);
        const end = (last.sourceTimeMs / 1000).toFixed(3);
        const time = first === last ? start : `${start}–${end}`;
        const index = first === last ? `#${first.sampleIndex}` : `#${first.sampleIndex}–#${last.sampleIndex}`;
        return <li key={first.sampleIndex}>
          {time} 秒（取樣 {index}，{count} 筆）· {kind === 'paused' ? '人物停判' : '左右膝角皆無效'}
        </li>;
      })}</ul>
    </details>}
  </aside>;
}
