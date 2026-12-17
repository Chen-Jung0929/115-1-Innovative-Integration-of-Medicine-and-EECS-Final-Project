import { useEffect, useReducer } from 'react';
import { createRoot } from 'react-dom/client';
import { Guide, mode } from './guide';
import { button, setup } from './probe';
import { check, goal, lamp, med, type Trial } from './results';
import styles from './panel.css?inline';

const fmt=(x:number|null)=>x===null?'—':(x/1000).toFixed(2)+' 秒';
const asMs=(x:number|null)=>x===null?'—':x.toFixed(1)+' ms';
const seq=(n:number)=>String(n).padStart(2,'0');
const config=window.localCameraQA;

function Times({r}:{r:Trial}) {
  return <dl>
    <dt>開鏡 → 首幀</dt><dd>{fmt(r.picture)}</dd>
    <dt>開鏡 → 有效膝角</dt><dd>{fmt(r.ready)}</dd>
    <dt>下蹲 → 站回</dt><dd>{fmt(r.action)}</dd>
    <dt>停止 → 鏡頭結束</dt><dd>{asMs(r.released)}</dd>
    <dt>停止 → 可重開</dt><dd>{asMs(r.enabled)}</dd>
  </dl>;
}

function Setup({g}:{g:Guide}) {
  const progress=setup()?.querySelector('.full-preload')?.textContent?.replace('取消預載','');
  return <>
    <h1>實體鏡頭驗收</h1>
    <p>用右側面板操作。單數輪錄影，雙數輪只量測。請固定同一側面，全身和腳尖都入鏡。</p>
    <div className="plan" aria-label="單數輪錄影，雙數輪只量測">{Array.from({length:12},(_,i)=>
      <span key={i} className={i%2?'':'rec'}>{seq(i+1)}</span>)}</div>
    <div className="legend"><b>錄影＋量測</b><span>只量測</span></div>
    <div className="line" />
    {!g.ready ? <button className="primary" disabled={g.loadingAt!==null} onClick={()=>g.prepare()}>
      {g.loadingAt===null?'準備模型':progress||'準備中…'}</button>:
      <p className="ok">Full ＋ 團隊模型已就緒　{fmt(g.preload)}</p>}
    <p className="small">準備模型不開鏡。每輪由操作員手動啟動，90 秒會自動停止。</p>
    <label><input type="checkbox" checked={g.consent} onChange={e=>{g.consent=e.target.checked;g.notify();}}/>
      <span>{config.rehearsal?'這是合成測試，沒有使用實體鏡頭。':'已確認使用實體鏡頭，受測者同意本機量測與錄影。'}</span></label>
    <button className="primary" disabled={!g.consent||!g.ready||g.busy}
      onClick={e=>void g.open(e.isTrusted)}>第 01 輪 · 開啟鏡頭錄影</button>
    <p className="small">影像只留在測試分頁。關閉視窗後，本機只保留逐輪計時與檢查結果。</p>
  </>;
}
function Active({g}:{g:Guide}) {
  const run=g.run!, r=run.row;
  const marked=r.start!==null, ready=run.isValid&&r.ready!==null;
  return <>
    <div className="eyebrow">第 {seq(r.index)} 輪 · {mode(r.record)}</div>
    <h1>{run.stalled?'影格中斷':marked?'深蹲進行中':ready?'可以開始深蹲':r.picture===null?'正在開啟鏡頭':'請站穩'}</h1>
    <p>{marked?'站回原位後，按下方按鈕。':ready?'準備下蹲時按下方按鈕，開始動作計時。':g.state||'若 Chrome 詢問權限，請確認裝置後再允許。'}</p>
    <output>{((marked?run.time-r.start!:run.time)/1000).toFixed(1)} <small>秒</small></output>
    <p className="small">{marked?'人工標記後':'本輪開鏡後'} · {Math.max(0,Math.ceil(90-run.time/1000))} 秒後保護性停止</p>
    {marked?<button className="primary" onClick={()=>g.stop(false)}>站回並停止 <kbd>空白鍵</kbd></button>:
      <button className="primary" disabled={!ready} onClick={()=>g.mark()}>開始深蹲 <kbd>空白鍵</kbd></button>}
    <button className="abort" onClick={()=>g.stop(true)}>中止本輪 <kbd>Esc</kbd></button>
    <dl><dt>首個可用影格</dt><dd>{fmt(r.picture)}</dd>
      <dt>第一筆有效膝角</dt><dd>{fmt(r.ready)}</dd>
      <dt>動作中有效取樣</dt><dd>{r.during}</dd>
      <dt>影格中斷</dt><dd>{r.interruptions}</dd></dl>
    <p className="small">按停止後，看到實體鏡頭燈熄滅時，請立刻按 <kbd>L</kbd>。</p>
  </>;
}
function Review({g}:{g:Guide}) {
  const run=g.run!, r=run.row;
  const canSave=g.phase==='review'&&!g.busy;
  const trouble=g.flags;
  return <>
    <div className="eyebrow">第 {seq(r.index)} 輪 · {mode(r.record)}</div>
    <h1>{g.phase==='stopping'?'正在停止':trouble.length?'本輪需覆核':'核對本輪'}</h1>
    {run.stopped!==null&&r.camera>0&&<>
      <button className={r.lamp==='pending'?'primary':'light'} aria-pressed={r.lamp==='off'} onClick={()=>g.light('off')}>
        {r.lamp==='off'?(config.rehearsal?'已記錄模擬按鍵':'已記錄燈滅')+' · '+asMs(r.light):<>燈已熄滅 <kbd>L</kbd></>}</button>
      <div className="choices">{(['none','unsure','on'] as const).map(choice=>
        <button key={choice} aria-pressed={r.lamp===choice} onClick={()=>g.light(choice)}>{lamp[choice]}</button>)}</div>
      <p className="small">目視時間包含按鍵反應。若仍亮，請先關閉視窗並確認裝置。</p>
    </>}
    <Times r={r}/>
    <p className="small">使用中軌道　鏡頭 {r.cameraLive} · 畫布 {r.canvasLive}<br/>有效 {r.during} 筆 · 中斷 {r.interruptions} 次 · 重試 {r.retries} 次</p>
    {canSave&&trouble.length>0&&<p className="issue">{trouble.join('、')}</p>}
    {trouble.length===0&&<button className="primary" disabled={!canSave||r.lamp==='pending'} onClick={()=>void g.save(true)}>
      {config.rehearsal?'確認合成測試':'確認真人完成深蹲'}並儲存</button>}
    <button disabled={!canSave} onClick={()=>void g.save(false)}>保留紀錄，標記重測</button>
  </>;
}

