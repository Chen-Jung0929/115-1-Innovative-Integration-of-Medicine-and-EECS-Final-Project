import type { videoResultSummary } from './videoResultStatus';

export function VideoResultSummary({ result }: { result: ReturnType<typeof videoResultSummary> }) {
  return <aside className={result.intervals.length ? "result-summary incomplete" : "result-summary"} aria-labelledby="video-result-title">
    <h3 id="video-result-title">分析完成摘要</h3>
    <p>
      {result.usable > 0 ? `有膝蓋角度的畫面：${result.usable}／${result.total} 格`
        : `沒有量到膝蓋角度（0／${result.total} 格）`}
    </p>
    <p className="small">左膝 {result.left}／{result.total} 格 · 右膝 {result.right}／{result.total} 格 · 暫停判斷 {result.paused} 格</p>
    {result.intervals.length > 0 && <details className="fold">
      <summary>查看沒有角度的時間（{result.intervals.length} 段）</summary>
      <p className="small muted">「暫停判斷」是指不確定畫面裡是不是同一個人。可用「逐格檢查」依編號回看。</p>
      <ul>{result.intervals.map(({ kind, first, last, count }) => {
        const start = (first.sourceTimeMs / 1000).toFixed(3);
        const end = (last.sourceTimeMs / 1000).toFixed(3);
        const time = first === last ? start : `${start}–${end}`;
        const index = first === last ? `#${first.sampleIndex}` : `#${first.sampleIndex}–#${last.sampleIndex}`;
        return <li key={first.sampleIndex}>
          {time} 秒（{index}，共 {count} 格）· {kind === 'paused' ? '暫停判斷' : '兩膝都沒有角度'}
        </li>;
      })}</ul>
    </details>}
  </aside>;
}
