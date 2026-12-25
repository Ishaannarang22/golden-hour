// An in-memory host for core/: one person's state, with what was saved and sent kept for the tests to read.
import { createState } from '../../core/dashboard.mjs';
import { sourceFor } from '../../core/tools.mjs';

export function host({ tabs = 1, client = 'Tester', timeZone = '', state = createState(), presence = null, calendar = null, ...extra } = {}) {
  if (timeZone) state.timeZone = timeZone;
  const ctx = {
    state, tabs, agent: client, source: sourceFor(client),
    commits: 0, layouts: [], sent: [],
    async commit({ layout } = {}) { if (layout) ctx.layouts.push(layout); else ctx.commits += 1; },
    async command(cmd) { if (ctx.tabs) ctx.sent.push(cmd); return ctx.tabs; },
    tabsOpen: async () => ctx.tabs,
    presence: async () => presence,
    calendar: async () => calendar,
    guide: 'GUIDE TEXT', kit: '.kit {}', version: '9.9.9',
    ...extra,
  };
  return ctx;
}
