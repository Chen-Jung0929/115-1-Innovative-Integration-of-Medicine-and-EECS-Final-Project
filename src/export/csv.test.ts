import { makeSample, selection } from '../test/fixtures';
import { expect, it } from 'vitest';
import { toCsv } from './csv';
import type { Session } from '../domain/analysis';
const session: Session = {
  analysisRevision:{parentSessionId:null,selectionRevision:1,correctionSource:'initial-selection'},subjectSelection:selection,trackingPolicy:{version:'test'},sourceFilename:'=SUM(1,2)".mp4',durationMs:1000,samplingHz:5,
  metadata:{schemaVersion:'2',sessionId:'synthetic-test',sourceId:'synthetic-fixture',inputKind:'video',sourceWidthPx:200,sourceHeightPx:100,inferenceMirrored:false,displayMirrored:false,model:{packageVersion:'test-only',assetId:'test',assetSha256:'test-hash',delegate:'CPU'},angleDefinitionVersion:'knee-image-interior-v1',qcPolicyVersion:'test',applicationVersion:'test',createdAtUtc:'2026-11-16T00:00:00Z'},
  samples:[makeSample({sampleIndex:0,requestedTimeMs:0,sourceTimeMs:0,landmarks:[],left:{valid:true,rawAngleDeg:0,invalidReasons:[]},right:{valid:false,rawAngleDeg:null,invalidReasons:['missing-landmark']}})],
};
it('serializes one row per side, preserves valid zero and null invalid measurement', () => {
  const rows=toCsv(session).split('\r\n');
  expect(rows).toHaveLength(4);
  expect(rows[0]).toContain('source_time_ms'); expect(rows[0]).toContain('model_asset_sha256');
  expect(rows[1]).toContain('"left","0","180","true",""');
  expect(rows[2]).toContain('"right","","","false","missing-landmark"');
});
it('quotes comma / quotes and neutralizes spreadsheet formula filenames', () => {
  expect(toCsv(session)).toContain('"\'=SUM(1,2)"".mp4"');
});
it('keeps metadata and definition identity on exported rows', () => {
  expect(toCsv(session)).toContain('knee-image-interior-v1'); expect(toCsv(session)).toContain('knee-flexion-proxy-180-minus-interior-v1');
  expect(toCsv(session)).toContain('test-only'); expect(toCsv(session)).toContain('test-hash');
});

it('exports human-rejected angles as invalid while retaining automatic decisions and ROI',async()=>{
 const {applyReview}=await import('../validation/targetMetrics');
 const reviewed=applyReview(session.samples[0]!,{label:'wrong-target',identityId:'person-B',reviewerId:'rater-A'});
 const csv=toCsv({...session,samples:[reviewed]});
 expect(csv).toContain('"left","","","false","identity-uncertain"');
 expect(csv).toContain('"wrong-target","person-B","rater-A"');
 expect(csv).toContain('"synthetic-selection"');expect(reviewed.automaticAngles.left.valid).toBe(true);
 expect(csv.split('\r\n')[0]).toContain('ungated_geometric_angle_deg');
});
it('serializes actual per-sample ROI and state rather than reusing the initial session crop',()=>{
 const second=makeSample({sampleIndex:1,requestedTimeMs:200,sourceTimeMs:200,roi:{x:20,y:10,width:160,height:100},roiSource:'adaptive',roiUpdateReason:'bounded-torso-margin-smoothed'});
 const rows=toCsv({...session,samples:[session.samples[0]!,second]}).replace(/^\uFEFF/,'').trim().split('\r\n').map(line=>[...line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g)].map(match=>match[1]!.replaceAll('""','"')));
 const header=rows[0]!;const row=Object.fromEntries(header.map((name,i)=>[name,rows[3]![i]]));
 expect(row.roi_x).toBe('20');expect(row.roi_width).toBe('160');expect(row.roi_source).toBe('adaptive');expect(row.tracking_state).toBe('TRACKING');
 expect(row.source_time_ms).toBe('200');expect(row.timestamp_basis).toBe('presentation');
});

it('adds hip, trunk lean and knee–toe rows only when posture metrics exist',async()=>{
 const {measurePosture}=await import('../biomechanics/posture');
 const {humanPose}=await import('../test/fixtures');
 const pose=humanPose();pose[31]={x:.4,y:.95,visibility:1};pose[32]={x:.6,y:.95,visibility:1};
 const raw=measurePosture(pose,200,100);
 const final={...raw,hip:{...raw.hip,right:{valid:false as const,rawAngleDeg:null,invalidReasons:['low-confidence'] as ['low-confidence']}}};
 const sample=makeSample({posture:{raw,automatic:final,final}});
 const rows=toCsv({...session,samples:[sample]}).replace(/^\uFEFF/,'').trim().split('\r\n').map(line=>[...line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g)].map(match=>match[1]!.replaceAll('""','"')));
 const header=rows[0]!;const get=(r:number)=>Object.fromEntries(header.map((name,i)=>[name,rows[r]![i]]));
 expect(rows).toHaveLength(8);
 expect(rows.slice(1).map(r=>[r[5],r[6]])).toEqual([['knee','left'],['knee','right'],['hip','left'],['hip','right'],['trunk_lean','midline'],['knee_toe_offset','left'],['knee_toe_offset','right']]);
 expect(get(3).raw_angle_deg).toBe('180');expect(get(3).provisional_flexion_proxy_deg).toBe('0');expect(get(3).angle_definition_version).toBe('hip-image-interior-v1');expect(get(3).metric_unit).toBe('deg');
 expect(get(4).valid).toBe('false');expect(get(4).raw_angle_deg).toBe('');expect(get(4).invalid_reason).toBe('low-confidence');expect(get(4).ungated_geometric_angle_deg).toBe('180');
 expect(get(5).raw_angle_deg).toBe('0');expect(get(5).angle_definition_version).toBe('trunk-lean-image-vertical-v1');expect(get(5).joint_qc_state).toBe('');
 expect(get(6).raw_angle_deg).toBe('');expect(get(6).metric_value).toBe('0');expect(get(6).metric_unit).toBe('hip-width');expect(get(6).ungated_metric_value).toBe('0');expect(get(6).angle_definition_version).toBe('knee-toe-plumb-offset-hip-width-image-v1');
 expect(get(1).metric_value).toBe(get(1).raw_angle_deg);
});

