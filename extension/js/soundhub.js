// The offscreen document's brain: keeps one soundscape going for every Golden Hour tab and decides when it ends.
// Each tab sends what it wants playing ({ id, url, volume, paused }); the tab that last did owns the sound.
// The sound ends when its owner tab is closed (at once) or leaves Golden Hour (after a short grace, which a reload
// of the same tab beats), so a reload never interrupts it. Kept free of chrome.* so the tests can drive it.

export const GRACE = 1500;      // ms a tab has to come back after its page goes away (a reload takes a fraction of this)
export const IDLE = 5000;       // ms with nothing playing before the document closes itself

export function createHub({ engine, close = () => {}, grace = GRACE, idle = IDLE, later = setTimeout, cancel = clearTimeout }) {
  const ports = new Set();     // { tab, post, seq }
  let now = { id: null, url: '', paused: false, volume: 0.5 };
  let owner = null;            // tab id
  let leaving = null;          // grace timer while the owner tab has no page
  let idleTimer = null;
  let queue = Promise.resolve();
  const run = (fn) => (queue = queue.then(fn, fn));   // engine calls in order, so a quick stop never loses to a slow start

  const snapshot = (port) => ({ type: 'state', seq: port.seq, id: now.id, url: now.url, paused: now.paused, volume: now.volume });
  const broadcast = () => ports.forEach((p) => p.post(snapshot(p)));
  const pagesIn = (tab) => [...ports].some((p) => p.tab === tab);

  function settle() {
    cancel(idleTimer);
    idleTimer = now.id ? null : later(() => { if (!now.id) close(); }, idle);
  }

  function end(secs) {
    cancel(leaving);
    leaving = null;
    owner = null;
    if (now.id) {
      now = { ...now, id: null, url: '', paused: false };
      run(() => engine.stop(secs));
      broadcast();
    }
    settle();
  }

  engine.onError((e) => ports.forEach((p) => p.tab === owner && p.post({ type: 'error', error: e.error })));
  settle();

  return {
    connect(port) {
      port.seq = 0;
      ports.add(port);
      if (port.tab === owner && leaving) { cancel(leaving); leaving = null; }
      port.post(snapshot(port));
    },
    disconnect(port) {
      ports.delete(port);
      if (owner != null && port.tab === owner && !pagesIn(owner) && !leaving) {
        leaving = later(() => { leaving = null; if (!pagesIn(owner)) end(1.2); }, grace);
      }
    },
    // A tab closed: if it owned the sound, end it now rather than after the grace.
    closed(tab) {
      if (tab === owner) end(0.4);
    },
    set(port, want) {
      port.seq = want.seq ?? port.seq;
      const volume = Number.isFinite(want.volume) ? want.volume : now.volume;
      if (!want.id) {
        end(want.fade ?? 1.2);
        port.post(snapshot(port));
        return;
      }
      owner = port.tab;
      if (leaving) { cancel(leaving); leaving = null; }
      const { id } = want;
      const url = id === 'custom' ? want.url || '' : '';
      const fresh = id !== now.id || url !== now.url;
      const was = now;
      now = { id, url, paused: !!want.paused, volume };
      // A scene asked for paused is only remembered; it starts when someone presses play.
      if (now.paused) run(() => (fresh ? engine.stop(0.4) : engine.pause()));
      else if (fresh || was.paused) run(() => engine.start(id, url, { vol: volume, fade: want.fade ?? 1.6 }));
      else if (volume !== was.volume) run(() => engine.setVolume(volume));
      broadcast();
      settle();
    },
    state: () => ({ ...now, owner }),
  };
}
