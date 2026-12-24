import { Bell, CalendarDays, ChevronLeft, ChevronRight, NotebookPen, Pencil, Plus } from 'lucide-react';
import '@fontsource-variable/caveat';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from './account';
import { api, type DiaryDayCount, type DiaryEntry, type DiaryEntrySummary } from './api';
import { FormattedEntry, JournalEditor, type JournalContent } from './journal-editor';
import { readReminderTime, ReminderTimePicker, reminderTimeValue, type ReminderTime } from './reminder-time-picker';
import { useData } from './use-data';

const monthLabel = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayLabel = new Intl.DateTimeFormat('en-IN', { dateStyle: 'full', timeZone: 'UTC' });
const entryDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const indiaDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', dateStyle: 'short' });
const indiaTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const arrowDays: Record<string, number | undefined> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

type NotebookView = { entryId?: string; composing?: 'new' | 'edit'; turn?: 'forward' | 'backward' };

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
  const [view, setView] = useState<NotebookView>({});
  const [reminder, setReminder] = useState<{ id: string; time: ReminderTime }>();
  const [reminderClock, setReminderClock] = useState(Date.now);
  const [reminderError, setReminderError] = useState('');
  const [pending, setPending] = useState<'note' | 'reminder'>();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const selectedButton = useRef<HTMLButtonElement>(null);
  const focusSelected = useRef(false);
  const editor = useRef<HTMLDivElement>(null);
  const focusEditor = useRef(false);
  const notebookPaper = useRef<HTMLElement>(null);
  const focusPaper = useRef(false);
  const previousPage = useRef<HTMLButtonElement>(null);
  const nextPage = useRef<HTMLButtonElement>(null);
  const focusEdge = useRef<'previous' | 'next'>(undefined);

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
  const entries = dayData.data ?? [];
  // The API returns each day's entries in save order, including notes saved before the redesign.
  const pageIndex = Math.max(0, entries.findIndex(({ id }) => id === view.entryId));
  const entry = entries[pageIndex];
  const editingEntry = view.composing === 'edit' ? entry : undefined;
  const editingId = editingEntry?.id;
  const draftKey = editingId ?? selectedDay;
  const showEditor = Boolean(dayData.data && (!entry || view.composing));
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
  const timeToSave = reminder ? reminderTimeValue(reminder.time) : '';
  const timeTooEarly = Boolean(timeToSave && earliestTime && timeToSave < earliestTime);
  const selectedDateLabel = entryDate.format(calendarDate(selectedDay));

  useEffect(() => {
    if (focusSelected.current) {
      selectedButton.current?.focus();
      focusSelected.current = false;
    }
  }, [selectedDay]);

  useEffect(() => {
    if (showEditor && focusEditor.current) {
      editor.current?.focus();
      focusEditor.current = false;
    }
  }, [showEditor]);

  useEffect(() => {
    if (focusPaper.current && notebookPaper.current) {
      notebookPaper.current.focus();
      focusPaper.current = false;
    }
    if (focusEdge.current) {
      const edge = focusEdge.current === 'previous' ? previousPage : nextPage;
      edge.current?.focus();
      focusEdge.current = undefined;
    }
  }, [view, entry]);

  useEffect(() => {
    if (!reminderId || !reminderDateAllowed) return;
    const timer = setInterval(() => setReminderClock(Date.now()), 10_000);
    return () => clearInterval(timer);
  }, [reminderId, reminderDateAllowed]);

  function resetFeedback() {
    setReminderClock(Date.now());
    setReminder(undefined);
    setReminderError('');
    setError('');
    setMessage('');
  }

  function select(day: string, entryId?: string) {
    focusPaper.current = Boolean(entryId);
    setSelectedDay(day);
    setView({ entryId });
    resetFeedback();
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

  function turnPage(offset: -1 | 1) {
    const nextIndex = pageIndex + offset;
    const nextEntry = entries[nextIndex];
    if (!nextEntry || busy) return;
    if (nextIndex === 0 && document.activeElement === previousPage.current) focusEdge.current = 'next';
    if (nextIndex === entries.length - 1 && document.activeElement === nextPage.current) focusEdge.current = 'previous';
    setView({ entryId: nextEntry.id, turn: offset === 1 ? 'forward' : 'backward' });
    resetFeedback();
  }

  function compose(composing: 'new' | 'edit') {
    focusEditor.current = true;
    setView({ entryId: entry?.id, composing });
    resetFeedback();
  }

  function clearDraft() {
    setDrafts((current) => ({ ...current, [draftKey]: undefined }));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dayData.data || !content.note.trim() || noteTooLong || busy) return;
    setPending('note');
    setError('');
    setMessage('');
    try {
      const updatedEntries = await api<DiaryEntry[]>(editingId ? `${dayPath}/${editingId}` : dayPath, {
        method: editingId ? 'PUT' : 'POST', body: { note: content.note, format: content.format, title },
      });
      dayData.update(updatedEntries);
      if (monthData.data) {
        monthData.update([...monthData.data.filter(({ day }) => day !== selectedDay), { day: selectedDay, count: updatedEntries.length }]);
      } else {
        monthData.retry();
      }
      if (standalone) savedEntries.retry();
      clearDraft();
      setView({ entryId: editingId ?? updatedEntries.at(-1)?.id });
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
    <h2 id="study-diary-heading" className={standalone ? 'sr-only' : 'diary-heading'}>Study Journal</h2>
    <div className="diary-layout">
      <div className="diary-sidebar">
        <div className="diary-calendar">
          <div className="diary-month-controls">
            <button className="button secondary" type="button" aria-label="Previous month" onClick={() => changeMonth(-1)} disabled={busy || month === '0000-01'}><ChevronLeft size={18} /></button>
            <h3 id="diary-month-heading" aria-live="polite">{monthLabel.format(first)}</h3>
            <button className="button secondary" type="button" aria-label="Next month" onClick={() => changeMonth(1)} disabled={busy || month === '9999-12'}><ChevronRight size={18} /></button>
          </div>
          <div className="diary-weekdays" aria-hidden="true">{weekdays.map((day) => <span key={day}>{day}</span>)}</div>
          <div className="diary-days" id="journal-date-picker" role="group" aria-labelledby="diary-month-heading">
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
            : <ul>{savedEntries.data.map((item) => <li key={item.id}>
              <button className="diary-index-entry" type="button" disabled={busy} onClick={() => select(item.day, item.id)}
                aria-current={item.id === entry?.id && !showEditor ? 'page' : undefined}>
                <span className="heading-icon"><NotebookPen size={17} aria-hidden="true" /></span>
                <span><strong dir="auto">{item.title || 'Untitled entry'}</strong><small>{entryDate.format(calendarDate(item.day))}</small></span>
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </li>)}</ul>}
        </section>}
      </div>
      <section className="diary-notes" aria-labelledby="diary-day-heading" aria-busy={busy}>
        <div className="section-heading diary-date-heading">
          <span className="heading-icon"><CalendarDays size={19} aria-hidden="true" /></span>
          <div><h3 id="diary-day-heading">{dayLabel.format(calendarDate(selectedDay))}</h3>
            {dayData.data && <p>{noteCount(entries.length)}</p>}
          </div>
          {entry && !showEditor && <button className="button secondary diary-new-entry" type="button" disabled={busy} onClick={() => compose('new')}>
            <Plus size={16} aria-hidden="true" /> New entry
          </button>}
        </div>
        {dayData.error && <p className="error" role="alert">Notes could not load. <button className="text-link" onClick={dayData.retry}>Retry</button></p>}
        {!dayData.data && !dayData.error && <p className="notice" role="status">Loading notes…</p>}
        {showEditor && <form className="diary-form" onSubmit={save}>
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
            {entry && <button className="button secondary" type="button" disabled={busy} onClick={() => {
              clearDraft();
              setView({ entryId: entry.id });
              resetFeedback();
            }}>{editingId ? 'Cancel edit' : 'Cancel new entry'}</button>}
            <button className="button primary" disabled={busy || !dayData.data || !content.note.trim() || noteTooLong}>{pending === 'note' ? 'Saving…' : 'Save entry'}</button>
          </div>
        </form>}
        {entry && !showEditor && <div className="diary-reader">
          <div className="diary-page-spread" role="group" aria-label="Notebook pages">
            {pageIndex > 0 && <button type="button" className="diary-page-edge diary-page-previous" aria-label="Previous page"
              ref={previousPage} disabled={busy} onClick={() => turnPage(-1)}>
              <ChevronLeft size={15} aria-hidden="true" />
            </button>}
            <div className="diary-page-window">
              <article className="diary-page-paper" key={entry.id} data-turn={view.turn} aria-label="Saved note" ref={notebookPaper} tabIndex={-1}>
                {entry.title && <h4 dir="auto">{entry.title}</h4>}
                {entry.format ? <FormattedEntry format={entry.format} /> : <p className="diary-page-text" dir="auto">{entry.note}</p>}
              </article>
            </div>
            {pageIndex < entries.length - 1 && <button type="button" className="diary-page-edge diary-page-next" aria-label="Next page"
              ref={nextPage} disabled={busy} onClick={() => turnPage(1)}>
              <ChevronRight size={15} aria-hidden="true" />
            </button>}
          </div>
          <p className="diary-page-number" role="status">Page {pageIndex + 1} of {entries.length}</p>
          <div className="diary-entry-actions">
            <button className="text-link" type="button" onClick={() => compose('edit')} disabled={busy}><Pencil size={14} aria-hidden="true" /> Edit note</button>
            {reminderDateAllowed && !entry.reminderSent && <button className="text-link" type="button" aria-expanded={reminderId === entry.id} disabled={busy}
              onClick={() => {
                setReminderClock(Date.now());
                setReminder(reminderId === entry.id ? undefined : { id: entry.id, time: readReminderTime(entry.reminderTime) });
                setReminderError('');
                setMessage('');
              }}><Bell size={14} /> {entry.reminderTime ? 'Edit reminder' : 'Set reminder'}</button>}
          </div>
          {reminderDateAllowed && entry.reminderTime && <small className="diary-reminder-time">
            {entry.reminderSent ? 'Email reminder sent' : `Email reminder at ${entry.reminderTime} India time`}
          </small>}
          {reminderDateAllowed && reminder?.id === entry.id && <div className="diary-reminder-editor">
            {!auth?.mailConfigured ? <p>Email delivery is unavailable until SMTP is configured.</p> :
              !auth.account?.emailVerified && <Link className="text-link" to="/account">Verify your email to set a reminder</Link>}
            {canSchedule && noTimesToday && <p>There are no reminder times left today.</p>}
            <form className="reminder-form" onSubmit={(event) => {
              event.preventDefault();
              if (canSchedule && !noTimesToday && !timeTooEarly && timeToSave) void saveReminder(entry.id, timeToSave);
            }}>
              <div className="reminder-fields">
                <div className="reminder-date-field">
                  <span>Journal date</span>
                  <button type="button" className="button secondary reminder-date-button" aria-controls="journal-date-picker"
                    aria-label={`Choose journal date, ${selectedDateLabel}`} disabled={busy}
                    onClick={() => selectedButton.current?.focus()}>
                    <CalendarDays size={16} aria-hidden="true" /><time dateTime={selectedDay}>{selectedDateLabel}</time>
                    <ChevronRight size={15} aria-hidden="true" />
                  </button>
                </div>
                {canSchedule && !noTimesToday && <ReminderTimePicker value={reminder.time} disabled={busy}
                  onChange={(time) => setReminder({ id: entry.id, time })} />}
              </div>
              {canSchedule && !noTimesToday && timeTooEarly && <p className="reminder-time-hint" role="status">Choose a time from {earliestTime} India time.</p>}
              <div className="reminder-actions">
                {canSchedule && !noTimesToday && <button className="button primary" disabled={busy || !timeToSave || timeTooEarly}>Save reminder</button>}
                <button className="button secondary" type="button" disabled={busy} onClick={() => setReminder(undefined)}>Cancel</button>
                {entry.reminderTime && <button className="button secondary" type="button" disabled={busy}
                  onClick={() => void saveReminder(entry.id, null)}>Remove reminder</button>}
              </div>
            </form>
            {reminderError && <p className="error" role="alert">{reminderError}</p>}
          </div>}
        </div>}
        <p className="diary-message" role="status">{message}</p>
      </section>
    </div>
  </section>;
}
