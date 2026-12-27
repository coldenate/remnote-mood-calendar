import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDay } from '../src/calendar.ts';
import { openStore } from '../src/storage.ts';
import { defaults, newMood, normalizeName, resolveMood, sameMood, type Mood } from '../src/moods.ts';

const leap = parseDay('2024-02-29')!;
const jan = parseDay('2024-01-31')!;

function fixture() {
  const user = new Map<string, unknown>();
  const calls: string[] = [];
  const controller = new AbortController();
  const kb = { _id: 'A', name: 'Synthetic' };
  const host = {
    kb: { getCurrentKnowledgeBaseData: async () => kb },
    storage: {
      async getSynced<T>(key: string | undefined) {
        assert.ok(key);
        calls.push(`read ${key}`);
        return structuredClone(user.get(key)) as T | undefined;
      },
      async setSynced(key: string, value: unknown) {
        calls.push(`write ${key}`);
        user.set(key, structuredClone(value));
      }
    }
  };
  return { user, calls, kb, host, controller, open: () => openStore(host, controller.signal) };
}

test('browsing an absent month reads just that month, never initializes it or needs a document API', async () => {
  const f = fixture();
  f.user.set('mood:v1:A:2024-02', null);
  const store = await f.open();
  assert.deepEqual(await store.read(leap), {});
  assert.deepEqual(await store.read(jan), {});
  const monthCalls = (month: string, days: number) => [
    'read mood:v1:A:' + month,
    ...Array.from({ length: days }, (_, i) => 'read mood:v2:A:' + month + '-' + String(i + 1).padStart(2, '0')),
  ];
  assert.deepEqual(f.calls, [...monthCalls('2024-02', 29), ...monthCalls('2024-01', 31)]);
});

test('opening with no settings does not write; every default survives a round trip', async () => {
  const f = fixture();
  const store = await f.open();
  const options = await store.readChoices();
  assert.deepEqual(options.map(item => item.name), ['Very low', 'Difficult', 'Okay', 'Good', 'Great']);
  assert.deepEqual(await store.read(leap), {});
  assert.equal(f.user.size, 0);
  for (const item of options) {
    await store.save(leap, item);
    const month = await (await f.open()).read(leap);
    assert.deepEqual(resolveMood(month[29]), item);
  }
});

test('legacy dates and saved versions retain identity through editing, removal, reuse and reset', async () => {
  const f = fixture();
  const original = { 1: 'Difficult', 2: 'Okay', 3: 'Good' };
  f.user.set('mood:v1:A:2024-02', original);
  const store = await f.open();
  const renamed: Mood = { id: 'Good', name: 'Calm', color: 'Teal' };
  const added = { ...newMood(defaults), name: 'Rested' };
  const list = [...defaults.filter(m => m.id !== 'Good'), renamed, added];
  await store.saveChoices(list);
  const reopened = await f.open();
  assert.deepEqual(await reopened.readChoices(), list);
  assert.deepEqual(await reopened.read(leap), original);
  assert.equal(resolveMood((await reopened.read(leap))[3]).name, 'Good');
  await reopened.save(leap, added);
  await reopened.save(jan, renamed);
  await reopened.saveChoices(list.filter(m => m !== added));
  const replacement = { ...newMood(defaults), name: 'Rested' };
  assert.equal(sameMood(added, replacement), false);
  await reopened.saveChoices([...defaults, replacement]);
  assert.deepEqual(resolveMood((await reopened.read(leap))[29]), added);
  await reopened.saveChoices(defaults);
  const restored = await f.open();
  assert.deepEqual(await restored.readChoices(), defaults);
  assert.deepEqual(await restored.read(leap), { ...original, 29: added });
  assert.deepEqual(await restored.read(jan), { 31: renamed });
  await restored.save(leap, undefined);
  assert.deepEqual(await restored.read(leap), original);
  assert.equal(f.calls.filter(call => /^write .*:2024-/.test(call)).length, 3);
});

