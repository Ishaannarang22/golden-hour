// Product analytics through PostHog, sent from this server only. An event is a name from the lists below, a random id,
// and nothing about what the person wrote: no text, cards, emails, calendar, sites, addresses or names.
import { log } from './util.mjs';

// Names the extension may post to /v1/events.
export const CLIENT_EVENTS = new Set([
  'app_opened', 'onboarding_started', 'onboarding_finished', 'signed_in', 'signed_out',
  'goal_set', 'goal_completed', 'task_added', 'task_completed', 'top_task_completed',
  'focus_started', 'focus_finished', 'sound_played', 'note_added', 'widget_added',
  'view_shown', 'view_closed', 'card_clicked', 'card_dismissed',
  'settings_opened', 'agent_prompt_copied', 'wishes_saved', 'backup_exported', 'backup_imported',
]);
// What this server reports itself, with the only properties each may carry.
const SERVER_EVENTS = { signed_up: [], agent_connected: ['kind', 'level'], tool_called: ['tool'], account_deleted: [] };

export function createAnalytics({ config, fetch, later }) {
  const send = (id, events) => {
    if (!config.posthogKey || !events.length) return;
    later(fetch(`${config.posthogHost}/batch/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: config.posthogKey,
        batch: events.map(({ event, ...props }) => ({ event, distinct_id: id, timestamp: new Date().toISOString(), properties: { ...props, $process_person_profile: false, $geoip_disable: true, $ip: null } })),
      }),
      signal: AbortSignal.timeout(4000),
    }).then((r) => { if (!r.ok) log('analytics', `answered ${r.status}`); }).catch((e) => log('analytics', e)));
  };
  return {
    // person: {analytics, analytics_id} from the users table.
    track(person, event, props = {}) {
      const allowed = SERVER_EVENTS[event];
      if (!allowed || !person?.analytics) return;
      send(person.analytics_id, [{ event, ...Object.fromEntries(allowed.filter((k) => k in props).map((k) => [k, String(props[k])])) }]);
    },
    forward: (id, names) => send(id, names.map((event) => ({ event, source: 'extension' }))),
  };
}
