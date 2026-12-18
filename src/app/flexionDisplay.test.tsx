import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { sourceNote, ViewSourceNote } from './flexionDisplay';

describe('ViewSourceNote (ADR-113/114/115)', () => {
  it('unknown view with model values explains the model big number', () => {
    expect(renderToStaticMarkup(<ViewSourceNote view={null} model has3d />)).toMatch(/看不出拍攝方向.*模型估計/);
  });
  it('unknown view without model values names the 3D estimate; side view shows nothing', () => {
    expect(renderToStaticMarkup(<ViewSourceNote view={null} model={false} has3d />)).toMatch(/看不出拍攝方向.*3D 估計/);
    expect(renderToStaticMarkup(<ViewSourceNote view="side" model has3d />)).toBe('');
  });
  it('frontal says model or 3D depending on model values', () => {
    expect(renderToStaticMarkup(<ViewSourceNote view="frontal" model has3d />)).toContain('模型估計');
    expect([sourceNote('2d', 'side'), sourceNote('2d', 'oblique'), sourceNote('3d', 'oblique')]).toEqual(['畫面 2D · 站直約\u00a00°', '畫面 2D · 不是側面，誤差較大', '站直時不一定是\u00a00°']);
    expect(renderToStaticMarkup(<ViewSourceNote view="frontal" model={false} has3d />)).toContain('3D 估計，站直時不一定是 0°');
    expect(renderToStaticMarkup(<ViewSourceNote view="frontal" model={false} has3d={false} />)).toContain('2D，誤差較大');
  });
});