test('choices cannot cross KBs or be saved by a stale or closed session', async () => {
  const f = fixture();
  const first = await f.open();
  await first.saveChoices(defaults.slice(0, 2));
  f.kb._id = 'A:choices';
  const second = await f.open();
  assert.deepEqual(await second.readChoices(), defaults);
  await assert.rejects(first.readChoices());
  await assert.rejects(first.saveChoices(defaults));
  f.controller.abort();
  await assert.rejects(second.saveChoices(defaults.slice(1)));
  assert.equal(f.user.size, 1);
});

test('invalid names, colors, duplicate IDs and excessive lists never replace settings or history', async () => {
  const f = fixture();
  const store = await f.open();
  const base = defaults[0];
  const other = defaults[1];
  assert.equal(normalizeName('  A  good  day '), 'A good day');
  for (const name of ['', ' ', 'Unrecorded', 'a'.repeat(19), 'a\u202eb', 'a\nb', 'DIFFICULT']) {
    await assert.rejects(store.saveChoices([{ ...base, name }, other]));
  }
  for (const invalid of [[base], [base, { ...base, name: 'Other' }], [...defaults, ...defaults],
    [{ ...base, color: 'url(bad)' }, other], [{ ...base, id: 'fake' }, other]]) {
    await assert.rejects(store.saveChoices(invalid as Mood[]));
  }
  assert.equal(f.user.size, 0);
  f.user.set('mood:v1:A:choices', []);
  await assert.rejects(store.readChoices());
  f.user.set('mood:v1:A:2024-02', { 1: { ...base, name: '' } });
  await assert.rejects(store.save(leap, 'Good'));
  assert.ok(f.calls.every(call => call.startsWith('read')));
});

test('legacy choices survive reopening, correction and clear; adjacent entries and months survive', async () => {
  const f = fixture();
  const store = await f.open();
  await store.save(jan, 'Good');
  await store.save(leap, 'Difficult');
  assert.deepEqual(await (await f.open()).read(leap), { 29: 'Difficult' });
  await store.save(leap, 'Okay');
  await (await f.open()).save({ ...leap, day: 9 }, 'Good');
  assert.deepEqual(await store.save(leap, 'Good'), { 9: 'Good', 29: 'Good' });
  await store.save(leap, undefined);
  assert.deepEqual(await (await f.open()).read(leap), { 9: 'Good' });
  assert.deepEqual(await store.read(jan), { 31: 'Good' });
  await store.save(jan, undefined);
  assert.deepEqual(await (await f.open()).read(jan), {});
  assert.equal(f.calls.filter(call => call.startsWith('write')).length, 7);
  assert.deepEqual(Object.fromEntries(f.user), {
    'mood:v2:A:2024-01-31': 'cleared',
    'mood:v2:A:2024-02-29': 'cleared',
    'mood:v2:A:2024-02-09': 'Good'
  });
});

test('shared synced storage isolates KBs with the same name; stale sessions cannot read or write', async () => {
  const f = fixture();
  const a = await f.open();
  await a.save(leap, 'Okay');
  f.kb._id = 'B';
  const b = await f.open();
  assert.deepEqual(await b.read(leap), {});
  await b.save(leap, 'Good');
  await assert.rejects(a.read(leap));
  await assert.rejects(a.save(leap, undefined));
  assert.deepEqual(await b.read(leap), { 29: 'Good' });
  f.kb._id = 'A';
  assert.deepEqual(await (await f.open()).read(leap), { 29: 'Okay' });
});

test('invalid data is not silently overwritten; duplicate choices and empty clears do not write', async () => {
  const f = fixture();
  const store = await f.open();
  for (const bad of [{ 30: 'Good' }, { 1: 'unknown' }, { '01': 'Okay' }, [], 'bad']) {
    f.user.set('mood:v1:A:2024-02', bad);
    await assert.rejects(store.save(leap, 'Good'));
  }
  f.user.set('mood:v1:A:2024-02', { 29: 'Good' });
  await store.save(leap, 'Good');
  await store.save(jan, undefined);
  assert.ok(f.calls.every(call => call.startsWith('read')));
});

test('deactivation or KB switch during read cancels the pending save; a new session can reopen', async () => {
  for (const switchKB of [true, false]) {
    const f = fixture();
    const store = await f.open();
    f.host.storage.getSynced = async () => {
      if (switchKB) f.kb._id = 'B';
      else f.controller.abort();
      return undefined;
    };
    await assert.rejects(store.save(leap, 'Okay'));
    assert.equal(f.user.size, 0);
    const fresh = await openStore(f.host, new AbortController().signal);
    assert.deepEqual(await fresh.read(leap), {});
  }
});

