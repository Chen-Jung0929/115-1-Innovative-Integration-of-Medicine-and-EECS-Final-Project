import { describe, expect, it } from 'vitest';
import { compare, chartPoints, comparisonCsv, extent } from './report';
import { importResearch } from './session';
import { squatCandidate, type Alignment, type AxisMethod } from './alignment';

const inner = 'knee-image-interior-v1', flex = 'knee-flexion-proxy-180-minus-interior-v1';
function trial(angles: (number | null)[], hz = 4, start = 0, definition = inner) {
  const step = 1000 / hz;
  const input = { metadata: { schemaVersion: '7', inputKind: 'video', angleDefinitionVersion: definition },
    durationMs: start + angles.length * step, samplingHz: hz, run: { pipeline: { id: 'full-frame-single', numPoses: 1 },
      inputSpace: 'full-frame', requestedSamples: start / step + angles.length },
    samples: angles.map((deg,i) => ({ requestedTimeMs: start + i*step, sourceTimeMs: start + i*step,
      left: { valid: deg !== null, rawAngleDeg: deg, invalidReasons: deg === null ? ['low-confidence'] : [] } })) };
  const data = importResearch(JSON.stringify(input));
  return { data, origin: 'synthetic legacy session', interval: extent(data) };
}
const mark = (sourceTimeMs: number) => ({ sourceTimeMs, confirmedBy: 'manual' as const });
const a = trial([170,130,90,110,130,150,170], 4, 1000);
const b = trial([170,130,90,110,130,150,170], 2, 3000);
const event: Alignment = { method: 'event', event: { name:'深蹲最低點', before:mark(1500), after:mark(4000) } };
const run = (method: AxisMethod) => compare(a,b,'knee.left','test',{...event,method});

