import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ViewSourceNote } from './flexionDisplay';

describe('ViewSourceNote (ADR-113/114/115)', () => {
  it('unknown view with model values explains the model big number', () => {
    expect(renderToStaticMarkup(<ViewSourceNote view={null} model />)).toMatch(/看不出是正側面拍攝.*模型估計/);
  });
  it('unknown view without model values and side view show nothing', () => {
    expect(renderToStaticMarkup(<><ViewSourceNote view={null} model={false} /><ViewSourceNote view="side" model /></>)).toBe('');
  });
  it('frontal says model or 3D depending on model values', () => {
    expect(renderToStaticMarkup(<ViewSourceNote view="frontal" model />)).toContain('模型估計');
    expect(renderToStaticMarkup(<ViewSourceNote view="frontal" model={false} />)).toContain('估計值，僅供參考');
  });
});