test('a rejected storage write does not change the previous entry', async () => {
  const f = fixture();
  const store = await f.open();
  await store.save(jan, 'Good');
  f.host.storage.setSynced = async () => { throw Error('Quota'); };
  await assert.rejects(store.save(jan, 'Okay'), /Quota/);
  assert.deepEqual(await store.read(jan), { 31: 'Good' });
});

test('a stale popup cannot erase or replace a more recent edit to the selected day', async () => {
  const f = fixture();
  const key = 'mood:v1:A:2024-02';
  f.user.set(key, { 1: 'Good', 29: 'Okay' });
  const first = await f.open();
  const second = await f.open();
  const view = await first.read(leap);
  await second.save(leap, 'Great');
  await assert.rejects(first.save(leap, undefined, view), /changed/);
  await assert.rejects(first.save(leap, 'Difficult', view), /changed/);
  assert.deepEqual(await first.save(leap, 'Great', view), { 1: 'Good', 29: 'Great' });
  assert.equal(f.calls.filter(call => call.startsWith('write')).length, 1);
  await second.save(leap, undefined);
  await assert.rejects(first.save(leap, 'Good', view), /changed/);
  assert.deepEqual(f.user.get(key), { 1: 'Good' });
});

test('concurrent updates to other days merge without invalidating the selected day', async () => {
  const f = fixture();
  const first = await f.open();
  const second = await f.open();
  const view = await first.read(leap);
  await second.save({ ...leap, day: 1 }, 'Good');
  assert.deepEqual(await first.save(leap, 'Okay', view), { 1: 'Good', 29: 'Okay' });
});

test('a stale settings draft never replaces a newer or unreadable list', async () => {
  const f = fixture();
  const first = await f.open();
  const second = await f.open();
  const view = await first.readChoices();
  const latest = defaults.slice(2);
  await second.saveChoices(latest);
  await assert.rejects(first.saveChoices(defaults.slice(0, 2), view), /changed/);
  await first.saveChoices(latest, view); // already up to date
  assert.deepEqual(await first.readChoices(), latest);
  f.user.set('mood:v1:A:choices', [{ unknown: true }]);
  await assert.rejects(first.saveChoices(defaults, view), /Invalid saved choices/);
  assert.equal(f.calls.filter(call => call.startsWith('write')).length, 1);
});

test('an immediate competing write is reported instead of claiming success or retrying over it', async () => {
  for (const list of [true, false]) {
    const f = fixture();
    const store = await f.open();
    const set = f.host.storage.setSynced;
    f.host.storage.setSynced = async (key, value) => {
      await set(key, value);
      f.user.set(key, list ? defaults.slice(1) : 'Good');
    };
    const save = list ? store.saveChoices(defaults.slice(2), defaults) : store.save(leap, 'Okay', {});
    await assert.rejects(save, /changed/);
    assert.equal(f.calls.filter(call => call.startsWith('write')).length, 1);
  }
});

test('deactivating or changing KB during a dispatched write cannot confirm a stale session', async () => {
  for (const list of [true, false]) {
    for (const abort of [true, false]) {
      const f = fixture();
      const store = await f.open();
      const set = f.host.storage.setSynced;
      f.host.storage.setSynced = async (key, value) => {
        await set(key, value);
        if (abort) f.controller.abort();
        else f.kb._id = 'B';
      };
      await assert.rejects(list ? store.saveChoices(defaults.slice(1), defaults) : store.save(leap, 'Good', {}));
      assert.deepEqual([...f.user.keys()], [list ? 'mood:v1:A:choices' : 'mood:v2:A:2024-02-29']);
    }
  }
});

test('malformed KB identifiers cannot collapse into a shared string key', async () => {
  for (const id of [undefined, null, '', ' ', false, 1, {}, ['A']]) {
    const f = fixture();
    f.kb._id = id as string;
    await assert.rejects(f.open(), /Knowledge base unavailable/);
    assert.equal(f.calls.length, 0);
  }
});

