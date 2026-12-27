import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { renderWidget, usePlugin, WidgetLocation } from '@remnote/plugin-sdk';
import { arrowDestination, calendarDate, daysInMonth, monthKey, move, parseDay, today, type Day } from '../calendar.ts';
import { LegacyClearError, openStore, SaveConflict, dayOptions, listOptions, type Entries, type Palette, type Store } from '../storage.ts';
import { resolveMood, sameMood, type Mood } from '../moods.ts';
import { Customize } from './customize.tsx';

const monthName = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const fullDate = new Intl.DateTimeFormat('en', { dateStyle: 'full', timeZone: 'UTC' });
const week = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

function Mark({ mood }: { mood: Mood }) {
  return <span className={`mark ${mood.color}`} aria-hidden="true" />;
}

interface Session { store: Store; initial?: Day; signal: AbortSignal; palette: Palette }

function Month({ store, initial, signal, palette }: Session) {
  const [choices, setChoices] = useState(palette.choices);
  const [listConflict, setListConflict] = useState(palette.conflicts);
  const [editing, setEditing] = useState(false);
  const customizeButton = useRef<HTMLButtonElement>(null);
  const returning = useRef(false);
  useLayoutEffect(() => {
    if (!editing && returning.current) {
      customizeButton.current?.focus();
      returning.current = false;
    }
  }, [editing]);
  const [cursor, setCursor] = useState(initial ?? today);
  const [selected, setSelected] = useState(!!initial);
  const [entries, setEntries] = useState<Entries>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(0);
  const focusDay = useRef(true);
  const dayButton = useRef<HTMLButtonElement>(null);
  const month = monthKey(cursor);
  const now = today();
  const conflict = selected ? entries?.conflicts?.[cursor.day] : undefined;
  const saved = selected ? entries?.[cursor.day] : undefined;
  const mood = saved === undefined ? undefined : resolveMood(saved);
  const historical = mood && !choices.some(choice => sameMood(choice, mood));
  const first = (calendarDate({ ...cursor, day: 1 }).getUTCDay() + 6) % 7;

  // Retire the old read during the month switch, before its promise can resolve.
  useLayoutEffect(() => {
    const loading = new AbortController();
    store.read(cursor, loading.signal).then(value => {
      if (!loading.signal.aborted) setEntries(value);
    }, () => {
      if (!loading.signal.aborted) setError('Couldn’t read this month. Retry or reopen the calendar.');
    });
    return () => loading.abort();
  }, [month, store, retry]);

  useLayoutEffect(() => {
    if (focusDay.current) dayButton.current?.focus();
    focusDay.current = false;
  }, [cursor]);

  function select(date?: Day, focus = false) {
    if (!date || saving) return;
    if (monthKey(date) !== month) {
      setEntries(undefined);
      setError('');
    }
    focusDay.current = focus;
    setCursor(date);
    setSelected(true);
  }

  async function recoverList(value: readonly Mood[]) {
    if (saving || !listConflict) return;
    setSaving(true);
    setError('');
    try {
      await store.saveChoices(value, undefined, listConflict);
      if (signal.aborted) return;
      setChoices(value);
      setListConflict(undefined);
      dayButton.current?.focus();
    } catch (reason) {
      if (!signal.aborted) dayButton.current?.focus();
      if (!signal.aborted) setError(reason instanceof SaveConflict ? reason.message :
        'Couldn’t confirm your list. Reopen the calendar to review both versions.');
    } finally {
      if (!signal.aborted) setSaving(false);
    }
  }

  async function record(value?: Mood, resolve = false) {
    if (!entries || !selected || saving || !!conflict !== resolve ||
        (!resolve && (listConflict || sameMood(value, mood)))) return;
    setSaving(true);
    setError('');
    try {
      const next = await store.save(cursor, value, entries, conflict);
      if (!signal.aborted) {
        setEntries(next);
        if (resolve) dayButton.current?.focus();
      }
    } catch (reason) {
      if (resolve && !signal.aborted) dayButton.current?.focus();
      if (!signal.aborted) setError(reason instanceof SaveConflict || reason instanceof LegacyClearError ? reason.message :
        'Couldn’t confirm the save. Reopen the calendar to check your entry.');
    } finally {
      if (!signal.aborted) setSaving(false);
    }
  }

  if (editing) return <Customize choices={choices} store={store} signal={signal} finish={next => {
    if (next) setChoices(next);
    returning.current = true;
    setEditing(false);
  }} />;

  const disabled = saving || !entries || !selected;
  const prev = move(cursor, -1);
  const next = move(cursor, 1);
  return <>
    <div className="month-bar">
      <h2 aria-live="polite">{monthName.format(calendarDate(cursor))}</h2>
      <button className="today" aria-disabled={saving} onClick={() => select(today())}>Today</button>
      <button className="icon" aria-label="Previous month" aria-disabled={saving || !prev} onClick={() => select(prev)}>‹</button>
      <button className="icon" aria-label="Next month" aria-disabled={saving || !next} onClick={() => select(next)}>›</button>
    </div>
    <div className="days" role="group" aria-label="Calendar days. Use arrow keys to move by day or week.">
      {week.map(day => <span key={day} aria-hidden="true">{day}</span>)}
      {Array.from({ length: daysInMonth(cursor) }, (_, i) => {
        const day = i + 1;
        const date = { ...cursor, day };
        const here = day === cursor.day;
        const value = entries?.[day];
        const entry = value === undefined ? undefined : resolveMood(value);
        const status = entries?.conflicts?.[day] ? 'Conflicting edits' : entries ? entry?.name ?? 'Unrecorded' : 'Not loaded';
        return <button key={day} className={`day ${entry?.color ?? ''}`}
          style={day === 1 ? { gridColumnStart: first + 1 } : undefined}
          aria-label={`${fullDate.format(calendarDate(date))}, ${status}`}
          aria-pressed={here && selected} aria-disabled={saving}
          aria-current={month === monthKey(now) && day === now.day ? 'date' : undefined}
          ref={here ? dayButton : undefined} tabIndex={here ? 0 : -1}
          onClick={() => select(date)} onKeyDown={event => {
            if (event.altKey || event.metaKey || event.ctrlKey) return;
            const target = arrowDestination(date, event.key);
            if (target) {
              event.preventDefault();
              select(target, true);
            }
          }}>
          {day}{entries?.conflicts?.[day] && <strong aria-hidden="true">!</strong>}{entry && <Mark mood={entry} />}
        </button>;
      })}
    </div>
    <div className="editor">
      <div className="summary" role="status">
        <strong>{selected ? fullDate.format(calendarDate(cursor)) : 'Choose a date'}</strong>
        <span>{!selected ? 'This note has no verified date.' : saving ? 'Saving…' : conflict ? 'Conflicting edits' : entries ? mood?.name ?? 'Unrecorded' : error ? 'Unavailable' : 'Loading…'}</span>
        {historical && <span>Saved with an earlier mood list</span>}
      </div>
      {conflict && <section className="recover day-conflict" aria-label="Conflicting day edits">
        <strong>{saving ? 'Confirming your choice…' : 'Which entry should stay?'}</strong>
        <span>Choose one to discard the other edits, or close to decide later.</span>
        {dayOptions(conflict).map(({ id, value: { entry } }) => {
          const option = entry === 'cleared' ? undefined : resolveMood(entry);
          return <button key={id} disabled={saving} onClick={() => record(option, true)}>
            {option ? `Keep ${option.name} (${option.color})` : 'Keep day cleared'}
          </button>;
        })}
      </section>}
      {!conflict && !listConflict && <>
      <button className="clear" aria-describedby="day-sync" aria-disabled={disabled || !mood} onClick={() => record()}>Clear</button>
      <div className="choices" role="group" aria-label="Mood for selected date" aria-describedby="day-sync">
        {choices.map(choice => <button key={choice.id} className={choice.color} aria-pressed={sameMood(choice, mood)}
          aria-disabled={disabled} onClick={() => record(choice)}><Mark mood={choice} /><span>{choice.name}</span></button>)}
      </div>
      </>}
    </div>
    {listConflict ? <section className="recover list-conflict" aria-label="Conflicting mood lists">
      <strong role="status">{saving ? 'Confirming your choice…' : 'Which mood list should stay?'}</strong>
      <span>Keep one list to discard the others, or close to decide later. Recorded days stay the same.</span>
      {listOptions(listConflict).map(({ id, value }, i) =>
        <button key={id} disabled={saving} onClick={() => recoverList(value)}>
          Keep list {i + 1} · {value.map(item => `${item.name} (${item.color})`).join(', ')}
        </button>)}
    </section> : <button className="settings" ref={customizeButton} disabled={saving} onClick={() => setEditing(true)}>Customize moods</button>}
    <p className="sync-note" id="day-sync">Use one tab or device at a time. Reopen to review overlapping saves. Select a day marked ! to choose which entry to keep.</p>
    {error && <div role="alert">{error} {!entries && <button onClick={() => {
      setError(''); setRetry(retry + 1);
    }}>Retry</button>}</div>}
  </>;
}

