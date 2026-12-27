import type { RNPlugin } from '@remnote/plugin-sdk';
import { type Day, daysInMonth, isValidDay, monthKey } from './calendar.ts';
import { choiceError, defaults, resolveMood, sameMood, snapshot, type Entry, type Mood } from './moods.ts';

export type Entries = Partial<Record<number, Entry>>;

export class SaveConflict extends Error {
  constructor() { super('Saved data changed. Reopen the calendar to check the latest value.'); }
}

export class LegacyClearError extends Error {
  constructor() { super('The day is cleared, but an older copy may remain. Press Clear again to retry removal.'); }
}

// A Guest tab can read its own write immediately, before another tab's
// overlapping write arrives. Allow a short propagation window before the
// verification read. This cannot guarantee cross-device atomicity.
function beforeConfirmation(signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, 450);
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', cancel, { once: true });
  });
}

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

  async function readChoices(): Promise<readonly Mood[]> {
    await checkSession();
    const choices = await storage.getSynced<readonly Mood[]>(settingsKey);
    await checkSession();
    if (choices == null) return defaults;
    if (choiceError(choices, 'storage')) throw Error('Invalid saved choices');
    return choices;
  }

  async function saveChoices(choices: readonly Mood[], displayed?: readonly Mood[]) {
    const error = choiceError(choices);
    if (error) throw Error(error);
    const current = await readChoices();
    if (sameChoices(current, choices)) return;
    if (displayed && !sameChoices(current, displayed)) throw new SaveConflict();
    signal.throwIfAborted();
    await storage.setSynced(settingsKey, choices);
    await beforeConfirmation(signal);
    if (!sameChoices(await readChoices(), choices)) throw new SaveConflict();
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
  // One legacy read plus at most 31 date reads, never more than eight in flight.
  async function readMonth(date: Day, loading?: AbortSignal) {
    loading?.throwIfAborted();
    const entries = { ...await legacyMonth(date) };
    const days = Array.from({ length: daysInMonth(date) }, (_, i) => i + 1);
    // Check the selected date last, including on post-write refresh.
    const others = days.filter(day => day !== date.day);
    async function load(day: number) {
      const value = await readDay({ ...date, day });
      if (value === 'cleared') delete entries[day];
      else if (value !== undefined) entries[day] = value;
      return value;
    }
    for (let i = 0; i < others.length; i += 8) {
      loading?.throwIfAborted();
      signal.throwIfAborted();
      await Promise.all(others.slice(i, i + 8).map(load));
      await checkSession();
    }
    loading?.throwIfAborted();
    const selected = await load(date.day);
    await checkSession();
    return { entries, selected };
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

  async function save(date: Day, entry: Entry | undefined, displayed?: Entries) {
    const mood = savedMood(entry);
    // Check the selected date just before the write, without waiting on other days.
    const original = (await legacyMonth(date))[date.day];
    const current = await readDay(date);
    await checkSession();
    const previous = current === 'cleared' ? undefined : savedMood(current ?? original);
    if (!sameMood(previous, mood)) {
      if (displayed && !sameMood(previous, savedMood(displayed[date.day]))) throw new SaveConflict();
      signal.throwIfAborted();
      await storage.setSynced(dayKey(date), mood ? snapshot(mood) : 'cleared');
      await beforeConfirmation(signal);
    }
    const { entries, selected } = await readMonth(date);
    if (!sameMood(savedMood(entries[date.day]), mood)) throw new SaveConflict();
    if (!mood && original !== undefined && selected === 'cleared') await pruneLegacy(date, original);
    return entries;
  }
  return { read, save, readChoices, saveChoices };
}

export interface Store {
  read(date: Day, loading?: AbortSignal): Promise<Entries>;
  save(date: Day, entry: Entry | undefined, displayed?: Entries): Promise<Entries>;
  readChoices(): Promise<readonly Mood[]>;
  saveChoices(choices: readonly Mood[], displayed?: readonly Mood[]): Promise<void>;
}