test('a malformed date cannot create a corrupt record or poison a valid month', async () => {
  const f = fixture();
  const store = await f.open();
  for (const date of [
    { ...leap, day: 0 }, { ...leap, day: 30 }, { ...leap, day: 1.5 },
    { ...leap, month: 13 }, { ...leap, month: NaN }, { ...leap, year: 999 },
    { ...leap, year: 10000 }, { ...leap, year: 2100 }
  ]) {
    await assert.rejects(store.save(date, 'Good'), /Invalid date/);
    await assert.rejects(store.read(date), /Invalid date/);
  }
  assert.equal(f.calls.length, 0);
});

test('custom names cannot be invisible, hide a duplicate or impersonate a calendar status', async () => {
  const f = fixture();
  const store = await f.open();
  const pair = (name: string) => [{ ...defaults[0], name }, defaults[1]];
  for (const name of ['\u3164', '\u115f', 'Ｕｎｒｅｃｏｒｄｅｄ', 'ＣＬＥＡＲ', 'Not\u00a0loaded',
    'Today\ufe0f', 'Difficult\ufe0f', 'Difficult\u3164']) {
    await assert.rejects(store.saveChoices(pair(name)));
  }
  assert.equal(f.user.size, 0);
  await store.saveChoices(pair('☀️'));
  assert.deepEqual(await store.readChoices(), pair('☀️'));
});

test('stricter input rules leave previously saved names and history readable and replaceable', async () => {
  const f = fixture();
  const old = [{ ...defaults[0], name: 'ＣＬＥＡＲ' }, defaults[1]];
  f.user.set('mood:v1:A:choices', old);
  f.user.set('mood:v1:A:2024-02', { 29: old[0] });
  const store = await f.open();
  assert.deepEqual(await store.readChoices(), old);
  assert.deepEqual(await store.read(leap), { 29: old[0] });
  await store.saveChoices(defaults, old);
  assert.deepEqual(await store.readChoices(), defaults);
  assert.deepEqual(await store.read(leap), { 29: old[0] });
});

test('a second tab can replace a locally visible save before it has propagated', async () => {
  for (const list of [false, true]) {
    const f = fixture();
    const store = await f.open();
    const set = f.host.storage.setSynced;
    f.host.storage.setSynced = async (key, value) => {
      await set(key, value);
      // The SDK's immediate read returns our own value. Then the concurrent tab's
      // same-day (or list) write arrives and replaces that value.
      setTimeout(() => f.user.set(key, list ? defaults.slice(1) : 'Difficult'), 40);
    };
    const pending = list ? store.saveChoices(defaults.slice(2), defaults) : store.save(leap, 'Good', {});
    await assert.rejects(pending, /changed/);
    assert.equal(f.calls.filter(c => c.startsWith('write')).length, 1, 'never retry over the other tab');
    assert.deepEqual([...f.user.values()], [list ? defaults.slice(1) : 'Difficult']);
  }
});

test('closing during confirmation cancels the delayed read in both save paths', async () => {
  for (const list of [false, true]) {
    const f = fixture();
    const store = await f.open();
    const set = f.host.storage.setSynced;
    f.host.storage.setSynced = async (key, value) => {
      await set(key, value);
      setTimeout(() => f.controller.abort(), 20);
    };
    const pending = list ? store.saveChoices(defaults.slice(1), defaults) : store.save(leap, 'Okay', {});
    await assert.rejects(pending, { name: 'AbortError' });
    assert.deepEqual(f.calls.map(call => call.split(' ')[0]), [...Array(list ? 1 : 2).fill('read'), 'write']);
  }
});

test('independent tab writes for different days survive either synchronization order', async () => {
  const a = fixture();
  const b = fixture();
  const [left, right] = await Promise.all([a.open(), b.open()]);
  const day2 = { ...leap, day: 2 };
  const day3 = { ...leap, day: 3 };
  await Promise.all([left.save(day2, 'Good', {}), right.save(day3, 'Difficult', {})]);
  // Each tab could see only its own write before synchronization.
  for (const clients of [[a, b], [b, a]]) {
    const combined = fixture();
    for (const client of clients) for (const [k, v] of client.user) combined.user.set(k, v);
    assert.deepEqual(await (await combined.open()).read(leap), { 2: 'Good', 3: 'Difficult' });
  }
});

