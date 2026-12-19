import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { LiveAngles } from '../domain/analysis';
import { makeSample } from '../test/fixtures';
import { LiveAnglesTable, liveAnglesTitle } from './LiveAnglesTable';

const base: LiveAngles = { view: 'side', source: '2d', knee: { left: 96.4, right: 89.6 }, hip: { left: 80, right: 81 }, trunkLean: 33.2, shankLean: { deg: 27.8, side: 'left' } };
const text = (a: Partial<LiveAngles>, side: 'left' | 'both' = 'both') =>
  renderToStaticMarkup(<LiveAnglesTable sample={makeSample({ liveAngles: { ...base, ...a } })} side={side} notice={null} stalled={false} />);

describe('live angles table (ADR-169)', () => {
  it('side: four rows; front: knee and hip only', () => {
    const side = text({});
    for (const s of ['膝彎曲', '96°', '90°', '髖彎曲', '80°', '上身前傾', '33°', '小腿前傾', '28°', '左腳']) expect(side).toContain(s);
    expect(side).not.toContain('僅供參考');
    const front = text({ view: 'frontal', source: '3d', trunkLean: null, shankLean: null });
    expect(front).toContain('髖彎曲'); expect(front).not.toContain('前傾');
  });
  it('oblique: trunk lean says it is a 3D estimate, and neither lean is marked reference only (ADR-179)', () => {
    const html = text({ view: 'oblique', source: '3d' });
    expect(html).toContain('上身前傾<span class="metric-note">3D 估計</span>'); expect(html).toContain('33°'); expect(html).toContain('28°');
    expect(html).not.toContain('caution'); expect(html).not.toContain('僅供參考');
    // A side prompt held for a moment after the person turned does not colour the 3D number.
    const hot = (view: 'side' | 'oblique') => renderToStaticMarkup(<LiveAnglesTable sample={makeSample({ liveAngles: { ...base, view } })} side="both" notice={null} stalled={false} trunkHot />);
    expect(hot('side')).toContain('class="warn"'); expect(hot('oblique')).not.toContain('warn');
  });
  it('the title names the source and warns only where 2D is weak', () => {
    expect(liveAnglesTitle(undefined)).toBe('角度 · 站直約 0°');
    expect(liveAnglesTitle(base)).toBe('角度 · 站直約 0°');
    expect(liveAnglesTitle({ ...base, view: 'frontal', source: '3d' })).toContain('3D 估計');
    expect(liveAnglesTitle({ ...base, view: 'oblique', source: 'model' })).toBe('膝、髖是模型估計，站直為 0°');
    expect(liveAnglesTitle({ ...base, view: 'oblique' })).toContain('誤差較大');
    expect(liveAnglesTitle({ ...base, view: null })).toContain('僅供參考');
  });
  it('one side only, and N/A for a missing value', () => {
    const html = text({ knee: { left: null, right: 50 } }, 'left');
    expect(html).toContain('N/A'); expect(html).not.toContain('50°'); expect(html).toContain('左膝彎曲'); expect(html).not.toContain('<thead>');
  });
});
