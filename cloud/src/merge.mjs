// First sign-in merge: when both the browser and the cloud already have data.
// Tasks, notes and widgets are unioned by id (the cloud copy wins, except a newer note),
// the later main goal is kept, focus history takes the larger value per day,
// and cards, schedules and events come from the cloud.
// Data from a tab is checked first with cleanSynced, so a bad shape never reaches the state.

export const WIDGET_KINDS = ['clocks', 'countdowns', 'metrics'];

const isRecord = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const hasId = (v) => isRecord(v) && (typeof v.id === 'string' ? v.id !== '' : Number.isFinite(v.id));

function cleanItems(v) {
  return Array.isArray(v) ? structuredClone(v.filter(hasId)) : undefined;
}

function cleanNumbers(v) {
  if (!isRecord(v)) return undefined;
  const out = {};
  for (const [day, n] of Object.entries(v)) if (typeof n === 'number' && Number.isFinite(n)) out[day] = n;
  return out;
}

function cleanWidgets(v) {
  if (!isRecord(v)) return undefined;
  const out = {};
  for (const kind of WIDGET_KINDS) {
    const items = cleanItems(v[kind]);
    if (items) out[kind] = items;
  }
  return out;
}

function cleanGoal(v) {
  if (!isRecord(v)) return undefined;
  return { text: String(v.text ?? '').slice(0, 200), date: typeof v.date === 'string' ? v.date : '', done: !!v.done };
}

// The synced keys a tab may send (all but cards and schedules), each checked and copied.
// A key that is missing or has the wrong shape is left out, so callers keep their own value.
// widgets holds only the kinds that were valid.
export function cleanSynced(data) {
  if (!isRecord(data)) return {};
  const parts = {
    tasks: cleanItems(data.tasks),
    notes: cleanItems(data.notes),
    goal: cleanGoal(data.goal),
    focusLog: cleanNumbers(data.focusLog),
    focusSessions: cleanNumbers(data.focusSessions),
    widgets: cleanWidgets(data.widgets),
  };
  const out = {};
  for (const [k, v] of Object.entries(parts)) if (v !== undefined) out[k] = v;
  return out;
}

function unionById(cloudItems, localItems = [], prefersLocal = () => false) {
  const out = Array.isArray(cloudItems) ? cloudItems.slice() : [];
  const index = new Map(out.map((item, i) => [item?.id, i]));
  for (const item of localItems) {
    const at = index.get(item.id);
    if (at === undefined) { index.set(item.id, out.length); out.push(item); }
    else if (prefersLocal(out[at], item)) out[at] = item;
  }
  return out;
}

function maxPerDay(cloudLog, localLog = {}) {
  const out = { ...(isRecord(cloudLog) ? cloudLog : {}) };
  for (const [day, n] of Object.entries(localLog)) if (n > Number(out[day] || 0)) out[day] = n;
  return out;
}

function laterGoal(cloudGoal, localGoal) {
  if (!localGoal) return cloudGoal;
  return localGoal.date > String(cloudGoal?.date || '') ? localGoal : cloudGoal;
}

export function mergeFirstSignIn(cloud, local) {
  const l = cleanSynced(local);
  const cloudWidgets = isRecord(cloud.widgets) ? cloud.widgets : {};
  const localWidgets = l.widgets || {};
  const widgets = {};
  for (const kind of WIDGET_KINDS) widgets[kind] = unionById(cloudWidgets[kind], localWidgets[kind]);
  return {
    ...cloud,
    tasks: unionById(cloud.tasks, l.tasks),
    notes: unionById(cloud.notes, l.notes, (c, n) => (n.updatedAt || 0) > (c?.updatedAt || 0)),
    widgets,
    goal: laterGoal(cloud.goal, l.goal),
    focusLog: maxPerDay(cloud.focusLog, l.focusLog),
    focusSessions: maxPerDay(cloud.focusSessions, l.focusSessions),
  };
}
