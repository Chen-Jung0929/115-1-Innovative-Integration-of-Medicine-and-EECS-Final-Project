import { MAIN_ANGLES, PICTURE_ANGLES, setPictureAngle, usePictureAngles, type AngleId } from './pictureAngles';

/** Beside the colour key: which angles are written on the picture. One this clip does not have is greyed out. */
export function AnglePicker({ offer }: { offer: readonly AngleId[] }) {
  const chosen = usePictureAngles();
  return <div className="angle-picker" role="group" aria-label="影片上的角度">
    <span className="muted small">影片上的角度</span>
    {[...MAIN_ANGLES, ...offer.filter(id => !MAIN_ANGLES.includes(id))].map(id => {
      const has = offer.includes(id);
      return <button key={id} type="button" disabled={!has} {...(!has && { title: '這裡沒有這個角度' })} aria-pressed={has && chosen.has(id)} onClick={() => setPictureAngle(id, !chosen.has(id))}>{PICTURE_ANGLES[id]}</button>;
    })}
  </div>;
}
