import { beforeEach, expect, it, vi } from 'vitest';
import { openSequentialVideo } from './sequentialVideo';

const probe = vi.hoisted(() => ({
  first:0, duration:1, rotation:0, dispose:vi.fn(), openSink:vi.fn(),
}));
vi.mock('mediabunny', () => ({
  BlobSource:class {}, MP4:{}, QTFF:{}, WEBM:{},
  Input:class {
    dispose = probe.dispose;
    async getPrimaryVideoTrack() {
      return {
        canDecode:()=>true, getRotation:()=>probe.rotation, getFirstTimestamp:()=>probe.first,
        computeDuration:()=>probe.duration, getDisplayWidth:()=>640, getDisplayHeight:()=>360,
      };
    }
  },
  VideoSampleSink:class { constructor() { probe.openSink(); } },
}));
const grid = { file:new File(['video'],'test.mp4'), width:640, height:360, durationMs:1000, hz:10, count:10 };
beforeEach(() => {
  probe.first = probe.rotation = 0;
  probe.duration = 1;
  vi.clearAllMocks();
});
it.each([{first:-0.68}, {first:0.01}, {rotation:90}, {duration:1.2}])(
  'keeps incompatible track %j on the element clock and releases the input before decoding', async overrides => {
    Object.assign(probe, overrides);
    await expect(openSequentialVideo(grid)).rejects.toThrow();
    expect(probe.openSink).not.toHaveBeenCalled();
    expect(probe.dispose).toHaveBeenCalledOnce();
  },
);
it('opens a matching track once and releases it even if the model never starts', async () => {
  const video = await openSequentialVideo(grid);
  expect(probe.openSink).toHaveBeenCalledOnce();
  expect(probe.dispose).not.toHaveBeenCalled();
  video.close();
  expect(probe.dispose).toHaveBeenCalledOnce();
});
