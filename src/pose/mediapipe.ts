import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import type { Landmark } from '../domain/analysis';
import { downloadModel, MAX_MODEL_BYTES, modelDownloadProgress } from './modelDownload';
import pkg from '../../package.json';
/**
 * Google Pose Landmarker variants (float16, version 1). ADR-100: uploaded-video analysis uses Heavy
 * (most accurate, offline so speed matters less); the live camera uses Full (real-time budget).
 * Lite is no longer loaded by default; pick its .task as a local file to reproduce sessions made before
 * ADR-100 (its official URL stays in the CSP and in MODEL_URLS for that reason).
 */
export type ModelVariant = 'lite' | 'full' | 'heavy';
const officialUrl = (v: ModelVariant) => `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_${v}/float16/1/pose_landmarker_${v}.task`;
export const MODEL_URLS: Readonly<Record<ModelVariant, string>> = { lite: officialUrl('lite'), full: officialUrl('full'), heavy: officialUrl('heavy') };
export const PROJECT_MODEL_URLS: Readonly<Record<ModelVariant, string>> = {
  lite: `${import.meta.env.BASE_URL}models/pose_landmarker_lite.task`,
  // The pinned variant uses a new cache key when the Pages release starts serving this asset.
  full: `${import.meta.env.BASE_URL}models/pose_landmarker_full.task?v=5134a3aa`,
  heavy: `${import.meta.env.BASE_URL}models/pose_landmarker_heavy.task`,
};
/** Uploaded video (analyze.ts, compare.ts). */
export const VIDEO_MODEL_VARIANT: ModelVariant = 'heavy';
/** Live camera (LivePanel.tsx). */
export const LIVE_MODEL_VARIANT: ModelVariant = 'full';
export const MODEL_URL = MODEL_URLS[VIDEO_MODEL_VARIANT];
export const LIVE_MODEL_URL = MODEL_URLS[LIVE_MODEL_VARIANT];
export const PROJECT_MODEL_URL = PROJECT_MODEL_URLS[VIDEO_MODEL_VARIANT];
export const MODEL_VERSION = pkg.dependencies['@mediapipe/tasks-vision'];
export const MODEL_LOAD_ERROR = '模型載入失敗，請確認網路後重試';
type ModelAsset = { bytes: Uint8Array; hash: string; id: string };
/** One cached model per variant; a user-chosen local .task file overrides every variant. */
const cachedModels = new Map<ModelVariant, { file: File | null; asset: ModelAsset }>();
let fileset: ReturnType<typeof FilesetResolver.forVisionTasks> | undefined;

export interface PoseEngine { detect(frame: HTMLCanvasElement | HTMLVideoElement, timeMs: number): Landmark[][]; close(): void }
export async function createPoseEngine(bytes: Uint8Array, numPoses = 1): Promise<PoseEngine> {
  // Each independent VIDEO stream needs its own tracking history and timestamp clock.
  fileset ??= FilesetResolver.forVisionTasks(`${import.meta.env.BASE_URL}mediapipe/wasm`).catch(() => {
    fileset = undefined;
    throw new Error(MODEL_LOAD_ERROR);
  });
  const files = await fileset;
  const pose = await PoseLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetBuffer: bytes, delegate: 'CPU' }, runningMode: 'VIDEO', numPoses,
    minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
  }).catch(() => {
    for (const [variant, cached] of cachedModels) if (cached.asset.bytes === bytes) cachedModels.delete(variant);
    throw new Error(MODEL_LOAD_ERROR);
  });
  return { detect: (frame, timeMs) => {
    const result = pose.detectForVideo(frame, timeMs);
    return result.landmarks.map((candidate, ci) => candidate.map((p, i) => {
      const w = result.worldLandmarks?.[ci]?.[i];
      return { x: p.x, y: p.y, z: p.z, visibility: p.visibility, ...(p.presence !== undefined ? { presence: p.presence } : {}), ...(w ? { world: [w.x, w.y, w.z] as [number, number, number] } : {}) };
    }));
  }, close: () => pose.close() };
}
export async function modelBytes(file: File | null, signal: AbortSignal, allowOfficialDownload = true, variant: ModelVariant = VIDEO_MODEL_VARIANT, onProgress?: (message: string) => void): Promise<ModelAsset> {
  signal.throwIfAborted();
  const cached = cachedModels.get(variant);
  if (cached?.file === file && (allowOfficialDownload || cached.asset.id !== MODEL_URLS[variant])) {
    return cached.asset;
  }
  try {
    const label = variant === 'full' ? 'Full' : variant === 'heavy' ? 'Heavy' : 'Lite';
    const asset = await readModel(file, signal, allowOfficialDownload, variant,
      onProgress && modelDownloadProgress(label, onProgress));
    signal.throwIfAborted();
    cachedModels.set(variant, { file, asset });
    return asset;
  } catch {
    signal.throwIfAborted();
    throw new Error(MODEL_LOAD_ERROR);
  }
}

async function readModel(file: File | null, signal: AbortSignal, allowOfficialDownload: boolean, variant: ModelVariant, onBytes?: (received: number) => void): Promise<ModelAsset> {
  let buffer: ArrayBuffer;
  let id = 'local-task-file';
  if (file) {
    if (!file.size || file.size > MAX_MODEL_BYTES) throw new Error('模型檔須介於 1 byte 與 50 MB。');
    buffer = await file.arrayBuffer();
  } else {
    id = PROJECT_MODEL_URLS[variant];
    let data = await downloadModel(id, signal, variant === 'full' ? 60_000 : 15_000, onBytes);
    if (data === null && allowOfficialDownload) {
      id = MODEL_URLS[variant];
      data = await downloadModel(id, signal, 60_000, onBytes);
    }
    if (!data) throw new Error(MODEL_LOAD_ERROR);
    buffer = data;
  }
  signal.throwIfAborted();
  if (!buffer.byteLength || buffer.byteLength > MAX_MODEL_BYTES) throw new Error('模型檔須介於 1 byte 與 50 MB，請確認下載的是官方 .task 檔。');
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buffer))].map(b => b.toString(16).padStart(2, '0')).join('');
  return { bytes: new Uint8Array(buffer), hash, id };
}
