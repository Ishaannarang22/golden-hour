// First sign-in merge: when both the browser and the cloud already have data.
// Tasks, notes and widgets are unioned by id (the cloud copy wins, except a newer note),
// the later main goal is kept, focus history takes the larger value per day,
// and cards, schedules and events come from the cloud.

const WIDGET_KINDS = ['clocks', 'countdowns', 'metrics'];

const list = (v) => (Array.isArray(v) ? v : []);
const record = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

function unionById(cloudItems, localItems, prefersLocal = () => false) {
  const out = list(cloudItems).slice();
  const index = new Map(out.map((item, i) => [item?.id, i]));
  for (const item of list(localItems)) {
    if (!item || item.id == null) continue;
    const at = index.get(item.id);
    if (at === undefined) { index.set(item.id, out.length); out.push(item); }
    else if (prefersLocal(out[at], item)) out[at] = item;
  }
  return out;
}

function maxPerDay(cloudLog, localLog) {
  const out = { ...record(cloudLog) };
  for (const [day, value] of Object.entries(record(localLog))) {
    const n = Number(value);
    if (Number.isFinite(n) && n > Number(out[day] || 0)) out[day] = n;
  }
  return out;
}

function laterGoal(cloudGoal, localGoal) {
  if (!localGoal || typeof localGoal !== 'object') return cloudGoal;
  return String(localGoal.date || '') > String(cloudGoal?.date || '') ? localGoal : cloudGoal;
}

export function mergeFirstSignIn(cloud, local) {
  const l = record(local);
  const cloudWidgets = record(cloud.widgets);
  const localWidgets = record(l.widgets);
  const widgets = {};
  for (const kind of WIDGET_KINDS) widgets[kind] = unionById(cloudWidgets[kind], localWidgets[kind]);
  return {
    ...cloud,
    tasks: unionById(cloud.tasks, l.tasks),
    notes: unionById(cloud.notes, l.notes, (c, n) => (n.updatedAt || 0) > (c.updatedAt || 0)),
    widgets,
    goal: laterGoal(cloud.goal, l.goal),
    focusLog: maxPerDay(cloud.focusLog, l.focusLog),
    focusSessions: maxPerDay(cloud.focusSessions, l.focusSessions),
  };
}
