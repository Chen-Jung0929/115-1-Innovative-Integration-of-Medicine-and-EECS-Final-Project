import { checkedPipeline,DEFAULT_PIPELINE,type PipelineConfig } from '../domain/pipeline';
import { createFullFrameIdentity } from '../tracking/identity';
import type { Session, Sample } from '../domain/analysis';
import { ANGLE_DEFINITION, QC_POLICY, SAMPLING_HZ, ANALYSIS_SCHEMA_VERSION, ALLOWED_SAMPLING_HZ } from '../domain/analysis';
import { measureKnees, trackingPolicySnapshot } from './measure';
import { loadVideo, seekFrame, releaseVideo } from '../input/video';
import { GRID_POLICY } from '../input/sampleGrid';
import type { FrameRead } from '../domain/video';
import { detectSequentially, heavyCapacity, WorkerUnavailable, type WorkerMode, type SequentialResult } from '../pose/sequential';
import { createSinglePoseEngine, preparePoseRuntime } from '../pose/workerRuntime';
import { createPoseEngine, modelBytes, MODEL_VERSION, type ModelVariant } from '../pose/mediapipe';
import { sampleTimes } from './series';
import type { SubjectSelection,TrackingState } from '../domain/tracking';
import { checkedKeyframes,roiAt } from '../tracking/keyframes';
import { checkedRoi, fromCrop } from '../tracking/roi';
import { createRoiController, FOLLOW_POLICY, type FramePlan } from '../tracking/controller';
import { gatePosture } from '../tracking/gate';
import { measurePosture } from '../biomechanics/posture';
import pkg from '../../package.json';

export interface AnalysisOptions {
  sourceFile?: File;
  workerMode?: WorkerMode;
  pipeline?: PipelineConfig;
  asset?: Awaited<ReturnType<typeof modelBytes>>;
  sourceSha256?: string;
  comparisonId?: string;
  samplingHz?: number;
  modelVariant?: ModelVariant;
}
// The off-screen video may not send a presentation callback. Wait for a drawable seek before falling back.
const OFFSCREEN_PRESENTATION_GRACE_MS = 50;

