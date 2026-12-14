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

type ReadFrame = (frame: VideoFrame, index: number, sourceTimeMs: number) => void;

/** Check the track before starting a second graph. Edit offsets and rotation stay with the element. */
export async function openSequentialVideo(grid: VideoGrid) {
  const input = new Input({ formats: [MP4, QTFF, WEBM], source: new BlobSource(grid.file) });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode()) || await track.getRotation() !== 0 ||
        await track.getDisplayWidth() !== grid.width || await track.getDisplayHeight() !== grid.height ||
        Math.abs(await track.getFirstTimestamp()) > 0.00005) throw new Error('Unsupported video track');
    const duration = await track.computeDuration() * 1000;
    if (!Number.isFinite(duration) || Math.abs(duration - grid.durationMs) > 50) throw new Error('Different clocks');
    const sink = new VideoSampleSink(track);
    const read = (onFrame: ReadFrame) => sampleOnGrid(sink.samples(), grid.hz, grid.count, (sample, index, ms) => {
      const frame = sample.toVideoFrame();
      try {
        // VideoSample.toVideoFrame truncates fractional microseconds. Our grid uses
        // the nearest microsecond of the packet PTS. Only their 1 µs rounding may differ.
        if (frame.displayWidth !== grid.width || frame.displayHeight !== grid.height ||
            Math.abs(frame.timestamp - Math.round(ms * 1000)) > 1) throw new Error('Inconsistent video frame');
        onFrame(frame, index, ms);
      } finally { frame.close(); }
    });
    return { read, close: () => input.dispose() };
  } catch (error) {
    input.dispose();
    throw error;
  }
}
