// Small changes to a card's data: { "items.v2.status": "done", "items.+": { id: "v3" }, "items.v1": null }.
// Keys are paths. In a list, a part names an item by its id, or by its position, or is + for the end.
// null takes the thing away. Shared by core/ (what agents and dashboards send) and the dashboard (so a change shows at once).
// Pure, and never touches what it was given: applyPatch returns a new copy, or throws and nothing has changed.

export const MAX_PATCH = 50;
const UNSAFE = ['__proto__', 'constructor', 'prototype'];
const isObject = (v) => v !== null && typeof v === 'object';
const copy = (v) => JSON.parse(JSON.stringify(v));

function find(list, part) {
  const byId = list.findIndex((x) => isObject(x) && x.id != null && String(x.id) === part);
  if (byId >= 0) return byId;
  return /^\d+$/.test(part) && Number(part) < list.length ? Number(part) : -1;
}
const known = (at) => (Array.isArray(at)
  ? `it has ${at.length} item${at.length === 1 ? '' : 's'}${at.some((x) => x?.id != null) ? `: ${at.slice(0, 12).map((x) => x?.id).join(', ')}` : ''}`
  : `it has ${Object.keys(at).slice(0, 12).join(', ') || 'nothing yet'}`);

function put(root, path, value) {
  const parts = path.split('.');
  if (parts.some((p) => !p || UNSAFE.includes(p))) throw new Error(`patch: "${path}" is not a path like items.v2.done`);
  const last = parts.pop();
  let at = root;
  parts.forEach((part, i) => {
    const key = Array.isArray(at) ? find(at, part) : part;
    const next = key === -1 || !Object.hasOwn(at, key) ? undefined : at[key];
    if (!isObject(next)) throw new Error(`patch: nothing to change at "${parts.slice(0, i + 1).join('.')}"; ${known(at)}`);
    at = next;
  });
  if (!Array.isArray(at)) {
    if (value === null) delete at[last];
    else at[last] = value;
    return;
  }
  const i = last === '+' ? -1 : find(at, last);
  if (value === null) { if (i >= 0) at.splice(i, 1); return; }   // already gone is fine
  if (i >= 0) at[i] = isObject(value) && !Array.isArray(value) && isObject(at[i]) && at[i].id != null ? { id: at[i].id, ...value } : value;
  else if (last === '+') at.push(value);
  else if (isObject(value) && !Array.isArray(value)) at.push({ id: last, ...value });   // a new item under its own id
  else throw new Error(`patch: no "${path}"; ${known(at)}`);
}

export function applyPatch(data, patch) {
  if (!isObject(patch) || Array.isArray(patch)) throw new Error('patch must be an object of paths and values, like {"items.v2.done": true}');
  const entries = Object.entries(patch);
  if (entries.length > MAX_PATCH) throw new Error(`patch can change up to ${MAX_PATCH} things at once; send the whole data instead`);
  const out = copy(data ?? {});
  for (const [path, value] of entries) put(out, path, value === undefined ? null : isObject(value) ? copy(value) : value);
  return out;
}
