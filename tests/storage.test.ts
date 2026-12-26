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
