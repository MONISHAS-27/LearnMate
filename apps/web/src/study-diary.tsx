import { BookOpen, ChevronLeft, ChevronRight, Pencil } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { api, type DiaryDayCount, type DiaryEntry } from './api';
import { useData } from './use-data';

const monthLabel = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayLabel = new Intl.DateTimeFormat('en-IN', { dateStyle: 'full', timeZone: 'UTC' });
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const arrowDays: Record<string, number | undefined> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

function calendarDate(day: string) {
  return new Date(`${day}T00:00:00Z`);
}

function noteCount(count: number) {
  return `${count} ${count === 1 ? 'note' : 'notes'}`;
}

export default function StudyDiary({ today }: { today: string }) {
  const [selectedDay, setSelectedDay] = useState(today);
  const [drafts, setDrafts] = useState<Record<string, string | undefined>>({});
  const [editingByDay, setEditingByDay] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const selectedButton = useRef<HTMLButtonElement>(null);
  const focusSelected = useRef(false);
  const editor = useRef<HTMLTextAreaElement>(null);

  const month = selectedDay.slice(0, 7);
  const first = calendarDate(`${month}-01`);
  const startColumn = (first.getUTCDay() + 6) % 7;
  const monthEnd = new Date(first);
  monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1, 0);
  const monthDays = Array.from({ length: monthEnd.getUTCDate() }, (_, index) => `${month}-${String(index + 1).padStart(2, '0')}`);
  const monthData = useData<DiaryDayCount[]>(`/diary?month=${month}`);
  const dayPath = `/diary/${selectedDay}`;
  const dayData = useData<DiaryEntry[]>(dayPath);
  const counts = new Map(monthData.data?.map(({ day, count }) => [day, count]));
  const editingId = editingByDay[selectedDay];
  const draftKey = editingId ?? selectedDay;
  const draft = drafts[draftKey] ?? '';

  useEffect(() => {
    if (focusSelected.current) {
      selectedButton.current?.focus();
      focusSelected.current = false;
    }
  }, [selectedDay]);

  function select(day: string) {
    setSelectedDay(day);
    setError('');
    setMessage('');
  }

  function changeMonth(offset: number) {
    const destination = new Date(first);
    destination.setUTCMonth(destination.getUTCMonth() + offset);
    const day = destination.toISOString().slice(0, 10);
    select(day.slice(0, 7) === today.slice(0, 7) ? today : day);
  }

  function moveDay(event: KeyboardEvent<HTMLButtonElement>) {
    const offset = arrowDays[event.key];
    if (offset === undefined) return;
    event.preventDefault();
    const next = calendarDate(selectedDay);
    next.setUTCDate(next.getUTCDate() + offset);
    if (next.getUTCFullYear() < 0 || next.getUTCFullYear() > 9999) return;
    focusSelected.current = true;
    select(next.toISOString().slice(0, 10));
  }

  function edit(entry: DiaryEntry) {
    setDrafts((current) => ({ ...current, [entry.id]: current[entry.id] ?? entry.note }));
    setEditingByDay((current) => ({ ...current, [selectedDay]: entry.id }));
    setError('');
    setMessage('');
    editor.current?.focus();
  }

  function clearDraft() {
    setDrafts((current) => ({ ...current, [draftKey]: undefined }));
    if (editingId) setEditingByDay((current) => ({ ...current, [selectedDay]: undefined }));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.trim() || busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const entries = await api<DiaryEntry[]>(editingId ? `${dayPath}/${editingId}` : dayPath, {
        method: editingId ? 'PUT' : 'POST', body: { note: draft },
      });
      dayData.update(entries);
      if (monthData.data) {
        monthData.update([...monthData.data.filter(({ day }) => day !== selectedDay), { day: selectedDay, count: entries.length }]);
      } else {
        monthData.retry();
      }
      clearDraft();
      setMessage(editingId ? 'Note updated.' : 'Note saved.');
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="panel study-diary" id="study-diary" aria-labelledby="study-diary-heading">
    <div className="section-heading diary-heading">
      <div><h2 id="study-diary-heading">Study diary</h2><p>Choose a date to read or add notes. Dates use India time.</p></div>
      <button className="button secondary" type="button" onClick={() => select(today)} disabled={busy}>Today</button>
    </div>
    <div className="diary-layout">
      <div className="diary-calendar">
        <div className="diary-month-controls">
          <button className="button secondary" type="button" aria-label="Previous month" onClick={() => changeMonth(-1)} disabled={busy || month === '0000-01'}><ChevronLeft size={18} /></button>
          <h3 id="diary-month-heading" aria-live="polite">{monthLabel.format(first)}</h3>
          <button className="button secondary" type="button" aria-label="Next month" onClick={() => changeMonth(1)} disabled={busy || month === '9999-12'}><ChevronRight size={18} /></button>
        </div>
        <div className="diary-weekdays" aria-hidden="true">{weekdays.map((day) => <span key={day}>{day}</span>)}</div>
        <div className="diary-days" role="group" aria-labelledby="diary-month-heading">
          {monthDays.map((day, index) => {
            const count = counts.get(day) ?? 0;
            const selected = day === selectedDay;
            return <button className="diary-day" key={day} type="button" ref={selected ? selectedButton : undefined}
              tabIndex={selected ? 0 : -1} aria-pressed={selected} aria-current={day === today ? 'date' : undefined}
              aria-label={[dayLabel.format(calendarDate(day)), monthData.data && noteCount(count)].filter(Boolean).join(', ')} data-level={Math.min(count, 4)}
              style={index === 0 ? { gridColumnStart: startColumn + 1 } : undefined}
              onClick={() => select(day)} onKeyDown={moveDay} disabled={busy}>
              <span>{index + 1}</span>{count > 0 && <small aria-hidden="true">{count}</small>}
            </button>;
          })}
        </div>
        <div className="diary-legend"><span>Notes per day</span>{[0, 1, 2, 3, 4].map((level) =>
          <span className="diary-swatch" data-level={level} key={level}>{level === 4 ? '4+' : level}</span>)}</div>
        {monthData.error && <p className="error" role="alert">Calendar counts could not load. <button className="text-link" onClick={monthData.retry}>Retry</button></p>}
      </div>
      <section className="diary-notes" aria-labelledby="diary-day-heading" aria-busy={busy}>
        <div className="section-heading diary-date-heading">
          <div><h3 id="diary-day-heading">{dayLabel.format(calendarDate(selectedDay))}</h3>
            {dayData.data && <p>{noteCount(dayData.data.length)}</p>}
          </div>
          <span className="heading-icon"><BookOpen size={19} aria-hidden="true" /></span>
        </div>
        {dayData.error && <p className="error" role="alert">Notes could not load. <button className="text-link" onClick={dayData.retry}>Retry</button></p>}
        {!dayData.data && !dayData.error && <p className="notice" role="status">Loading notes…</p>}
        {dayData.data && dayData.data.length > 0 && <ul className="diary-entries">{dayData.data.map((entry, index) => <li key={entry.id}>
          <p dir="auto">{entry.note}</p>
          <button className="text-link" type="button" onClick={() => edit(entry)} disabled={busy} aria-label={`Edit note ${index + 1}`}><Pencil size={14} /> Edit</button>
        </li>)}</ul>}
        <form className="diary-form" onSubmit={save}>
          <label htmlFor="diary-note">{editingId ? 'Edit note' : 'Add a note'}</label>
          <textarea id="diary-note" ref={editor} value={draft} required maxLength={4000} rows={4} dir="auto"
            placeholder="For example, I finished the first Java lesson today."
            onChange={(event) => setDrafts((current) => ({ ...current, [draftKey]: event.target.value }))} disabled={busy} />
          {error && <p className="error" role="alert">{error}</p>}
          <div className="diary-actions">
            <span role="status">{message}</span>
            {editingId && <button className="button secondary" type="button" disabled={busy} onClick={() => { clearDraft(); setError(''); }}>Cancel edit</button>}
            <button className="button primary" disabled={busy || !dayData.data || !draft.trim()}>{busy ? 'Saving…' : 'Save note'}</button>
          </div>
        </form>
      </section>
    </div>
  </section>;
}
