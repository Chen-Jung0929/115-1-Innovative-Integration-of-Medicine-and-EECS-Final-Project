import { describe, expect, it } from 'vitest';
import { syntheticResearch } from '../test/replayFixture';
import { humanPose } from '../test/fixtures';
import { sampleOnGrid } from '../input/sampleGrid';
import { applyReview } from '../validation/targetMetrics';
import { adaptSession, importResearch, type ComparisonInput } from './session';
import { chartPoints, compare, compareSquatSeries, comparisonCsv, extent, incompleteText, INCOMPLETE_NOTE, type Interval } from './report';

const valid = (rawAngleDeg: number) => ({ valid: true, rawAngleDeg, invalidReasons: [] });
const invalid = { valid: false, rawAngleDeg: null, invalidReasons: ['low-confidence'] };
function record(times: number[], angles: (number | null)[], hz = 10) {
  const template = syntheticResearch('full-frame-single', [humanPose()]);
  return { ...template, samplingHz: hz, metadata: { ...template.metadata, schemaVersion: '10' },
    samples: times.map((sourceTimeMs, i) => {
      const n = angles[i];
      return { ...template.samples[0], sourceTimeMs, left: n == null ? invalid : valid(n), right: valid(10 + i),
        posture: { final: { hip: { left: valid(70 + 2*i), right: valid(55 + i) }, trunkLean: valid(2*i) } } };
    }) };
}
const choose = (data: ComparisonInput, interval: Interval = extent(data)) => ({ data, interval, origin: 'synthetic' });
describe('pre–post comparisons of final recorded measurements', () => {
  it('preserves sampling policy in both formats and flags a mixed decoder pair', () => {
    const data = record([0,100,200], [30,40,50]);
    const side = (samplingPolicy: string) => choose(adaptSession({ ...data, run:{ ...data.run, samplingPolicy } }));
    const result = compare(side('element-seek-v1'), side('nearest-pts-half-period-v1'), 'knee.left');
    expect(result.before.source.samplingPolicy).toBe('element-seek-v1');
    expect(result.after.source.samplingPolicy).toBe('nearest-pts-half-period-v1');
    expect(result.warnings.join('')).toContain('取樣方式不同');
    expect(comparisonCsv(result)).toContain('samplingPolicy');
    expect(comparisonCsv(result)).toContain('nearest-pts-half-period-v1');
  });
  const raw = record([100,200,300,500], [22,0,null,40]);
  const a = choose(adaptSession(raw));
  const b = choose(adaptSession(record([0,200,400,600,800], [10,20,55,40,5], 5)), { startMs: 150, endMs: 610 });
  it('retains source times, gaps, valid zeros, independent intervals and denominators', () => {
    const before = JSON.stringify(raw);
    const r = compare(a,b,'knee.left');
    expect(r.before.stats).toEqual({ maxDeg:40, minDeg:0, romDeg:40, valid:3, total:4, validRate:.75, durationMs:400, gaps:1 });
    expect(r.after.stats).toEqual({ maxDeg:55, minDeg:20, romDeg:35, valid:3, total:3, validRate:1, durationMs:460, gaps:0 });
    expect(r.before.samples.map(s=>[s.sourceTimeMs,s.valueDeg])).toEqual([[100,22],[200,0],[300,null],[500,40]]);
    expect(r.before.samples[2]!.invalidReasons).toEqual(['low-confidence']);
    expect(r.before.warnings.join(' ')).toMatch(/無效.*缺口/);
    expect(r.change).toEqual({peakDeg:15,minDeg:20,romDeg:-5});
    expect(compare(b,a,'knee.left').change).toEqual({peakDeg:-15,minDeg:-20,romDeg:5});
    expect(JSON.stringify(raw)).toBe(before);
  });
  it('plots each interval from its own selected start so different recording times overlay', () => {
    const r = compare(a,b,'knee.left');
    expect(chartPoints(r.after).map(p => [p.x,p.deg])).toEqual([[0.05,20],[0.25,55],[0.45,40]]);
    const before = chartPoints(r.before);
    expect(before[0]).toEqual({x:0,deg:22});
    // The 200 ms gap at 10 Hz is broken by a null halfway, on the same shifted axis.
    expect(before.at(-2)!.x).toBeCloseTo(0.3, 12);
    expect(before.at(-2)!.deg).toBeNull();
    expect(before.at(-1)).toEqual({x:0.4,deg:40});
  });
  it('uses the selected joint, side and definition', () => {
    expect(compare(a,b,'knee.right').before.stats.maxDeg).toBe(13);
    expect(compare(a,b,'hip.left').before.stats.maxDeg).toBe(76);
    expect(compare(a,b,'hip.right').before.stats.maxDeg).toBe(58);
    expect(compare(a,b,'trunkLean.midline').before.measurement.definition).toBe('trunk-lean-image-vertical-v1');
  });
  it('does not use the automatic or raw angles after a manual veto in a legacy Session', () => {
    const research = syntheticResearch('full-frame-single', [humanPose()]);
    research.samples[0] = applyReview(research.samples[0]!, { label:'wrong-target', reviewerId:'synthetic', identityId:'unknown' });
    const legacy = adaptSession(research);
    expect(legacy.frames[0]!.angles['knee.left']?.valueDeg).toBeNull();
    expect(legacy.frames[0]!.review).toBe('wrong-target');
    expect(() => compare(choose(legacy),b,'hip.left')).toThrow(/都必須/);
  });
  it('reports empty, all-invalid and single-observation intervals', () => {
    for (const [startMs,endMs,n] of [[220,250,0],[300,300,1]] as const) {
      const r = compare(choose(a.data,{ startMs,endMs }),b,'knee.left');
      expect(r.before.stats).toMatchObject({valid:0,total:n,validRate:n ? 0 : null,maxDeg:null,minDeg:null,romDeg:null});
      expect(r.change).toEqual({peakDeg:null,minDeg:null,romDeg:null});
    }
    expect(compare(choose(a.data,{startMs:100,endMs:100}),b,'knee.left').before.stats).toMatchObject({maxDeg:22,romDeg:null});
    for (const range of [{startMs:0,endMs:500},{startMs:300,endMs:200},{startMs:NaN,endMs:300}])
      expect(() => compare(choose(a.data,range),b,'knee.left')).toThrow(/起點/);
  });
  it('counts an absent joint in a recorded frame as missing', () => {
    const input = structuredClone(raw);
    const result = adaptSession({ ...input, samples: input.samples.map((s,i) => i === 1 ? { ...s, posture: undefined } : s) });
    expect(compare(choose(result),b,'hip.left').before.stats).toMatchObject({valid:3,total:4});
  });
  it('blocks mixed definitions, spaces, within-series changes and pipelines', () => {
    for (const extra of [{angleDefinitionVersion:'other-v2'},{angleDefinitionVersion:undefined},{measurementSpace:'model-estimated-3d',measurementMethod:'image-plane-geometry'},{measurementMethod:'mapped-test-method'}]) {
      const input = adaptSession({ ...raw, metadata:{...raw.metadata,...extra} });
      expect(() => compare(a,choose(input),'knee.left')).toThrow(/方法或角度定義/);
    }
    const multi = adaptSession(syntheticResearch('full-frame-multi', [humanPose()]));
    expect(() => compare(a,choose(multi),'knee.left')).toThrow(/管線/);
    expect(() => adaptSession({ ...raw, samples: raw.samples.map((s,i) => i === 1 ? {...s,left:{...s.left,measurementSpace:'model-estimated-3d'}} : s) })).toThrow(/多種/);
  });
  it('rejects corrupt, unsupported, empty or nonmonotonic research files', () => {
    for (const input of ['', '{','null','[]',JSON.stringify({...raw, metadata:{schemaVersion:'11'}}),
      JSON.stringify({...raw,samples:[]}),JSON.stringify({...raw,samples:[...raw.samples].reverse()}),
      JSON.stringify({...raw,samples:[{sourceTimeMs:0,left:{valid:true,rawAngleDeg:null}}]})])
      expect(() => importResearch(input)).toThrow();
  });
  it('exports both sources, methods, versions, denominators, actual samples and signed changes', () => {
    const input = adaptSession({ ...raw, metadata:{...raw.metadata,model:undefined} });
    const r = compare(choose(input),b,'knee.left');
    expect(JSON.parse(JSON.stringify(r)).before.source).toMatchObject({schemaVersion:'10',assetSha256:'unknown',applicationVersion:raw.metadata.applicationVersion});
    expect(r.warnings.join(' ')).toMatch(/模型/);
    const csv = comparisonCsv(r);
    expect(csv.trim().split('\r\n')).toHaveLength(3);
    expect(csv).toContain('"recorded_samples"');
    expect(csv).toContain('"pre-post-comparison-v2","after"');
    expect(csv).toContain('"after-minus-before","15","-5","20"');
    expect(csv).toContain('"min_change_deg"');
    expect(JSON.stringify(r)).not.toMatch(/landmarks|candidates|reviewerId/);
  });
});

