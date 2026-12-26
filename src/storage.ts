import type { RNPlugin } from '@remnote/plugin-sdk';
import { type Day, daysInMonth, isValidDay, monthKey } from './calendar.ts';
import { choiceError, defaults, resolveMood, sameMood, snapshot, type Entry, type Mood } from './moods.ts';

export type Entries = Partial<Record<number, Entry>>;

export class SaveConflict extends Error {
  constructor() { super('Saved data changed. Reopen the calendar to check the latest value.'); }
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
    if (!sameChoices(await readChoices(), choices)) throw new SaveConflict();
  }
  async function read(date: Day) {
    if (!isValidDay(date)) throw Error('Invalid date');
    await checkSession();
    const value = await storage.getSynced(key(date));
    await checkSession();
    return decode(value, date);
  }
  async function save(date: Day, entry: Entry | undefined, displayed?: Entries) {
    // Keep other days from the latest month, but don't replace a day changed since it was displayed.
    const mood = savedMood(entry);
    const current = await read(date);
    const previous = savedMood(current[date.day]);
    if (sameMood(previous, mood)) return current;
    if (displayed && !sameMood(previous, savedMood(displayed[date.day]))) throw new SaveConflict();
    const next = { ...current };
    if (mood) next[date.day] = snapshot(mood);
    else delete next[date.day];
    signal.throwIfAborted();
    await storage.setSynced(key(date), next);
    // Synced storage has no atomic compare-and-set. Catch visible races without retrying over edits.
    const saved = await read(date);
    if (!sameMood(savedMood(saved[date.day]), mood)) throw new SaveConflict();
    return saved;
  }
  return { read, save, readChoices, saveChoices };
}

export interface Store {
  read(date: Day): Promise<Entries>;
  save(date: Day, entry: Entry | undefined, displayed?: Entries): Promise<Entries>;
  readChoices(): Promise<readonly Mood[]>;
  saveChoices(choices: readonly Mood[], displayed?: readonly Mood[]): Promise<void>;
}
