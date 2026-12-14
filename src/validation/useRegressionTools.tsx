import { useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { Sample, Session } from '../domain/analysis';
import { DEFAULT_PIPELINE, PIPELINE_NAMES, type PipelineId, type PipelineConfig } from '../domain/pipeline';
import type { Roi, SubjectSelection } from '../domain/tracking';
import { fullFrameSelection } from '../input/singleSubject';
import { comparePipelines } from '../motion/compare';
import { displayedRoi } from '../motion/series';
import type { ModelVariant } from '../pose/mediapipe';
import type {ComparisonBundle} from './comparison';
import {ComparisonPanel} from './ComparisonPanel';
import { roiAt } from '../tracking/keyframes';
import { fitRoi } from '../tracking/editRoi';
import { checkedRoi } from '../tracking/roi';
import { RoiSelector } from '../visualization/RoiSelector';
import { ReviewPanel } from './ReviewPanel';
import { applyReview } from './targetMetrics';

/** Local regression workspace only. Pages and the ordinary dev server use the single-person workflow. */
interface Workspace {
  info: { duration: number; width: number; height: number } | null;
  video: RefObject<HTMLVideoElement | null>;
  url: RefObject<string | null>;
  sourceFile: RefObject<File | null>;
  task: RefObject<AbortController | null>;
  uiSeek: RefObject<AbortController | null>;
  model: File | null;
  modelVariant: ModelVariant;
  samplingHz: number;
  selection: SubjectSelection | null;
  session: Session | null;
  storedSession: Session | null;
  sample: Sample | undefined;
  busy: boolean;
  loading: boolean;
  seeking: boolean;
  timeMs: number;
  seekPlayback: (seconds: number) => Promise<void>;
  setSelection: (value: SubjectSelection) => void;
  setSession: (value: Session) => void;
  setHistory: Dispatch<SetStateAction<Session[]>>;
  setSampleIndex: (value: number) => void;
  setStale: (value: boolean) => void;
  setBusy: (value: boolean) => void;
  setError: (value: string) => void;
  setNotice: (value: string) => void;
  setProgress: (value: { done: number; total: number; phase: string }) => void;
}

export function useRegressionTools({
  info, video, url, sourceFile, task, uiSeek, model, modelVariant, samplingHz, selection,
  session, storedSession, sample, busy, loading, seeking, timeMs, seekPlayback, setSelection,
  setSession, setHistory, setSampleIndex, setStale, setBusy, setError, setNotice, setProgress,
}: Workspace) {
  const [pipeline,setPipeline]=useState<PipelineId>(DEFAULT_PIPELINE.id);
  const [experiments,setExperiments]=useState(false);
  const [multiPoses,setMultiPoses]=useState<2|3>(2);
  const [comparison,setComparison]=useState<ComparisonBundle|null>(null);
  const [draftMode,setDraftMode]=useState<SubjectSelection['method']>('manual-fixed-roi');
  const [editTimeMs,setEditTimeMs]=useState(0);
  const [navigation,setNavigation]=useState(0);
  const previousDraft=useRef<Roi>({x:0,y:0,width:640,height:360});
  const [drawNew,setDrawNew]=useState(true);
  const [selecting,setSelecting]=useState(false);
  const [draft,setDraft]=useState<Roi>({x:0,y:0,width:640,height:360});
  const [diagnostic,setDiagnostic]=useState(false);
  async function runComparison(){
    if(!url.current||!sourceFile.current||!selection)return;
    task.current?.abort();uiSeek.current?.abort();const controller=new AbortController();task.current=controller;
    video.current?.pause();setBusy(true);setError('');setNotice('');setProgress({done:0,total:0,phase:'準備管線比較'});
    try{
      const bundle=await comparePipelines(url.current,sourceFile.current,model,true,selection,multiPoses,controller.signal,(done,total,phase)=>{if(!controller.signal.aborted)setProgress({done,total,phase});},undefined,samplingHz,modelVariant);
      controller.signal.throwIfAborted();setComparison(bundle);
      const first=bundle.entries.find(e=>e.session)?.session;
      if(first){if(storedSession)setHistory(h=>[...h,storedSession]);setSession(first);setPipeline(first.run!.pipeline.id);setStale(false);setSampleIndex(0);void seekPlayback(0);}
      setNotice('同源比較完成。請依序檢查三種方法並分別人工標註；失敗方法保留錯誤，不填造結果。');
    }catch(e){if(!controller.signal.aborted)setError(e instanceof Error ? e.message : String(e));}
    finally{if(!controller.signal.aborted)setBusy(false);}
  }
  function selectComparison(id:string){
    const selected=comparison?.entries.find(e=>e.session?.metadata.sessionId===id)?.session;
    if(selected){setSession(selected);setSelection(structuredClone(selected.subjectSelection));setPipeline(selected.run!.pipeline.id);if(selected.run!.pipeline.numPoses>1)setMultiPoses(selected.run!.pipeline.numPoses as 2|3);setStale(false);setSampleIndex(0);void seekPlayback(0);}
  }
  function restoreMainMode(){
    if(!info)return;
    setPipeline(DEFAULT_PIPELINE.id);setSelection(fullFrameSelection(info.width,info.height));setSelecting(false);
    if(storedSession)setStale(true);
    setNotice('已回到單人完整影格模式，請重新分析；原始完成結果仍可下載。');
  }
  function beginSelection() {
    if (!info || !video.current) return;
    const time=selection?Math.min(video.current.currentTime,info.duration-.001):0;setEditTimeMs(time*1000);void seekPlayback(time);setDraftMode(selection?.method??'manual-fixed-roi');
    setSelecting(true);setError('');setDrawNew(!selection||selection.correctionSource==='controlled-single-default');
    const applied=selection?((pipeline==='roi-crop'?displayedRoi(session?.samples??[],time*1000):null)??roiAt(selection,time*1000,info.width,info.height).roi):{x:0,y:0,width:info.width,height:info.height};previousDraft.current={...applied};setDraft({...applied});
    setNotice('編輯只變更草稿；Apply 前保留既有分析。請保留完整髖、膝、踝與活動空間。');
  }
  function confirmSelection() {
    if (!info) return;
    try {const roi=checkedRoi(draft,info.width,info.height);
      const time=draftMode==='manual-fixed-roi'?0:editTimeMs;
      const key={id:crypto.randomUUID(),timeMs:time,roi,source:'manual-target-confirmation' as const};
      const initial=selection?.keyframes.length?selection.keyframes:[{...key,timeMs:0,roi:selection?.roi??roi}];
      const keyframes=draftMode==='manual-fixed-roi'?[{...key,timeMs:0}]:[...initial.filter(k=>Math.abs(k.timeMs-time)>.001),key].sort((a,b)=>a.timeMs-b.timeMs);
      setSelection({id:crypto.randomUUID(),roi:{...keyframes[0]!.roi},method:draftMode,referenceTimeMs:0,keyframes:structuredClone(keyframes),interpolation:'linear-source-pixels-v1',revision:(selection?.revision??0)+1,parentSelectionId:selection?.id??null,correctionSource:!selection?'initial-selection':selection.method!==draftMode?'mode-change':draftMode!=='manual-fixed-roi'?'manual-keyframe':'manual-roi-edit'});
      if(storedSession)setStale(true);
      setSelecting(false);setError('');
    }catch(e){setError(e instanceof Error ? e.message : String(e));}
  }

  const config: PipelineConfig = { id: pipeline, numPoses: pipeline === 'full-frame-multi' ? multiPoses : 1 };
  return {
    config, selecting, diagnostic,
    reset() { setComparison(null); setSelecting(false); setPipeline(DEFAULT_PIPELINE.id); },
    restore: <>
      {info&&(pipeline!==DEFAULT_PIPELINE.id||selection?.correctionSource!=='controlled-single-default')&&<button className="secondary" disabled={busy||loading} onClick={restoreMainMode}>回到單人主要模式</button>}
    </>,
    overlay: <>
            {selecting && info && !seeking && <RoiSelector width={info.width} height={info.height} roi={draft} onChange={setDraft} drawNew={drawNew} onDrawEnd={()=>setDrawNew(false)} />}
            {experiments && selection && info && !selecting && <svg className="roi-border" viewBox={`0 0 ${info.width} ${info.height}`} aria-label="受測者 ROI 範圍"><rect {...(pipeline==='roi-crop'?(sample?.roi??displayedRoi(session?.samples??[],timeMs)??roiAt(selection,timeMs,info.width,info.height).roi):(sample?.targetReferenceRoi??selection.roi))} fill="none" stroke="#ffda57" strokeWidth={Math.max(2,info.width/250)} /></svg>}
    </>,
    hint: <>
    {experiments && sample?.search && <aside className="banner">全畫面搜尋：{sample.search.status}（候選不代表確認身分）。{sample.search.error && <p>全畫面搜尋不可用，請改用 Manual Keyframes 並人工確認；本次搜尋不作身分放行依據。</p>}
      {sample.search.suggestedRoi && <button className="secondary" disabled={busy||seeking} onClick={()=>{beginSelection();setDraft(sample.search!.suggestedRoi!);setDraftMode('adaptive-roi');}}>檢查搜尋建議 ROI（仍需人工 Apply）</button>}</aside>}
    </>,
    panel: <>
    <details className="experimental" open={experiments} onToggle={e=>{setExperiments(e.currentTarget.open);if(!e.currentTarget.open)setSelecting(false);}}>
      <summary>實驗性功能（ROI／多人／A/B/C 比較）</summary>
      <p>以下保留供研究查核，未列為單人 Dataset Demo 的主要操作。多人身分與裁切追蹤尚未驗證；開啟或收合此區不會改變結果。</p>
      <label>分析管線<select aria-label="分析管線" disabled={busy||selecting} value={pipeline} onChange={e=>{setPipeline(e.target.value as PipelineId);if(storedSession)setStale(true);}}>{Object.entries(PIPELINE_NAMES).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
      <details><summary>A/B/C 比較設定</summary><label>C 的候選數<select aria-label="C 的候選數" disabled={busy} value={multiPoses} onChange={e=>{setMultiPoses(Number(e.target.value) as 2|3);if(storedSession)setStale(true);}}><option value={2}>2</option><option value={3}>3</option></select></label><p>A/C 模型輸入始終是完整影格；框只作選人參考。依序比較固定為 A、B Adaptive、C，使用同一影片與模型內容。</p></details>
      <button disabled={!info||!selection||selecting||busy||loading} onClick={()=>void runComparison()}>依序比較 A / B / C</button>
    {comparison && <ComparisonPanel bundle={comparison} activeId={session?.metadata.sessionId} busy={busy||selecting} onSelect={selectComparison} />}
    {info && <section><h2>受測者選擇與 ROI 時間校正</h2><p>首次請在片頭選取單一受測者；之後可在目前暫停時間微調或新增 keyframe。ROI 只能降低其他人物干擾，無法保證分開重疊人物。高 visibility 不是身分正確的證據。A/C 的框只用於選人，可圈指定人的軀幹中心附近，不裁切模型輸入。B 的裁切框則需要完整人體與活動空間。</p>
      <label>前往影片時間（秒）<input type="number" min={0} max={info.duration} step={0.2} value={navigation} disabled={busy||selecting} onChange={e=>setNavigation(Number(e.target.value))} /></label><button disabled={busy||selecting} onClick={()=>void seekPlayback(Math.max(0,Math.min(info.duration-.001,navigation)))}>跳轉影片時間</button>
      <button disabled={busy||seeking} onClick={beginSelection}>{selection&&selection.correctionSource!=='controlled-single-default'?'重新選擇受測者／微調 ROI':'框選受測者'}</button>
      {selecting && <><label>ROI 方法<select aria-label="ROI 方法" value={draftMode} onChange={e=>setDraftMode(e.target.value as SubjectSelection['method'])}><option value="manual-fixed-roi">Fixed ROI（固定框）</option><option value="manual-keyframes">Manual Keyframes（手動時間框）</option><option value="adaptive-roi">Adaptive ROI（保守自動跟隨）</option></select></label><p>編輯位置：{(editTimeMs/1000).toFixed(3)} 秒。選用 Keyframes 或 Adaptive 時，Apply 代表在此時間人工重新確認受測者；相鄰框以原圖像素線性插值，只插值 ROI，不插值角度。</p><p>可拖曳矩形內部移動、四角／四邊縮放，或輸入來源像素座標（至少 32 × 32）。Fixed 模式不會自動移動；Adaptive 只依先前通過 QC 的姿態更新，仍需保留活動空間。</p>
      <div className="roi-fields">{(['x','y','width','height'] as const).map(key=><label key={key}>ROI {key}<input type="number" value={draft[key]} onChange={e=>setDraft(fitRoi({...draft,[key]:Number(e.target.value)},info.width,info.height))} /></label>)}</div>
      <button disabled={seeking} onClick={confirmSelection}>確認 ROI（Apply）</button>
      <button onClick={()=>setDraft({...previousDraft.current})}>Restore Previous</button>
      <button onClick={()=>setDraft({x:0,y:0,width:info.width,height:info.height})}>Reset</button>
      <button onClick={()=>setDrawNew(true)}>重新畫框</button>
      <button onClick={()=>setSelecting(false)}>取消編輯</button></>}
      {selection && <p>ROI：x={selection.roi.x}, y={selection.roi.y}, w={selection.roi.width}, h={selection.roi.height}。失去目標時可在該時間加入人工 Keyframe，再重新分析。</p>}
      {selection && <p>模式：{selection.method} · 設定版本 {selection.revision} · Keyframes：{selection.keyframes.map(k=>`${(k.timeMs/1000).toFixed(3)} s`).join(", ")}</p>}
    </section>}
    </details>
    <details className="research"><summary>研究診斷與人工檢查</summary>
      <label><input type="checkbox" checked={diagnostic} onChange={e=>setDiagnostic(e.target.checked)} />顯示被拒絕骨架供人工檢查（紅色，不代表有效量測）</label>
      {session?.run && <p>結果管線：{PIPELINE_NAMES[session.run.pipeline.id]} · 模型 hash：{session.metadata.model.assetSha256.slice(0,16)} · session：{session.metadata.sessionId}</p>}
      {sample?.subjectDecision && <p>本影格選中候選：{sample.subjectDecision.selectedIndex===null?'N/A':sample.subjectDecision.selectedIndex+1}；候選編號僅限此影格，不是人物 ID。</p>}
      {sample && <p role="status">影格時間來源：{sample.decode.timeBasis} · 人工判斷：{sample.review?.label??'尚未標註'} · 追蹤狀態：{sample.tracking.state} · 人物一致性：{sample.tracking.identity}（未經人工確認） · 點位信心：{sample.tracking.landmarkConfidence} · 幾何：{sample.tracking.plausibility} · 連續性：{sample.tracking.continuity} · 原因：{sample.tracking.reasons.join(', ')||'未觸發篩檢警示；仍可能選錯或混合人物'}</p>}
    {session && <ReviewPanel session={session} sample={sample} onReview={(index,review)=>{if(!storedSession)return;const next={...storedSession,samples:storedSession.samples.map(s=>s.sampleIndex===index?applyReview(s,review):s)};setSession(next);setComparison(previous=>previous?{...previous,entries:previous.entries.map(e=>e.session?.metadata.sessionId===next.metadata.sessionId?{...e,session:next}:e)}:null);}} />}
    </details>
    </>,
  };
}
