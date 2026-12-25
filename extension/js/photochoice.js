// Which photos someone wants: where in the world, and what kind of scene. An empty list means all of them, which is the default.
// Shared by the dashboard, setup and layout.js (what agents may change). Pure: no DOM, so core/ can import it.
export const WHERE = [
  ['africa', 'Africa'], ['asia', 'Asia'], ['europe', 'Europe'], ['north-america', 'North America'], ['oceania', 'Oceania'], ['south-america', 'South America'],
];
// These two used to be a choice of their own. They still count for someone who picked one, and only they see it.
export const OLD_WHERE = [['california', 'California'], ['pennsylvania', 'Pennsylvania']];
export const WHAT = [
  ['mountains', 'Mountains'], ['lakes', 'Lakes & rivers'], ['waterfalls', 'Waterfalls'], ['forests', 'Forests'], ['coast', 'Coasts & islands'],
  ['desert', 'Deserts'], ['countryside', 'Countryside'], ['cities', 'Cities & landmarks'], ['mine', 'My photos'],
];
export const labelOf = (id) => [...WHERE, ...OLD_WHERE, ...WHAT].find(([x]) => x === id)?.[1];

// Your own photos belong everywhere.
const isThere = (ph, { where }) => !where.length || ph.mine || where.includes(ph.region) || where.includes(ph.area);
const isThat = (ph, { what }) => !what.length || what.includes(ph.category);
export const fits = (ph, choice) => isThere(ph, choice) && isThat(ph, choice);

// The photos to show for someone's settings. When nothing matches it lets go of favorites first, then of the kind of
// scene, then of the place, so there is always a photo.
export function photosFor(all, p) {
  const seen = all.filter((ph) => !p.hidden.includes(ph.id));
  const chosen = seen.filter((ph) => fits(ph, p));
  const tries = [p.favoritesOnly ? chosen.filter((ph) => p.favorites.includes(ph.id)) : chosen, chosen, seen.filter((ph) => isThere(ph, p)), seen];
  return tries.find((list) => list.length) || all;
}

function hash(str) {
  let x = 2166136261;
  for (let i = 0; i < str.length; i++) x = Math.imul(x ^ str.charCodeAt(i), 16777619);
  return Math.abs(x);
}

// The photo for a day, an hour or a tab (`key`). First a part of the world, then a photo there, so a part with
// fewer photos comes up as often as the others.
export function photoFor(list, key) {
  const places = [...new Set(list.map((ph) => ph.region).filter(Boolean))].sort();
  const place = places[hash(key) % places.length];
  const there = list.filter((ph) => ph.mine || ph.region === place);
  return there[hash(`${key} ${place}`) % there.length];
}

// The list after tapping one of `options`: added or taken out. All of them is the same as none: everything.
export function tapped(list, id, options) {
  const next = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
  return options.every(([x]) => next.includes(x)) ? [] : next;
}

// ---------- choices saved before the photos came from the whole world ----------
const OLD_REGION = { ca: ['california'], pa: ['pennsylvania'], both: [] };
const OLD_PLACES = ['parks', 'waterfalls', 'greenery', 'goldengate', 'sf', 'wine', 'coast', 'lakes', 'socal', 'desert', 'mine'];   // before Pennsylvania
// The old places each kind of scene is made of, and the ones only one state had.
const MADE_OF = {
  mountains: ['parks', 'lakes'], lakes: ['lakes'], waterfalls: ['waterfalls'], forests: ['greenery'], coast: ['coast', 'socal'],
  desert: ['desert'], countryside: ['farmland'], cities: ['goldengate', 'sf', 'philly', 'pittsburgh'], mine: ['mine'],
};
const ONLY_IN = { ca: ['goldengate', 'sf', 'coast', 'socal', 'desert'], pa: ['philly', 'pittsburgh', 'farmland'] };

// Turns `region` (ca, pa, both) and the places switched off (`off`, or the older `categories` that were on) into `where`
// and `what`, and drops anything it doesn't know, so an old backup or an agent's old value never leaves an empty choice.
export function migratePhotos(p) {
  const off = Array.isArray(p.categories) ? OLD_PLACES.filter((id) => !p.categories.includes(id)) : p.off;
  if (Array.isArray(off) && off.length) {
    const elsewhere = { ca: ONLY_IN.pa, pa: ONLY_IN.ca }[p.region] || [];
    const isOff = (kind) => { const from = MADE_OF[kind].filter((id) => !elsewhere.includes(id)); return from.length > 0 && from.every((id) => off.includes(id)); };
    const kept = WHAT.map(([id]) => id).filter((id) => !isOff(id));
    p.what = kept.length === WHAT.length ? [] : kept;
  }
  if (p.region in OLD_REGION) p.where = [...OLD_REGION[p.region]];
  for (const key of ['region', 'off', 'categories']) delete p[key];
  for (const [key, options] of [['where', [...WHERE, ...OLD_WHERE]], ['what', WHAT]]) {
    if (key in p) p[key] = options.map(([id]) => id).filter((id) => Array.isArray(p[key]) && p[key].includes(id));
  }
}
