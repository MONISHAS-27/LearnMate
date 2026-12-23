import { Bell, CalendarDays, ChevronLeft, ChevronRight, NotebookPen, Pencil } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from './account';
import { api, type DiaryDayCount, type DiaryEntry, type DiaryEntrySummary } from './api';
import { FormattedEntry, JournalEditor, type JournalContent } from './journal-editor';
import { useData } from './use-data';

const monthLabel = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayLabel = new Intl.DateTimeFormat('en-IN', { dateStyle: 'full', timeZone: 'UTC' });
const entryDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const indiaDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', dateStyle: 'short' });
const indiaTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const arrowDays: Record<string, number | undefined> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

function calendarDate(day: string) {
  return new Date(`${day}T00:00:00Z`);
}

function noteCount(count: number) {
  return `${count} ${count === 1 ? 'note' : 'notes'}`;
}

export default function StudyDiary({ today = indiaDate.format(Date.now()), standalone = false }: { today?: string; standalone?: boolean }) {
  const { data: auth } = useAuth();
  const [selectedDay, setSelectedDay] = useState(today);
  const [drafts, setDrafts] = useState<Record<string, { title?: string; content?: JournalContent } | undefined>>({});
  const [editingByDay, setEditingByDay] = useState<Record<string, string | undefined>>({});
  const [reminder, setReminder] = useState<{ id: string; time: string }>();
  const [reminderClock, setReminderClock] = useState(Date.now);
  const [reminderError, setReminderError] = useState('');
  const [pending, setPending] = useState<'note' | 'reminder'>();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const selectedButton = useRef<HTMLButtonElement>(null);
  const focusSelected = useRef(false);
  const editor = useRef<HTMLDivElement>(null);

  const month = selectedDay.slice(0, 7);
  const first = calendarDate(`${month}-01`);
  const startColumn = (first.getUTCDay() + 6) % 7;
  const monthEnd = new Date(first);
  monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1, 0);
  const monthDays = Array.from({ length: monthEnd.getUTCDate() }, (_, index) => `${month}-${String(index + 1).padStart(2, '0')}`);
  const monthData = useData<DiaryDayCount[]>(`/diary?month=${month}`);
  const savedEntries = useData<DiaryEntrySummary[]>(standalone ? `/diary/entries?month=${month}` : null);
  const dayPath = `/diary/${selectedDay}`;
  const dayData = useData<DiaryEntry[]>(dayPath);
  const counts = new Map(monthData.data?.map(({ day, count }) => [day, count]));
  const editingId = editingByDay[selectedDay];
  const draftKey = editingId ?? selectedDay;
  const editingEntry = dayData.data?.find(({ id }) => id === editingId);
  const content = drafts[draftKey]?.content ?? editingEntry ?? { note: '' };
  const noteTooLong = content.note.length > 4000;
  const title = drafts[draftKey]?.title ?? editingEntry?.title ?? '';
  const busy = pending !== undefined;
  const currentIndiaDate = indiaDate.format(reminderClock);
  const reminderDateAllowed = selectedDay >= today && selectedDay >= currentIndiaDate;
  const earliestTime = selectedDay === currentIndiaDate ? indiaTime.format(reminderClock + 60_000) : undefined;
  const noTimesToday = earliestTime === '00:00';
  const canSchedule = auth?.mailConfigured && auth.account?.emailVerified;
  const reminderId = reminder?.id;

  useEffect(() => {
    if (focusSelected.current) {
      selectedButton.current?.focus();
      focusSelected.current = false;
    }
  }, [selectedDay]);

  useEffect(() => {
    if (!reminderId || !reminderDateAllowed) return;
    const timer = setInterval(() => setReminderClock(Date.now()), 10_000);
    return () => clearInterval(timer);
  }, [reminderId, reminderDateAllowed]);

  function select(day: string) {
    setSelectedDay(day);
    setReminderClock(Date.now());
    setReminder(undefined);
    setReminderError('');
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

  function openEntry(day: string, id: string) {
    select(day);
    setEditingByDay((current) => ({ ...current, [day]: id }));
    editor.current?.focus();
  }

  function clearDraft() {
    setDrafts((current) => ({ ...current, [draftKey]: undefined }));
    if (editingId) setEditingByDay((current) => ({ ...current, [selectedDay]: undefined }));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dayData.data || !content.note.trim() || noteTooLong || busy) return;
    setPending('note');
    setError('');
    setMessage('');
    try {
      const entries = await api<DiaryEntry[]>(editingId ? `${dayPath}/${editingId}` : dayPath, {
        method: editingId ? 'PUT' : 'POST', body: { note: content.note, format: content.format, title },
      });
      dayData.update(entries);
      if (monthData.data) {
        monthData.update([...monthData.data.filter(({ day }) => day !== selectedDay), { day: selectedDay, count: entries.length }]);
      } else {
        monthData.retry();
      }
      if (standalone) savedEntries.retry();
      clearDraft();
      setMessage(editingId ? 'Note updated.' : 'Note saved.');
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setPending(undefined);
    }
  }

  async function saveReminder(id: string, time: string | null) {
    if (busy) return;
    setPending('reminder');
    setMessage('');
    setReminderError('');
    try {
      const entries = await api<DiaryEntry[]>(`${dayPath}/${id}/reminder`, { method: 'PUT', body: { time } });
      dayData.update(entries);
      setReminder(undefined);
      setMessage(time === null ? 'Reminder removed.' : 'Reminder saved.');
    } catch (failure) {
      setReminderError((failure as Error).message);
    } finally {
      setPending(undefined);
    }
  }

  return <section className={`study-diary ${standalone ? 'diary-standalone' : 'panel'}`} id="study-diary" aria-labelledby="study-diary-heading">
    <h2 id="study-diary-heading" className={standalone ? 'sr-only' : 'diary-heading'}>Study journal</h2>
    <div className="diary-layout">
      <div className="diary-sidebar">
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
              const isToday = day === today;
              return <button className="diary-day" key={day} type="button" ref={selected ? selectedButton : undefined}
                tabIndex={selected ? 0 : -1} aria-pressed={selected} aria-current={isToday ? 'date' : undefined}
                aria-label={[dayLabel.format(calendarDate(day)), isToday && 'today', monthData.data && noteCount(count)].filter(Boolean).join(', ')}
                data-level={Math.min(count, 4)}
                style={index === 0 ? { gridColumnStart: startColumn + 1 } : undefined}
                onClick={() => select(day)} onKeyDown={moveDay} disabled={busy}>
                <span>{index + 1}</span>
                {isToday && <small className="today-label" aria-hidden="true">Today</small>}
                {!isToday && count > 0 && <small className="diary-count" aria-hidden="true">{count}</small>}
              </button>;
            })}
          </div>
          <div className="diary-calendar-footer">
            <button className="button secondary" type="button" onClick={() => select(today)} disabled={busy}>Today</button>
            <span className="diary-legend"><i aria-hidden="true" /> Saved entries</span>
          </div>
          {monthData.error && <p className="error" role="alert">Calendar counts could not load. <button className="text-link" onClick={monthData.retry}>Retry</button></p>}
        </div>
        {standalone && <section className="panel diary-index" aria-labelledby="diary-index-heading">
          <h3 id="diary-index-heading">Entries</h3>
          {savedEntries.error ? <p className="error" role="alert">Entries could not load. <button className="text-link" onClick={savedEntries.retry}>Retry</button></p>
            : !savedEntries.data ? <p role="status">Loading entries…</p>
            : !savedEntries.data.length ? <p>No entries this month.</p>
            : <ul>{savedEntries.data.map((entry) => <li key={entry.id}>
              <button className="diary-index-entry" type="button" disabled={busy} onClick={() => openEntry(entry.day, entry.id)}>
                <span className="heading-icon"><NotebookPen size={17} aria-hidden="true" /></span>
                <span><strong dir="auto">{entry.title || 'Untitled entry'}</strong><small>{entryDate.format(calendarDate(entry.day))}</small></span>
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </li>)}</ul>}
        </section>}
      </div>
      <section className="diary-notes" aria-labelledby="diary-day-heading" aria-busy={busy}>
        <div className="section-heading diary-date-heading">
          <span className="heading-icon"><CalendarDays size={19} aria-hidden="true" /></span>
          <div><h3 id="diary-day-heading">{dayLabel.format(calendarDate(selectedDay))}</h3>
            {dayData.data && <p>{noteCount(dayData.data.length)}</p>}
          </div>
        </div>
        {dayData.error && <p className="error" role="alert">Notes could not load. <button className="text-link" onClick={dayData.retry}>Retry</button></p>}
        {!dayData.data && !dayData.error && <p className="notice" role="status">Loading notes…</p>}
        <form className="diary-form" onSubmit={save}>
          <label htmlFor="diary-title">Entry title <span>(optional)</span></label>
          <input id="diary-title" type="text" value={title} maxLength={80} dir="auto" disabled={busy}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setDrafts((current) => ({ ...current, [draftKey]: { ...current[draftKey], title: value } }));
            }} />
          <JournalEditor content={content} editorRef={editor} label={editingId ? 'Edit note' : 'Add a note'} disabled={busy}
            onChange={(value) => setDrafts((current) => ({ ...current, [draftKey]: { ...current[draftKey], content: value } }))} />
          {noteTooLong && <p className="error" role="alert">Entries can contain up to 4,000 characters.</p>}
          {error && <p className="error" role="alert">{error}</p>}
          <div className="diary-actions">
            <span role="status">{message}</span>
            {editingId && <button className="button secondary" type="button" disabled={busy} onClick={() => { clearDraft(); setError(''); }}>Cancel edit</button>}
            <button className="button primary" disabled={busy || !dayData.data || !content.note.trim() || noteTooLong}>{pending === 'note' ? 'Saving…' : 'Save entry'}</button>
          </div>
        </form>
        {dayData.data && dayData.data.length > 0 && <ul className="diary-entries">{dayData.data.map((entry, index) => <li key={entry.id}>
          {entry.title && <strong dir="auto">{entry.title}</strong>}
          {entry.format ? <FormattedEntry format={entry.format} /> : <p dir="auto">{entry.note}</p>}
          <div className="diary-entry-actions">
            <button className="text-link" type="button" onClick={() => openEntry(selectedDay, entry.id)} disabled={busy} aria-label={`Edit note ${index + 1}`}><Pencil size={14} /> Edit</button>
            {reminderDateAllowed && !entry.reminderSent && <button className="text-link" type="button" aria-expanded={reminderId === entry.id} disabled={busy}
              onClick={() => {
                setReminderClock(Date.now());
                setReminder(reminderId === entry.id ? undefined : { id: entry.id, time: entry.reminderTime ?? '' });
                setReminderError('');
                setMessage('');
              }}><Bell size={14} /> {entry.reminderTime ? 'Edit reminder' : 'Set reminder'}</button>}
          </div>
          {reminderDateAllowed && entry.reminderTime && <small className="diary-reminder-time">
            {entry.reminderSent ? 'Email reminder sent' : `Email reminder at ${entry.reminderTime} India time`}
          </small>}
          {reminderDateAllowed && reminder?.id === entry.id && <div>
            {!auth?.mailConfigured ? <p>Email delivery is unavailable until SMTP is configured.</p> :
              !auth.account?.emailVerified && <Link className="text-link" to="/account">Verify your email to set a reminder</Link>}
            {canSchedule && noTimesToday && <p>There are no reminder times left today.</p>}
            <form className="reminder-form" onSubmit={(event) => {
              event.preventDefault();
              if (canSchedule && !noTimesToday && reminder.time) void saveReminder(entry.id, reminder.time);
            }}>
              {canSchedule && !noTimesToday && <>
                <div><label htmlFor="diary-reminder-time">Reminder time · India time</label>
                  <input id="diary-reminder-time" type="time" value={reminder.time} min={earliestTime} disabled={busy} required
                    onChange={(event) => setReminder({ id: entry.id, time: event.target.value })} /></div>
                <button className="button primary" disabled={busy || !reminder.time}>Save reminder</button>
              </>}
              <button className="button secondary" type="button" disabled={busy} onClick={() => setReminder(undefined)}>Cancel</button>
              {entry.reminderTime && <button className="button secondary" type="button" disabled={busy}
                onClick={() => void saveReminder(entry.id, null)}>Remove reminder</button>}
            </form>
            {reminderError && <p className="error" role="alert">{reminderError}</p>}
          </div>}
        </li>)}</ul>}
      </section>
    </div>
  </section>;
}
