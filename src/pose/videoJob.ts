import type { Landmark } from '../domain/analysis';
import type { VideoGrid } from '../input/sequentialVideo';
import type { PoseRuntime } from './workerRuntime';

export interface VideoJob {
  grid: VideoGrid;
  model: Uint8Array;
  wasmBase: string;
  runtime?: PoseRuntime;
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
