// Keeps this dashboard in step with a server, so agents and other browsers can reach it. Two ways, one interface:
//   cloud.js   Golden Hour's own server, whenever someone is signed in
//   bridge.js  the older server a person runs on their computer
// Each has start(host), stop(), push(op), pushAll(), nudge() and connected(). The rest of the dashboard only knows this file.
// It emits 'sync' when the connection, the account or anything else about it changed.
import { settings, saveSettings, data, replaceData, on, emit } from './store.js';
import { checkChanges, applyChanges, currentLayout } from './layout.js';
import { toast } from './ui.js';
import { calendarState, events } from './events.js';
import { dayStart } from './dayplan.js';
import { cloud } from './cloud.js';
import { bridge } from './bridge.js';
import * as focus from './focus.js';
import * as sound from './sounds.js';
import { next as nextPhoto, currentPhoto } from './background.js';
import { toggleBoard } from './board.js';
import { tryDesign } from './frames.js';
import { playSpotifyQuery, stopSpotify, spotifyPlaying } from './soundsui.js';

let keeper = null;
let wasFull = false;

export const isConnected = () => cloud.connected() || bridge.connected();

// What an agent asked this screen to do.
function command(cmd) {
  switch (cmd.type) {
    case 'focus.start':
      focus.enter({ minutes: cmd.minutes, intent: cmd.intent });
      if (cmd.sound) sound.play(cmd.sound);
      break;
    case 'focus.stop': focus.exit(); break;
    case 'sound.play': sound.play(cmd.scene); break;
    case 'sound.stop': sound.stop(); break;
    case 'photo.next': nextPhoto(); break;
    case 'board': toggleBoard(cmd.open !== false); break;
    case 'spotify.play': sound.stop(); playSpotifyQuery(cmd.query); break;
    case 'spotify.stop': stopSpotify(); break;
    case 'design.try': tryDesign(cmd); break;
    case 'notify': toast(cmd.text, { timeout: 7000, kind: 'ai' }); break;
    default: break;
  }
}

// Layout changes an agent made with customize, oldest first. Each is applied once per browser, checked again here,
// so a change the user makes afterwards in Settings sticks.
export function applyLayout(entries) {
  const fresh = entries.filter((e) => e.at > settings.layoutAt).sort((a, b) => a.at - b.at);
  if (!fresh.length) return;
  for (const e of fresh) applyChanges(settings, checkChanges(e.changes).ok);
  settings.layoutAt = fresh.at(-1).at;
  saveSettings();
  toast(`${fresh.at(-1).source || 'Your agent'} changed your dashboard`, { timeout: 5000, kind: 'ai' });
}

// The events from today on, with only what agents are shown. undefined until the calendars have loaded once, null when there are none.
function calendar() {
  const { connected, loadedAt } = calendarState();
  if (!connected) return null;
  const today = dayStart(Date.now());
  return loadedAt ? { events: events().filter((e) => e.end > today).map(({ title, start, end, allDay, location, link, calendar: from }) => ({ title, start, end, allDay, location, link, calendar: from })) } : undefined;
}

// What this tab is doing and how it is set up (only what layout.js lists), for agents to read.
function status() {
  const t = focus.timerState();
  return {
    presence: {
      focusMode: t.active,
      timer: t.active ? { phase: t.phase, running: t.running, minutesLeft: Math.ceil(t.left / 60_000) } : null,
      sound: sound.playing() || (spotifyPlaying() ? `Spotify: ${spotifyPlaying().track || spotifyPlaying().item.name}` : null),
      photo: currentPhoto()?.title,
    },
    layout: currentLayout(settings),
    calendar: calendar(),
  };
}

const host = {
  data: () => data,
  setData(next) {
    // A quiet note when another agent takes over the routine while this page is open: not for the first routine,
    // and not on page load (the first state only tells us who keeps it).
    const owner = next.routine?.owner || '';
    if (keeper && owner && owner.toLowerCase() !== keeper.toLowerCase()) toast(`${owner} now keeps your routine`, { timeout: 6000, kind: 'ai' });
    keeper = owner;
    replaceData(next);
  },
  command, layout: applyLayout, status,
  timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
  refused: (why) => toast(`That change couldn't be saved. ${why.replace(/\.?$/, '.')}`, { timeout: 7000 }),
  signedOut: () => toast('You were signed out. Everything is still here. Sign in again in Settings.', { timeout: 8000 }),
  changed() {
    // The cloud takes over the moment someone signs in; signed out, a bridge someone still runs comes back.
    if (cloud.account()) bridge.stop(); else if (cloud.ready()) bridge.start(host);
    if (cloud.full() && !wasFull && document.visibilityState === 'visible') toast('Your account is full, so the newest things stay in this browser for now. Clear some finished tasks or old notes to make room.', { timeout: 9000 });
    wasFull = cloud.full();
    emit('sync');
  },
};

export async function initSync() {
  on('op', (op) => { cloud.push(op); if (!cloud.account()) bridge.push(op); });
  on('local-import', () => { cloud.pushAll(); if (!cloud.account()) bridge.pushAll(); });
  for (const name of ['timer', 'sound', 'photo', 'spotify-now', 'settings', 'events']) on(name, () => { cloud.nudge(); bridge.nudge(); });
  await cloud.start(host);
}
