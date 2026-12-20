import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { LIVE_TIP_IDS, SHOOTING_TIPS, ShootingTips } from './shootingTips';

describe('filming tips (ADR-098)', () => {
  it('upload page: side view for flexion and trunk, front view for knee-in and pelvis, tight clothing', () => {
    const html = renderToStaticMarkup(<ShootingTips />);
    for (const t of ['正側面', '髖部高度', '直角', '從正面拍', '貼身長褲']) expect(html).toContain(t);
  });
  it('does not send people to one direction for knee and hip bending (ADR-170)', () => {
    expect(SHOOTING_TIPS.find(t => t.id === 'oblique')!.text).toMatch(/膝、髖彎曲，側面、斜前方約 45°、正面都可以拍/);
    expect(SHOOTING_TIPS.find(t => t.id === 'side')!.text).not.toMatch(/膝角|髖角|2D/);
    expect(LIVE_TIP_IDS).toContain('oblique');
  });
  it('plain words only: no paper, author or handout names on screen', () => {
    const all = SHOOTING_TIPS.map(t => t.text).join('');
    for (const w of ['SOMA', 'Panni', 'Tayko', '文獻', '講義', 'et al', '%']) expect(all).not.toContain(w);
  });
  it('shares the optional foot-position tip with upload and live views', () => {
    for (const html of [renderToStaticMarkup(<ShootingTips />), renderToStaticMarkup(<ShootingTips ids={LIVE_TIP_IDS} />)]) {
      expect(html).toContain('腳尖可自然朝前，不必勉強');
      expect(html).toContain('若不是要比較腳尖方向');
    }
  });
  it('a subset can be shown', () => {
    const html = renderToStaticMarkup(<ShootingTips ids={LIVE_TIP_IDS} />);
    expect(html).toContain('從正面或斜前方拍都可以'); expect(html).toContain('正側面');
  });
});
