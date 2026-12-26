export const colors = {
  Violet: 'Diamond', Rose: 'Triangle', Amber: 'Square', Green: 'Circle',
  Blue: 'Star', Teal: 'Hexagon', Plum: 'Plus',
} as const;
export type Color = keyof typeof colors;
export interface Mood { readonly id: string; readonly name: string; readonly color: Color }

// The original three strings are persisted identifiers, not editable labels.
const originals = [
  { id: 'Very low', name: 'Very low', color: 'Violet' },
  { id: 'Difficult', name: 'Difficult', color: 'Rose' },
  { id: 'Okay', name: 'Okay', color: 'Amber' },
  { id: 'Good', name: 'Good', color: 'Green' },
  { id: 'Great', name: 'Great', color: 'Blue' },
] as const;
export const defaults: readonly Mood[] = originals;
export const minChoices = 2;
export const maxChoices = 7;
export const maxName = 18;
export type Entry = typeof originals[number]['id'] | Mood;

export function newMood(choices: readonly Mood[]): Mood {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const id = 'custom-' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  const color = (Object.keys(colors) as Color[]).find(c => !choices.some(item => item.color === c))!;
  return { id, name: '', color };
}

export function sameMood(a: Mood | undefined, b: Mood | undefined) {
  return a === b || (!!a && !!b && a.id === b.id && a.color === b.color && a.name === b.name);
}

export function normalizeName(name: string) {
  return name.trim().normalize('NFC').replace(/ +/g, ' ');
}

function visibleLabel(name: string) {
  return /[\p{L}\p{N}\p{S}]/u.test(name) &&
    !/^(unrecorded|not loaded|saving|loading|unavailable|clear|today)$/i.test(name);
}

function validName(name: unknown): name is string {
  return typeof name === 'string' && name.length <= maxName && name === normalizeName(name) &&
    visibleLabel(name) && !/[\p{C}\p{Zl}\p{Zp}]/u.test(name);
}

function isMood(value: unknown): value is Mood {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const { id, name, color } = value as Partial<Mood>;
  return Object.keys(value).length === 3 && typeof id === 'string' &&
    (originals.some(m => m.id === id) || /^custom-[0-9a-f]{32}$/.test(id)) &&
    validName(name) && typeof color === 'string' && Object.hasOwn(colors, color);
}

export function choiceError(value: unknown, source: 'edit' | 'storage' = 'edit'): string | undefined {
  if (!Array.isArray(value) || value.length < minChoices || value.length > maxChoices) {
    return `Keep ${minChoices} to ${maxChoices} moods.`;
  }
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const item of value) {
    if (!isMood(item) || ids.has(item.id)) return `Use a short, visible name (up to ${maxName} characters), not a calendar status.`;
    // Keep old lists readable. Compare new labels without invisible fillers or presentation selectors.
    const folded = item.name.normalize('NFKC').toLowerCase();
    const name = source === 'storage' ? folded : normalizeName(folded.replace(/\p{Default_Ignorable_Code_Point}/gu, ''));
    if (source === 'edit' && !visibleLabel(name)) return 'Choose a visible name different from a calendar status.';
    if (names.has(name)) return 'Give each mood a different name.';
    names.add(name);
    ids.add(item.id);
  }
}

// Resolve against immutable originals, never the current palette or its order.
export function resolveMood(value: unknown): Mood {
  if (typeof value === 'string') {
    const original = originals.find(m => m.id === value);
    if (original) return original;
  } else if (isMood(value)) return value;
  throw Error('Invalid saved mood');
}

export function snapshot(mood: Mood): Entry {
  const original = originals.find(m => sameMood(m, mood));
  return original ? original.id : mood;
}
