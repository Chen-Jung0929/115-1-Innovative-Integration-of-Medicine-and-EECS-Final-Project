import { squatCandidate, type EventMark } from './alignment';
import type { Report } from './report';

interface Props {
  title: string; record: Report['before']; mark: EventMark | null; squat: boolean;
  onChange: (mark: EventMark | null) => void;
}
export function EventPicker({ title, record, mark, squat, onChange }: Props) {
  const options = record.samples.filter(s => s.valid && s.sourceTimeMs > record.interval.startMs && s.sourceTimeMs < record.interval.endMs);
  const suggestion = squat && squatCandidate(record, record.measurement.definition, record.source.samplingHz);
  const candidate = suggestion ? suggestion.timeMs : null;
  return <fieldset><legend>{title}事件</legend>
    <label>確認事件影格<select aria-label={title + '事件影格'} value={mark?.sourceTimeMs ?? ''}
      onChange={e => onChange(e.target.value === '' ? null : { sourceTimeMs: Number(e.target.value), confirmedBy: 'manual' })}>
      <option value="">選擇來源時間與角度</option>
      {options.map(s => <option key={s.sourceTimeMs} value={s.sourceTimeMs}>
        {(s.sourceTimeMs / 1000).toFixed(3)} 秒 · {s.valueDeg!.toFixed(1)}°
      </option>)}
    </select></label>
    {suggestion && <p className="small muted">{suggestion.note}</p>}
    {candidate !== null && <button type="button" onClick={() => onChange({ sourceTimeMs: candidate, confirmedBy: 'user-confirmed-candidate' })}>
      確認{title}候選（{(candidate / 1000).toFixed(3)} 秒）</button>}
  </fieldset>;
}
