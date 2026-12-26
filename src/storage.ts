import type { RNPlugin } from '@remnote/plugin-sdk';
import { type Day, daysInMonth, monthKey } from './calendar.ts';
import { choiceError, defaults, resolveMood, sameMood, snapshot, type Entry, type Mood } from './moods.ts';

export type Entries = Partial<Record<number, Entry>>;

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
  if (!id) throw Error('Knowledge base unavailable');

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
    if (choiceError(choices)) throw Error('Invalid saved choices');
    return choices;
  }

  async function saveChoices(choices: readonly Mood[]) {
    const error = choiceError(choices);
    if (error) throw Error(error);
    await checkSession();
    await storage.setSynced(settingsKey, choices);
  }
  async function read(date: Day) {
    await checkSession();
    const value = await storage.getSynced(key(date));
    await checkSession();
    return decode(value, date);
  }
  async function save(date: Day, entry: Entry | undefined) {
    // Merge against a fresh month, not a potentially stale popup snapshot.
    const mood = entry === undefined ? undefined : resolveMood(entry);
    const current = await read(date);
    const previous = current[date.day];
    if (sameMood(previous === undefined ? undefined : resolveMood(previous), mood)) return current;
    const next = { ...current };
    if (mood) next[date.day] = snapshot(mood);
    else delete next[date.day];
    signal.throwIfAborted();
    await storage.setSynced(key(date), next);
    return next;
  }
  return { read, save, readChoices, saveChoices };
}

export interface Store {
  read(date: Day): Promise<Entries>;
  save(date: Day, entry: Entry | undefined): Promise<Entries>;
  readChoices(): Promise<readonly Mood[]>;
  saveChoices(choices: readonly Mood[]): Promise<void>;
}
