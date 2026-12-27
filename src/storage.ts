import type { RNPlugin } from '@remnote/plugin-sdk';
import { type Day, daysInMonth, isValidDay, monthKey } from './calendar.ts';
import { choiceError, defaults, resolveMood, sameMood, snapshot, type Entry, type Mood } from './moods.ts';

import { createWriter, journal, type Revision } from './recovery.ts';

type DateValue = { day: number; entry: Entry | 'cleared' };
type List = readonly Mood[];
export type Entries = Partial<Record<number, Entry>> & {
  conflicts?: Partial<Record<number, Revision<DateValue>[]>>
};
export interface Palette { choices: List; conflicts?: Revision<List>[] }

function sameVersions<T>(a: Revision<T>[], b: Revision<T>[]) {
  return a.length === b.length && a.every((item, i) => item.id === b[i].id);
}

function sameDay(a: DateValue, b: DateValue) {
  if (a.entry === 'cleared' || b.entry === 'cleared') return a.entry === b.entry;
  return sameMood(resolveMood(a.entry), resolveMood(b.entry));
}

function distinct<T>(rows: Revision<T>[], same: (a: T, b: T) => boolean) {
  return rows.filter((r, i) => !rows.slice(0, i).some(prev => same(prev.value, r.value)));
}

export class SaveConflict extends Error {
  constructor() { super('Saved data changed. Reopen the calendar to check the latest value.'); }
}

export class LegacyClearError extends Error {
  constructor() { super('The day is cleared, but an older copy may remain. Press Clear again to retry removal.'); }
}

// A Guest tab can read its own write immediately, before another tab's
// overlapping write arrives. Allow a short propagation window before the
// verification read. This cannot guarantee cross-device atomicity.
function beforeConfirmation(signal: AbortSignal, duration = 450) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, duration);
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', cancel, { once: true });
  });
}

// Guest can roll back even acknowledged writes on immediate process exit.
// Keep the UI pending after the *last* mutation, including retirements and
// legacy cleanup. Re-read the revision and its compatibility key afterwards.
// This checks the host's visible state, not a disk or sync guarantee.
const settlementDelay = 3500;

function sameChoices(a: readonly Mood[], b: readonly Mood[]) {
  return a.length === b.length && a.every((choice, i) => sameMood(choice, b[i]));
}

function savedMood(entry: Entry | undefined) {
  return entry === undefined ? undefined : resolveMood(entry);
}

type Host = {
  kb: Pick<RNPlugin['kb'], 'getCurrentKnowledgeBaseData'>;
  storage: Pick<RNPlugin['storage'], 'getSynced' | 'setSynced'>;
};

function decode(value: unknown, date: Day): Entries {
  if (value == null) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid month');
  const last = daysInMonth(date);
  for (const [key, mood] of Object.entries(value)) {
    if (!/^[1-9]\d?$/.test(key) || Number(key) > last) throw Error('Invalid entry');
    resolveMood(mood);
  }
  return value as Entries;
}

