// The offscreen document (extension only): plays the soundscapes outside the new tab, so they keep going while it reloads.
// Tabs connect a 'sounds' port; the service worker says when a tab closes. See soundhub.js for the rules.
import * as engine from './soundengine.js';
import { createHub } from './soundhub.js';

export const hub = createHub({ engine, close: () => window.close() });

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'sounds') return;
  const p = { tab: port.sender?.tab?.id ?? null, post: (m) => port.postMessage(m) };
  hub.connect(p);
  port.onMessage.addListener((m) => m?.type === 'set' && hub.set(p, m));
  port.onDisconnect.addListener(() => hub.disconnect(p));
});

chrome.runtime.onMessage.addListener((m) => {
  if (m?.type === 'sounds.tab-closed') hub.closed(m.tabId);
});