function Rest({g}:{g:Guide}) {
  const done=g.phase==='end', rows=g.rows;
  const ok=rows.filter(r=>!check(r).length);
  const last=rows.at(-1);
  const n=rows.filter(r=>r.lamp==='off').length;
  return <>
    {done?<><h1>{g.count>=goal?'完成連續 12 輪':'本次已結束'}</h1>
      <p>共 {rows.length} 輪，完成 {ok.length} 輪，需覆核 {rows.length-ok.length} 輪。{config.rehearsal?'模擬燈號按鍵':'目視確認燈滅'} {n} 輪。</p>
      {ok.length>0&&<><div className="eyebrow">完成輪次 · 中位數</div><dl>
        <dt>首個可用影格</dt><dd>{fmt(med(ok.map(r=>r.picture)))}</dd>
        <dt>起測</dt><dd>{fmt(med(ok.map(r=>r.ready)))}</dd>
        <dt>停止至軌道結束</dt><dd>{asMs(med(ok.map(r=>r.released)))}</dd>
      </dl></>}
      <p className="small">檔案已存入本機「驗收紀錄」資料夾。關閉視窗即可清除本頁錄影。</p>
      <button className="primary" onClick={()=>void window.writeCameraCheck('close')}>關閉驗收視窗</button></>:
      <><div className="eyebrow">第 {seq(g.next)} 輪</div><h1>{mode(g.next%2===1)}</h1>
        <p>已切換錄影設定。確認裝置燈已熄滅，休息好再開始。</p>
        <button className="primary" disabled={g.busy} onClick={e=>void g.open(e.isTrusted)}>{g.next%2===1?'開啟鏡頭錄影':'開啟鏡頭，只量測'}</button>
        <button disabled={g.busy} onClick={()=>g.end()}>先結束並保留紀錄</button>
        {last&&<><div className="line"/><div className="eyebrow">上一輪 · {check(last).length?'待覆核':'已完成'}</div><Times r={last}/></>}</>}
    <div className="history">{rows.slice().reverse().map(r=><div key={r.index}><span>{seq(r.index)}　{r.record?'錄影':'量測'}</span>
      <span>{fmt(r.ready)}</span><b className={check(r).length?'warn':''}>{check(r).length?'覆核':'完成'}</b></div>)}</div>
  </>;
}

function Panel({g}:{g:Guide}) {
  const [,rerender]=useReducer(n=>n+1,0);
  useEffect(()=>{g.notify=rerender;return ()=>{g.notify=()=>{};};},[g]);
  return <aside data-phase={g.phase}>
    <header><div><span className="symbol" aria-hidden="true"/> {config.rehearsal?'合成演練':'桌機驗收'}</div>
      <code>{config.revision.slice(0,7)}</code></header>
    <div className="score"><span>連續完成</span><b>{seq(g.count)} / 12</b></div>
    <div className="steps">{Array.from({length:12},(_,i)=><i key={i} className={g.count>i?'filled':''}/>)}</div>
    {g.message&&<p className="issue" role="alert">{g.message}</p>}
    {g.phase==='setup'?<Setup g={g}/>:g.phase==='running'?<Active g={g}/>:
      g.phase==='stopping'||g.phase==='review'?<Review g={g}/>:<Rest g={g}/>}
  </aside>;
}

const live=button(document,'即時鏡頭');
if(!live) throw Error('Missing live camera tab');
live.click();
requestAnimationFrame(()=>{
  if(!setup()) throw Error('Missing setup');
  const guide=new Guide();
  const host=document.createElement('div');
  host.id='desktop-camera-check';
  const layout=document.createElement('style');
  layout.textContent='#root{margin-right:clamp(332px,27vw,390px)} @media(max-width:880px){#root{margin-right:312px}} ' +
    '#root :is(.segmented,.full-preload,.recording-assign,.recording-downloads,.live-more),#root .camera-setup:has(.live-options select:first-child) .actions:has(.full-preload) button{opacity:.58}';
  document.head.append(layout);
  document.body.append(host);
  const root=host.attachShadow({mode:'open'});
  const style=document.createElement('style');style.textContent=styles;
  const app=document.createElement('div');root.append(style,app);
  createRoot(app).render(<Panel g={guide}/>);
});
