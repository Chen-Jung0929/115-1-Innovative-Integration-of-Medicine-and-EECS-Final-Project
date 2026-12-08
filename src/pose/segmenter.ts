import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
import type { Silhouette } from '../domain/analysis';
import { encodeSilhouette } from '../biomechanics/silhouette';

/**
 * ADR-109: person silhouette for uploaded-video analysis, from Google's MediaPipe Selfie Segmenter (float16 v1,
 * ≈250 kB, Apache-2.0). The Pose Landmarker's own segmentation output aborts the WASM graph with the CPU delegate in
 * tasks-vision 1.2.3 ("Check failed: 1 == ChannelSize()"), so a separate segmenter is used. It segments every person
 * in the frame; the app's default analysis is single-person. Drawing aid only (keeps the estimated pelvis points
 * inside the body); failure to load just means no silhouettes.
 */
export const SEGMENTER_URL = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite';
export const PROJECT_SEGMENTER_URL = `${import.meta.env.BASE_URL}models/selfie_segmenter.tflite`;

export interface Segmenter { segment(frame: HTMLCanvasElement, timeMs: number): Silhouette | null; close(): void }

async function modelBuffer(signal: AbortSignal): Promise<Uint8Array> {
  const local = await fetch(PROJECT_SEGMENTER_URL, { signal }).catch(() => null);
  if (local?.ok && !local.headers.get('content-type')?.includes('text/html')) return new Uint8Array(await local.arrayBuffer());
  const r = await fetch(SEGMENTER_URL, { signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]) });
  if (!r.ok) throw new Error(`segmenter ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

/** Null when the segmenter cannot be loaded (analysis continues without silhouettes). */
export async function createSegmenter(signal: AbortSignal): Promise<Segmenter | null> {
  try {
    const files = await FilesetResolver.forVisionTasks(`${import.meta.env.BASE_URL}mediapipe/wasm`);
    const seg = await ImageSegmenter.createFromOptions(files, {
      baseOptions: { modelAssetBuffer: await modelBuffer(signal), delegate: 'CPU' }, runningMode: 'VIDEO',
      outputConfidenceMasks: true, outputCategoryMask: false,
    });
    return {
      segment: (frame, timeMs) => {
        try {
          const res = seg.segmentForVideo(frame, timeMs);
          try { const m = res.confidenceMasks?.[0]; return m ? encodeSilhouette(m.getAsFloat32Array(), m.width, m.height) : null; } finally { res.close(); }
        } catch { return null; }
      },
      close: () => seg.close(),
    };
  } catch {
    signal.throwIfAborted();
    return null;
  }
}
