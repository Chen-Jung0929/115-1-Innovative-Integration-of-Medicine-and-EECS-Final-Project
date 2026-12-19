import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { AnglePicker } from './AnglePicker';
import { anglesFor } from './pictureAngles';

const buttons = (offer: ReturnType<typeof anglesFor>) => [...renderToStaticMarkup(<AnglePicker offer={offer} />).matchAll(/<button([^>]*)>([^<]*)</g)].map(m => `${m[2]}${m[1]!.includes('disabled') ? '（灰）' : m[1]!.includes('aria-pressed="true"') ? '（開）' : ''}`);

it('always shows the five angles; those this camera direction does not have are greyed out', () => {
  expect(buttons(anglesFor('frontal'))).toEqual(['膝（開）', '髖（開）', '上身前傾（灰）', '小腿前傾（灰）', '骨盆前傾變化（灰）']);
  expect(buttons(anglesFor('oblique', { pelvis: true }))).toEqual(['膝（開）', '髖（開）', '上身前傾（開）', '小腿前傾', '骨盆前傾變化']);
  expect(buttons(anglesFor('side', { lying: true, more: ['elbow', 'body-line'] })).slice(-2)).toEqual(['手肘', '身體直線']);
});
