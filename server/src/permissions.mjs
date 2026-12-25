// What each agent may do. The person picks a level for every agent, and this is the only place it is decided:
//   read  look only: tools that change nothing
//   show  read, plus what shows on screen: cards (also from a saved design), views, the routine and messages
//   full  every tool, so also tasks, goals, notes, widgets, layout, focus, sound, and saving or deleting designs
// A tool this file doesn't know needs full.

export const LEVELS = {
  read: { label: 'Look only', about: 'See your tasks, goal, notes, calendar and cards. Change nothing.' },
  show: { label: 'Show things', about: 'Also put cards, views and messages on your screen, and keep your routine.' },
  full: { label: 'Full help', about: 'Also change your tasks, goals, notes, layout and designs, and start focus and sounds.' },
};
const RANK = ['read', 'show', 'full'];
const SHOW = new Set(['check_in', 'set_routine', 'put_card', 'remove_card', 'show_view', 'clear_view', 'get_events', 'schedule', 'cancel_schedule', 'show_message', 'set_departures']);

export const isReadOnly = (tool) => tool.annotations?.readOnlyHint === true;
export const levelFor = (tool) => (isReadOnly(tool) ? 'read' : SHOW.has(tool.name) ? 'show' : 'full');
export const allows = (level, tool) => RANK.indexOf(level) >= RANK.indexOf(levelFor(tool)) && RANK.includes(level);

// Why this call is refused, in words an agent can pass on, or '' when it is fine.
export function refusal(level, tool, args, origin) {
  // A scheduled task is still a task: scheduling one must not go around the level.
  const needs = allows(level, tool) ? (tool.name === 'schedule' && args?.do?.type === 'task' && level !== 'full' ? 'full' : '') : levelFor(tool);
  if (!needs) return '';
  const what = tool.name === 'schedule' && needs === 'full' ? 'Scheduling a task' : tool.name;
  return `${what} needs the "${LEVELS[needs].label}" level, and this agent has "${LEVELS[level]?.label || level}". Don't try again: the person can change it at ${origin}/account.`;
}
