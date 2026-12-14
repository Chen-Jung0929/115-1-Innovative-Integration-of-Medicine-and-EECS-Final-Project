import { createPoseEngine } from './mediapipe';
import { readSequentialVideo } from '../input/sequentialVideo';
import type { VideoJob, VideoReply } from './videoJob';

// One local file per worker, with a fresh VIDEO graph and its own timestamp clock.
// No tracking decisions or angle calculations are made in this adapter.
const send = (reply: VideoReply) => self.postMessage(reply);
self.onmessage = async ({ data: { grid, model, wasmBase, wasm } }: MessageEvent<VideoJob>) => {
  const url = wasm && URL.createObjectURL(wasm);
  try {
    const engine = await createPoseEngine(model, 1, wasmBase, url);
    try {
      let inference = 0;
      const start = performance.now();
      await readSequentialVideo(grid, (frame, index, sourceTimeMs) => {
        const t = performance.now();
        const poses = engine.detect(frame, sourceTimeMs);
        inference += performance.now() - t;
        send({ type: 'frame', frame: { index, sourceTimeMs, poses } });
      });
      send({ type: 'done', inference, decode: performance.now() - start - inference });
    } finally { engine.close(); }
  } catch { send({ type: 'unavailable' }); }
  finally { if (url) URL.revokeObjectURL(url); }
};
