import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createState, ops } from '../../core/dashboard.mjs';
import { createStore, MAX_BYTES } from '../../cloud/src/storage.mjs';

function fakeStorage() {
  const map = new Map();
  const log = { puts: [], deletes: [] };
  return {
    map, log,
    async get(key) { return map.has(key) ? structuredClone(map.get(key)) : undefined; },
    async put(key, value) { log.puts.push(key); map.set(key, structuredClone(value)); },
    async delete(keys) {
      if (Array.isArray(keys) && keys.length > 128) throw new Error('too many keys');
      for (const k of [].concat(keys)) { log.deletes.push(k); map.delete(k); }
    },
    async list({ prefix = '' } = {}) {
      const out = new Map();
      for (const [k, v] of map) if (k.startsWith(prefix)) out.set(k, structuredClone(v));
      return out;
    },
  };
}

function sample() {
  const s = createState();
  s.tasks = [{ id: 't1', text: 'Walk', done: false }];
  s.cards = [{ id: 'c1', title: 'One' }, { id: 'c2', title: 'Two' }, { id: 'c3', title: 'Three' }];
  s.updatedAt = 42;
  return s;
}

test('storage: a fresh account loads the default state', async () => {
  const store = createStore(fakeStorage());
  assert.deepEqual(await store.load(), createState());
});

test('storage: save then a fresh store loads an equal state', async () => {
  const st = fakeStorage();
  await createStore(st).save(sample());
  assert.deepEqual(await createStore(st).load(), sample());
});

test('storage: changing one card writes exactly one card key, removing deletes it', async () => {
  const st = fakeStorage();
  const store = createStore(st);
  await store.save(sample());
  const s = await store.load();
  st.log.puts.length = 0;
  s.cards[1].title = 'Changed';
  await store.save(s);
  assert.deepEqual(st.log.puts.filter((k) => k.startsWith('card:')), ['card:c2']);
  s.cards = s.cards.filter((c) => c.id !== 'c1');
  await store.save(s);
  assert.ok(!st.map.has('card:c1'));
  assert.deepEqual((await createStore(st).load()).cards.map((c) => c.id), ['c2', 'c3']);
});

test('storage: over the size cap throws a clear error and keeps the old copy', async () => {
  const st = fakeStorage();
  const store = createStore(st);
  await store.save(sample());
  const big = sample();
  big.cards.push({ id: 'huge', title: 'x'.repeat(MAX_BYTES) });
  await assert.rejects(store.save(big), (e) => /over 5 MB/.test(e.message) && e.code === 'over_cap');
  assert.deepEqual(await createStore(st).load(), sample());
});

test('storage: removing more than 128 cards in one save deletes them in chunks', async () => {
  const st = fakeStorage();
  const store = createStore(st);
  const s = createState();
  s.cards = Array.from({ length: 300 }, (_, i) => ({ id: `c${i}`, title: `Card ${i}` }));
  await store.save(s);
  s.cards = s.cards.slice(0, 5);
  await store.save(s);
  assert.equal((await createStore(st).load()).cards.length, 5);
  assert.equal([...st.map.keys()].filter((k) => k.startsWith('card:')).length, 5);
});

test('storage: the top three and its finished history live in the doc and survive a reload', async () => {
  const st = fakeStorage();
  const s = sample();
  ops.setTop(s, { tasks: [{ title: 'A', why: 'Today' }, { title: 'B' }], source: 'claude' });
  ops.topDone(s, { id: s.top.items[0].id, done: true });
  await createStore(st).save(s);
  assert.deepEqual(st.map.get('doc').top, s.top);
  const loaded = await createStore(st).load();
  assert.deepEqual(loaded.top, s.top);
  assert.deepEqual(loaded.top.finished.map((f) => f.title), ['A']);
  // A doc saved before the top three existed loads with an empty one.
  const { top, ...old } = st.map.get('doc');
  st.map.set('doc', old);
  assert.deepEqual((await createStore(st).load()).top, createState().top);
});

test('storage: empty until a dashboard is saved; other keys such as the account do not count', async () => {
  const st = fakeStorage();
  const store = createStore(st);
  await store.load();
  assert.equal(store.isEmpty(), true);
  await st.put('account', { sub: 's1', email: 'a@b.c', name: 'A' });
  await store.load();
  assert.equal(store.isEmpty(), true, 'signing in alone leaves it empty');
  await store.save(createState());
  assert.equal(store.isEmpty(), false);
  const again = createStore(st);
  await again.load();
  assert.equal(again.isEmpty(), false, 'a fresh store sees the saved doc');
  assert.equal(createStore(fakeStorage()).isEmpty(), true, 'a store never loaded is empty');
});
