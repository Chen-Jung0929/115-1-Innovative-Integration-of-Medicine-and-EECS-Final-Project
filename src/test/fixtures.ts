import type { Landmark, Sample } from '../domain/analysis';
import type { SubjectSelection, TrackingQuality } from '../domain/tracking';
export const selection: SubjectSelection = {id:'synthetic-selection',method:'manual-fixed-roi',referenceTimeMs:0,keyframes:[],interpolation:'linear-source-pixels-v1',revision:1,correctionSource:'initial-selection',parentSelectionId:null,roi:{x:0,y:0,width:320,height:180}};
export const accepted: TrackingQuality = {state:'TRACKING',accepted:true,identity:'consistent-unverified',landmarkConfidence:'sufficient',plausibility:'plausible',continuity:'initial',reasons:[]};
export function humanPose(dx=0): Landmark[] {
  const p:Landmark[]=Array.from({length:33},()=>({x:.5+dx,y:.4,visibility:1}));
  for(const [i,x,y] of [[11,.4,.2],[12,.6,.2],[23,.4,.5],[24,.6,.5],[25,.4,.7],[26,.6,.7],[27,.4,.9],[28,.6,.9]]) p[i!]={x:x!+dx,y:y!,visibility:1};
  return p;
}
export function makeSample(overrides: Partial<Sample> = {}): Sample {
  const left=overrides.left??{valid:true,rawAngleDeg:180,invalidReasons:[]};
  const right=overrides.right??{valid:true,rawAngleDeg:180,invalidReasons:[]};
  return {search:null,roi:selection.roi,roiSource:'fixed',roiUpdateReason:'manual-fixed-roi',manualKeyframeId:null,decode:{sourceTimeMs:0,timeBasis:'presentation',method:'callback',warnings:[]},sampleIndex:0,requestedTimeMs:0,sourceTimeMs:0,landmarks:humanPose(),candidates:[],tracking:accepted,rawAngles:{left,right},automaticAngles:{left,right},left,right,...overrides};
}

const rad = (d: number) => d * Math.PI / 180;
/**
 * Side-view pose (ADR-100 fixtures) in pixels of a 1000×1000 source (converted to normalized landmarks). The person faces +x unless
 * `facing` is −1 (then every x is mirrored about the image centre). Left = near side (visibility 0.95),
 * right = far side (0.6, still above the 0.5 landmark gate). kneeFlexDeg / hipFlexDeg follow the clinical
 * convention: positive = flexion, negative = hyperextension / extension.
 */
export function sideViewPose({ kneeFlexDeg = 0, hipFlexDeg = 0, trunkLeanDeg = 0, facing = 1, view = 'side', foot = 70, noseAhead = 30 }: { kneeFlexDeg?: number; hipFlexDeg?: number; trunkLeanDeg?: number; facing?: 1 | -1; view?: 'side' | 'frontal' | 'oblique'; foot?: number; noseAhead?: number } = {}): Landmark[] {
  const hip = { x: 500, y: 500 }, thigh = 200, shank = 200, torso = 200;
  // Trunk leans forward (toward +x) by trunkLeanDeg; thigh is rotated forward from the trunk extension by hipFlexDeg.
  const trunkDir = { x: Math.sin(rad(trunkLeanDeg)), y: -Math.cos(rad(trunkLeanDeg)) }; // hip → shoulder
  const shoulder = { x: hip.x + trunkDir.x * torso, y: hip.y + trunkDir.y * torso };
  const ext = { x: -trunkDir.x, y: -trunkDir.y }; // extension of shoulder → hip
  const rot = (v: { x: number; y: number }, deg: number) => ({ x: v.x * Math.cos(rad(deg)) - v.y * Math.sin(rad(deg)), y: v.x * Math.sin(rad(deg)) + v.y * Math.cos(rad(deg)) });
  // In image coords (y down), a negative rotation of a downward vector swings it toward +x (anterior).
  const thighDir = rot(ext, -hipFlexDeg);
  const knee = { x: hip.x + thighDir.x * thigh, y: hip.y + thighDir.y * thigh };
  const shankDir = rot(thighDir, kneeFlexDeg); // positive swings the ankle toward −x (posterior)
  const ankle = { x: knee.x + shankDir.x * shank, y: knee.y + shankDir.y * shank };
  const heel = { x: ankle.x - 15, y: ankle.y + 20 }, toe = { x: ankle.x - 15 + foot, y: ankle.y + 20 };
  const ear = { x: shoulder.x, y: shoulder.y - 50 }, nose = { x: ear.x + noseAhead, y: ear.y + 10 };
  const lm: Landmark[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.1 }));
  const put = (i: number, p: { x: number; y: number }, visibility: number) => { lm[i] = { x: (facing === 1 ? p.x : 1000 - p.x) / 1000, y: p.y / 1000, visibility }; };
  const spread = view === 'frontal' ? 90 : view === 'oblique' ? 42 : 3; // shoulder/hip half width in px → view ratio 0.9 / 0.42 / 0.015
  put(0, nose, 0.99); put(7, ear, 0.95); put(8, ear, 0.4);
  for (const [i, p, v] of [[11, shoulder, 0.95], [23, hip, 0.95], [25, knee, 0.95], [27, ankle, 0.95], [29, heel, 0.95], [31, toe, 0.95]] as const) put(i, { x: p.x + (view === 'side' ? 0 : spread), y: p.y }, v);
  for (const [i, p, v] of [[12, shoulder, 0.6], [24, hip, 0.6], [26, knee, 0.6], [28, ankle, 0.6], [30, heel, 0.6], [32, toe, 0.6]] as const) put(i, { x: p.x + (view === 'side' ? spread : -spread), y: p.y }, v);
  return lm;
}
