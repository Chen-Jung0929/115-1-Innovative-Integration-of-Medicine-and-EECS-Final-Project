import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PelvicMetric, showTiltChange } from './PelvicTilt';

describe('ADR-101 pelvic tilt change card', () => {
  it('signed change with a real minus sign, never "-0°"', () => {
    expect(showTiltChange(5.4)).toBe('+5°'); expect(showTiltChange(-3.2)).toBe('−3°'); expect(showTiltChange(-0.3)).toBe('0°'); expect(showTiltChange(null)).toBe('N/A');
  });
  it('labels the card as experimental, explains change-from-standing, and never names the model or shows absolute tilt', () => {
    const html = renderToStaticMarkup(<PelvicMetric point={{ changeDeg: 6, reason: null }} state="ready" body={{ heightCm: 170, massKg: 65 }} onBody={() => {}} />);
    expect(html).toContain('骨盆前傾變化（相對站直，試驗）'); expect(html).toContain('+6°'); expect(html).toContain('僅供參考');
    expect(html).not.toMatch(/MediaPipe|enhancer|LSTM|講義|p\.\d/);
    const pending = renderToStaticMarkup(<PelvicMetric point={{ changeDeg: null, reason: 'baseline-pending' }} state="ready" body={{ heightCm: 170, massKg: 65 }} onBody={() => {}} />);
    expect(pending).toContain('N/A'); expect(pending).toContain('請先站直約 1 秒');
  });
});
