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
  assert.deepEqual(f.calls, ['read mood:v1:A:2024-02', 'read mood:v1:A:2024-01']);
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
  assert.deepEqual([...f.user.values()], [{}, { 9: 'Good' }]);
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
      f.user.set(key, list ? defaults.slice(1) : { 29: 'Good' });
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
      assert.deepEqual([...f.user.keys()], [list ? 'mood:v1:A:choices' : 'mood:v1:A:2024-02']);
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