describe('automatic pre/post squat report', () => {
  const wave = [5,5,5,5,12,24,42,62,75,75,62,42,24,12,5,5,5,5];
  const fixture = (id: string, offset: number, shift: number, step: number, shifts = [shift]) => {
    const vals = shifts.flatMap(extra=>wave.map(v=>180-v-(v>12?extra:0)));
    const raw = record(vals.map((_,i)=>offset+i*step), vals,1000/step);
    const data = adaptSession({ ...raw, run:{...raw.run,sourceSha256:'fixture-'+id}, samples:raw.samples.map(s=>({...s,requestedTimeMs:s.sourceTimeMs})),
      metadata: {...raw.metadata, sessionId:id, inputKind:'video', view:'side', protocol:'single-squat',
        qcPolicyVersion:'fixture-qc', model: {...raw.metadata.model, assetSha256:'fixture-model', packageVersion:'fixture-package'} } });
    return choose(data);
  };
  const a = fixture('a', 500, 0, 100), b = fixture('b', 2200, 10, 200);
  const run = (x = a, y = b) => compare(x,y,'knee.left','synthetic',{method:'auto-squat'});
  it('can compare an irregular recording with a real image near the target, never across missing slots', async () => {
    const clip = fixture('variable-rate', 0, 0, 100);
    const select = async (missing: number[]) => {
      async function* frames() {
        for (let i = 0; i < wave.length * 3; i++) {
          if (!missing.includes(i)) yield { timestamp:i/30, close() {} };
        }
      }
      const out: ComparisonInput['frames'] = [];
      await sampleOnGrid(frames(),10,wave.length, (_, i, sourceTimeMs) => {
        out.push({ ...clip.data.frames[i]!, sourceTimeMs, timeBasis:'presentation' });
      });
      return choose({ ...clip.data, frames:out });
    };
    // With frames 23–24 absent, a backward seek at 800 ms lands on 733.333 ms.
    // The real image at 833.333 ms is closer and keeps both adjacent intervals under 150 ms.
    const variable = await select([23,24]);
    expect(variable.data.frames[8]).toMatchObject({ requestedTimeMs:800, sourceTimeMs:833.333 });
    expect(run(variable,b).before.stats.gaps).toBe(0);
    const hole = await select([22,23,24,25,26,27,28]);
    expect(hole.data.frames.some(s=>s.requestedTimeMs===800)).toBe(false);
    expect(() => run(hole,b)).toThrow(/取樣缺口/);
    for (const failedRole of ['before','after'] as const) {
      const pair = failedRole === 'before' ? [hole,b] as const : [b,hole] as const;
      expect(() => run(...pair)).toThrow(expect.objectContaining({
        failedRole, sourceGaps:1, details:expect.arrayContaining([expect.stringContaining('取樣跳了')]),
      }));
    }
    expect(() => run(a,a)).toThrow(expect.objectContaining({failedRole:undefined}));
  });
  it('keeps intact repetitions from opposite ends of the two videos and separates whole-file and selection gaps', () => {
    const partial = (id:string, missing:number[]) => {
      const clip = fixture(id,0,0,100,[0,10]);
      const frames = clip.data.frames.filter((_,i) => !missing.some(start => i >= start && i < start + 5));
      return choose({ ...clip.data, frames });
    };
    const pre = partial('pre',[7]), post = partial('post',[25]);
    const set = compareSquatSeries(pre,post,'knee.left');
    expect(set.sourceGaps).toEqual({before:1,after:1});
    expect(set.before.repetitions.map(r => r.bottomMs)).toEqual([2600]);
    expect(set.after.repetitions.map(r => r.bottomMs)).toEqual([800]);
    const report = set.reportFor();
    for (const role of ['before','after'] as const) {
      expect(report[role].stats.gaps).toBe(0);
      expect(report[role].samples.every(s => s.valid && !s.gapBefore)).toBe(true);
      expect(report.squatSet?.[role].excluded.filter(s => s.kind === 'tracking-gap')).toHaveLength(1);
    }
    expect(report.squatSet).not.toHaveProperty('sourceGaps');
    expect(() => run(pre,partial('broken',[7,25]))).toThrow(expect.objectContaining({failedRole:'after',sourceGaps:2}));
    const uncertain = fixture('invalid',0,0,100);
    const frames = uncertain.data.frames.map((f,i) => i === 8
      ? { ...f, angles:{...f.angles, 'knee.left':{ valueDeg:null, invalidReasons:['unreliable'] }} } : f);
    expect(() => run(choose({...uncertain.data,frames}),post)).toThrow(expect.objectContaining({failedRole:'before',sourceGaps:0}));
  });
  it('automatically crops, maps both squat alignment events to 50% and preserves degree changes', () => {
    const report = run();
    expect(report.alignment).toMatchObject({method:'auto-squat',detector:{version:'squat-knee-reps-v5'},event:{
      before:{sourceTimeMs:1300,confirmedBy:'algorithm'},after:{sourceTimeMs:3800,confirmedBy:'algorithm'}}});
    expect(report.before.interval).toEqual({startMs:900,endMs:1800});
    expect(report.after.interval).toEqual({startMs:3000,endMs:4800});
    expect(report.before.samples.find(s=>s.sourceTimeMs===1300)?.alignedTime).toBe(50);
    expect(report.after.samples.find(s=>s.sourceTimeMs===3800)?.alignedTime).toBe(50);
    expect(report.before.stats.minDeg).toBe(105);
    expect(report.after.stats.minDeg).toBe(95);
    expect(report.flexionProxyChangeDeg).toBe(10);
    expect(report.change.romDeg).toBe(10);
    expect(run(b,a).change.romDeg).toBe(-10);
    expect(comparisonCsv(report)).toContain('squat-knee-reps-v5');
  });
  it('keeps a squat whose start is not visible for peak flexion only', () => {
    // Before: tracking starts partway down (first 7 samples missing), so the stance is never seen.
    const late = (() => {
      const clip = fixture('late',0,0,100,[0,10]);
      return choose({ ...clip.data, frames: clip.data.frames.slice(7) });
    })();
    const set = compareSquatSeries(late,fixture('full',0,0,100,[0,10]),'knee.left');
    expect(set.before.repetitions.map(r => r.incomplete)).toEqual([{ start:'unseen' }, undefined]);
    expect(set.before.repetitions[0]!.romDeg).toBeNull();
    expect(set.before.repetitions[0]!.peakFlexionDeg).not.toBeNull();
    // ROM median uses only the complete squat; peak flexion uses both.
    expect(set.before.medianRomDeg).toBe(set.before.repetitions[1]!.romDeg);
    expect(incompleteText(set)).toContain('前測 1 次、後測 0 次');
    const report = set.reportFor(1,1);
    expect(report.change.romDeg).toBeNull();
    expect(report.change.peakDeg).toBeNull();
    expect(report.change.minDeg).not.toBeNull();
    expect(report.before.stats.romDeg).toBeNull();
    expect(report.warnings).toContain('前測所選的這次' + INCOMPLETE_NOTE.slice(2));
    expect(set.reportFor(2,1).warnings.some(w => w.endsWith(INCOMPLETE_NOTE.slice(2)))).toBe(false);
  });
  it('distinguishes the aligned squat plateau from the smallest individual angle in the same rep', () => {
    const frames = a.data.frames.map(f => f.sourceTimeMs === 1400
      ? { ...f, angles: { ...f.angles, 'knee.left': { valueDeg: 101, invalidReasons: [] } } }
      : f);
    const report = run({ ...a, data: { ...a.data, frames } });
    expect(report.before.samples.find(s => s.alignedTime === 50)).toMatchObject({ sourceTimeMs: 1300, valueDeg: 105 });
    expect(report.before.stats.minDeg).toBe(101);
    expect(report.alignment.event?.name).toBe('蹲底對齊');
    expect(comparisonCsv(report)).toContain('"蹲底對齊","1300","algorithm"');
  });
  it('compares medians of uneven sets without inventing one-to-one pairing', () => {
    const x = fixture('set-a',0,0,100,[0,10,30]);
    const y = fixture('set-b',3000,0,100,[20,30]);
    const set = compareSquatSeries(x,y,'knee.left');
    expect(set.before.repetitions).toHaveLength(3);
    expect(set.after.repetitions).toHaveLength(2);
    expect(set.medianPeakFlexionChangeDeg).toBe(15);
    expect(set.medianRomChangeDeg).toBe(15);
    const pair = set.reportFor(3,1);
    expect(pair.squatSet?.selected).toEqual({before:3,after:1});
    expect(pair.flexionProxyChangeDeg).toBe(-10);
    expect(comparisonCsv(pair)).toContain('set_median_peak_flexion_change_deg');
  });
  it('preserves identity/joint QC revisions and rejects automatic comparison when they differ', () => {
    const raw = record([0,100],[175,145]);
    const data = adaptSession({...raw,trackingPolicy:{version:'same-v4',identityPolicy:'v7',jointPolicy:'joint-v2'}});
    expect(data.source).toMatchObject({trackingPolicyVersion:'same-v4',identityPolicyVersion:'v7',jointPolicyVersion:'joint-v2'});
    const before = {...a,data:{...a.data,source:{...a.data.source,identityPolicyVersion:'v7',jointPolicyVersion:'joint-v2'}}};
    const after = {...b,data:{...b.data,source:{...b.data.source,identityPolicyVersion:'v8',jointPolicyVersion:'joint-v2'}}};
    expect(()=>run(before,after)).toThrow(/品質規則/);
    const manual = compare(before,after,'knee.left');
    expect(manual.warnings.join(' ')).toMatch(/QC 規則不同/);
    expect(manual.after.source.identityPolicyVersion).toBe('v8');
    expect(comparisonCsv(manual)).toContain('"jointPolicyVersion"');
  });
  it('blocks same recordings, viewpoint mismatch and mixed model fingerprints', () => {
    expect(()=>run(a,a)).toThrow(/不同的錄影/);
    expect(()=>run(a,{...b,data:{...b.data,source:{...b.data.source,view:'front'}}})).toThrow(/視角/);
    expect(()=>run(a,{...b,data:{...b.data,source:{...b.data.source,assetSha256:'other-model'}}})).toThrow(/同一版本/);
  });
});
