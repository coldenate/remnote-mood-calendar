import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDay } from '../src/calendar.ts';
import { openStore } from '../src/storage.ts';
import { defaults, newMood, normalizeName, resolveMood, sameMood, type Mood } from '../src/moods.ts';

const leap = parseDay('2024-02-29')!;
const indexReads = (month: string) => Array.from({ length: 64 }, (_, i) => 'read mood:v3:A:' + month + ':index:' + i);
const mirrors = (calls: string[]) => calls.filter(c => /^write mood:v[12]:/.test(c));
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
    ...indexReads(month),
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
  assert.equal(mirrors(f.calls).filter(call => /^write .*:2024-/.test(call)).length, 3);
});

test('choices cannot cross KBs or be saved by a stale or closed session', async () => {
  const f = fixture();
  const first = await f.open();
  await first.saveChoices(defaults.slice(0, 2));
  const recorded = structuredClone(f.user);
  f.kb._id = 'A:choices';
  const second = await f.open();
  assert.deepEqual(await second.readChoices(), defaults);
  await assert.rejects(first.readChoices());
  await assert.rejects(first.saveChoices(defaults));
  f.controller.abort();
  await assert.rejects(second.saveChoices(defaults.slice(1)));
  assert.deepEqual(f.user, recorded);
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
  assert.equal(mirrors(f.calls).length, 7);
  assert.deepEqual(Object.fromEntries([...f.user].filter(([key]) => !key.startsWith('mood:v3:'))), {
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
  assert.equal(mirrors(f.calls).length, 1);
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
  assert.equal(mirrors(f.calls).length, 1);
});

test('an immediate competing write is reported instead of claiming success or retrying over it', async () => {
  for (const list of [true, false]) {
    const f = fixture();
    const store = await f.open();
    const set = f.host.storage.setSynced;
    f.host.storage.setSynced = async (key, value) => {
      await set(key, value);
      if (!key.startsWith('mood:v3:')) f.user.set(key, list ? defaults.slice(1) : 'Good');
    };
    const save = list ? store.saveChoices(defaults.slice(2), defaults) : store.save(leap, 'Okay', {});
    await assert.rejects(save, /changed/);
    assert.equal(mirrors(f.calls).length, 1);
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
        if (key.startsWith('mood:v3:')) return;
        if (abort) f.controller.abort();
        else f.kb._id = 'B';
      };
      await assert.rejects(list ? store.saveChoices(defaults.slice(1), defaults) : store.save(leap, 'Good', {}));
      assert.equal(f.user.size, 21);
      assert.deepEqual([...f.user.keys()].filter(k => !k.includes(':index:')), [list ? 'mood:v1:A:choices' : 'mood:v2:A:2024-02-29']);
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
      if (key.startsWith('mood:v3:')) return;
      // The SDK's immediate read returns our own value. Then the concurrent tab's
      // same-day (or list) write arrives and replaces that value.
      setTimeout(() => f.user.set(key, list ? defaults.slice(1) : 'Difficult'), 40);
    };
    const pending = list ? store.saveChoices(defaults.slice(2), defaults) : store.save(leap, 'Good', {});
    await assert.rejects(pending, /changed/);
    assert.equal(mirrors(f.calls).length, 1, 'never retry over the other tab');
    assert.deepEqual([...f.user].filter(([k]) => !k.startsWith('mood:v3:')).map(([, v]) => v), [list ? defaults.slice(1) : 'Difficult']);
  }
});

