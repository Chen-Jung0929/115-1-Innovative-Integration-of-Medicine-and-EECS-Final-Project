import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import type { Landmark } from '../domain/analysis';
import { downloadModel, MAX_MODEL_BYTES, modelDownloadProgress, type ModelProgress } from './modelDownload';
import { HEAVY_PAGE_URL, HEAVY_URL, HEAVY_SHA256, HEAVY_SIZE, modelHash, readHeavyCache, storeHeavyCache } from './heavyCache';
import { FULL_ASSETS, FULL_FALLBACK, fullUrl, loadFullAsset } from './fullAssets';
import pkg from '../../package.json';
/**
 * Google Pose Landmarker variants (float16, version 1). Single-video and live default to Full.
 * Heavy runs the two original videos and the optional single-video research pass.
 * Lite is no longer loaded by default; pick its .task as a local file to reproduce sessions made before
 * ADR-100 (its official URL stays in the CSP and in MODEL_URLS for that reason).
 */
export type ModelVariant = 'lite' | 'full' | 'heavy';
const officialUrl = (v: ModelVariant) => `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_${v}/float16/1/pose_landmarker_${v}.task`;
export const MODEL_URLS: Readonly<Record<ModelVariant, string>> = { lite: officialUrl('lite'), full: FULL_FALLBACK, heavy: HEAVY_URL };
// The Pages workflow stages both pinned binaries. Other hosts may supply
// different project models and must keep their original source precedence.
const packagedModels = import.meta.env.PROD && import.meta.env.VITE_PAGES_HEAVY === '1';
export const PROJECT_MODEL_URLS: Readonly<Record<ModelVariant, string>> = {
  lite: `${import.meta.env.BASE_URL}models/pose_landmarker_lite.task`,
  // The pinned variant uses a new cache key when the Pages release starts serving this asset.
  full: fullUrl('full'),
  heavy: packagedModels
    ? HEAVY_PAGE_URL : `${import.meta.env.BASE_URL}models/pose_landmarker_heavy.task`,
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
export function hasBuiltInHeavy() {
  return cachedModels.get('heavy')?.file === null;
}
let fileset: ReturnType<typeof FilesetResolver.forVisionTasks> | undefined;

export interface PoseEngine { detect(frame: HTMLCanvasElement | HTMLVideoElement | VideoFrame, timeMs: number): Landmark[][]; close(): void }
export async function createPoseEngine(bytes: Uint8Array, numPoses = 1, wasmBase = `${import.meta.env.BASE_URL}mediapipe/wasm`,
  binaryUrl?: string, loaderUrl?: string): Promise<PoseEngine> {
  // Each independent VIDEO stream needs its own tracking history and timestamp clock.
  fileset ??= FilesetResolver.forVisionTasks(wasmBase).catch(() => {
    fileset = undefined;
    throw new Error(MODEL_LOAD_ERROR);
  });
  const files = await fileset;
  const runtime = binaryUrl ? { ...files, wasmBinaryPath:binaryUrl, ...(loaderUrl ? {wasmLoaderPath:loaderUrl} : {}) } : files;
  const pose = await PoseLandmarker.createFromOptions(runtime, {
    baseOptions: { modelAssetBuffer: bytes, delegate: 'CPU' }, runningMode: 'VIDEO', numPoses,
    minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
  }).catch(() => {
    // A blocked blob URL still has the same-origin retry. Only evict if that fails too.
    if (!binaryUrl) for (const [variant, cached] of cachedModels) if (cached.asset.bytes === bytes) cachedModels.delete(variant);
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
export async function modelBytes(file: File | null, signal: AbortSignal, allowOfficialDownload = true, variant: ModelVariant = VIDEO_MODEL_VARIANT, onProgress?: ModelProgress): Promise<ModelAsset> {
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

async function cachedHeavy(signal: AbortSignal, source: 'google' | 'pages'): Promise<ModelAsset | null> {
  const cached = await readHeavyCache(source);
  signal.throwIfAborted();
  return cached && { bytes: new Uint8Array(cached), hash: HEAVY_SHA256, id: source === 'pages' ? HEAVY_PAGE_URL : HEAVY_URL };
}

async function readModel(file: File | null, signal: AbortSignal, allowOfficialDownload: boolean, variant: ModelVariant, onBytes?: (received: number) => void): Promise<ModelAsset> {
  let buffer: ArrayBuffer;
  let id = 'local-task-file';
  if (file) {
    if (!file.size || file.size > MAX_MODEL_BYTES) throw new Error('模型檔須介於 1 byte 與 50 MB。');
    buffer = await file.arrayBuffer();
  } else if (variant === 'full' && packagedModels) {
    const full = await loadFullAsset('full', signal, onBytes, allowOfficialDownload);
    return { bytes:new Uint8Array(full.buffer), hash:FULL_ASSETS.full.sha, id:full.id };
  } else {
    id = PROJECT_MODEL_URLS[variant];
    const packaged = id === HEAVY_PAGE_URL;
    if (packaged) {
      // Both keys identify identical pinned bytes. Preserve the original source on
      // upgrades, without downloading a second copy or masking self-hosted models.
      const saved = await cachedHeavy(signal, 'pages') ?? (allowOfficialDownload ? await cachedHeavy(signal, 'google') : null);
      if (saved) return saved;
    }
    let data = await downloadModel(id, signal, variant === 'full' || packaged ? 60_000 : 15_000, onBytes);
    if (data === null && allowOfficialDownload) {
      id = MODEL_URLS[variant];
      if (variant === 'heavy' && !packaged) {
        const saved = await cachedHeavy(signal, 'google');
        if (saved) return saved;
      }
      data = await downloadModel(id, signal, 60_000, onBytes);
    }
    if (!data) throw new Error(MODEL_LOAD_ERROR);
    buffer = data;
  }
  signal.throwIfAborted();
  if (!buffer.byteLength || buffer.byteLength > MAX_MODEL_BYTES) throw new Error('模型檔須介於 1 byte 與 50 MB，請確認下載的是官方 .task 檔。');
  const hash = await modelHash(buffer);
  signal.throwIfAborted();
  if (id === HEAVY_PAGE_URL) {
    if (buffer.byteLength !== HEAVY_SIZE || hash !== HEAVY_SHA256) throw new Error(MODEL_LOAD_ERROR);
    void storeHeavyCache(buffer, hash, 'pages');
  }
  if (id === HEAVY_URL) void storeHeavyCache(buffer, hash);
  return { bytes: new Uint8Array(buffer), hash, id };
}
