import { describe, expect, it } from 'vitest';
import { describeExclusions, detectSquats } from './autoSquat';

const flexion = [5,5,5,5,12,24,42,62,75,75,62,42,24,12,5,5,5,5];
const series = (values: number[], step = 100, offset = 0) => values.map((valueDeg, i) =>
  ({ sourceTimeMs: offset + i * step, valueDeg, gapBefore: false }));

describe('squat repetitions from trusted 2D knee samples', () => {
  it('uses source timestamps at different offsets and speeds, handles a short plateau', () => {
    expect(detectSquats(series(flexion,100,1000), 'flexion',10).repetitions).toEqual([{ startMs:1400,bottomMs:1800,endMs:2300 }]);
    expect(detectSquats(series(flexion.map(v=>180-v),200,3000), 'interior',5).repetitions).toEqual([{ startMs:3800,bottomMs:4600,endMs:5600 }]);
  });
  it('rejects standing and clips that end at depth; keeps a squat whose start is not visible as incomplete', () => {
    for (const input of [Array(25).fill(10), flexion.slice(0,10), flexion.slice(8)]) {
      expect(detectSquats(series(input),'flexion',10).repetitions).toHaveLength(0);
    }
    const late = detectSquats(series(flexion.slice(6)),'flexion',10).repetitions;
    expect(late).toHaveLength(1);
    expect(late[0]!.incomplete).toEqual({ start:'unseen' });
  });
  it('does not bridge dropout, missing source time, or an automatic tracking restart within the cycle', () => {
    const points = series(flexion);
    for (const disruption of [{ valueDeg:null },{ gapBefore:true },{ trackingReasons:['restart-after-steady-single-person'] }]) {
      expect(detectSquats(points.map((p,i)=> i===8?{...p,...disruption}:p),'flexion',10).repetitions).toHaveLength(0);
    }
  });
  it('accepts consecutive reps with no standing pause in between', () => {
    const joined = [...flexion.slice(0,15), ...flexion.slice(4,15), ...flexion.slice(4)];
    const result = detectSquats(series(joined),'flexion',10);
    expect(result.repetitions).toHaveLength(3);
    expect(result.skippedSegments).toBe(0);
  });
  it('reports a broken run at the last reliable source time without bridging it', () => {
    const cut = series(flexion, 100, 1000).map((point, i) => ({ ...point, gapBefore: i === 10 }));
    const result = detectSquats(cut, 'flexion', 10);
    expect(result.repetitions).toEqual([]);
    expect(result.reason).toContain('1.90 秒附近量測中斷');
    expect(result.reason).toContain('取樣缺口');
    expect(result.reason).toContain('未確認起身後站穩');
  });
  it('does not call a rejected reading or a subject restart a missing time slot', () => {
    const input = series(flexion);
    const rejected = input.map((s,i) => i === 10 ? {...s,valueDeg:null} : s);
    const restart = input.map((s,i) => i === 10 ? {...s,trackingReasons:['restart-after-lock']} : s);
    for (const segment of [rejected, restart]) {
      const result = detectSquats(segment,'flexion',10);
      expect(result.repetitions).toHaveLength(0);
      expect(result.reason).toContain('量測中斷');
      expect(result.reason).not.toContain('取樣缺口');
    }
  });
  it('distinguishes missing initial and final stance from an observed interruption', () => {
    expect(detectSquats(series(flexion.slice(5)), 'flexion', 10).repetitions[0]!.incomplete).toEqual({ start:'unseen' });
    expect(detectSquats(series(flexion.slice(0, 14)), 'flexion', 10).repetitions[0]!.incomplete).toEqual({ end:'unseen' });
    // Two standing samples (0.1 s at 10 Hz) are enough to see the return.
    expect(detectSquats(series(flexion.slice(0, 15)), 'flexion', 10).repetitions).toHaveLength(1);
    expect(detectSquats(series(flexion.slice(0, 16)), 'flexion', 10).repetitions).toHaveLength(1);
  });
  it('splits two squats without standing up between them at the straightest knee and marks that side', () => {
    const compound = [5,5,5,5,16,38,63,75,75,58,40,19,18,19,35,53,61,61,43,25,14,5,5,5,5];
    const result = detectSquats(series(compound),'flexion',10);
    expect(result.repetitions).toHaveLength(2);
    expect(result.skippedSegments).toBe(0);
    expect(result.repetitions[0]).toMatchObject({ startMs:300, endMs:1100, incomplete:{ end:'no-stand' } });
    expect(result.repetitions[1]).toMatchObject({ startMs:1100, endMs:2100, incomplete:{ start:'no-stand' } });
  });
  it('retains a valid repetition beside a cut-off one, but rejects unknown rate', () => {
    const input = series([...flexion,...flexion.slice(0,10)]);
    const result = detectSquats(input,'flexion',10);
    expect(result.repetitions).toHaveLength(1);
    expect(result.skippedSegments).toBe(1);
    expect(detectSquats(series(flexion),'flexion',NaN).repetitions).toHaveLength(0);
  });
  it('logs every excluded stretch with its source time and a plain reason', () => {
    // Identity lost for the first 0.4 s, one rep cut off by the end of the clip.
    const input = series([...flexion,...flexion.slice(0,10)]).map((p,i)=> i<4 ?
      {...p,valueDeg:null,trackingState:'MANUAL_REVIEW_REQUIRED',invalidReasons:['identity-uncertain']} : p);
    const result = detectSquats(input,'flexion',10);
    const kinds = result.excluded.map(e=>e.kind);
    expect(kinds).toContain('tracking-gap');
    expect(kinds).toContain('cut-off');
    const gap = result.excluded.find(e=>e.kind==='tracking-gap')!;
    expect(gap).toMatchObject({ startMs:0, endMs:400 });
    expect(gap.reason).toContain('其他人');
    expect(describeExclusions(result.excluded)[0]).toMatch(/^0\.0–0\.4 秒：/);
  });
  it('names a too-fast descent instead of failing silently', () => {
    const quick = [5,5,5,5,75,75,5,5,5,5];
    const result = detectSquats(series(quick),'flexion',10);
    expect(result.repetitions).toHaveLength(0);
    expect(result.excluded.map(e=>e.kind)).toEqual(['phase-duration']);
    expect(result.excluded[0]!.reason).toMatch(/下蹲 .* 秒、起身 .* 秒/);
    expect(result.reason).toContain('超出對齊範圍');
  });
  it('lists shallow bends without counting them as skipped squats', () => {
    const result = detectSquats(series([5,5,5,5,9,18,22,18,9,5,5,5,5,...flexion]),'flexion',10);
    expect(result.repetitions).toHaveLength(1);
    expect(result.skippedSegments).toBe(0);
    expect(result.excluded.map(e=>e.kind)).toEqual(['too-shallow']);
  });
  it('takes the middle of two close bottoms instead of dropping the squat', () => {
    // Same shape as a real 45° clip: two minima 0.9 s apart, the dip between them only ~3°.
    const doubleBottom = [5,5,5,5,12,30,55,80,93,93,96,96,96,95,96,97,98,97,93,70,40,15,5,5,5,5];
    const result = detectSquats(series(doubleBottom),'flexion',10);
    expect(result.repetitions).toHaveLength(1);
    expect(result.excluded).toEqual([]);
    // Near-deepest samples (>= 96.5°) span 1.0–1.7 s, so the bottom is in the middle of that phase.
    expect(result.repetitions[0]!.bottomMs).toBeGreaterThanOrEqual(1200);
    expect(result.repetitions[0]!.bottomMs).toBeLessThanOrEqual(1500);
  });
  it('accepts a clip that starts with slightly bent knees, but not one that starts mid-squat', () => {
    // Starts at 9–15° while the end stance is ~1°: soft knees, not a cut-off squat.
    const soft = [10,10,11,12,13,15,24,42,62,80,90,90,80,62,42,24,12,3,1,1,1,1,1,1,1,1,1,1,1,1];
    const ok = detectSquats(series(soft),'flexion',10);
    expect(ok.repetitions).toHaveLength(1);
    expect(ok.repetitions[0]!.startMs).toBe(400);
    const midSquat = [40,45,60,80,90,90,80,62,42,24,12,3,1,1,1,1,1,1,1,1,1,1,1,1];
    const late = detectSquats(series(midSquat),'flexion',10).repetitions;
    expect(late).toHaveLength(1);
    expect(late[0]!.incomplete).toEqual({ start:'unseen' });
  });
  it('accepts a slow rehabilitation squat of several seconds per phase', () => {
    const down = Array.from({length:70},(_,i)=>5+i), up = Array.from({length:70},(_,i)=>74-i);
    const slow = [5,5,5,5,...down,...up,5,5,5,5];
    expect(detectSquats(series(slow),'flexion',10).repetitions).toHaveLength(1);
  });
  it('marks a clip that starts while already going down, or ends while still rising, as incomplete', () => {
    const descending = [10,13,16,20,30,45,62,80,90,90,80,62,42,24,12,3,1,1,1,1,1,1,1,1,1,1,1,1,1,1];
    expect(detectSquats(series(descending),'flexion',10).repetitions[0]!.incomplete).toEqual({ start:'unseen' });
    const rising = [1,1,1,1,1,1,1,1,1,1,1,1,1,1,3,12,24,42,62,80,90,90,80,62,45,30,20,16,13,10];
    expect(detectSquats(series(rising),'flexion',10).repetitions[0]!.incomplete).toEqual({ end:'unseen' });
  });
  it('accepts slightly bent knees held at the clip end and right after a tracking gap', () => {
    const softEnd = [1,1,1,1,1,1,1,1,1,1,1,1,1,1,3,12,24,42,62,80,90,90,80,62,42,24,15,13,12,12,12];
    const end = detectSquats(series(softEnd),'flexion',10);
    expect(end.repetitions).toHaveLength(1);
    expect(end.repetitions[0]!.endMs).toBe(2700);
    const afterGap = [1,1,1,1,1,1,1,1,1,1,1,1, null, 12,12,13,14,24,42,62,80,90,90,80,62,42,24,12,3,1,1,1];
    const gap = detectSquats(series(afterGap as number[]),'flexion',10);
    expect(gap.repetitions).toHaveLength(1);
    expect(gap.repetitions[0]!.startMs).toBe(1600);
  });
  const stand = Array(20).fill(1) as number[], squat = [24,42,62,80,90,90,80,62,42,24,12,3];
  const reversed = (v: number[]) => [...v].reverse();
  it('measures a soft-stance squat from that stance, so a small wobble is not a squat', () => {
    const wobble = [15,15,15,16,18,20,22,22,22,20,16,10,4,...stand];
    for (const v of [wobble, reversed(wobble), [...stand,null,16,16,16,17,19,21,21,21,19,17,16,16,16]]) {
      const result = detectSquats(series(v as number[]),'flexion',10);
      expect(result.repetitions).toHaveLength(0);
      expect(result.excluded.map(e=>e.kind)).toContain('too-shallow');
    }
  });
  it.each([15,20,25])('marks a clip that starts or ends while moving at %i°/s as incomplete', speed => {
    const down = Array.from({length:Math.floor(700/speed)+1},(_,i)=>10+i*speed/10);
    const clip = [...down,80,80,60,40,20,5,...stand,...stand];
    expect(detectSquats(series(clip),'flexion',10).repetitions[0]!.incomplete).toEqual({ start:'unseen' });
    expect(detectSquats(series(reversed(clip)),'flexion',10).repetitions[0]!.incomplete).toEqual({ end:'unseen' });
  });
  it('finds the soft stance when the clip edge dips into the standing band or is unsettled', () => {
    for (const head of [[9,10,10,10,10,11,12],[18,11,11,11,11,11,11],[16,10,10,10,10,10,10]]) {
      const clip = [...head,...squat,...stand];
      expect(detectSquats(series(clip),'flexion',10).repetitions).toHaveLength(1);
      expect(detectSquats(series(reversed(clip)),'flexion',10).repetitions).toHaveLength(1);
    }
    // A slowly drifting stance starts at the hold just before the descent, not seconds earlier.
    const drift = detectSquats(series([...Array(5).fill(10),...Array(30).fill(15.5),...squat,...stand]),'flexion',10);
    expect(drift.repetitions[0]!.startMs).toBe(3400);
  });
  it('tolerates timestamp jitter in two-sample stances and three-sample soft stances', () => {
    const at = (v: number[], step: number) => series(v).map((x,i)=>({...x,sourceTimeMs:i<3?i*step:x.sourceTimeMs}));
    for (const step of [100,99.999,85]) {
      expect(detectSquats(at([5,5,20,42,62,80,90,90,80,62,42,20,5,5,5,5,5],step),'flexion',10).repetitions).toHaveLength(1);
      expect(detectSquats(at([10,10,11,20,...squat,...stand],step),'flexion',10).repetitions).toHaveLength(1);
    }
  });
  it('treats two bottoms with less than 20° between them as one squat bottom', () => {
    const two = [...stand,5,12,20,27,27,20,14,10,14,20,27,27,20,12,5,...stand];
    const result = detectSquats(series(two),'flexion',10);
    expect(result.repetitions).toHaveLength(1);
    expect(result.repetitions[0]!.incomplete).toBeUndefined();
    expect(result.excluded).toEqual([]);
  });
  it('keeps a middle squat of three without standing up, marked on both sides', () => {
    const three = [5,5,5,5,16,38,63,75,75,58,40,19,18,19,35,53,61,61,43,25,18,30,50,70,70,50,30,14,5,5,5,5];
    const reps = detectSquats(series(three),'flexion',10).repetitions;
    expect(reps.map(r => r.incomplete)).toEqual([{ end:'no-stand' },{ start:'no-stand', end:'no-stand' },{ start:'no-stand' }]);
  });
  it('needs a stance on at least one side and a visible turn at the bottom', () => {
    // Tracking shows only the middle of a squat: no stance on either side.
    const middle = detectSquats(series([...stand,null,30,50,70,80,70,50,30,null,...stand] as number[]),'flexion',10);
    expect(middle.repetitions).toHaveLength(0);
    expect(middle.reason).toContain('未確認下蹲前的站姿');
    // Starts at the bottom right after a gap: the bottom itself is not seen turning.
    const atBottom = detectSquats(series([...stand,null,80,79,70,50,30,10,1,...stand] as number[]),'flexion',10);
    expect(atBottom.repetitions).toHaveLength(0);
    expect(atBottom.excluded.map(e=>e.kind)).toContain('cut-off');
  });
  it('keeps the 10 s phase limit', () => {
    const stand = Array(60).fill(5);
    const phase = (n: number) => [...stand,...Array.from({length:n},(_,i)=>5+70*i/n),75,...Array.from({length:n},(_,i)=>75-70*i/n),...stand];
    expect(detectSquats(series(phase(95)),'flexion',10).repetitions).toHaveLength(1);
    expect(detectSquats(series(phase(125)),'flexion',10).excluded.map(e=>e.kind)).toContain('phase-duration');
  });
});
