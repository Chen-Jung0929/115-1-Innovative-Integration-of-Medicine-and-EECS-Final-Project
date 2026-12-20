import { useEffect, useState } from 'react';
import { angleModelVariant, loadAngleStudent, type AngleModelVariant } from '../app/studentAsset';
import type { AngleStudentModel } from '../biomechanics/angleStudent';
import type { ComparisonInput } from './session';

const wanted = (data: ComparisonInput | undefined): AngleModelVariant | null =>
  data?.shown && data.isSquat?.() ? angleModelVariant({ assetId: data.source.assetId, ...(data.source.assetSha256 === 'unknown' ? {} : { assetSha256: data.source.assetSha256 }) }) : null;

/** Angle weights for saved measurements: squats only, matched to each file's pose model. A failed load means no model numbers. */
export function useAngleModels(inputs: readonly (ComparisonInput | undefined)[]) {
  const [loaded, setLoaded] = useState<Partial<Record<AngleModelVariant, AngleStudentModel | null>>>({});
  const missing = [...new Set(inputs.map(wanted))].filter(v => v !== null && loaded[v] === undefined).join();
  useEffect(() => {
    for (const variant of missing ? missing.split(',') as AngleModelVariant[] : [])
      void loadAngleStudent(variant).then(m => m, () => null).then(m => setLoaded(prev => ({ ...prev, [variant]: m })));
  }, [missing]);
  return { ready: !missing, withModel<T extends { data: ComparisonInput }>(choice: T): T {
    const variant = wanted(choice.data);
    return { ...choice, data: { ...choice.data, angleModel: variant && loaded[variant] || null } };
  } };
}
