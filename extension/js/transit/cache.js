// Small lists that rarely change (an agency's stops and routes) are kept for a week, for the agency in use only.
// In the page they live in localStorage; in Node, in memory.
const KEY = 'gh.transit';
const WEEK = 7 * 86_400_000;
const store = globalThis.localStorage;

function read(agency) {
  try {
    const c = JSON.parse(store.getItem(KEY));
    return c?.of === agency.url ? c : { of: agency.url };
  } catch { return { of: agency.url }; }
}

// Returns a function that loads the list once, then answers from memory (and from the saved copy next time).
export function saved(agency, name, load) {
  let held = null;
  return () => {
    if (held && Date.now() - held.at < WEEK) return held.value;
    const c = store ? read(agency)[name] : null;
    if (c && Date.now() - c.at < WEEK) { held = { at: c.at, value: Promise.resolve(c.value) }; return held.value; }
    const mine = { at: Date.now() };
    mine.value = load().then((value) => {
      if (store && Object.keys(value).length) try { store.setItem(KEY, JSON.stringify({ ...read(agency), [name]: { at: mine.at, value } })); } catch { /* full: ask again next time */ }
      return value;
    });
    mine.value.catch(() => { if (held === mine) held = null; });
    held = mine;
    return held.value;
  };
}
