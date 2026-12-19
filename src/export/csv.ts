import type { Session } from '../domain/analysis';
import { flexionProxy } from '../biomechanics/knee';
import { PROXY_DEFINITION } from '../domain/analysis';
import type { AngleValue, AnatomicalSide, ScalarValue } from '../domain/measurement';
import { POSTURE_POLICY, hipFlexionProxy } from '../biomechanics/posture';
import { clinicalFlexion, type ClinicalFlexion } from '../biomechanics/clinicalFlexion';
import { LATERAL_POLICY } from '../biomechanics/lateral';
import { shankLean } from '../motion/frontalTimeline';
import { LIVE_ANGLES_POLICY } from '../motion/liveAngles';
import { UPLOAD_ANGLES_VERSION, type ShownAngles } from '../motion/shownAngles';
import { PELVIC_TILT_POLICY, type BodySize, type PelvicPoint } from '../motion/pelvicTilt';
type Validity = AngleValue | ScalarValue;
/** One exported measurement row; knee rows keep their original column meaning. */
interface MetricRow { joint: string; side: string; angle: number | null; proxy: number | null; final: Validity; raw: Validity; auto: Validity; rawValue: number | null; angleDefinition: string; proxyDefinition: string; qc: AnatomicalSide | null; value: number | null; unit: 'deg' | 'hip-width' | 'deg-change-from-standing'; clinical?: ClinicalFlexion | null }
function cell(value: string | number | boolean | null): string {
  // Text that spreadsheet software could execute is explicitly neutralized.
  let text = value === null ? '' : String(value);
  if (typeof value === 'string' && /^[\s]*[=+@-]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}
export function serializeCsv(rows:readonly(readonly(string|number|boolean|null)[])[]):string {
  return '\uFEFF'+rows.map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n';
}
/** extras.pelvic (ADR-101, experimental): one 'pelvic_tilt_change' row per sample, value in metric_value; definition carries the body size used. */
export function toCsv(session: Session, extras?: { /** ADR-170: the numbers on the upload page. Live samples carry their own. */ shown?: ReadonlyMap<number, ShownAngles>; pelvic?: ReadonlyMap<number, PelvicPoint> | null; body?: BodySize; /** ADR-168: samples filmed obliquely, marked as reference only. */ oblique?: ReadonlySet<number> }): string {
  const run=session.run??session.qcReplay?.detectionRun;
  const header = ['session_id', 'source_filename', 'source_time_ms', 'requested_time_ms', 'sample_index', 'joint', 'side', 'raw_angle_deg', 'provisional_flexion_proxy_deg', 'valid', 'invalid_reason', 'angle_definition_version', 'proxy_definition_version', 'model_version', 'model_asset_sha256', 'qc_policy_version', 'schema_version', 'sampling_hz', 'selection_id', 'roi_x', 'roi_y', 'roi_width', 'roi_height', 'tracking_identity', 'tracking_reasons', 'landmark_confidence', 'anatomical_plausibility', 'temporal_continuity', 'ungated_geometric_angle_deg', 'auto_valid', 'auto_invalid_reason', 'human_label', 'human_identity_id', 'reviewer_id', 'tracking_policy_version', 'ungated_invalid_reason', 'timestamp_basis', 'decode_method', 'decode_warnings', 'roi_source', 'roi_update_reason', 'manual_keyframe_id', 'selection_revision', 'parent_session_id', 'tracking_state', 'full_frame_search_status', 'pipeline_id', 'inference_space', 'num_poses', 'source_sha256', 'comparison_id', 'selected_candidate_index', 'proposed_candidate_index', 'subject_selection_reason', 'analysis_duration_ms', 'target_reference_x', 'target_reference_y', 'target_reference_width', 'target_reference_height','subject_tracking_accepted','joint_qc_state','joint_qc_valid','joint_qc_reasons','joint_recovery_confirmations','qc_replay_strategy','metric_value','metric_unit','ungated_metric_value','clinical_flexion_deg','clinical_flexion_signed','clinical_flexion_definition_version'];
  // ADR-169, 170: what the page showed, next to the 2D columns above, which keep their meaning. Same columns for live and upload.
  const shownOf = (s: Session['samples'][number]): ShownAngles | undefined => s.liveAngles ?? extras?.shown?.get(s.sampleIndex);
  const live = !!extras?.shown || session.samples.some(s => s.liveAngles);
  const pelvic = extras?.pelvic, body = extras?.body;
  if (live) header.push('shown_deg', 'shown_source', 'shown_view', 'shown_version');
  const gaps = session.liveFrameGaps ?? [];
  if (gaps.length) header.push('gap_policy_version', 'gap_threshold_ms', 'gap_after_sample_index',
    'gap_after_source_time_ms', 'gap_resume_source_time_ms', 'gap_wall_duration_ms');
  const rows: (string | number | boolean | null)[][] = [header];
  const m = session.metadata;
  const row = (s: Session['samples'][number], x: MetricRow) => [m.sessionId, session.sourceFilename, s.sourceTimeMs, s.requestedTimeMs, s.sampleIndex, x.joint, x.side, x.angle, x.proxy, x.final.valid, x.final.invalidReasons.join('|'), x.angleDefinition, x.proxyDefinition, m.model.packageVersion, m.model.assetSha256, m.qcPolicyVersion, m.schemaVersion, session.samplingHz, session.subjectSelection.id, s.roi.x, s.roi.y, s.roi.width, s.roi.height, s.tracking.identity, s.tracking.reasons.join('|'), s.tracking.landmarkConfidence, s.tracking.plausibility, s.tracking.continuity, x.rawValue, x.auto.valid, x.auto.invalidReasons.join('|'), s.review?.label ?? '', s.review?.identityId ?? '', s.review?.reviewerId ?? '', String(session.trackingPolicy.version), x.raw.invalidReasons.join('|'), s.decode.timeBasis, s.decode.method, s.decode.warnings.join('|'),s.roiSource,s.roiUpdateReason,s.manualKeyframeId,session.analysisRevision.selectionRevision,session.analysisRevision.parentSessionId,s.tracking.state,s.search?.status??'',run?.pipeline.id??'legacy-roi-crop',run?.inputSpace??'roi-crop',run?.pipeline.numPoses??1,run?.sourceSha256??'',run?.comparisonId??'',s.subjectDecision?.selectedIndex??null,s.subjectDecision?.proposedIndex??null,s.subjectDecision?.reason??'',session.run?.analysisDurationMs??null,s.targetReferenceRoi?.x??null,s.targetReferenceRoi?.y??null,s.targetReferenceRoi?.width??null,s.targetReferenceRoi?.height??null,s.tracking.accepted,x.qc?s.tracking.joints?.[x.qc].state??null:null,x.qc?s.tracking.joints?.[x.qc].valid??null:null,x.qc?s.tracking.joints?.[x.qc].reasons.join('|')??null:null,x.qc?s.tracking.joints?.[x.qc].confirmationCount??null:null,session.qcReplay?.strategy??null,x.value,x.unit,x.raw.valid?('rawAngleDeg' in x.raw?x.raw.rawAngleDeg:x.raw.value):null,x.clinical?.valueDeg??null,x.clinical?x.clinical.signed:null,x.clinical?.definition??''];
  const angleRow = (joint: string, side: string, final: AngleValue, raw: AngleValue, auto: AngleValue, angleDefinition: string, proxyDefinition: string, proxy: number | null, qc: AnatomicalSide | null): MetricRow =>
    ({ joint, side, angle: final.rawAngleDeg, proxy, final, raw, auto, rawValue: raw.rawAngleDeg, angleDefinition, proxyDefinition, qc, value: final.rawAngleDeg, unit: 'deg' });
  // ADR-100: clinical signed flexion of the final (QC-gated) angle, derived from the saved landmarks; empty when invalid.
  const clinical = (s: Session['samples'][number], joint: 'knee' | 'hip', side: AnatomicalSide, final: AngleValue) => clinicalFlexion(s.landmarks, m.sourceWidthPx, m.sourceHeightPx, joint, side, final);
  const pelvicDefinition = body ? `${PELVIC_TILT_POLICY.definition};height_cm=${body.heightCm};mass_kg=${body.massKg}` : '';
  const pelvicRow = (s: Session['samples'][number]): MetricRow => {
    const p = pelvic!.get(s.sampleIndex);
    const v: ScalarValue = p && p.changeDeg !== null ? { valid: true, value: p.changeDeg, invalidReasons: [] } : { valid: false, value: null, invalidReasons: [p?.reason === 'not-side' ? 'unsupported-view' : p?.reason === 'baseline-pending' ? 'baseline-pending' : p?.reason === 'not-tracked' ? 'identity-uncertain' : 'missing-landmark'] };
    return { joint: 'pelvic_tilt_change', side: 'midline', angle: null, proxy: null, final: v, raw: v, auto: v, rawValue: null, angleDefinition: extras!.oblique?.has(s.sampleIndex) ? `${pelvicDefinition};view=oblique;reference_only` : pelvicDefinition, proxyDefinition: '', qc: null, value: v.value, unit: 'deg-change-from-standing' };
  };
  const shown = (s: Session['samples'][number], deg: number | null | undefined, source: ShownAngles['source'] | undefined) => {
    if (!live) return [];
    const at = shownOf(s), version = s.liveAngles ? LIVE_ANGLES_POLICY.version : at ? UPLOAD_ANGLES_VERSION : null;
    return deg === null || deg === undefined ? [null, null, at?.view ?? null, version] : [deg, source!, at!.view, version];
  };
  let gapIndex = 0;
  for (const s of session.samples) {
    const at = shownOf(s);
    for (const side of ['left', 'right'] as const) rows.push(row(s, { ...angleRow('knee', side, s[side], s.rawAngles[side], s.automaticAngles[side], m.angleDefinitionVersion, PROXY_DEFINITION, flexionProxy(s[side]), side), clinical: clinical(s, 'knee', side, s[side]) }).concat(shown(s, at?.knee[side], at?.source)));
    if (pelvic && body) rows.push(row(s, pelvicRow(s)));
    const p = s.posture;
    if (p) { // Sessions before schema 10 have knee rows only.
      for (const side of ['left', 'right'] as const) rows.push(row(s, { ...angleRow('hip', side, p.final.hip[side], p.raw.hip[side], p.automatic.hip[side], POSTURE_POLICY.hipDefinition, POSTURE_POLICY.hipProxyDefinition, hipFlexionProxy(p.final.hip[side]), side), clinical: clinical(s, 'hip', side, p.final.hip[side]) }).concat(shown(s, at?.hip[side], at?.source)));
      rows.push(row(s, angleRow('trunk_lean', 'midline', p.final.trunkLean, p.raw.trunkLean, p.automatic.trunkLean, POSTURE_POLICY.trunkLeanDefinition, '', null, null)).concat(shown(s, at?.trunkLean, at?.trunkSource ?? (at?.view === 'oblique' ? '3d' : '2d'))));
      // ADR-169: the near-side shank lean, only for samples filmed from a view that shows it.
      const view = at?.view;
      if (view === 'side' || view === 'oblique') {
        const { side, tibiaLean } = shankLean(s, m.sourceWidthPx, m.sourceHeightPx);
        rows.push(row(s, { joint: 'shank_lean', side, angle: null, proxy: null, final: tibiaLean, raw: tibiaLean, auto: tibiaLean, rawValue: null, angleDefinition: view === 'oblique' ? `${LATERAL_POLICY.tibiaLeanDefinition};view=oblique` : LATERAL_POLICY.tibiaLeanDefinition, proxyDefinition: '', qc: side, value: tibiaLean.value, unit: 'deg' }).concat(shown(s, at?.shankLean?.deg, '2d')));
      }
      for (const side of ['left', 'right'] as const) {
        const r = p.final.kneeToe[side];
        rows.push(row(s, { joint: 'knee_toe_offset', side, angle: null, proxy: null, final: r, raw: p.raw.kneeToe[side], auto: p.automatic.kneeToe[side], rawValue: null, angleDefinition: POSTURE_POLICY.kneeToeDefinition, proxyDefinition: '', qc: side, value: r.value, unit: 'hip-width' }));
      }
    }
    // An interval without frames is an event, not a sample. Leave timestamps and all angles empty.
    while (gaps[gapIndex]?.afterSampleIndex === s.sampleIndex) {
      const g = gaps[gapIndex++]!;
      const fields: Record<string, string | number | boolean | null> = {
        session_id: m.sessionId, source_filename: session.sourceFilename, joint: 'camera_frame_gap', side: 'both',
        valid: false, invalid_reason: g.invalidReason, auto_valid: false, auto_invalid_reason: g.invalidReason,
        model_version: m.model.packageVersion, model_asset_sha256: m.model.assetSha256,
        qc_policy_version: m.qcPolicyVersion, schema_version: m.schemaVersion, sampling_hz: session.samplingHz,
        gap_policy_version: g.version, gap_threshold_ms: g.thresholdMs, gap_after_sample_index: g.afterSampleIndex,
        gap_after_source_time_ms: g.afterSourceTimeMs, gap_resume_source_time_ms: g.resumeSourceTimeMs,
        gap_wall_duration_ms: g.wallDurationMs,
      };
      rows.push(header.map(name => fields[name] ?? null));
    }
  }
  if (live || gaps.length) {
    for (const cells of rows) while (cells.length < header.length) cells.push(null);
  }
  return serializeCsv(rows);
}
export function downloadFile(filename: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
