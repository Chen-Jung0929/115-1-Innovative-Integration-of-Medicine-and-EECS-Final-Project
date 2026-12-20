import { useSyncExternalStore } from 'react';

/** Every angle that can be written on the video, in the order of the buttons under it (ADR-185). */
export const PICTURE_ANGLES = {
  knee: '膝', hip: '髖', trunk: '上身前傾', shank: '小腿前傾', pelvis: '骨盆前傾變化',
  elbow: '手肘', arm: '上臂', 'body-line': '身體直線', 'side-lean': '上身側彎',
} as const;
export type AngleId = keyof typeof PICTURE_ANGLES;
const ORDER = Object.keys(PICTURE_ANGLES) as AngleId[];
/** Always shown as buttons, greyed out where the camera direction does not have them; the others only appear with their exercise. */
export const MAIN_ANGLES: readonly AngleId[] = ['knee', 'hip', 'trunk', 'shank', 'pelvis'];
export const DEFAULT_ANGLES: readonly AngleId[] = ['knee', 'hip', 'trunk'];

/** One choice for all pages; kept until the page is reloaded. */
let chosen: ReadonlySet<AngleId> = new Set(DEFAULT_ANGLES);
const listeners = new Set<() => void>();
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export function setPictureAngle(id: AngleId, on: boolean) {
  const next = new Set(chosen); if (on) next.add(id); else next.delete(id);
  chosen = next; listeners.forEach(f => f());
}
export const usePictureAngles = () => useSyncExternalStore(subscribe, () => chosen, () => chosen);

/** Names of the lines on the picture: on from the start (ADR-188), one switch for all pages, kept until the page is reloaded. */
let lineNames = true;
export function setLineNames(on: boolean) { lineNames = on; listeners.forEach(f => f()); }
export const useLineNames = () => useSyncExternalStore(subscribe, () => lineNames, () => lineNames);

/** What there is to choose for this camera direction; `more`: the readings of a recognised exercise. */
export const anglesFor = (view: 'side' | 'frontal' | 'oblique' | null | undefined, { pelvis = false, lying = false, more = [] }: { pelvis?: boolean; lying?: boolean; more?: readonly AngleId[] } = {}): AngleId[] => {
  const has = new Set<AngleId>(['knee', 'hip', ...more]);
  if (!lying && (view === 'side' || view === 'oblique')) { has.add('trunk'); has.add('shank'); if (pelvis) has.add('pelvis'); }
  return ORDER.filter(id => has.has(id));
};
