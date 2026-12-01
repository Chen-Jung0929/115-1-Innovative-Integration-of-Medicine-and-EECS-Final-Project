import { parseEnhancerWeights, type EnhancerMeta, type EnhancerWeights } from '../biomechanics/pelvisEnhancer';

/** Same-origin marker-enhancer weights (≈2 MB, public/enhancer), loaded once per page on first use (ADR-101). */
let cached: Promise<EnhancerWeights> | undefined;
export function loadEnhancerWeights(): Promise<EnhancerWeights> {
  cached ??= (async () => {
    const base = `${import.meta.env.BASE_URL}enhancer/`;
    const [meta, bin] = await Promise.all([
      fetch(`${base}meta.json`).then(r => { if (!r.ok) throw new Error(`enhancer meta ${r.status}`); return r.json() as Promise<EnhancerMeta>; }),
      fetch(`${base}weights.bin`).then(r => { if (!r.ok) throw new Error(`enhancer weights ${r.status}`); return r.arrayBuffer(); }),
    ]);
    return parseEnhancerWeights(meta, bin);
  })().catch(e => { cached = undefined; throw e; });
  return cached;
}
