// Service worker: blocks distracting sites during focus sessions and lifts the block when the timer ends,
// and tells the offscreen sound player (offscreen.js) when a tab closes, so a sound started there stops at once.
const RULE_BASE = 1000;
const ALARM = 'unblock';

async function clearRules() {
  const rules = await chrome.declarativeNetRequest.getDynamicRules();
  const ids = rules.filter((r) => r.id >= RULE_BASE).map((r) => r.id);
  if (ids.length) await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: ids });
}

async function block(sites, until) {
  await clearRules();
  const addRules = sites.map((site, i) => ({
    id: RULE_BASE + i,
    priority: 1,
    action: { type: 'block' },
    condition: { requestDomains: [site], resourceTypes: ['main_frame'] },
  }));
  if (addRules.length) await chrome.declarativeNetRequest.updateDynamicRules({ addRules });
  if (until) chrome.alarms.create(ALARM, { when: until });
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === 'block') block(msg.sites || [], msg.until).then(() => reply({ ok: true }));
  else if (msg?.type === 'unblock') { chrome.alarms.clear(ALARM); clearRules().then(() => reply({ ok: true })); }
  else return false;
  return true;
});

chrome.alarms.onAlarm.addListener((a) => { if (a.name === ALARM) clearRules(); });

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const players = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (players.length) chrome.runtime.sendMessage({ type: 'sounds.tab-closed', tabId }).catch(() => {});
});