describe('manual temporal alignment', () => {
  it('keeps different start times and speeds on the source clock, and overlays identical phase data on the cycle axis', () => {
    const source = run('source'), relative = run('relative'), cycle = run('cycle');
    expect(chartPoints(source.before)[0]!.x).toBe(1);
    expect(chartPoints(source.after)[0]!.x).toBe(3);
    expect(chartPoints(relative.before).at(-1)!.x).toBe(1.5);
    expect(chartPoints(relative.after).at(-1)!.x).toBe(3);
    expect(chartPoints(cycle.before)).toEqual(chartPoints(cycle.after));
    for (const r of [source, relative, cycle, run('event')]) {
      expect(r.before.stats).toEqual(source.before.stats);
      expect(r.after.stats).toEqual(source.after.stats);
      expect(r.before.samples.map(s => s.sourceTimeMs)).toEqual([1000,1250,1500,1750,2000,2250,2500]);
      expect(r.change).toEqual({peakDeg:0,minDeg:0,romDeg:0});
    }
  });
  it('matches a manually confirmed event at different relative positions and preserves amplitude and signs after swapping', () => {
    const later = trial([160,135,105,80,60,100,160],4,3000);
    const options = { method:'event',event:{name:'最低點',before:mark(1500),after:mark(4000)} } as const;
    const r = compare(a,later,'knee.left','test',options);
    expect(r.before.samples.map(s=>s.alignedTime)).toEqual([0,25,50,62.5,75,87.5,100]);
    expect(r.after.samples.map(s=>s.alignedTime)).toEqual([0,12.5,25,37.5,50,75,100]);
    expect(r.before.samples[2]!.cyclePercent).toBeCloseTo(100/3);
    expect(r.after.samples[4]!.cyclePercent).toBeCloseTo(200/3);
    expect(r.change).toEqual({peakDeg:-10,minDeg:-30,romDeg:20});
    expect(r.before.flexionProxy?.maxDeg).toBe(90);
    expect(r.after.flexionProxy?.maxDeg).toBe(120);
    expect(r.flexionProxyChangeDeg).toBe(30);
    const swapped = compare(later,a,'knee.left','test',{method:'event',event:{ name:'最低點',before:mark(4000),after:mark(1500)}});
    expect(swapped.before.samples).toEqual(r.after.samples);
    expect(swapped.change).toEqual({peakDeg:10,minDeg:30,romDeg:-20});
    expect(comparisonCsv(r)).toContain('"event","temporal-alignment-v1","percent","最低點","1500","manual"');
    expect(JSON.parse(JSON.stringify(r)).alignment.event.after).toEqual(mark(4000));
  });
  it('does not create observations inside gaps, or accept invalid, missing or boundary anchors', () => {
    const cut = trial([170,135,null,105,125,145,170]);
    cut.data.frames.splice(4,1);
    const c = compare(cut,cut,'knee.left','test',{method:'cycle'});
    expect(c.before.samples).toHaveLength(6);
    expect(c.before.samples[2]).toMatchObject({valueDeg:null,valid:false,invalidReasons:['low-confidence']});
    expect(c.before.samples[4]).toMatchObject({sourceTimeMs:1250,gapBefore:true});
    expect(chartPoints(c.before).filter(p=>p.deg===null)).toHaveLength(2);
    for (const t of [0,500,1000,1500,2000]) expect(() => compare(cut,cut,'knee.left','test',
      {method:'event',event:{name:'事件',before:mark(t),after:mark(750)}})).toThrow(/有效影格/);
    const instant = {...cut, interval:{startMs:250,endMs:250}};
    expect(compare(instant,instant,'knee.left').before.samples[0]!.cyclePercent).toBeNull();
    expect(() => compare(instant,instant,'knee.left','test',{method:'cycle'})).toThrow(/長度/);
  });
  it('suggests a single observed knee minimum for interior or maximum for flexion; ambiguous cycles stay manual', () => {
    const suggest = (angles:(number|null)[], def:string) => {
      const selection = trial(angles, 4, 1000, def);
      const r = compare(selection,selection,'knee.left');
      return squatCandidate(r.before, def, r.before.source.samplingHz);
    };
    expect(suggest([170,130,90,125,165],inner).timeMs).toBe(1500);
    expect(suggest([10,50,90,55,15],flex).timeMs).toBe(1500);
    for (const angles of [[170,130,90],[170,90,90,165],[170,90,130,80,165],[170,null,90,165]])
      expect(suggest(angles,inner).timeMs).toBeNull();
    expect(() => suggest([1,5,1],'unrecognised')).toThrow(/定義未知/);
    expect(squatCandidate(run('source').before,'unrecognised',4).timeMs).toBeNull();
  });
  it('separates validity on the source clock from coverage on the documented video request grid', () => {
    const s = trial([10,20,null,40,50], 4);
    s.data.frames.splice(1,1); // one unrecorded slot, one recorded but invalid
    const r = compare(s,s,'knee.left');
    expect(r.before.stats).toMatchObject({valid:3,total:4,validRate:.75});
    expect(r.before.plannedCoverage).toMatchObject({recorded:4,planned:5,rate:.8});
    s.data.frames[1]!.sourceTimeMs = 490; // requested at 500 ms, decoded just outside the interval
    const clip = {...s,interval:{startMs:500,endMs:999}};
    const subset = compare(clip,clip,'knee.left').before;
    expect(subset.stats.total).toBe(1);
    expect(subset.plannedCoverage).toMatchObject({recorded:2,planned:2,rate:1});
    for (const extra of [{inputKind:'camera'}, {requestedSamples:'unknown'}, {requestedSamples:8}]) {
      const modified = { ...s,data:{...s.data,source:{...s.data.source,...extra}} };
      expect(compare(modified,modified,'knee.left').before.plannedCoverage).toMatchObject({basis:'unknown',planned:null,rate:null});
    }
    const text = r.warnings.join(' ');
    // Missing view/protocol is one plain, actionable instruction; other missing records are still named.
    expect(text).toContain('請確認兩次都從同一側拍攝，並照相同要求做深蹲。若方向不同，建議重拍。');
    expect(text.match(/同一側拍攝/g)).toHaveLength(1);
    expect(text).not.toMatch(/視角|動作規程|可比性/);
    expect(text).toMatch(/少了部分紀錄（.*來源 ID/);
  });
});
