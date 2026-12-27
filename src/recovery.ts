import type { RNPlugin } from '@remnote/plugin-sdk';

// The SDK can neither list keys nor conditionally append to one shared index.
// Each popup uses the same random subset throughout its lifetime. A stale
// popup cannot gradually overwrite every copy by repeatedly saving.
// With two writers, each has a private key unless their entire sets coincide
// (approximately 1 / C(64, 20) for independent draws). Indexes hold IDs only. A revision has its own payload,
// so even a late copy of an old index cannot revive a retired value.
const slots = 64;
const copies = 20;
const limit = 128;
const indices = Array.from({ length: slots }, (_, i) => i);

function sample() {
  const pool = [...indices];
  return Array.from(crypto.getRandomValues(new Uint32Array(copies)), n =>
    pool.splice(n % pool.length, 1)[0]);
}

export function createWriter() {
  let selected: number[] | undefined;
  return () => selected ??= sample();
}

export interface Revision<T> { id: string; value: T }
type Storage = Pick<RNPlugin['storage'], 'getSynced' | 'setSynced'>;

export function journal<T>(storage: Storage, prefix: string, writer: () => number[], check: () => Promise<void>,
                           decode: (data: unknown) => T) {
  const index = (i: number) => prefix + ':index:' + i;
  const key = (id: string) => prefix + ':edit:' + id;

  async function batch<A, B>(items: A[], fn: (a: A) => Promise<B>) {
    const result: B[] = [];
    for (let i = 0; i < items.length; i += 8) {
      await check();
      result.push(...await Promise.all(items.slice(i, i + 8).map(fn)));
    }
    await check();
    return result;
  }

  async function readIndex(i: number): Promise<string[]> {
    const list = await storage.getSynced(index(i));
    if (list == null) return [];
    if (!Array.isArray(list) || list.length > limit) throw Error('Invalid recovery index');
    for (const id of list) {
      if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id)) throw Error('Invalid revision');
    }
    return list;
  }

  async function read(): Promise<Revision<T>[]> {
    const ids = new Set<string>();
    await batch(indices, async i => {
      for (const id of await readIndex(i)) {
        ids.add(id);
        if (ids.size > limit) throw Error('Recovery index full');
      }
    });
    const rows = await batch([...ids].sort(), async id => {
      const data = await storage.getSynced(key(id));
      // Interrupted reservations have no payload. A retired edit contains no mood data.
      if (data == null || data === 'retired') return;
      return { id, value: decode(data) };
    });
    return rows.filter(row => row !== undefined);
  }

  async function publish(active: Revision<T>[], value: T, mirror: () => Promise<void>) {
    if (active.length >= limit - slots) throw Error('Too many unresolved edits');
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)),
      n => n.toString(16).padStart(2, '0')).join('');
    const ids = [...active.map(r => r.id), id];
    // Reserve first, so an interrupted publication never writes an unreachable mood.
    await batch(writer(), i => storage.setSynced(index(i), ids));
    await mirror();
    await check();
    await storage.setSynced(key(id), value);
    await check();
    return id;
  }

  // Before replacing one revision, prove the new payload is reachable.
  // A concurrent publisher can displace our first slot. In that case use
  // every slot, just as we always do at preflight and final confirmation.
  async function readPublished(id: string): Promise<T | undefined> {
    await check();
    if (!(await readIndex(writer()[0])).includes(id)) {
      return (await read()).find(row => row.id === id)?.value;
    }
    await check();
    const data = await storage.getSynced(key(id));
    await check();
    return data == null || data === 'retired' ? undefined : decode(data);
  }

  // Retire only the exact revisions the user reviewed. Never remove an
  // unseen concurrent save, even when two people resolve at the same time.
  async function retire(previous: Revision<T>[]) {
    await batch(previous, r => storage.setSynced(key(r.id), 'retired'));
  }

  return { read, publish, readPublished, retire };
}
