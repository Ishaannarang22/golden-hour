// What a remote (the local bridge or the cloud) can do to this dashboard, and what it can see of it.
// Shared by bridge.js and cloud.js.
import { toast } from './ui.js';
import * as focus from './focus.js';
import * as sound from './sounds.js';
import { next as nextPhoto, currentPhoto } from './background.js';
import { toggleBoard } from './board.js';
import { playSpotifyQuery, stopSpotify, spotifyPlaying } from './soundsui.js';

export function runCommand(cmd) {
  switch (cmd?.type) {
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
    case 'notify': toast(cmd.text, { timeout: 7000, kind: 'ai' }); break;
    default: break;
  }
}

// What the dashboard is showing right now: focus timer, sound and photo.
export function presenceSnapshot() {
  const t = focus.timerState();
  const sp = spotifyPlaying();
  return {
    focusMode: t.active,
    timer: t.active ? { phase: t.phase, running: t.running, minutesLeft: Math.ceil(t.left / 60_000) } : null,
    sound: sound.playing() || (sp ? `Spotify: ${sp.track || sp.item?.name || 'playing'}` : null),
    photo: currentPhoto()?.title,
  };
}
