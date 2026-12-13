import { useEffect, useState } from 'react';
import { parsePelvisStudent, type PelvisStudentModel } from '../biomechanics/pelvisStudent';
import { parseAngleStudent, type AngleStudentModel } from '../biomechanics/angleStudent';

/** Same-origin pelvis/C7 point model (≈160 kB, public/student), loaded once per page on first use (ADR-107). */
let cached: Promise<PelvisStudentModel> | undefined;
export function loadPelvisStudent(): Promise<PelvisStudentModel> {
  cached ??= fetch(`${import.meta.env.BASE_URL}student/pelvis-student-v4.json`)
    .then(r => { if (!r.ok) throw new Error(`pelvis student ${r.status}`); return r.json() as Promise<unknown>; })
    .then(parsePelvisStudent)
    .catch(e => { cached = undefined; throw e; });
  return cached;
}

/**
 * Same-origin knee/hip angle models (≈160 kB each, public/student), loaded once per page on first use (ADR-112/115).
 * One per MediaPipe variant: each was trained on the landmarks of that variant, and a Heavy-trained model read Full
 * landmarks up to ~21° wrong (side view), so the session's own variant picks the file.
 */
const ANGLE_FILES = { heavy: 'angles-student-v1.json', full: 'angles-student-v2-full.json' } as const;
export type AngleModelVariant = keyof typeof ANGLE_FILES;
const cachedAngles: Partial<Record<AngleModelVariant, Promise<AngleStudentModel>>> = {};
export function loadAngleStudent(variant: AngleModelVariant): Promise<AngleStudentModel> {
  cachedAngles[variant] ??= fetch(`${import.meta.env.BASE_URL}student/${ANGLE_FILES[variant]}`)
    .then(r => { if (!r.ok) throw new Error(`angle model ${r.status}`); return r.json() as Promise<unknown>; })
    .then(parseAngleStudent)
    .catch(e => { delete cachedAngles[variant]; throw e; });
  return cachedAngles[variant]!;
}

/** Official Google float16 v1 bundles (same SHA-256 as public/models/NOTICE-Full.md and the Heavy file used for training). */
const POSE_SHA256: Record<string, AngleModelVariant> = {
  '5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1': 'full',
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

export function usePelvisStudent(enabled: boolean): PelvisStudentModel | undefined {
  const [model, setModel] = useState<PelvisStudentModel>();
  useEffect(() => {
    if (!enabled || model) return;
    let cancelled = false;
    void loadPelvisStudent().then(value => { if (!cancelled) setModel(value); }, () => {});
    return () => { cancelled = true; };
  }, [enabled, model]);
  return model;
}