it('ADR-100: exports the clinical signed flexion next to the unchanged interior angle', async () => {
 const {measurePosture}=await import('../biomechanics/posture');
 const {kneeAngle}=await import('../biomechanics/knee');
 const {sideViewPose}=await import('../test/fixtures');
 const pose=sideViewPose({kneeFlexDeg:-5,hipFlexDeg:-10});
 const raw=measurePosture(pose,1000,1000);
 const angles={left:kneeAngle(pose,'left',1000,1000),right:{valid:false as const,rawAngleDeg:null,invalidReasons:['low-confidence'] as ['low-confidence']}};
 const sample=makeSample({landmarks:pose,left:angles.left,right:angles.right,rawAngles:angles,automaticAngles:angles,posture:{raw,automatic:raw,final:raw}});
 const big={...session,metadata:{...session.metadata,sourceWidthPx:1000,sourceHeightPx:1000},samples:[sample]};
 const rows=toCsv(big).replace(/^﻿/,'').trim().split('\r\n').map(line=>[...line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g)].map(match=>match[1]!.replaceAll('""','"')));
 const header=rows[0]!;const get=(r:number)=>Object.fromEntries(header.map((name,i)=>[name,rows[r]![i]]));
 expect(header.slice(-3)).toEqual(['clinical_flexion_deg','clinical_flexion_signed','clinical_flexion_definition_version']);
 expect(Number(get(1).raw_angle_deg)).toBeCloseTo(175,6);expect(Number(get(1).provisional_flexion_proxy_deg)).toBeCloseTo(5,6);
 expect(Number(get(1).clinical_flexion_deg)).toBeCloseTo(-5,6);expect(get(1).clinical_flexion_signed).toBe('true');expect(get(1).clinical_flexion_definition_version).toBe('knee-flexion-clinical-signed-v1');
 expect(get(2).clinical_flexion_deg).toBe('');expect(get(2).clinical_flexion_signed).toBe('');expect(get(2).clinical_flexion_definition_version).toBe('');
 expect(Number(get(3).clinical_flexion_deg)).toBeCloseTo(-10,6);expect(get(3).clinical_flexion_definition_version).toBe('hip-flexion-clinical-signed-v1');
 expect(get(5).clinical_flexion_deg).toBe('');expect(get(6).clinical_flexion_definition_version).toBe('');
});
it('ADR-100: a non-side view exports the unsigned value with the old proxy definition', () => {
 const rows=toCsv(session).replace(/^﻿/,'').trim().split('\r\n').map(line=>[...line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g)].map(match=>match[1]!.replaceAll('""','"')));
 const header=rows[0]!;const row=Object.fromEntries(header.map((name,i)=>[name,rows[1]![i]]));
 expect(row.clinical_flexion_deg).toBe('180');expect(row.clinical_flexion_signed).toBe('false');expect(row.clinical_flexion_definition_version).toBe('knee-flexion-proxy-180-minus-interior-v1');
});
it('ADR-101: optional pelvic tilt change rows carry the value, the body size used, and a reason when missing', () => {
 const pelvic = new Map([[0, { changeDeg: 4.5, reason: null }]]);
 const rows = toCsv(session, { pelvic, body: { heightCm: 172, massKg: 66 } }).replace(/^﻿/, '').trim().split('\r\n').map(line => [...line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g)].map(match => match[1]!.replaceAll('""', '"')));
 const header = rows[0]!; const get = (r: number) => Object.fromEntries(header.map((name, i) => [name, rows[r]![i]]));
 expect(get(3).joint).toBe('pelvic_tilt_change'); expect(get(3).metric_value).toBe('4.5'); expect(get(3).metric_unit).toBe('deg-change-from-standing');
 expect(get(3).angle_definition_version).toBe('pelvic-tilt-change-from-standing-v1;height_cm=172;mass_kg=66'); expect(get(3).raw_angle_deg).toBe('');
 expect(toCsv(session, { pelvic, body: { heightCm: 172, massKg: 66 }, oblique: new Set([0]) })).toContain('mass_kg=66;view=oblique;reference_only"'); // ADR-168
 const missing = toCsv(session, { pelvic: new Map([[0, { changeDeg: null, reason: 'not-side' as const }]]), body: { heightCm: 170, massKg: 65 } });
 expect(missing).toContain('"pelvic_tilt_change","midline","","","false","unsupported-view"');
 expect(toCsv(session)).not.toContain('pelvic_tilt_change');
});
