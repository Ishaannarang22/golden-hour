// Per-user storage on the Durable Object key-value API (async get/put/delete/list).
// Keys: "doc" holds the state without its cards (plus cardIds, to keep card order),
// and "card:<id>" holds one card each.
import { createState } from '../../core/dashboard.mjs';

export const MAX_BYTES = 5_000_000;
const OVER_CAP = 'Your Golden Hour data is over 5 MB. Remove some cards or notes and try again.';
const MAX_KEYS_PER_CALL = 128; // Durable Object limit for multi-key delete
const CARD_PREFIX = 'card:';

export function createStore(storage) {
  let saved = new Map(); // card key -> JSON text as last loaded or saved
  let hasDoc = false;    // a dashboard was ever saved (the "account" key from sign-in does not count)

  async function load() {
    const doc = await storage.get('doc');
    hasDoc = !!doc;
    if (!doc) { saved = new Map(); return createState(); }
    const stored = await storage.list({ prefix: CARD_PREFIX });
    const { cardIds = [], ...rest } = doc;
    const cards = [];
    saved = new Map();
    for (const id of cardIds) {
      const card = stored.get(CARD_PREFIX + id);
      if (!card) continue;
      cards.push(card);
      saved.set(CARD_PREFIX + id, JSON.stringify(card));
    }
    return { ...createState(), ...rest, cards };
  }

  async function save(state) {
    const { cards = [], ...rest } = state;
    if (JSON.stringify(state).length > MAX_BYTES) throw Object.assign(new Error(OVER_CAP), { code: 'over_cap' });
    const doc = { ...rest, cardIds: cards.map((c) => c.id) };
    const next = new Map();
    const changed = [];
    for (const card of cards) {
      const key = CARD_PREFIX + card.id;
      const json = JSON.stringify(card);
      next.set(key, json);
      if (saved.get(key) !== json) changed.push([key, card]);
    }
    const removed = [...saved.keys()].filter((k) => !next.has(k));
    await storage.put('doc', doc);
    hasDoc = true;
    for (const [key, card] of changed) await storage.put(key, card);
    for (let i = 0; i < removed.length; i += MAX_KEYS_PER_CALL) {
      await storage.delete(removed.slice(i, i + MAX_KEYS_PER_CALL));
    }
    saved = next;
  }

  // True for a new account, or one whose data was deleted: there is no saved dashboard to replay onto.
  const isEmpty = () => !hasDoc;

  return { load, save, isEmpty };
}
