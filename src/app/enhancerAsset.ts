import { parseEnhancerWeights, type EnhancerMeta, type EnhancerWeights } from '../biomechanics/pelvisEnhancer';
import { loadFullAsset } from '../pose/fullAssets';

/** Same-origin marker-enhancer weights (≈2 MB, public/enhancer), loaded once per page on first use (ADR-101). */
let cached: Promise<EnhancerWeights> | undefined;
export function loadEnhancerWeights(): Promise<EnhancerWeights> {
  cached ??= (async () => {
    const [meta, bin] = await Promise.all([loadFullAsset('meta'), loadFullAsset('weights')]);
    return parseEnhancerWeights(JSON.parse(new TextDecoder().decode(meta.buffer)) as EnhancerMeta, bin.buffer);
  })().catch(e => { cached = undefined; throw e; });
  return cached;
}