test('a concurrent clear cannot undo another day or resurrect a legacy value', async () => {
  const a = fixture();
  const b = fixture();
  const key = 'mood:v1:A:2024-02';
  const previous = { 2: 'Okay', 3: 'Good', 4: 'Difficult' } as const;
  a.user.set(key, previous);
  b.user.set(key, previous);
  const [left, right] = await Promise.all([a.open(), b.open()]);
  await Promise.all([
    left.save({ ...leap, day: 2 }, undefined, previous),
    right.save({ ...leap, day: 3 }, 'Great', previous)
  ]);
  for (const clients of [[a, b], [b, a]]) {
    const combined = fixture();
    for (const client of clients) for (const [k, v] of client.user) combined.user.set(k, v);
    assert.deepEqual(await (await combined.open()).read(leap), { 3: 'Great', 4: 'Difficult' });
  }
});

test('each month is bounded to one legacy key plus one per date, eight outstanding at most', async () => {
  const f = fixture();
  const get = f.host.storage.getSynced;
  let active = 0;
  let peak = 0;
  f.host.storage.getSynced = async <T>(key: string | undefined) => {
    active++;
    peak = Math.max(active, peak);
    await Promise.resolve();
    active--;
    return get<T>(key);
  };
  const store = await f.open();
  assert.deepEqual(await store.read(jan), {});
  assert.equal(peak, 8);
  assert.equal(active, 0);
  assert.equal(f.calls.length, 32);
  assert.equal(new Set(f.calls).size, 32);
  assert.equal(f.user.size, 0);
});

test('a KB switch or unmount during a batch stops subsequent day reads and writes', async () => {
  for (const unmount of [false, true]) {
    const f = fixture();
    const get = f.host.storage.getSynced;
    f.host.storage.getSynced = async <T>(key: string | undefined) => {
      if (key?.endsWith('-05')) {
        if (unmount) f.controller.abort();
        else f.kb._id = 'another KB';
      }
      return get<T>(key);
    };
    await assert.rejects((await f.open()).read(leap));
    assert.ok(f.calls.length <= 9);
    assert.equal(f.user.size, 0);
  }
});

test('bad day records and failed reads never turn into an empty writable month', async () => {
  for (const data of ['missing', { name: 'wrong' }, false, 2, []]) {
    const f = fixture();
    f.user.set('mood:v2:A:2024-02-02', data);
    const store = await f.open();
    await assert.rejects(store.read(leap), /Invalid saved mood/);
    await assert.rejects(store.save({ ...leap, day: 2 }, 'Good'), /Invalid saved mood/);
    assert.ok(f.calls.every(c => c.startsWith('read')));
  }
  const f = fixture();
  const get = f.host.storage.getSynced;
  f.host.storage.getSynced = async <T>(key: string | undefined) => {
    if (key?.endsWith('-14')) throw Error('Offline');
    return get<T>(key);
  };
  await assert.rejects((await f.open()).save({ ...leap, day: 14 }, 'Good'), /Offline/);
  assert.equal(f.user.size, 0);
});

test('an older month and day-specific edits can coexist without an opening-time migration', async () => {
  const f = fixture();
  const legacy = { 9: 'Difficult', 29: 'Okay' };
  f.user.set('mood:v1:A:2024-02', legacy);
  const store = await f.open();
  const view = await store.read(leap);
  assert.deepEqual(view, legacy);
  assert.ok(f.calls.every(c => c.startsWith('read')));
  await store.save(leap, 'Great', view);
  assert.deepEqual(f.user.get('mood:v1:A:2024-02'), legacy);
  const current = await (await f.open()).read(leap);
  assert.deepEqual(current, { 9: 'Difficult', 29: 'Great' });
  await store.save(leap, undefined, current);
  assert.deepEqual(f.user.get('mood:v1:A:2024-02'), { 9: 'Difficult' });
  assert.equal(f.user.get('mood:v2:A:2024-02-29'), 'cleared');
  f.user.set('mood:v1:A:2024-02', legacy); // Delayed sync must not restore the clear.
  assert.deepEqual(await (await f.open()).read(leap), { 9: 'Difficult' });
});

