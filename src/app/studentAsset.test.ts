import { describe, expect, it } from 'vitest';
import { angleModelVariant } from './studentAsset';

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