export async function openStore({ kb, storage }: Host, signal: AbortSignal) {
  const id = (await kb.getCurrentKnowledgeBaseData())._id;
  if (typeof id !== 'string' || !id.trim()) throw Error('Knowledge base unavailable');

  async function checkSession() {
    signal.throwIfAborted();
    if ((await kb.getCurrentKnowledgeBaseData())._id !== id) throw Error('Knowledge base changed');
    signal.throwIfAborted();
  }

  const prefix = `mood:v1:${encodeURIComponent(id)}:`;
  const key = (date: Day) => prefix + monthKey(date);
  const settingsKey = prefix + 'choices';
  const dayKey = (date: Day) =>
    `mood:v2:${encodeURIComponent(id)}:${monthKey(date)}-${String(date.day).padStart(2, '0')}`;

  const writer = createWriter();
  const recovery = 'mood:v3:' + encodeURIComponent(id) + ':';
  const lists = journal<List>(storage, recovery + 'choices', writer, checkSession, data => {
    if (choiceError(data, 'storage')) throw Error('Invalid saved choices');
    return data as List;
  });

  function dates(date: Day, loading?: AbortSignal) {
    return journal<DateValue>(storage, recovery + monthKey(date), writer, async () => {
      await checkSession();
      loading?.throwIfAborted();
    }, data => {
      const { day, entry } = data as DateValue;
      if (!isValidDay({ ...date, day })) throw Error('Invalid saved date');
      if (entry !== 'cleared') resolveMood(entry);
      return { day, entry };
    });
  }

  async function savedList() {
    await checkSession();
    const choices = await storage.getSynced<List>(settingsKey);
    await checkSession();
    if (choices == null) return defaults;
    if (choiceError(choices, 'storage')) throw Error('Invalid saved choices');
    return choices;
  }

  async function loadChoices(): Promise<Palette> {
    const fallback = await savedList();
    const active = await lists.read();
    if (distinct(active, sameChoices).length > 1) return { choices: [], conflicts: active };
    return { choices: active[0]?.value ?? fallback };
  }

  async function readChoices() {
    const result = await loadChoices();
    if (result.conflicts) throw new SaveConflict();
    return result.choices;
  }

  async function saveChoices(choices: List, displayed?: List, resolving?: Revision<List>[]) {
    const error = choiceError(choices);
    if (error) throw Error(error);
    const fallback = await savedList();
    const active = await lists.read();
    const current = active[0]?.value ?? fallback;
    if (resolving) {
      if (distinct(active, sameChoices).length < 2 || !sameVersions(active, resolving) || !active.some(row => sameChoices(row.value, choices))) throw new SaveConflict();
    } else {
      if (distinct(active, sameChoices).length > 1) throw new SaveConflict();
      if (sameChoices(current, choices)) return;
      if (displayed && !sameChoices(current, displayed)) throw new SaveConflict();
    }
    const id = await lists.publish(active, choices, () => storage.setSynced(settingsKey, choices));
    if (active.length) {
      await beforeConfirmation(signal);
      const published = active.length === 1 ? await lists.readPublished(id)
        : (await lists.read()).find(r => r.id === id)?.value;
      if (!published || !sameChoices(published, choices)) throw new SaveConflict();
      await lists.retire(active);
    }
    await beforeConfirmation(signal, settlementDelay);
    const settled = await lists.read();
    if (!settled.some(r => r.id === id) || settled.some(r => !sameChoices(r.value, choices)) ||
        !sameChoices(await savedList(), choices)) throw new SaveConflict();
  }
  async function legacyMonth(date: Day) {
    if (!isValidDay(date)) throw Error('Invalid date');
    await checkSession();
    const legacy = decode(await storage.getSynced(key(date)), date);
    await checkSession();
    return legacy;
  }

  async function readDay(date: Day): Promise<Entry | 'cleared' | undefined> {
    const value = await storage.getSynced(dayKey(date));
    if (value == null) return undefined;
    if (value === 'cleared') return value;
    resolveMood(value);
    return value as Entry;
  }

  // A monthly record is the fallback for dates not edited in this version.
  // Read the old keys and this month’s recovery index in batches of eight.
  async function readMonth(date: Day, loading?: AbortSignal, settling = false) {
    loading?.throwIfAborted();
    // Only unrelated compatibility keys can be fetched during the final
    // half second. Check the legacy month, selected key and *all* recovery
    // slots after the full post-write interval, even on a fast host.
    const deadline = performance.now() + settlementDelay;
    if (settling) {
      await beforeConfirmation(signal, settlementDelay - 500);
      await checkSession();
    }
    const legacy = settling ? undefined : await legacyMonth(date);
    const values = new Map<number, Entry | 'cleared'>();
    const days = Array.from({ length: daysInMonth(date) }, (_, i) => i + 1);
    // Check the selected date last, including on post-write refresh.
    const others = days.filter(day => day !== date.day);
    async function load(day: number) {
      const value = await readDay({ ...date, day });
      if (value !== undefined) values.set(day, value);
      return value;
    }
    for (let i = 0; i < others.length; i += 8) {
      loading?.throwIfAborted();
      signal.throwIfAborted();
      await Promise.all(others.slice(i, i + 8).map(load));
      await checkSession();
    }
    loading?.throwIfAborted();
    if (settling) {
      const remaining = Math.ceil(deadline - performance.now());
      if (remaining > 0) await beforeConfirmation(signal, remaining);
    }
    const entries: Entries = { ...(legacy ?? await legacyMonth(date)) };
    const selected = await load(date.day);
    await checkSession();
    for (const [day, value] of values) {
      if (value === 'cleared') delete entries[day];
      else entries[day] = value;
    }
    const active = await dates(date, loading).read();
    for (const day of days) {
      const rows = active.filter(r => r.value.day === day);
      if (!rows.length) continue;
      if (distinct(rows, sameDay).length > 1) {
        (entries.conflicts ??= {})[day] = rows;
        delete entries[day];
      } else {
        const { entry } = rows[0].value;
        if (entry === 'cleared') delete entries[day];
        else entries[day] = entry;
      }
    }
    return { entries, selected, active };
  }

  async function read(date: Day, loading?: AbortSignal) {
    return (await readMonth(date, loading)).entries;
  }

  async function pruneLegacy(date: Day, original: Entry) {
    // Only an explicit Clear may remove old data. Re-read after confirming
    // the marker so unrelated edits during the save are not written back.
    try {
      const latest = await legacyMonth(date);
      if (latest[date.day] === undefined) return;
      if (!sameMood(savedMood(latest[date.day]), savedMood(original))) throw new SaveConflict();
      const remaining = { ...latest };
      delete remaining[date.day];
      signal.throwIfAborted();
      await storage.setSynced(key(date), remaining);
      await checkSession();
    } catch {
      signal.throwIfAborted();
      throw new LegacyClearError();
    }
  }

  async function save(date: Day, entry: Entry | undefined, displayed?: Entries, resolving?: Revision<DateValue>[]) {
    const mood = savedMood(entry);
    const original = (await legacyMonth(date))[date.day];
    const current = await readDay(date);
    await checkSession();
    const edits = dates(date);
    const active = await edits.read();
    const previous = active.filter(r => r.value.day === date.day);
    const last = previous[0]?.value.entry ?? current ?? original;
    const before = last === 'cleared' ? undefined : savedMood(last);
    const value = { day: date.day, entry: mood ? snapshot(mood) : 'cleared' } as const;
    if (resolving) {
      if (distinct(previous, sameDay).length < 2 || !sameVersions(previous, resolving) || !previous.some(r => sameDay(r.value, value))) throw new SaveConflict();
    } else if (distinct(previous, sameDay).length > 1 || displayed?.conflicts?.[date.day]) {
      throw new SaveConflict();
    }
    const changed = !!resolving || !sameMood(before, mood);
    const cleanup = !mood && original !== undefined;
    let id: string | undefined;
    if (changed) {
      if (!resolving && displayed && !sameMood(before, savedMood(displayed[date.day]))) throw new SaveConflict();
      id = await edits.publish(active, value, () => storage.setSynced(dayKey(date), value.entry));
      // No early read is needed if nothing will be retired or pruned.
      if (previous.length || cleanup) await beforeConfirmation(signal);
      if (previous.length) {
        const published = previous.length === 1 && !cleanup ? await edits.readPublished(id)
          : (await edits.read()).find(r => r.id === id)?.value;
        if (!published || !sameDay(published, value)) throw new SaveConflict();
        await edits.retire(previous);
      }
    }
    async function confirmedMonth(settling = false) {
      const result = await readMonth(date, undefined, settling);
      const { entries, selected } = result;
      if (entries.conflicts?.[date.day] || !sameMood(savedMood(entries[date.day]), mood) ||
          (id && (!result.active.some(r => r.id === id && r.value.day === date.day) ||
            selected === undefined || !sameDay(value, { day: date.day, entry: selected })))) {
        throw new SaveConflict();
      }
      return result;
    }
    if (cleanup && (await confirmedMonth()).selected === 'cleared') await pruneLegacy(date, original);
    const { entries } = await confirmedMonth(changed || cleanup);
    if (cleanup && (await legacyMonth(date))[date.day] !== undefined) throw new LegacyClearError();
    return entries;
  }
  return { read, save, readChoices, loadChoices, saveChoices };
}

export type Store = Awaited<ReturnType<typeof openStore>>;
export const dayOptions = (rows: Revision<DateValue>[]) => distinct(rows, sameDay);
export const listOptions = (rows: Revision<List>[]) => distinct(rows, sameChoices);