test('saving only reads the targeted keys before writing and refreshes the grid after dispatch', async () => {
  const f = fixture();
  const day = { ...leap, day: 2 };
  const set = f.host.storage.setSynced;
  let preflight: string[] = [];
  f.host.storage.setSynced = async (key, value) => {
    preflight = [...f.calls];
    await set(key, value);
    f.user.set('mood:v2:A:2024-02-03', 'Okay');
  };
  const updated = await (await f.open()).save(day, 'Good', {});
  assert.deepEqual(updated, { 2: 'Good', 3: 'Okay' });
  assert.deepEqual(preflight, ['read mood:v1:A:2024-02', 'read mood:v2:A:2024-02-02']);
});

test('a legacy clear never discards a newer adjacent edit before cleanup', async () => {
  const f = fixture();
  const month = 'mood:v1:A:2024-02';
  f.user.set(month, { 2: 'Okay', 4: 'Good' });
  const get = f.host.storage.getSynced;
  f.host.storage.getSynced = async <T>(key: string | undefined) => {
    if (key?.endsWith('-02-09')) f.user.set(month, { 2: 'Okay', 4: 'Great', 9: 'Difficult' });
    return get<T>(key);
  };
  const store = await f.open();
  await store.save({ ...leap, day: 2 }, undefined, { 2: 'Okay', 4: 'Good' });
  assert.deepEqual(f.user.get(month), { 4: 'Great', 9: 'Difficult' });
});

test('if the marker cannot be saved the previous legacy month stays intact', async () => {
  const f = fixture();
  const old = { 29: 'Good' };
  const month = 'mood:v1:A:2024-02';
  f.user.set(month, old);
  const set = f.host.storage.setSynced;
  f.host.storage.setSynced = async (k, v) => {
    if (k.startsWith('mood:v2:')) throw Error('No space');
    await set(k, v);
  };
  await assert.rejects((await f.open()).save(leap, undefined), /No space/);
  assert.deepEqual(f.user.get(month), old);
});

test('changing months retires the old batch without closing the store', async () => {
  const f = fixture();
  const store = await f.open();
  const loading = new AbortController();
  const get = f.host.storage.getSynced;
  f.host.storage.getSynced = async <T>(key: string | undefined) => {
    if (key?.endsWith('-02-07')) loading.abort();
    return get<T>(key);
  };
  await assert.rejects(store.read(leap, loading.signal), { name: 'AbortError' });
  assert.equal(f.calls.length, 9);
  assert.deepEqual(await store.read(jan), {});
  assert.equal(f.user.size, 0);
});

test('confirmation sees a same-day replacement that arrives during the other day reads', async () => {
  const f = fixture();
  const get = f.host.storage.getSynced;
  f.host.storage.getSynced = async <T>(key: string | undefined) => {
    if (key?.endsWith('-02-09')) f.user.set('mood:v2:A:2024-02-02', 'Great');
    return get<T>(key);
  };
  await assert.rejects((await f.open()).save({ ...leap, day: 2 }, 'Good', {}), /changed/);
  assert.equal(f.user.get('mood:v2:A:2024-02-02'), 'Great');
});

test('legacy cleanup failure is explicit and retryable without rewriting the marker', async () => {
  const f = fixture();
  const store = await f.open();
  const month = 'mood:v1:A:2024-02';
  const old = { 29: 'Good' } as const;
  f.user.set(month, old);
  const set = f.host.storage.setSynced;
  f.host.storage.setSynced = async (key, value) => {
    if (key === month) throw Error('Legacy failure');
    await set(key, value);
  };
  await assert.rejects(store.save(leap, undefined, old), /older copy may remain/);
  assert.deepEqual(f.user.get(month), old);
  assert.deepEqual(await store.read(leap), {});
  f.host.storage.setSynced = set;
  assert.deepEqual(await store.save(leap, undefined, old), {});
  assert.deepEqual(f.user.get(month), {});
  assert.equal(f.calls.filter(x => x.startsWith('write mood:v2:')).length, 1);
});