test('closing during confirmation cancels the delayed read in both save paths', async () => {
  for (const list of [false, true]) {
    const f = fixture();
    const store = await f.open();
    const set = f.host.storage.setSynced;
    f.host.storage.setSynced = async (key, value) => {
      await set(key, value);
      if (key.includes(':edit:')) setTimeout(() => f.controller.abort(), 20);
    };
    const pending = list ? store.saveChoices(defaults.slice(1), defaults) : store.save(leap, 'Okay', {});
    await assert.rejects(pending, { name: 'AbortError' });
    assert.deepEqual(f.calls.map(call => call.split(' ')[0]), [...Array(list ? 65 : 66).fill('read'), ...Array(22).fill('write')]);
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

test('an untouched month loads one old month, its dates and 64 indexes with eight reads outstanding at most', async () => {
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
  assert.equal(f.calls.length, 96);
  assert.equal(new Set(f.calls).size, 96);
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
    if (!preflight.length) preflight = [...f.calls];
    await set(key, value);
    f.user.set('mood:v2:A:2024-02-03', 'Okay');
  };
  const updated = await (await f.open()).save(day, 'Good', {});
  assert.deepEqual(updated, { 2: 'Good', 3: 'Okay' });
  assert.deepEqual(preflight, ['read mood:v1:A:2024-02', 'read mood:v2:A:2024-02-02', ...indexReads('2024-02')]);
});

test('a legacy clear never discards a newer adjacent edit before cleanup', async () => {
  const f = fixture();
  const month = 'mood:v1:A:2024-02';
  f.user.set(month, { 2: 'Okay', 4: 'Good' });
  const get = f.host.storage.getSynced;
  let checks = 0;
  f.host.storage.getSynced = async <T>(key: string | undefined) => {
    // Inject the other editor's change once, before cleanup. Replaying the
    // entire old month after cleanup is a separate rollback case below.
    if (key?.endsWith('-02-09') && ++checks === 1) {
      f.user.set(month, { 2: 'Okay', 4: 'Great', 9: 'Difficult' });
    }
    return get<T>(key);
  };
  const store = await f.open();
  await store.save({ ...leap, day: 2 }, undefined, { 2: 'Okay', 4: 'Good' });
  assert.equal(checks, 2, 'checked both before and after cleanup');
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

// Simulate disconnected Guest caches: each writer confirms its own writes.
// Sync only changed keys, then discard all in-memory state before reading.
type Replica = ReturnType<typeof fixture>;
function fork(parent: Replica) {
  const child = fixture();
  for (const [k, v] of parent.user) child.user.set(k, structuredClone(v));
  return child;
}
function reconcile(parent: Replica, ...writers: Replica[]) {
  const result = fork(parent);
  for (const writer of writers) {
    for (const call of writer.calls) {
      if (!call.startsWith('write ')) continue;
      const key = call.slice(6);
      result.user.set(key, structuredClone(writer.user.get(key)));
    }
  }
  return result;
}

test('two acknowledged same-day saves remain selectable in either sync order, then stay resolved', async () => {
  const base = fixture();
  const a = fork(base), b = fork(base);
  await Promise.all([(await a.open()).save(leap, 'Good'), (await b.open()).save(leap, 'Difficult')]);
  for (const pair of [[a, b], [b, a]]) {
    const joined = reconcile(base, ...pair);
    const store = await joined.open();
    const entries = await store.read(leap);
    assert.equal(entries[29], undefined);
    const versions = entries.conflicts![29]!;
    assert.deepEqual(versions.map(r => r.value.entry).sort(), ['Difficult', 'Good']);
    await assert.rejects(store.save(leap, 'Great', entries), /changed/);
    await assert.rejects(store.save(leap, 'Great', entries, versions), /changed/);
    assert.equal(joined.calls.filter(c => c.startsWith('write')).length, 0);
    await store.save(leap, 'Good', entries, versions);
    assert.deepEqual(await (await fork(joined).open()).read(leap), { 29: 'Good' });
    assert.ok(!JSON.stringify([...joined.user]).includes('Difficult'));
    await assert.rejects(store.save(leap, 'Difficult', entries, versions), /changed/);
  }
});

test('clear versus correction after migration preserves both intents and the neighboring day', async () => {
  const base = fixture();
  base.user.set('mood:v1:A:2024-02', { 1: 'Okay', 29: 'Great' });
  base.user.set('mood:v2:A:2024-02-29', 'Good');
  const a = fork(base), b = fork(base);
  await Promise.all([(await a.open()).save(leap, undefined), (await b.open()).save(leap, 'Difficult')]);
  for (const pair of [[a, b], [b, a]]) {
    const joined = reconcile(base, ...pair);
    const store = await joined.open();
    const entries = await store.read(leap);
    const versions = entries.conflicts![29]!;
    assert.deepEqual(versions.map(r => r.value.entry).sort(), ['Difficult', 'cleared']);
    await store.save(leap, undefined, entries, versions);
    assert.deepEqual(await (await fork(joined).open()).read(leap), { 1: 'Okay' });
    assert.deepEqual(joined.user.get('mood:v1:A:2024-02'), { 1: 'Okay' });
    assert.ok(!JSON.stringify([...joined.user]).includes('Difficult'));
  }
});

test('list conflicts preserve complete labels, colors, order and historical day snapshots', async () => {
  const base = fixture();
  base.user.set('mood:v1:A:choices', defaults);
  base.user.set('mood:v2:A:2024-02-29', 'Good');
  const a = fork(base), b = fork(base);
  const left = [{ ...defaults[3], name: 'Alpine', color: 'Teal' }, defaults[2]] as const;
  const right = [...defaults.slice(0, 3), { ...defaults[3], name: 'Lagoon' }];
  await Promise.all([(await a.open()).saveChoices(left), (await b.open()).saveChoices(right)]);
  for (const pair of [[a, b], [b, a]]) {
    const joined = reconcile(base, ...pair);
    const store = await joined.open();
    const { choices, conflicts } = await store.loadChoices();
    assert.deepEqual(choices, []);
    assert.deepEqual(conflicts!.map(row => row.value).sort((a, b) => a.length - b.length), [left, right]);
    await assert.rejects(store.readChoices(), /changed/);
    await assert.rejects(store.saveChoices(defaults, left), /changed/);
    await assert.rejects(store.saveChoices(defaults, undefined, conflicts), /changed/);
    await store.saveChoices(left, undefined, conflicts);
    const fresh = await fork(joined).open();
    assert.deepEqual(await fresh.readChoices(), left);
    assert.deepEqual(await fresh.read(leap), { 29: 'Good' });
    await assert.rejects(store.saveChoices(right, undefined, conflicts), /changed/);
    assert.ok(!JSON.stringify([...joined.user]).includes('Lagoon'));
  }
});

test('late third edits survive a competing resolution and stale reviews cannot dismiss them', async () => {
  const base = fixture();
  const a = fork(base), b = fork(base), c = fork(base);
  await Promise.all([(await a.open()).save(leap, 'Good'), (await b.open()).save(leap, 'Difficult'),
    (await c.open()).save(leap, 'Great')]);
  const pair = reconcile(base, a, b);
  const view = await (await pair.open()).read(leap);
  const all = reconcile(pair, c);
  await assert.rejects((await all.open()).save(leap, 'Good', view, view.conflicts![29]), /changed/);
  const resolving = fork(pair);
  await (await resolving.open()).save(leap, 'Good', view, view.conflicts![29]);
  const late = reconcile(pair, resolving, c);
  const review = await (await late.open()).read(leap);
  assert.deepEqual(review.conflicts![29]!.map(r => r.value.entry).sort(), ['Good', 'Great']);
});

test('matching concurrent edits collapse and an unrelated save preserves unresolved alternatives', async () => {
  const base = fixture();
  const a = fork(base), b = fork(base);
  await Promise.all([(await a.open()).save(leap, 'Good'), (await b.open()).save(leap, 'Good')]);
  const identical = reconcile(base, a, b);
  assert.deepEqual(await (await identical.open()).read(leap), { 29: 'Good' });
  await (await b.open()).save(leap, 'Great');
  const joined = reconcile(base, b, a);
  const store = await joined.open();
  const view = await store.read(leap);
  assert.equal(view.conflicts![29]!.length, 2);
  await store.save({ ...leap, day: 1 }, 'Okay', view);
  assert.deepEqual(await (await fork(joined).open()).read(leap), { ...view, 1: 'Okay' });
});

test('interrupted reservations and rejected payloads cannot retire a previous revision', async () => {
  const base = fixture();
  await (await base.open()).save(leap, 'Good');
  for (const fail of [':index:', ':edit:']) {
    const f = fork(base);
    const set = f.host.storage.setSynced;
    f.host.storage.setSynced = async (key, value) => {
      if (key.includes(fail)) throw Error('Quota');
      await set(key, value);
    };
    await assert.rejects((await f.open()).save(leap, 'Difficult'), /Quota/);
    assert.deepEqual(await (await fork(f).open()).read(leap), { 29: 'Good' });
    assert.ok(![...f.user.values()].includes('retired'));
  }
});

test('malformed indexes and payloads fail closed, with bounded reads and no repairs on open', async () => {
  const prefix = 'mood:v3:A:2024-02:';
  const id = 'e'.repeat(32);
  for (const data of ['bad', ['not-an-id'], Array(129).fill(id), [id]]) {
    const f = fixture();
    f.user.set(prefix + 'index:0', data);
    f.user.set(prefix + 'edit:' + id, { day: 30, entry: 'Good' });
    await assert.rejects((await f.open()).read(leap), /Invalid/);
    assert.ok(f.calls.length <= 96 && f.calls.every(c => c.startsWith('read')));
  }
});

test('a mid-reservation KB switch cannot publish an entry', async () => {
  const f = fixture();
  const set = f.host.storage.setSynced;
  f.host.storage.setSynced = async (key, value) => {
    await set(key, value);
    f.kb._id = 'B';
  };
  await assert.rejects((await f.open()).save(leap, 'Great'), /changed/);
  assert.equal(f.user.size, 8);
  assert.ok([...f.user.keys()].every(k => k.startsWith('mood:v3:A:2024-02:index:')));
  assert.deepEqual(await (await f.open()).read(leap), {});
});

test('simultaneous resolutions preserve both choices without restoring discarded parents', async () => {
  const base = fixture();
  const a = fork(base), b = fork(base);
  await Promise.all([(await a.open()).save(leap, 'Good'), (await b.open()).save(leap, 'Great')]);
  const joined = reconcile(base, a, b);
  const view = await (await joined.open()).read(leap);
  const left = fork(joined), right = fork(joined);
  await Promise.all([(await left.open()).save(leap, 'Good', view, view.conflicts![29]),
    (await right.open()).save(leap, 'Great', view, view.conflicts![29])]);
  for (const writers of [[left, right], [right, left]]) {
    const cold = await reconcile(joined, ...writers).open();
    const conflict = (await cold.read(leap)).conflicts![29]!;
    assert.deepEqual(conflict.map(r => r.value.entry).sort(), ['Good', 'Great']);
    assert.ok(conflict.every(r => !view.conflicts![29]!.some(old => old.id === r.id)));
    await assert.rejects(cold.save(leap, 'Great', view, view.conflicts![29]), /changed/);
  }
});

test('repeated edits in one popup reuse its index subset and remove old labels', async () => {
  const f = fixture();
  const store = await f.open();
  await store.save(leap, { ...defaults[3], name: 'Temporary' });
  await store.save(leap, 'Good');
  await store.save(leap, undefined);
  assert.equal([...f.user.keys()].filter(key => key.includes(':index:')).length, 20);
  assert.equal([...f.user.values()].filter(value => value === 'retired').length, 2);
  assert.ok(!JSON.stringify([...f.user]).includes('Temporary'));
  assert.deepEqual(await (await fork(f).open()).read(leap), {});
});

for (const list of [false, true]) {
  test('a delayed reappearance of a retired ' + (list ? 'list' : 'day') + ' must prevent confirmation', async () => {
    const base = fixture();
    const a = fork(base), b = fork(base);
    const left = await a.open(), right = await b.open();
    const first = defaults.slice(0, 2), second = defaults.slice(2);
    if (list) await Promise.all([left.saveChoices(first), right.saveChoices(second)]);
    else await Promise.all([left.save(leap, 'Good'), right.save(leap, 'Okay')]);
    const joined = reconcile(base, a, b);
    const store = await joined.open();
    const set = joined.host.storage.setSynced;
    joined.host.storage.setSynced = async (key, value) => {
      const previous = joined.user.get(key);
      await set(key, value);
      // The host initially reports the new state, then replays an old revision.
      if (value === 'retired') setTimeout(() => joined.user.set(key, previous), 150);
    };
    if (list) {
      const { conflicts } = await store.loadChoices();
      await assert.rejects(store.saveChoices(first, undefined, conflicts), /changed/);
      assert.equal((await store.loadChoices()).conflicts!.length, 3);
    } else {
      const view = await store.read(leap);
      await assert.rejects(store.save(leap, 'Good', view, view.conflicts![29]), /changed/);
      assert.equal((await store.read(leap)).conflicts![29]!.length, 3);
    }
  });
}

test('ordinary edits cannot confirm if their new revision disappears after local acknowledgment', async () => {
  await Promise.all([false, true].map(async list => {
    const f = fixture();
    const store = await f.open();
    const set = f.host.storage.setSynced;
    f.host.storage.setSynced = async (key, value) => {
      await set(key, value);
      if (key.includes(':edit:')) setTimeout(() => {
        // A delayed rollback leaves the older compatibility key visible.
        f.user.delete(key);
        f.user.delete(list ? 'mood:v1:A:choices' : 'mood:v2:A:2024-02-29');
      }, 800);
    };
    await assert.rejects(list ? store.saveChoices(defaults.slice(1)) : store.save(leap, 'Good'), /changed/);
  }));
});

test('a rolled-back legacy removal is reported even if the cleared marker survives', async () => {
  const f = fixture();
  const key = 'mood:v1:A:2024-02';
  f.user.set(key, { 1: 'Okay', 29: 'Good' });
  const store = await f.open();
  const set = f.host.storage.setSynced;
  f.host.storage.setSynced = async (k, value) => {
    const before = f.user.get(k);
    await set(k, value);
    if (k === key) setTimeout(() => f.user.set(key, before), 150);
  };
  await assert.rejects(store.save(leap, undefined), /older copy may remain/);
  assert.deepEqual(await store.read(leap), { 1: 'Okay' });
});

test('ordinary day and list saves use two full index passes and only a targeted retirement check', async () => {
  await Promise.all([false, true].map(async list => {
    const f = fixture();
    const store = await f.open();
    const samples = () => f.calls.filter(k => k.startsWith('read ') && k.includes(':index:')).length;
    if (list) await store.saveChoices(defaults.slice(1));
    else await store.save(leap, 'Good');
    assert.equal(samples(), 128, 'full preflight and full confirmation only');
    f.calls.length = 0;
    if (list) await store.saveChoices(defaults.slice(2));
    else await store.save(leap, 'Great');
    assert.equal(samples(), 129, 'one additional reachability check');
    assert.equal([...f.user.values()].filter(v => v === 'retired').length, 1);
  }));
});

test('a displaced reservation requires proof from a second index before retirement', async () => {
  const base = fixture();
  await (await base.open()).save(leap, 'Good');
  await Promise.all(['one', 'all', 'payload'].map(async drop => {
    const f = fork(base);
    const set = f.host.storage.setSynced;
    let first: string | undefined;
    f.host.storage.setSynced = async (key, value) => {
      if (key.includes(':index:')) {
        first ??= key;
        if (drop === 'all' || (drop === 'one' && key === first)) return;
      }
      if (drop === 'payload' && key.includes(':edit:') && value !== 'retired') return;
      await set(key, value);
    };
    const store = await f.open();
    if (drop === 'one') {
      await store.save(leap, 'Great');
      assert.deepEqual(await store.read(leap), { 29: 'Great' });
    } else {
      await assert.rejects(store.save(leap, 'Great'), /changed/);
      assert.deepEqual(await store.read(leap), { 29: 'Good' });
      assert.ok(![...f.user.values()].includes('retired'));
    }
  }));
});

test('late rollbacks of day or list writes still prevent confirmation at the end of the wait', async () => {
  await Promise.all([false,true].map(async list => {
    const f = fixture();
    const set = f.host.storage.setSynced;
    f.host.storage.setSynced = async (k,v) => {
      await set(k,v);
      if (k.includes(':edit:')) setTimeout(() => f.user.delete(k), 3350);
    };
    const store = await f.open();
    await assert.rejects(list ? store.saveChoices(defaults.slice(1)) : store.save(leap, 'Good'), /changed/);
  }));
});

test('refresh after prefetch keeps neighboring clears, replacement values and fresh legacy entries', async () => {
  const f = fixture();
  const key = 'mood:v1:A:2024-02';
  f.user.set(key, { 1: 'Good', 2: 'Okay' });
  f.user.set('mood:v2:A:2024-02-01', 'cleared');
  f.user.set('mood:v2:A:2024-02-02', 'Great');
  const get = f.host.storage.getSynced;
  f.host.storage.getSynced = async <T>(k: string | undefined) => {
    if (k?.endsWith('-02-09')) f.user.set(key, { 1: 'Good', 2: 'Okay', 3: 'Difficult' });
    return get<T>(k);
  };
  const store = await f.open();
  assert.deepEqual(await store.save(leap, 'Okay'), { 2: 'Great', 3: 'Difficult', 29: 'Okay' });
});
