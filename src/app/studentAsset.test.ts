import { describe, expect, it } from 'vitest';
import { angleModelVariant, pelvisModelVariant } from './studentAsset';

describe('angle model follows the session pose model (ADR-115)', () => {
  it('picks by the official SHA-256 first', () => {
    expect(angleModelVariant({ assetId: 'my.task', assetSha256: '5134A3AAD27A58B93DA0088D431F366DA362B44E3CCFBE3462B3827A839011B1' })).toBe('full');
    expect(angleModelVariant({ assetId: 'x.task', assetSha256: '64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b' })).toBe('heavy');
  });
  it('a self-chosen or renamed .task (unknown hash) gets no model numbers, even if named like an official file', () => {
    expect(angleModelVariant({ assetId: '/models/pose_landmarker_full.task', assetSha256: 'ab' })).toBeNull();
  });
  it('without a hash, falls back to the official file name', () => {
    expect(angleModelVariant({ assetId: '/models/pose_landmarker_full.task' })).toBe('full');
    expect(angleModelVariant({ assetId: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task' })).toBe('heavy');
    expect(angleModelVariant({ assetId: '/models/pose_landmarker_lite.task', assetSha256: 'ab' })).toBeNull();
    expect(angleModelVariant({ assetId: 'local.task', assetSha256: 'ab' })).toBeNull();
    expect(angleModelVariant(undefined)).toBeNull();
  });
});

describe('pelvis point model follows the session pose model too (ADR-120)', () => {
  it('Heavy → Heavy-trained file; Full, Lite, unknown or no model → the Full-trained file (web default)', () => {
    expect(pelvisModelVariant({ assetSha256: '64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b' })).toBe('heavy');
    expect(pelvisModelVariant({ assetSha256: '5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1' })).toBe('full');
    expect(pelvisModelVariant({ assetId: '/models/pose_landmarker_lite.task' })).toBe('full');
    expect(pelvisModelVariant(undefined)).toBe('full');
  });
});
