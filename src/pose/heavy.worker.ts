import { createSinglePoseEngine } from './workerRuntime';
import { openSequentialVideo } from '../input/sequentialVideo';
import type { VideoJob, VideoReply } from './videoJob';

// One local file per worker, with a fresh VIDEO graph and its own timestamp clock.
// No tracking decisions or angle calculations are made in this adapter.
const send = (reply: VideoReply) => self.postMessage(reply);
self.onmessage = async ({ data: { grid, model, wasmBase, runtime } }: MessageEvent<VideoJob>) => {
  let video: Awaited<ReturnType<typeof openSequentialVideo>> | undefined;
  try {
    video = await openSequentialVideo(grid);
    const engine = await createSinglePoseEngine(model, wasmBase, runtime);
    try {
      let inference = 0;
      const start = performance.now();
      await video.read((frame, index, sourceTimeMs) => {
        const t = performance.now();
        const poses = engine.detect(frame, sourceTimeMs);
        inference += performance.now() - t;
        send({ type: 'frame', frame: { index, sourceTimeMs, poses } });
      });
      send({ type: 'done', inference, decode: performance.now() - start - inference });
    } finally { engine.close(); }
  } catch { send({ type: 'unavailable' }); }
  finally { video?.close(); }
};