export async function analyze(url: string, filename: string, model: File | null, allowOfficialDownload: boolean, selection: SubjectSelection, signal: AbortSignal, progress: (done: number, total: number, phase: string) => void, options:AnalysisOptions={}): Promise<Session> {
  const started=performance.now();
  const pipeline=checkedPipeline(options.pipeline??DEFAULT_PIPELINE);
  const cropping=pipeline.id==='roi-crop';
  let modelPreparationMs=0;
  let completed:Session|undefined;
  const decoder = document.createElement('video');
  decoder.className = 'analysis-decoder'; decoder.playsInline = true; decoder.setAttribute('aria-hidden', 'true');
  // Off-screen decoder may throttle rVFC; seekFrame records settled-frame timing fallback.
  document.body.append(decoder);
  let engine: Awaited<ReturnType<typeof createPoseEngine>> | undefined;
  let searchUnavailable:string|undefined;
  let searchEngine: Awaited<ReturnType<typeof createPoseEngine>> | undefined;
  try {
    progress(0, 0, '正在準備姿態辨識功能');
    await loadVideo(decoder, url, signal);
    const prepareStart=performance.now();
    const standardVideo = !model && !options.comparisonId && options.modelVariant === 'full' &&
      pipeline.id === 'full-frame-single' && selection.correctionSource === 'controlled-single-default';
    // Join any pending preparation even when analysis is clicked mid-download.
    const runtime = standardVideo ? preparePoseRuntime(signal) : undefined;
    // A chosen local .task still wins. Comparisons supply the same asset to both runs.
    const asset = options.asset ?? await modelBytes(model, signal, allowOfficialDownload, options.modelVariant,
      text => progress(0, 0, text));
    modelPreparationMs=options.asset?0:performance.now()-prepareStart;
    progress(0, 0, '啟動姿態辨識…');
    signal.throwIfAborted();
    const roi = checkedRoi(selection.roi, decoder.videoWidth, decoder.videoHeight);
    if(selection.method!=='manual-fixed-roi')checkedKeyframes(selection.keyframes,decoder.videoWidth,decoder.videoHeight,decoder.duration*1000);
    let identity=createFullFrameIdentity(decoder.videoWidth,decoder.videoHeight,{controlledSingle:pipeline.id==='full-frame-single'&&selection.correctionSource==='controlled-single-default',restartAfterLock:true});
    let referenceKey:string|null=null;
    let previousTrackingState:TrackingState='TRACKING';
    const controller = createRoiController(selection,decoder.videoWidth,decoder.videoHeight);
    const canvas = cropping ? document.createElement('canvas') : null;
    const ctx = canvas?.getContext('2d');
    if (canvas && !ctx) throw new Error('此瀏覽器無法建立影格畫布。');
    const samplingHz = (ALLOWED_SAMPLING_HZ as readonly number[]).includes(options.samplingHz ?? NaN) ? options.samplingHz! : SAMPLING_HZ;
    const times = sampleTimes(decoder.duration, samplingHz);
    const samples: Sample[] = [];
    const timingMs = { decode: 0, inference: 0, trackingAndMeasurements: 0 };
    let lastProgress = performance.now();
    const report = (done: number) => {
      const now = performance.now();
      if (done === times.length || now - lastProgress >= 100) {
        lastProgress = now;
        progress(done, times.length, '分析中');
      }
    };
    let sequential: SequentialResult | undefined;
    const heavyVideo = options.sourceFile && !options.comparisonId && pipeline.id === 'full-frame-single' &&
      selection.correctionSource === 'controlled-single-default' && heavyCapacity(asset.hash);
    if (options.workerMode !== 'off' && options.sourceFile && heavyVideo) {
      progress(0, times.length, '分析中');
      try {
        sequential = await detectSequentially({
          file: options.sourceFile, width: decoder.videoWidth, height: decoder.videoHeight,
          durationMs: decoder.duration * 1000, count: times.length, hz: samplingHz,
        }, asset.bytes, signal, report);
        timingMs.decode = sequential.decode;
        timingMs.inference = sequential.inference;
      } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof WorkerUnavailable) || options.workerMode === 'require') throw error;
        progress(0, 0, '改用瀏覽器逐格解碼…');
      }
    }
    if (!sequential) {
      if (options.workerMode === 'require') throw new WorkerUnavailable();
      // A Full replay of a recording can reuse files prepared by the live camera.
      if (runtime) { await runtime; signal.throwIfAborted(); }
      engine = heavyVideo || standardVideo ? await createSinglePoseEngine(asset.bytes) : await createPoseEngine(asset.bytes,pipeline.numPoses);
      signal.throwIfAborted();
      progress(0, times.length, '分析中');
    }
    const referenceSelection={...selection,method:'manual-keyframes' as const,keyframes:selection.keyframes.length?selection.keyframes:[{id:selection.id,timeMs:0,roi:selection.roi,source:'manual-target-confirmation' as const}]};
    let previous = -1;
    for (const [index, time] of times.entries()) {
      signal.throwIfAborted();
      const detectedFrame = sequential?.frames.get(index);
      if (sequential && !detectedFrame) continue; // Empty grid slots stay empty, including after a recording gap.
      let stageStarted = performance.now();
      const decode: FrameRead = detectedFrame
        ? { sourceTimeMs: detectedFrame.sourceTimeMs, timeBasis: 'presentation', method: 'webcodecs', warnings: [] }
        : await seekFrame(decoder, time, signal, { presentationGraceMs: OFFSCREEN_PRESENTATION_GRACE_MS });
      if (!detectedFrame) timingMs.decode += performance.now() - stageStarted;
      const sourceTimeMs = decode.sourceTimeMs;
      if (sourceTimeMs <= previous) { report(index + 1); continue; } // Low FPS/VFR may return the same frame. Never send duplicate timestamps.
      const reference=roiAt(referenceSelection,time*1000,decoder.videoWidth,decoder.videoHeight);
      const proposal:FramePlan=cropping?controller.propose(time*1000):{roi:{x:0,y:0,width:decoder.videoWidth,height:decoder.videoHeight},roiSource:'full-frame',roiUpdateReason:'original-source-image-no-crop',manualKeyframeId:reference.manualKeyframeId,resetModel:false,searchDue:false,previousState:previousTrackingState};
      if(!cropping&&reference.manualKeyframeId!==referenceKey){identity=createFullFrameIdentity(decoder.videoWidth,decoder.videoHeight,{controlledSingle:pipeline.id==='full-frame-single'&&selection.correctionSource==='controlled-single-default',restartAfterLock:true});referenceKey=reference.manualKeyframeId;}
      const usedRoi=proposal.roi;
      if(proposal.resetModel && engine){engine.close();engine=await createPoseEngine(asset.bytes);signal.throwIfAborted();proposal.roiUpdateReason+=':new-model-after-manual-confirmation';}
      if (canvas && ctx) {
        if (canvas.width !== usedRoi.width) canvas.width = usedRoi.width;
        if (canvas.height !== usedRoi.height) canvas.height = usedRoi.height;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(decoder, usedRoi.x, usedRoi.y, usedRoi.width, usedRoi.height, 0, 0, canvas.width, canvas.height);
      }
      stageStarted = performance.now();
      const poses = detectedFrame?.poses ?? engine?.detect(canvas ?? decoder, sourceTimeMs);
      if (!poses) throw new Error('無法取得姿態辨識結果。');
      if (!detectedFrame) timingMs.inference += performance.now() - stageStarted;
      const candidates = poses.map(cropLandmarks => ({cropLandmarks,landmarks:fromCrop(cropLandmarks,usedRoi,decoder.videoWidth,decoder.videoHeight)}));
      let searchCandidates: typeof poses | undefined;
      if(cropping&&selection.method==='adaptive-roi'&&(proposal.searchDue||(candidates.length!==1&&proposal.previousState==='TRACKING'))) {
        try { if(!searchUnavailable){searchEngine??=await createPoseEngine(asset.bytes,FOLLOW_POLICY.searchNumPoses);signal.throwIfAborted();
        stageStarted = performance.now();
        searchCandidates=searchEngine.detect(decoder,sourceTimeMs);
        timingMs.inference += performance.now() - stageStarted;}
        }catch(e){searchUnavailable=(e instanceof Error?e.message:String(e)).slice(0,300);}
      }
      stageStarted = performance.now();
      const detected=candidates.map(c=>c.landmarks);
      const fullResult=cropping?null:identity.observe(detected,sourceTimeMs,reference.roi);
      const {tracking,search}=fullResult?{tracking:fullResult.tracking,search:null}:controller.observe(detected,sourceTimeMs,proposal,searchCandidates,searchUnavailable);
      previousTrackingState=tracking.state;
      const landmarks = fullResult?fullResult.landmarks:candidates.length===1?candidates[0]!.landmarks:[];
      const subjectDecision=fullResult?.decision??{selectedIndex:tracking.accepted?0:null,proposedIndex:candidates.length===1?0:null,reason:'roi-primary-single-candidate'};
      const {rawAngles,automaticAngles}=measureKnees(landmarks,tracking,decoder.videoWidth,decoder.videoHeight);
      const rawPosture = measurePosture(landmarks,decoder.videoWidth,decoder.videoHeight);
      const automaticPosture = gatePosture(rawPosture,tracking);
      samples.push({ sampleIndex: samples.length, requestedTimeMs: time * 1000, sourceTimeMs, decode, ...proposal, targetReferenceRoi:reference.roi, subjectDecision, search, landmarks, candidates, tracking, rawAngles, automaticAngles, ...automaticAngles, posture:{raw:rawPosture,automatic:automaticPosture,final:automaticPosture} });
      timingMs.trackingAndMeasurements += performance.now() - stageStarted;
      previous = sourceTimeMs;
      if (!sequential) report(index + 1);
    }
    if (!samples.length) throw new Error('沒有可分析的影格。');
    completed={
      run:{pipeline,inputSpace:cropping?'roi-crop':'full-frame',sourceSha256:options.sourceSha256??null,comparisonId:options.comparisonId??null,analysisDurationMs:performance.now()-started,modelPreparationMs,requestedSamples:times.length,timingMs,
        samplingPolicy: sequential ? GRID_POLICY : 'element-seek-v1'},
      analysisRevision:{parentSessionId:null,selectionRevision:selection.revision,correctionSource:selection.correctionSource},trackingPolicy:trackingPolicySnapshot(), subjectSelection: {...selection,roi}, sourceFilename: filename, durationMs: decoder.duration * 1000, samplingHz, samples,
      metadata: { schemaVersion: ANALYSIS_SCHEMA_VERSION, sessionId: crypto.randomUUID(), sourceId: crypto.randomUUID(), inputKind: 'video',
        sourceWidthPx: decoder.videoWidth, sourceHeightPx: decoder.videoHeight, inferenceMirrored: false, displayMirrored: false,
        model: { packageVersion: MODEL_VERSION, assetId: asset.id, assetSha256: asset.hash, delegate: 'CPU' },
        angleDefinitionVersion: ANGLE_DEFINITION, qcPolicyVersion: QC_POLICY, applicationVersion: pkg.version, createdAtUtc: new Date().toISOString() },
    };return completed;
  } finally { searchEngine?.close(); engine?.close(); releaseVideo(decoder); if(completed?.run)completed.run.analysisDurationMs=performance.now()-started; }
}
