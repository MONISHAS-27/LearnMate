import { ChevronDown, ChevronUp, Clock } from 'lucide-react';
import { useId } from 'react';

type Period = 'AM' | 'PM';
export type ReminderTime = { hour: string; minute: string; period: Period };

export function readReminderTime(time?: string | null): ReminderTime {
  if (!time) return { hour: '', minute: '', period: 'AM' };
  const [hour, minute] = time.split(':');
  const hours = Number(hour);
  return { hour: String(hours % 12 || 12), minute, period: hours < 12 ? 'AM' : 'PM' };
}

export function reminderTimeValue({ hour, minute, period }: ReminderTime) {
  const hours = Number(hour);
  const minutes = Number(minute);
  if (!Number.isInteger(hours) || hours < 1 || hours > 12) return '';
  if (!minute || !Number.isInteger(minutes) || minutes < 0 || minutes > 59) return '';
  const hours24 = hours % 12 + (period === 'PM' ? 12 : 0);
  return `${String(hours24).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function TimePart({ label, value, min, max, onChange }: {
  label: 'Hour' | 'Minute'; value: string; min: number; max: number; onChange: (value: string) => void;
}) {
  const id = useId();
  const part = label.toLowerCase();

  function step(direction: -1 | 1) {
    const next = Number(value) + direction;
    const bounded = !value || next < min || next > max ? (direction === 1 ? min : max) : next;
    onChange(String(bounded).padStart(part === 'minute' ? 2 : 1, '0'));
  }

  return <div className="reminder-time-part">
    <label htmlFor={id}>{label}</label>
    <div className="reminder-time-stepper">
      <input type="number" id={id} inputMode="numeric" required min={min} max={max} placeholder="—"
        value={value} onChange={(event) => onChange(event.target.value)} />
      <div className="reminder-time-arrows">
        <button type="button" aria-label={`Increase ${part}`} onClick={() => step(1)}><ChevronUp size={15} aria-hidden="true" /></button>
        <button type="button" aria-label={`Decrease ${part}`} onClick={() => step(-1)}><ChevronDown size={15} aria-hidden="true" /></button>
      </div>
    </div>
  </div>;
}

export function ReminderTimePicker({ value, onChange, disabled, daily = false }: {
  value: ReminderTime; onChange: (value: ReminderTime) => void; disabled: boolean; daily?: boolean;
}) {
  return <fieldset className="reminder-time-picker" disabled={disabled}>
    <legend><Clock size={15} aria-hidden="true" /> {daily ? 'Daily time' : 'Reminder time'} · India time</legend>
    <div className="reminder-time-controls">
      <TimePart label="Hour" value={value.hour} min={1} max={12} onChange={(hour) => onChange({ ...value, hour })} />
      <TimePart label="Minute" value={value.minute} min={0} max={59} onChange={(minute) => onChange({ ...value, minute })} />
      <div className="reminder-period" role="group" aria-label="AM or PM">
        {(['AM', 'PM'] as const).map((period) => <button type="button" key={period} aria-pressed={value.period === period}
          onClick={() => onChange({ ...value, period })}>{period}</button>)}
      </div>
    </div>
  </fieldset>;
}