function Calendar() {
  const plugin = usePlugin();
  const [session, setSession] = useState<Session>();
  const [failed, setFailed] = useState(false);
  const [closeFailed, setCloseFailed] = useState(false);
  const closing = useRef(false);
  useLayoutEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function start() {
      const { contextData } = await plugin.widget.getWidgetContext<WidgetLocation.Popup>();
      if (signal.aborted) return;
      const initial = contextData?.today === true ? today() : parseDay(contextData?.date);
      const store = await openStore(plugin, signal);
      const palette = await store.loadChoices();
      if (!signal.aborted) setSession({ initial, store, signal, palette });
    }
    start().catch(() => { if (!signal.aborted) setFailed(true); });
    return () => {
      closing.current = false;
      controller.abort();
    };
  }, [plugin]);

  async function close() {
    if (closing.current) return;
    closing.current = true;
    setCloseFailed(false);
    try {
      await plugin.widget.closePopup(true);
    } catch {
      if (closing.current) setCloseFailed(true);
    } finally {
      closing.current = false;
    }
  }

  function keyboard(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      void close();
    } else if (event.key === 'Tab') {
      const buttons = event.currentTarget.querySelectorAll<HTMLElement>(
        'button:not([tabindex="-1"]):enabled, input:enabled, select:enabled');
      const first = buttons[0], last = buttons[buttons.length - 1];
      if (event.target === event.currentTarget || event.target === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }
  }
  return <main className="mood" role="dialog" aria-modal="true" aria-labelledby="title" tabIndex={-1} onKeyDown={keyboard}>
    <header>
      <img src="./logo.svg" width="24" height="24" alt="" />
      <h1 id="title">Daily Mood Calendar</h1>
      <button autoFocus className="icon" aria-label="Close calendar" onClick={close}>×</button>
    </header>
    {closeFailed && <div role="alert">Couldn’t close the calendar. Try closing it again.</div>}
    {session ? <Month {...session} /> : failed ? <p role="alert">Couldn’t read this knowledge base or its mood settings. Close and reopen the calendar.</p> : <p role="status">Loading…</p>}
  </main>;
}
renderWidget(Calendar);
