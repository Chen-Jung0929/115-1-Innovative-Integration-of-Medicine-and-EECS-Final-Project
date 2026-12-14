import type { Landmark } from '../domain/analysis';
import type { VideoGrid } from '../input/sequentialVideo';

export interface VideoJob {
  grid: VideoGrid;
  model: Uint8Array;
  wasmBase: string;
  wasm?: Blob;
}

export interface DetectionFrame {
  index: number;
  sourceTimeMs: number;
  poses: Landmark[][];
}

export type VideoReply =
  | { type: 'frame'; frame: DetectionFrame }
  | { type: 'done'; decode: number; inference: number }
  | { type: 'unavailable' };
