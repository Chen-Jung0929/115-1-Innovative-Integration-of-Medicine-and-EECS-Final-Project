import { useEffect, useState } from 'react';
import { parsePelvisStudent, type PelvisStudentModel } from '../biomechanics/pelvisStudent';
import { parseAngleStudent, type AngleStudentModel } from '../biomechanics/angleStudent';
import { FULL_ASSETS, loadFullAsset } from '../pose/fullAssets';

/**
 * Same-origin pelvis/C7 point models (≈160 kB each, public/student), loaded once per page on first use (ADR-107, ADR-120).
 * v5: the v4 recipe trained on all 9 LabValidation people, one file per MediaPipe variant like the angle model (ADR-115),
 * because the Heavy-trained point model read Full landmarks worse (pelvis angle off by more; see ADR-120).
 */
async function studentWeights(variant: AngleModelVariant, kind: 'pelvis' | 'angles'): Promise<unknown> {
  if (variant === 'full') {
    const { buffer } = await loadFullAsset(kind);
    return JSON.parse(new TextDecoder().decode(buffer));
  }
  const name = kind === 'pelvis' ? 'pelvis-student-v5-heavy.json' : 'angles-student-v1.json';
  const response = await fetch(`${import.meta.env.BASE_URL}student/${name}`);
  if (!response.ok) throw new Error(`${kind} student ${response.status}`);
  return response.json();
}

const cachedPelvis: Partial<Record<AngleModelVariant, Promise<PelvisStudentModel>>> = {};
export function loadPelvisStudent(variant: AngleModelVariant): Promise<PelvisStudentModel> {
  cachedPelvis[variant] ??= studentWeights(variant, 'pelvis')
    .then(parsePelvisStudent)
    .catch(e => { delete cachedPelvis[variant]; throw e; });
  return cachedPelvis[variant]!;
}

/**
 * Same-origin knee/hip angle models (≈160 kB each, public/student), loaded once per page on first use (ADR-112/115).
 * One per MediaPipe variant: each was trained on the landmarks of that variant, and a Heavy-trained model read Full
 * landmarks up to ~21° wrong (side view), so the session's own variant picks the file.
 */
export type AngleModelVariant = 'heavy' | 'full';
const cachedAngles: Partial<Record<AngleModelVariant, Promise<AngleStudentModel>>> = {};
export function loadAngleStudent(variant: AngleModelVariant): Promise<AngleStudentModel> {
  cachedAngles[variant] ??= studentWeights(variant, 'angles')
    .then(parseAngleStudent)
    .catch(e => { delete cachedAngles[variant]; throw e; });
  return cachedAngles[variant]!;
}

/** Official Google float16 v1 bundles (same SHA-256 as public/models/NOTICE-Full.md and the Heavy file used for training). */
const POSE_SHA256: Record<string, AngleModelVariant> = {
  [FULL_ASSETS.full.sha]: 'full',
  '64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b': 'heavy',
};
/** Which angle model fits a session's pose model; null (no model numbers) for Lite or an unknown local .task file. */
export function angleModelVariant(model: { assetId?: string; assetSha256?: string } | undefined): AngleModelVariant | null {
  if (!model) return null;
  // A known SHA-256 decides; a hash that matches neither official file (renamed or self-chosen .task) gets no model.
  if (model.assetSha256) return POSE_SHA256[model.assetSha256.toLowerCase()] ?? null;
  const id = model.assetId ?? '';
  return /pose_landmarker_heavy/.test(id) ? 'heavy' : /pose_landmarker_full/.test(id) ? 'full' : null;
}

/**
 * Point model for the session's pose model: Heavy (research rerun) → Heavy-trained file, everything else → the Full-trained
 * file (Full is the default; Lite or a self-chosen .task has no matching file and the markers are display only, as before).
 */
export function pelvisModelVariant(model: { assetId?: string; assetSha256?: string } | undefined): AngleModelVariant {
  return angleModelVariant(model) ?? 'full';
}

export function usePelvisStudent(enabled: boolean, variant: AngleModelVariant): PelvisStudentModel | undefined {
  return usePelvisStudentStatus(enabled, variant).model;
}

/** Point labels are optional. A failed download must not stop the Full camera or require a new take. */
export function usePelvisStudentStatus(enabled: boolean, variant: AngleModelVariant) {
  const [loaded, setLoaded] = useState<{ variant: AngleModelVariant; model: PelvisStudentModel | null }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setLoaded(previous => previous?.variant === variant && previous.model ? previous : undefined);
    void loadPelvisStudent(variant).then(
      model => { if (!cancelled) setLoaded({ variant, model }); },
      () => { if (!cancelled) setLoaded({ variant, model: null }); },
    );
    return () => { cancelled = true; };
  }, [enabled, variant, attempt]);
  const current = loaded?.variant === variant ? loaded.model : undefined;
  return { model: current ?? undefined, failed: current === null, retry: () => setAttempt(n => n + 1) };
}
