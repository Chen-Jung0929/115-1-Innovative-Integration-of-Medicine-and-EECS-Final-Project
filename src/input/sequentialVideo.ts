import { BlobSource, Input, MP4, QTFF, VideoSampleSink, WEBM } from 'mediabunny';
import { sampleOnGrid } from './sampleGrid';

export interface VideoGrid {
  file: File;
  width: number;
  height: number;
  durationMs: number;
  hz: number;
  count: number;
}

/** Worker-only decoder for local files. Leave edit offsets and rotated tracks to the video element. */
export async function readSequentialVideo(
  grid: VideoGrid,
  read: (frame: VideoFrame, index: number, sourceTimeMs: number) => void,
) {
  const input = new Input({ formats: [MP4, QTFF, WEBM], source: new BlobSource(grid.file) });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode()) || await track.getRotation() !== 0 ||
        await track.getDisplayWidth() !== grid.width || await track.getDisplayHeight() !== grid.height ||
        Math.abs(await track.getFirstTimestamp()) > 0.00005) throw new Error('Unsupported video track');
    const duration = await track.computeDuration() * 1000;
    if (!Number.isFinite(duration) || Math.abs(duration - grid.durationMs) > 50) throw new Error('Different clocks');
    const sink = new VideoSampleSink(track);
    await sampleOnGrid(sink.samples(), grid.hz, grid.count, (sample, index, ms) => {
      const frame = sample.toVideoFrame();
      try {
        // VideoSample.toVideoFrame truncates fractional microseconds. Our grid uses
        // the nearest microsecond of the packet PTS. Only their 1 µs rounding may differ.
        if (frame.displayWidth !== grid.width || frame.displayHeight !== grid.height ||
            Math.abs(frame.timestamp - Math.round(ms * 1000)) > 1) throw new Error('Inconsistent video frame');
        read(frame, index, ms);
      } finally { frame.close(); }
    });
  } finally { input.dispose(); }
}
