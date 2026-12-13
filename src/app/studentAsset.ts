import { useEffect, useState } from 'react';
import { parsePelvisStudent, type PelvisStudentModel } from '../biomechanics/pelvisStudent';

/** Same-origin pelvis/C7 point model (≈160 kB, public/student), loaded once per page on first use (ADR-107). */
let cached: Promise<PelvisStudentModel> | undefined;
export function loadPelvisStudent(): Promise<PelvisStudentModel> {
  cached ??= fetch(`${import.meta.env.BASE_URL}student/pelvis-student-v4.json`)
    .then(r => { if (!r.ok) throw new Error(`pelvis student ${r.status}`); return r.json() as Promise<unknown>; })
    .then(parsePelvisStudent)
    .catch(e => { cached = undefined; throw e; });
  return cached;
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
