import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { choiceError, colors, defaults, maxChoices, maxName, minChoices, newMood, normalizeName, type Color, type Mood } from '../moods.ts';
import { SaveConflict, type Store } from '../storage.ts';

interface Props {
  choices: readonly Mood[];
  store: Store;
  signal: AbortSignal;
  finish: (result?: readonly Mood[]) => void;
}

export function Customize({ choices, store, signal, finish }: Props) {
  const [draft, setDraft] = useState(choices);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    // Disabling a focused form control while saving can move focus outside the dialog.
    if (!saving && error && document.activeElement === document.body) saveButton.current?.focus();
  }, [saving, error]);
  const focusRow = useRef<number>();
  useLayoutEffect(() => {
    if (focusRow.current !== undefined) {
      form.current?.querySelectorAll('input')[focusRow.current]?.focus();
      focusRow.current = undefined;
    }
  }, [draft]);

  function update(items: readonly Mood[], focus?: number) {
    focusRow.current = focus;
    setError('');
    setDraft(items);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const next = draft.map(item => ({ ...item, name: normalizeName(item.name) }));
    const issue = choiceError(next);
    if (issue) return setError(issue);
    setSaving(true);
    try {
      await store.saveChoices(next, choices);
      if (!signal.aborted) finish(next);
    } catch (reason) {
      if (!signal.aborted) {
        setSaving(false);
        setError(reason instanceof SaveConflict ? reason.message :
          'Couldn’t confirm the save. Reopen the calendar to check your settings.');
      }
    }
  }

  return <form className="customize" ref={form} tabIndex={-1} onSubmit={save} onKeyDown={event => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      event.preventDefault();
      if (!saving) finish();
    }
  }}>
    <h2>Customize moods</h2>
    <p id="list-sync">Keep {minChoices}–{maxChoices} moods. Saved days keep their original labels.
      Edit this list in one tab or device at a time. Another save can replace yours.</p>
    <fieldset disabled={saving} aria-describedby="list-sync">
      <legend>Mood names and colors</legend>
      {draft.map((item, i) => <div className="mood-row" key={item.id}>
        <input aria-label={`Mood ${i + 1} name`} autoFocus={i === 0} value={item.name} maxLength={maxName}
          autoComplete="off" placeholder="Name" onChange={event => update(draft.map(m =>
            m === item ? { ...m, name: event.target.value } : m))} />
        <select className={item.color} aria-label={`Color and shape for mood ${i + 1}`} value={item.color}
          onChange={event => update(draft.map(m => m === item ? { ...m, color: event.target.value as Color } : m))}>
          {Object.entries(colors).map(([color, shape]) => <option key={color} value={color}>{color} · {shape}</option>)}
        </select>
        <button type="button" className="icon" disabled={draft.length <= minChoices}
          aria-label={`Remove mood ${i + 1}: ${item.name}`} title="Remove mood"
          onClick={() => update(draft.filter(m => m !== item), Math.min(i, draft.length - 2))}>−</button>
      </div>)}
      <div className="actions">
        <button type="button" disabled={draft.length >= maxChoices}
          onClick={() => update([...draft, newMood(draft)], draft.length)}>+ Add mood</button>
        <button type="button" onClick={() => update(defaults, 0)}>Restore defaults</button>
      </div>
    </fieldset>
    {error && <div role="alert">{error}</div>}
    <div className="actions">
      <button type="button" disabled={saving} onClick={() => finish()}>Cancel</button>
      <button ref={saveButton} type="submit" className="primary" disabled={saving}>{saving ? 'Saving…' : 'Save moods'}</button>
    </div>
  </form>;
}
