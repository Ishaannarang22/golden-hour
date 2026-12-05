# Golden Hour code map

An internal map of where everything lives and how it connects. It describes the code as it is in this branch. File references are relative to the repo root. Function names are given so you can jump straight to them.

## 1. Overview

Golden Hour is a Chrome new-tab page (`extension/index.html`) built from plain ES modules with no build step. `extension/js/app.js` boots every module in order. Modules share state through `extension/js/store.js`: `settings` (local only) and `data` (synced), both saved in `localStorage` under the `gh.` prefix (mirrored to `chrome.storage.local` as a backup in the extension), plus a tiny event bus (`on` / `emit`). A zero-dependency Node bridge (`bridge/server.mjs`) keeps the synced `data` in `~/.golden-hour/state.json`, pushes changes to every open dashboard over Server-Sent Events, and exposes the same operations to AI agents over MCP (stdio or HTTP) and plain REST. `core/canvas.mjs` holds the agent-only logic: cards, user events and cron schedules; `core/dashboard.mjs` and `core/mcp.mjs` hold the dashboard state, the tool list and MCP handling that the bridge and the cloud share. The hosted alternative is a Cloudflare Worker (`cloud/src/`) with one Durable Object (`UserDash`) per Google user. It keeps that user's `data`, answers MCP at `/mcp` for Claude and ChatGPT, runs schedules on an alarm, and syncs with the extension over a WebSocket (`extension/js/cloud.js`). Only one of the bridge and the cloud syncs at a time. The bridge also serves the `extension/` folder at `http://localhost:7788`, so the same dashboard runs in a normal browser tab. The extension's service worker (`extension/sw.js`) only does the focus site blocker. Agent HTML cards run in a sandboxed frame (`extension/card.html`).

```mermaid
flowchart LR
  subgraph Browser["New tab page (extension/index.html)"]
    APP["app.js boot"] --> MODS["UI modules<br/>clock, goal, tasks, focus, sounds,<br/>weather, calendar, cards, settings ..."]
    MODS <--> STORE["store.js<br/>settings, data, on/emit bus"]
    STORE <--> LS[("localStorage gh.*")]
    STORE -. "backup / restoreFromBackup" .-> CSL[("chrome.storage.local")]
    MODS --> IDB[("IndexedDB golden-hour/photos")]
    STORE -- "op events" --> BR["bridge.js"]
    BR -- "replaceData" --> STORE
    STORE -- "op events" --> CL["cloud.js"]
    CL -- "replaceData" --> STORE
    BR --> REM["remote.js<br/>commands, presence"]
    CL --> REM
    MODS --> FRAME["card.html sandboxed iframe<br/>(agent HTML cards)"]
    FRAME -- "postMessage" --> MODS
  end
  SW["sw.js service worker<br/>declarativeNetRequest + alarms"]
  MODS -- "chrome.runtime.sendMessage block/unblock" --> SW
  BR -- "POST /api/ops, PUT /api/state,<br/>POST /api/presence, PUT /api/calendar/sources" --> BRIDGE
  BRIDGE -- "SSE /api/stream: state, command" --> BR
  subgraph Node["bridge/server.mjs + core/"]
    BRIDGE["HTTP router, ops, scheduler"] <--> FILES[("~/.golden-hour/state.json, config.json")]
  end
  CL -- "WebSocket /sync" --> WORKER
  subgraph Cloud["Cloudflare: cloud/src + core/"]
    WORKER["Worker: OAuth, Google sign-in, /mcp"] --> DO["UserDash Durable Object<br/>one per Google user"]
    DO <--> DOSTORE[("Durable Object storage")]
  end
  AGENTS["Agents: Claude, ChatGPT, Friday, scripts"] -- "MCP stdio / POST /mcp / REST /api/tools" --> BRIDGE
  AGENTS -- "MCP /mcp with OAuth" --> WORKER
  MODS --> WIKI["Wikimedia Commons photos"]
  MODS --> OM["Open-Meteo forecast + geocoding"]
  MODS --> SPOT["Spotify accounts + Web API + embed"]
  MODS --> ICS["Calendar ICS links (direct fetch)"]
  BRIDGE --> ICS
  MODS --> GOOG["Google favicons + Google Fonts"]
```

## 2. Screens and regions

### Screens and states

| Screen / state | How you get there | Where it lives | Body class or element |
| --- | --- | --- | --- |
| Onboarding name prompt | First run, `settings.name` empty | `askName` in `extension/js/clock.js` | `#onboard`, `#app` opacity 0 |
| Main dashboard | Default | `extension/index.html` regions, filled by modules | `#app` |
| Focus mode | F, Focus tile, Settings > Focus Mode "Start focusing", agent `start_focus` | `enter` / `exit` / `apply` in `extension/js/focus.js` | `body.focus-mode`, `#timer`, `.focus-pill` |
| Today board | T, Tasks expand button, agent `show_today_board` | `toggleBoard` in `extension/js/board.js` | `#board`, `body.board-open` |
| Settings panel | Gear button bottom left, `,` key, "Connect a calendar" in below-switcher | `openSettings` in `extension/js/settings.js` | `#settings` (also has class `pop`) |
| Agent overlay sheet | Click a "From agent" pill (`.ac-pills`) | `openSheet` in `extension/js/cards.js` | `.ac-sheet` |
| Peek mode | Rest pointer on the photo title for 1.4 s | `renderInfo` in `extension/js/background.js` (`PEEK_DELAY`) | `body.peek` |
| Downtime (Balance) | Balance enabled and outside uptime hours/days | `isDowntime` / `apply` in `extension/js/balance.js` | `body.downtime` |
| Bookmarks bar | Settings > Links & Bookmarks, extension only | `extension/js/bookmarks.js` | `nav.bookmarks-bar`, `body.with-bookmarks` |

What each state hides (from `extension/css/app.css`):

- `focus-mode`: hides the greeting, the whole `.below-wrap` and `.center-card`, weather, search, Focus tile, Notes, card stack and overlay pills. Shows `#timer` instead of `#clock`, and the `.focus-tools` (stash, blocker). `focus-hide-tasks`, `focus-hide-links`, `focus-hide-calendar`, `focus-hide-widgets` follow `settings.focusExtras`. `blur-bg` follows `focusMode.blurBackground`.
- `downtime`: hides Tasks, Focus tile, Focused today, next event, widgets row and Add, the whole `.below-wrap`, Notes. Links, Sounds, weather, clock, greeting, quote and agent cards (including `.center-card`) stay.
- `peek`: fades everything except the bottom-left photo info.
- `board-open`: fades `#app`.

Visibility toggles: every element with `data-widget="<key>"` gets class `.off` (opacity 0, no pointer events) when `settings.show[key]` is false. This runs in `applyVisibility` in `extension/js/app.js`, on start and on every `settings` event.

### Top left (`.top-left`)

Order on screen: Links, Focus, focus tools, Sounds, Notes, Search.

| Control | What it does | Module | Handler |
| --- | --- | --- | --- |
| Links tile (`#links`, `data-widget="links"`) | Opens the Links popover | `extension/js/links.js` | `initLinks` (setOpen on `.links-pop`) |
| Focus tile (`data-widget="focusButton"`) | Enter or exit focus mode | `extension/js/focus.js` | `enter` / `exit` |
| Stash button (focus mode only) | Asks for the optional `tabs` permission, then closes other http(s) tabs in this window and saves them | `extension/js/focus.js` | `stashTabs`, `ensurePermission` |
| Block button (focus mode only) | Toggles `focusMode.blockSites`, applies block now if running | `extension/js/focus.js` | inline handler, then `block` |
| Sounds tile (`data-widget="sounds"`) | Opens the Sounds panel. Replaced by the now-playing pill while anything plays | `extension/js/soundsui.js` | `initSoundsUI` |
| Now-playing pill: label | Opens the Sounds panel | `extension/js/soundsui.js` | pill click handler |
| Now-playing pill: play/pause | Remote Spotify pause/resume, embed stop, soundscape pause/resume (`togglePause` in `sounds.js`, keeps it loaded), or play the last scene | `extension/js/soundsui.js` | `toggle` click handler |
| Now-playing pill: skip | Next track (remote Spotify only) | `extension/js/soundsui.js` | `sp.nextTrack` then `poll` |
| Now-playing pill: volume (on hover) | Spotify device volume or Web Audio volume | `extension/js/soundsui.js` | `sp.volume` / `setVolume` in `sounds.js` |
| Notes tile (`data-widget="notes"`) | Opens the Notes popover | `extension/js/notes.js` | `initNotes`, `renderList` |
| Search box (`#search`, `data-widget="search"`, off by default) | Enter searches with `settings.search.engine` | `extension/js/links.js` | `initSearch` |

### Top right (`.top-right`)

Order on screen: agent tiles, widget tiles, Add, Focused today, next event, weather.

| Control | What it does | Module | Handler |
| --- | --- | --- | --- |
| Agent tiles (`.agent-tiles`) | Cards with `place: "tile"`. Display only (no dismiss) | `extension/js/cards.js` | `tileEl` |
| Widget tiles (`.widgets-row`) | World clocks, countdowns, metrics. Hover shows an x to remove | `extension/js/widgets.js` | `render`, `editable`, `save` |
| Add (`data-widget="widgets"`) | Opens the Add widget popover | `extension/js/widgets.js` | `chooser` |
| Focused today (`data-widget="focusStat"`) | Shows minutes focused today. Click opens Focus Stats | `extension/js/focus.js` (tile), `extension/js/stats.js` (popover) | `focusedToday`, `initStats` |
| Next event (`#next-event`, `data-widget="calendar"`) | Shows time to next event. Click opens Calendar popover | `extension/js/calendar.js` | `render`, `nextEvent` |
| Weather (`#weather`, `data-widget="weather"`) | Temperature and place. Click opens Weather popover | `extension/js/weather.js` | `render`, `load` |

### Center (`.region.center`)

| Control | What it does | Module | Handler |
| --- | --- | --- | --- |
| Clock (`#clock`) | Digital, percent of day, or analog (`settings.clockStyle`) | `extension/js/clock.js` | `render`, `analog` |
| Clock options button (`...` beside clock) | Opens the clock menu | `extension/js/clock.js` | `clockMenu` |
| Timer (`#timer`, focus mode only) | Ring timer, see Focus mode below | `extension/js/focus.js` | `build`, `render` |
| Launchpad (`.launchpad`, under clock) | 8 sites: most visited (`chrome.topSites`) when `below.launchpadSource` is `top`, otherwise your Links (also the fallback). Off by default | `extension/js/below.js` | `buildLaunchpad` |
| Greeting (`#greeting`, `data-widget="greeting"`) | "Good morning, Name." or a mantra (never before a name is set). Pencil or double-click edits name | `extension/js/clock.js` | `renderGreeting`, `editName`, `greetingMantra` in `mantras.js` |

Focus mode center controls (`extension/js/focus.js`, `build`):

| Control | What it does | Handler |
| --- | --- | --- |
| Focus / Break tabs | Switch phase to `focus` or `short` (stops the clock) | `setPhase` |
| Time | Remaining time, or elapsed with an up arrow when `focusExtras.countUp` | `render` |
| "I will focus on..." | Editable intent. Falls back to top Today task (if `topTaskInCenter`) or the main goal | `parts.intent` input handler, `render` |
| Play / pause | Start or pause | `start` / `pause` |
| Reset | Reset current phase | `reset` |
| Focus pill (top center): stop square | End focus mode | `exit` |

### Below the center (`.below-wrap`, `data-widget="goal"`)

Built by `initBelow` in `extension/js/below.js`, which wraps `#focus` and moves its `data-widget` to the wrapper. Hiding "Main goal" hides the wrapper; center agent cards live in a separate sibling (`.center-card`) and are unaffected.

| Control | What it does | Module | Handler |
| --- | --- | --- | --- |
| Switcher (4 icons, visible on hover) | Sets `settings.below.mode` to `goal`, `top`, `search` or `events` | `extension/js/below.js` | `apply` |
| Goal prompt input | Enter sets today's goal | `extension/js/goal.js` | `renderPrompt`, `setGoal` |
| Goal check | Toggle done, shows a cheer line | `extension/js/goal.js` | `toggleGoal` |
| Goal text double-click | Inline edit | `extension/js/goal.js` | `editGoal` |
| Goal `...` | Opens the goal menu | `extension/js/goal.js` | `renderGoal` |
| Top three mode (`.top-mode`) | Frosted glass card (`.top-card`) with `data.top` from an agent: checkbox, title, why, and who updated it when. Checks send `top.done`. Empty: "Connect ChatGPT" (opens Settings > Connections) | `extension/js/top.js` | `buildTop`, `render` |
| Search mode: big input | Enter searches with `settings.search.engine` | `extension/js/below.js` | `buildSearch` |
| Search mode: quick links | First 8 of `settings.links` (respects `linksOpts.newTab`) | `extension/js/below.js` | `buildSearch` |
| Events mode | Next 3 timed events with Join link, or "Connect a calendar" (opens Settings > Calendar) | `extension/js/below.js` | `buildEvents` |
| Center agent card (`.center-card`, sibling placed right after `.below-wrap`) | Newest `place: "center"` card. Hidden when there is none; while present, `.below-wrap` gets `.has-center` (display none) | `extension/js/cards.js` | `render`, `cardEl` |

### Bottom left (`#bottom-left`)

Built by `mountPhotoInfo` and `renderInfo` in `extension/js/background.js`.

| Control | What it does | Handler |
| --- | --- | --- |
| Settings gear (`.settings-btn`) | Opens Settings | `openSettings` (passed from `app.js`) |
| Photo title | Location name. Hover 1.4 s enters peek mode | `renderInfo` |
| Credit link | Opens the Wikimedia page (or "Your photo") | link |
| Heart | Favorite / unfavorite (`settings.photos.favorites`) | `toggleFavorite` |
| Pin | Keep this photo (`settings.photos.pinned`) | `togglePin` |
| Previous / Next | Photo history back, next in pool | `prev` / `next` |

### Bottom center (`#quote`, `data-widget="quote"`)

`extension/js/quote.js`. Daily quote from `QUOTES` (`extension/js/quotes.js`) plus `settings.quotes.custom`. In focus mode with `focusMode.mantras` it switches to `focusMantra()` (`setQuoteMode`).

| Control | What it does | Handler |
| --- | --- | --- |
| Heart | Favorite quote (`settings.quotes.favorites`) | inline in `render` |
| Skip | Next quote (session only, `offset++`) | inline in `render` |
| Share | `navigator.share` or copy to clipboard | inline in `render` |

### Bottom right (`#dock`)

| Control | What it does | Module | Handler |
| --- | --- | --- | --- |
| Tasks tile with badge (`data-widget="todo"`) | Opens Tasks popover. Badge = open Today tasks | `extension/js/tasks.js` | `openTasks`, `renderList` |

### Right stack and floating pieces

| Piece | What it does | Module | Handler |
| --- | --- | --- | --- |
| Card stack (`aside.card-stack`, fixed right middle) | `place: "stack"` cards, sorted by priority then newest. Shows 3, then "+N more" | `extension/js/cards.js` | `render`, `cardEl` |
| Card header x | Dismiss card | `extension/js/cards.js` | `dismiss` |
| Card action buttons | Send `action` event, optional remove | `extension/js/cards.js` | `send` |
| List item checks | Send `check` event | `extension/js/cards.js` | `send` |
| Reply input | Enter sends `reply` event | `extension/js/cards.js` | `send` |
| Overlay pills (`.ac-pills`, bottom center above quote) | One pill per `place: "overlay"` card. Click opens sheet | `extension/js/cards.js` | `openSheet` |
| Overlay sheet | Full card. Close button, backdrop click or Esc | `extension/js/cards.js` | `setOpen(sheetEl, false)` |
| Toasts (`#toasts`, top center) | Short messages, including agent `notify` | `extension/js/ui.js` | `toast` |
| Bus times (`aside.transit`, left middle until moved, `data-widget="transit"`) | Frosted glass panel with the next CATA buses at `settings.transit.stop`, three by default; dragging the corner down or up adds or removes a row (1 to 10, `settings.transit.rows`, `rows` option of `glassPanel`), with a note when CATA lists fewer: route badge in the route's color, destination, clock time, live status (pulsing dot, minutes late or early when a tracked bus runs that trip, otherwise Scheduled) and a countdown (m:ss under ten minutes). Inbound/Outbound switch appears when the stop has a twin across the street. Footer shows freshness and links to CATA's live map. Moves and resizes like every glass panel (`panel.js`). Click the stop name for a stop search inside the panel (`togglePicker`, `showResults`). Hidden below 900 px wide and during peek | `extension/js/transit.js` | `poll`, `render`, `reconcile`, `renderHeader` |
| Calendar panel (`aside.agenda`, right middle until moved, `data-widget="agenda"`) | Frosted glass panel with the next five events grouped by day (an event from an earlier day is listed under today), a color per calendar, a countdown within 12 hours, and Join for a meeting that is running or starts within 15 minutes. Shows the connect form when no calendar is linked. Footer shows freshness; click refreshes. Moves and resizes like every glass panel. Moves to the top when agent cards are showing. Hidden below 900 px wide, during peek and downtime, and in focus mode when Calendar is off there | `extension/js/agenda.js` | `content`, `rowEl`, `render` |
| Bookmarks bar (top) | Chrome bookmarks bar items, folders as popovers, optional Top sites folder and manager link | `extension/js/bookmarks.js` | `render`, `folder`, `link` |

### Today board (`#board`)

`extension/js/board.js` `render`: date, "Today" title, main goal, Today tasks (open then done) with checks (`updateTask`), "Add a task for today" input (`addTask`), up to 4 timed events left today (`upcomingEvents`), "X of Y done". Close button or Esc or T.

### Settings panel (`#settings`)

`extension/js/settings.js`. Left nav from `NAV`, body from `SECTIONS[section]()`. Building blocks: `toggle`, `select`, `seg`, `number`, `text`, `tabs`, `card`. They write through `set(path, value)` which calls `saveSettings()`. `toggle` checks the `NEEDS` map (setting path to optional Chrome permission) and calls `ensurePermission` when a switch is turned on; if the user declines, the switch flips back with a toast. Closes on Esc, close button, or pointerdown outside (except the gear).

| Section | Contents | Notes |
| --- | --- | --- |
| General | Show toggles for every `show.*` key; Center (clock style, name, 24h, seconds, AM/PM); Below the center (mode, Launchpad, "Launchpad shows" most visited or my links); Search engine | Turning on Launchpad asks for `topSites` |
| Appearance | Theme (dark, light, system, photo match), font grid (`FONTS` in `appearance.js`), labels always/hover; Comfort: low performance, contrast boost | Applied by `apply` in `extension/js/appearance.js` |
| Focus Mode | "Start focusing" button; showTasks, topTaskInCenter, Pomodoro/Count up; show during focus (links, calendar, widgets); timer lengths, long break interval, auto breaks, chime; site blocker toggle and list (`blockedSites`), blur; focus mantras, sound when focus starts; Stashed tabs with Restore (`stashes`) | Restore uses `chrome.tabs.create` |
| Calendar | List of `calendar.sources` with remove; add form (`addCalendar`); Calendar panel toggle (`show.agenda`), Size (`agenda.scale`), Reset position | Emits `calendar-sources` |
| Mantras | enabled, frequency (rarely 12%, often 40%, always); feeds (built-in, mine); My / Favorites / History (`mantrasCard`) | |
| Photos | State (California / Pennsylvania / Both, `photos.region`), rotation frequency, favorites only, slow drift; Places chips for the chosen state (`places`, `CATEGORIES`, includes `mine`); Gallery tabs All / History / Favorites / My photos, Add photo upload (`gallery`) | Changing state re-renders the section and moves the background into that state; upload turns `mine` back on |
| Quotes | My quotes (add/remove), Favorites, History (`quotesCard`, `customQuotes`) | |
| Links & Bookmarks | newTab, stayOpen; bookmarks bar, icons only, top sites folder, manager shortcut; list of links with remove | Bookmarks bar asks for `bookmarks`, top sites folder for `topSites` |
| Balance | enabled; hours preset or custom (`hourInput`); days weekdays/every/custom chips | |
| Weather | Units; location with "Use my location" reset | |
| Bus | `show.transit` toggle; stop search over every CATA stop (`busStop`); Size (`transit.scale`); Reset position and rows (`resetPlacement` in `panel.js`) | Loads stops from CATA once a week |
| Agents | Allow HTML cards; per-agent Hide/Show cards; cards on dashboard with remove (op `card.dismiss`); schedules with cancel (op `schedule.cancel`); connect URLs | Reads `data.cards`, `data.schedules` |
| Connections | Account card (`accountCard`): sign in with Google, Cloud sync toggle, status, Sign out, Delete my cloud data. Under "Advanced: run your own bridge": bridge enabled, URL, token, status (`setBridgeStatus` from `bridge.js`); how-to steps | Sign-in uses `chrome.identity.launchWebAuthFlow` to `/auth/extension` |
| Data | Export JSON (`exportAll`); import (`importAll`: saves settings, `replaceData` with a fresh `updatedAt`, emits `local-import`); "Reset this browser" (`resetAll`, which also clears the `chrome.storage.local` backup, plus `indexedDB.deleteDatabase('golden-hour')`, then reload) | A connected bridge keeps its own copy after Reset |
| Help | Rotating tip (`TIPS`), keyboard shortcuts (`HOTKEYS`), links to README and issues | |

## 3. Popovers and panels

All popovers are `.pop` elements from `extension/js/ui.js` helpers. Buttons call `toggleOpen(el)`, which decides by the `.open` class (`isPanelOpen`), not `hidden`, so a panel still fading out reopens on click. `setOpen(el, open)` unhides, forces a reflow, then adds `.open`; closing removes `.open` and sets `hidden` after the transition (or 450 ms). `dismissible(panel, onClose, ignore)` closes on outside pointerdown or Esc and returns a function that removes its listeners. Most modules register it once at init; `renderGoal` in `goal.js` removes the previous one before registering again.

| Popover | Module / function | Contents and actions |
| --- | --- | --- |
| Links | `extension/js/links.js` `initLinks` | Rows from `settings.links` with Google favicon and remove x; add form (name, URL, adds `https://` if missing). Opens in a new tab if `linksOpts.newTab`. Stays open if `linksOpts.stayOpen` |
| Sounds: Soundscapes tab | `extension/js/soundsui.js` `initSoundsUI`, `renderGrid` | 12 scene buttons from `SCENES` (`extension/js/sounds.js`), click plays or stops; custom stream URL form plays `custom`. Tab remembered in `gh.soundTab` |
| Sounds: Spotify tab | `extension/js/soundsui.js` `spotifyView`, `setupView`, `tile` | No Client ID: setup steps with Redirect URI and Copy. Not logged in: "Log in with Spotify", "Change Client ID". Logged in: profile and Premium/Free badge, Log out, search box (Enter), Jump back in (recent), Your playlists (Liked Songs first). Each tile: play (`playSpotifyItem`), focus-target button (sets `timer.focusSpotify`, `timer.focusSound = 'spotify'`). Embedded player iframe shows when not using remote playback |
| Notes | `extension/js/notes.js` `renderList` | New note, list sorted by updated, delete, textarea editor with 400 ms autosave (`updateNote`) |
| Weather | `extension/js/weather.js` `render`, `placeSearch` | Now (place, label, feels like, wind, humidity), 5 days, sunrise/sunset, units switch, change location input (Open-Meteo geocoding). Error state asks for location |
| Calendar | `extension/js/calendar.js` `render`, `listView`, `connectView` | Upcoming 12 events grouped by day with Join chips; or connect form with Google/Outlook hints |
| Focus Stats | `extension/js/stats.js` `render`, `chart` | 7 / 30 day toggle, total, bar chart with goal line, tasks done today, sessions, day streak, history (14 days), daily goal select (`focusGoal`) |
| Add widget | `extension/js/widgets.js` `chooser`, `form`, `clockForm` | World Clock (city search via Open-Meteo geocoding with timezone, or popular chips), Countdown (title, datetime-local), Metric (label, value, unit) |
| Tasks | `extension/js/tasks.js` `initTasks`, `renderList`, `row` | Header: Keep open pin (`gh.tasksOpen`), expand to board. Today / Inbox / Done chips with counts (`gh.taskView`). Rows: check, double-click edit, source label for AI tasks, delete, drag to reorder (`enableDrag`, `reorder`). New task input adds to current list (Done adds to Today) |
| Clock menu | `extension/js/clock.js` `clockMenu` | Clock / Percent / Analog; 12h/24h; show/hide seconds; show/hide AM/PM (12h only) |
| Goal menu | `extension/js/goal.js` `renderGoal` | Edit, Clear |
| Bookmark folder | `extension/js/bookmarks.js` `folder` | Links inside a bookmarks folder or Top sites |

## 4. Keyboard shortcuts

Global shortcuts are ignored while typing in an input, textarea or contenteditable, and when Cmd, Ctrl or Alt is held.

| Key | Action | Where |
| --- | --- | --- |
| F | Toggle focus mode | `initFocus` keydown in `extension/js/focus.js` |
| Space | Pause or resume timer (focus mode only) | `extension/js/focus.js` |
| Esc | Exit focus mode, unless a popover, Settings, the Today board or the overlay sheet is open (`.pop.open, .settings.open, .board.open, .ac-sheet.open`) | `extension/js/focus.js` |
| T | Toggle Today board | `initBoard` in `extension/js/board.js` |
| Esc | Close Today board | `extension/js/board.js` |
| K | Toggle Tasks popover | `shortcuts` in `extension/js/app.js` (`openTasks`) |
| N | Next photo | `extension/js/app.js` (`next` from `background.js`) |
| , | Toggle Settings | `extension/js/app.js` (`openSettings`) |
| / | Focus the top-left search box if `show.search`; otherwise switch below-center to search mode and focus `.big-search` | `extension/js/app.js` |
| Esc | Close Settings | `initSettings` in `extension/js/settings.js` |
| Esc | Close any open popover | `dismissible` in `extension/js/ui.js` |
| Esc | Close agent overlay sheet | `initCards` in `extension/js/cards.js` |
| Enter | Submit: name prompt, goal, task, weather place, city search, Spotify search, card reply, mantra add | each module |
| Enter / Esc | Commit / cancel inline edits (name, goal, task title, focus intent blur) | `clock.js` `editName`, `goal.js` `editGoal`, `tasks.js` `row`, `focus.js` `build` |

## 5. Module map

Bus events: "listens" means `on(...)`, "emits" means `emit(...)`. `mutate` in `store.js` always emits `data`, and `op` when an op is passed.

| File | Responsibility | Exports | Imports | Listens | Emits |
| --- | --- | --- | --- | --- | --- |
| `app.js` | Entry point; boot order, `applyVisibility`, global shortcuts | none | almost every module | `settings` | none |
| `store.js` | Settings, data, persistence (localStorage plus `chrome.storage.local` backup), bus, helpers | `DEFAULT_SETTINGS`, `settings`, `data`, `on`, `emit`, `restoreFromBackup`, `saveSettings`, `replaceData`, `mutate`, `today`, `uid`, `resetAll` | none | none | `settings`, `data`, `op` |
| `ui.js` | DOM helper `h`, SVG icons, toasts, popover helpers, optional permissions | `h`, `icon`, `iconEl`, `toast`, `dismissible`, `setOpen`, `isPanelOpen`, `toggleOpen`, `ensurePermission`, `escapeHtml` | none | none | none |
| `background.js` | Photo pool, rotation, crossfade, credits, favorites, pin, peek. `sized` swaps 3840 px URLs for 1920 px unless the screen needs more than 2200 px; `show` stops after 3 failed retries (`failures`) and shows one offline toast; `initBackground` waits at most 400 ms for IndexedDB photos | `allPhotos`, `inRegion`, `photoHistory`, `next`, `prev`, `mountPhotoInfo`, `showPhoto`, `initBackground`, `currentPhoto` | `photos.js`, `userphotos.js`, `store.js`, `ui.js` | `settings` | `photo` |
| `photos.js` | Generated list of 102 Wikimedia photos (63 California, 39 Pennsylvania), each tagged with `state` (do not edit; `tools/build_photos.py`) | `PHOTOS` | none | none | none |
| `userphotos.js` | User uploads in IndexedDB, downscaled to 3840 px JPEG | `loadUserPhotos`, `userPhotos`, `addUserPhotos`, `removeUserPhoto`, `renameUserPhoto` | none | none | none |
| `clock.js` | Clock styles, greeting, name edit, clock menu, onboarding | `initClock`, `askName` | `store.js`, `ui.js`, `mantras.js` | `settings` | none |
| `goal.js` | Daily main goal | `setGoal`, `toggleGoal`, `initGoal`, `currentGoal` | `store.js`, `ui.js` | `data` | `data`, `op` (via `mutate`) |
| `quote.js` | Quote of the day, focus mantra mode | `quoteHistory`, `setQuoteMode`, `initQuote` | `quotes.js`, `store.js`, `ui.js`, `mantras.js` | `settings` | none |
| `quotes.js` | Built-in quotes | `QUOTES` | none | none | none |
| `mantras.js` | Mantra pool, greeting mantra (once per load, none until a name is set), focus mantra (daily) | `BUILTIN`, `pool`, `history`, `greetingMantra`, `focusMantra`, `toggleFavorite` | `store.js` | none | none |
| `links.js` | Links popover, search box | `initLinks`, `initSearch` | `store.js`, `ui.js` | none | none |
| `focus.js` | Focus mode, timer state machine (`tick` every 250 ms via `setTimeout`, so it keeps running in background tabs), focus log, site blocker messages, tab stash, focus tools | `focusedToday`, `start`, `pause`, `reset`, `setPhase`, `enter`, `exit`, `isActive`, `initFocus`, `timerState` | `store.js`, `ui.js`, `quote.js`, `goal.js`, `stats.js`, `sounds.js`, `soundsui.js` | `settings`, `data`; window `storage` for `gh.timer` | `timer`, `data`, `op` |
| `stats.js` | Focus Stats popover | `initStats` | `store.js`, `ui.js` | `data` | `settings` (goal select) |
| `sounds.js` | Web Audio soundscapes and custom stream; pause suspends the AudioContext | `SCENES`, `play`, `stop`, `setVolume`, `playing`, `isPaused`, `togglePause`, `sceneLabel` | `store.js` | none | `sound` |
| `soundsui.js` | Sounds panel, now-playing pill, Spotify tab and playback (`spotify-now` only emitted when the now-playing value changes) | `playSpotifyItem`, `stopSpotify`, `playSpotifyQuery`, `initSoundsUI`, `spotifyPlaying` | `store.js`, `ui.js`, `sounds.js`, `spotify.js` | `sound`, `spotify` | `spotify-now` |
| `spotify.js` | PKCE sign-in, token refresh, Web API calls | `redirectUri`, `isLoggedIn`, `me`, `login`, `completeRedirect`, `logout`, `api`, `loadProfile`, `isPremium`, `playlists`, `recent`, `search`, `state`, `devices`, `playContext`, `pause`, `resume`, `nextTrack`, `prevTrack`, `volume`, `likedUri`, `embedUrl` | `store.js` | none | `spotify` |
| `weather.js` | Open-Meteo weather tile and popover, geolocation | `initWeather` | `store.js`, `ui.js` | none | `settings` (units, place) |
| `calendar.js` | Events from direct ICS fetch (bridge as fallback), next-event tile, popover | `refreshEvents`, `upcomingEvents`, `eventsAt`, `dayLabel`, `timeFmt`, `relative`, `connectView`, `initCalendar` | `store.js`, `ics.js`, `ui.js` | `calendar-sources` | `events`, `calendar-sources` |
| `ics.js` | iCal parser (time zones, RRULE, EXDATE, overrides, meeting links). Shared with the bridge | `parseICS` | none | none | none |
| `board.js` | Full-screen Today board | `toggleBoard`, `initBoard` | `store.js`, `ui.js`, `tasks.js`, `goal.js`, `calendar.js` | `data`, `events` | none |
| `tasks.js` | Tasks popover, task CRUD, drag reorder | `addTask`, `updateTask`, `deleteTask`, `openTasks`, `initTasks` | `store.js`, `ui.js` | `data` | `data`, `op` |
| `notes.js` | Notes popover and CRUD | `addNote`, `initNotes` | `store.js`, `ui.js` | `data` | `data`, `op` |
| `widgets.js` | World clocks, countdowns, metrics, Add popover | `initWidgets` | `store.js`, `ui.js` | `data` | `data`, `op` |
| `panel.js` | Glass panels: drag the header (`.gp-head`) to move, the corner grip (`.gp-resize`) to resize (CSS `zoom` on `.gp-card`, 0.75 to 1.6), double-click the header to reset. Re-applies the saved spot on settings changes and window resize, kept on screen | `glassPanel`, `resetPlacement` | `store.js`, `ui.js` | `settings` | `settings` |
| `agenda.js` | Calendar panel. Redraws only when its content changes | `initAgenda` | `store.js`, `ui.js`, `panel.js`, `calendar.js` | `events`, `settings` | none |
| `transit.js` | Bus times panel. Polls departures and vehicles every 15 s while the tab is visible (and at once on focus or back online); ticks every second from the last reply so a departed bus is replaced right away; keyed rows slide in and out. Stop search | `initTransit`, `cataStops` | `store.js`, `ui.js`, `panel.js`, `cata.js` | `settings` | `settings` (direction switch) |
| `cata.js` | CATA InfoPoint feed (`realtime.catabus.com/InfoPoint/rest`, public, CORS open): fetches plus pure helpers | `fetchDepartures`, `fetchVehicles`, `fetchRoutes`, `fetchStops`, `routeIndex`, `routeIdsIn`, `upcoming`, `countdown`, `clockTime`, `oppositeStop`, `splitStopName`, `msOf` | none | none | none |
| `top.js` | Top three tasks set by an agent | `buildTop` | `store.js`, `ui.js`, `settings.js` | `data` | `data`, `op` |
| `below.js` | Below-greeting switcher, search mode, events mode, Launchpad | `initBelow` | `store.js`, `ui.js`, `calendar.js`, `settings.js`, `top.js` | `settings`, `events` | `settings` |
| `appearance.js` | Theme, fonts, labels, low performance, contrast, photo tint | `FONTS`, `tintFromImage`, `apply`, `initAppearance` | `store.js`, `background.js` | `settings`, `photo` | none |
| `balance.js` | Downtime detection | `HOURS`, `isDowntime`, `initBalance` | `store.js` | `settings` | none |
| `bookmarks.js` | Chrome bookmarks bar (extension only) | `initBookmarks` | `store.js`, `ui.js` | `settings`; `chrome.bookmarks` change events | none |
| `cards.js` | Agent cards in stack, center, tile, overlay; HTML frames | `initCards` | `store.js`, `ui.js` | `data`, `settings` | `data`, `op` |
| `settings.js` | Settings panel and all sections, including the cloud account card | `setBridgeStatus`, `setCloudStatus`, `openSettings`, `initSettings` | `store.js`, `sounds.js`, `ui.js`, `background.js`, `userphotos.js`, `quote.js`, `quotes.js`, `mantras.js`, `appearance.js`, `focus.js` | none | `settings`, `calendar-sources`, `local-import`, `data`, `op` |
| `bridge.js` | Sync with the bridge, SSE commands, presence | `initBridge` | `store.js`, `settings.js`, `remote.js` | `op`, `calendar-sources`, `local-import`, `timer`, `sound`, `photo`, `spotify-now`, `settings` | `data` (via `replaceData`) |
| `cloud.js` | Sync with the hosted service over a WebSocket: sign-in session (followed across tabs), op queue (`gh.cloudQueue`, per account), replay, merge, replace or import after sign-in, backoff, commands, presence, calendar snapshot. Signed out, it opens no socket | `ORIGIN`, `cloudStatus`, `cloudSession`, `setCloudSession`, `signInCloud`, `connect`, `forgetQueue`, `initCloud` | `store.js`, `remote.js` | `op`, `local-import`, `events`, `settings` | `cloud-status`, `data` (via `replaceData`) |
| `remote.js` | What a remote (bridge or cloud) can do to the dashboard: run commands, report presence | `runCommand`, `presenceSnapshot` | `ui.js`, `focus.js`, `sounds.js`, `background.js`, `board.js`, `soundsui.js` | none | none |
| `core/canvas.mjs` | Agent cards, events, cron schedules. Shared by the bridge and the cloud | `putCard`, `removeCard`, `addEvent`, `takeEvents`, `parseCron`, `nextCron`, `addSchedule`, `cancelSchedule`, `runDue`, `nextWake` and more | none | none | none |
| `core/dashboard.mjs` | Dashboard state, client ops, `TOOLS` (names, titles, annotations) and `callTool`. No `node:` or `cloudflare:` imports | `TOOLS`, `createState`, `publicState`, `applyClientOp`, `runSchedule`, `summary`, `callTool` | `core/canvas.mjs`, `core/ids.mjs`, `core/time.mjs` | none | none |
| `core/mcp.mjs` | MCP JSON-RPC handling, `SERVER_INSTRUCTIONS`, the guide resource | `handleRpc`, `handleRpcBody`, `SERVER_INSTRUCTIONS` | `core/dashboard.mjs` | none | none |
| `cloud/src/index.mjs` | Worker entry: the OAuth provider serves discovery, `/token` and `/register`, guards `/mcp`, and passes the rest to `auth.mjs` | Worker default export, `UserDash` | `auth.mjs`, `user-dash.mjs` | none | none |
| `cloud/src/auth.mjs` | Google sign-in (`/authorize`, `/callback`), extension sign-in (`/auth/extension`), `/auth/session`, `/auth/signout`, `DELETE /account`, `/sync` hand-off with the session's hash, `/mcp` handler, a per-IP limit on the sign-in routes | `handleDefault`, `handleMcp` | `auth-utils.mjs`, `consent.html.mjs` | none | none |
| `cloud/src/user-dash.mjs` | The `UserDash` Durable Object: dashboard storage, MCP calls, hibernating WebSockets, schedules on an alarm, rate limits | `UserDash` | `core/`, `storage.mjs`, `sync.mjs`, `merge.mjs`, `limits.mjs` | none | none |
| `cloud/src/sync.mjs`, `storage.mjs`, `merge.mjs`, `limits.mjs` | Sync protocol messages, the 5 MB capped store, first sign-in merge, sliding rate limits | see each file | `core/` | none | none |

Boot order in `start()` (`extension/js/app.js`): `restoreFromBackup` (reloads the page if it restored), `completeRedirect` (Spotify, bridge page), `initBackground` (awaited), `initAppearance`, `initBalance`, `initBookmarks`, `initSettings`, `mountPhotoInfo`, `initClock`, `initGoal`, `initQuote`, `initLinks`, `initFocus`, `initSoundsUI`, `initNotes`, `initSearch`, `initTasks`, `initWeather`, `initCalendar`, `initWidgets`, `initTransit`, `initAgenda`, `initBelow`, `initCards`, `initBoard`, `initBridge`, `initCloud`, `applyVisibility`, `shortcuts`, then `askName` if needed. `initCards` must run after `initBelow` because it inserts `.center-card` right after `.below-wrap`.

## 6. State and storage

### `settings` (local to the browser, never synced)

`DEFAULT_SETTINGS` in `extension/js/store.js`. Stored as `gh.settings`. Saved loaded values are deep merged over defaults (`merge`), arrays replace.

| Key | Shape and defaults |
| --- | --- |
| `name` | `''` |
| `clock24`, `showSeconds`, `showAmPm` | `false` |
| `clockStyle` | `'digital'` or `'percent'` or `'analog'` |
| `focusGoal` | `60` minutes per day |
| `below` | `{ mode: 'goal', launchpad: false, launchpadSource: 'top' }` (`'top'` most visited or `'links'`) |
| `show` | `links, focusButton, weather, focusStat, greeting, goal, quote, todo, calendar, sounds, notes, widgets` true; `search`, `transit`, `agenda` false |
| `photos` | `{ frequency: 'daily', region: 'both', off: [places switched off], favoritesOnly, favorites: [], hidden: [], pinned: null, motion: true }`. Older saves with `categories` (places on) are migrated to `off` at load in `store.js` |
| `timer` | `{ work: 25, short: 5, long: 15, longEvery: 4, autoBreaks: true, chime: true, focusSound: 'none', focusSpotify: null }` |
| `spotify` | `{ clientId: '' }` |
| `sound` | `{ volume: 0.5, last: 'rain', customUrl: '' }` |
| `focusMode` | `{ blockSites: false, blocked: [7 sites], blurBackground: false, mantras: true, stashes: [] }` |
| `weather` | `{ units: 'f', place: null }` |
| `calendar` | `{ sources: [{ name, url }] }` |
| `bridge` | `{ url: 'http://localhost:7788', token: '', enabled: false }` (sync is off until turned on in Settings > Connections) |
| `cloud` | `{ enabled: false, lastSub: '' }`: cloud sync on or off, and the Google account id last signed in: changes are queued for it while signed out, the same account replays them on its next sign-in, and a different account asks before its copy replaces this browser's. Cleared by "Delete my cloud data". The session token is not stored here (see `cloudSession` below). Turning on cloud sync turns the bridge off, and the reverse |
| `agents` | `{ allowHtml: true, hidden: [agent names] }` |
| `links` | 4 defaults (Gmail, Calendar, GitHub, ChatGPT) |
| `quotes` | `{ favorites: [], custom: [{ text, author }] }` |
| `mantras` | `{ enabled: true, frequency: 'rarely', useBuiltin: true, useMine: true, custom: [{ text }], favorites: [] }` |
| `appearance` | `{ theme: 'dark', font: 'classic', labels: 'always', lowPerformance: false, contrast: 'off' }` |
| `balance` | `{ enabled: false, hours: '9-5', customStart: 9, customEnd: 17, days: 'weekdays', customDays: [1..5] }` |
| `linksOpts` | `{ newTab, stayOpen, bookmarksBar, iconsOnly: false, topSitesFolder: true, bookmarksManager: false }` |
| `focusExtras` | `{ showTasks: true, topTaskInCenter: false, countUp: false, showLinks: true, showCalendar: true, showWidgets: false }` |
| `search` | `{ engine: 'google' }` (also `duckduckgo`, `bing`, `chatgpt`) |
| `agenda` | `{ x: null, y: null, scale: 1 }`: spot and size of the calendar panel, as for `transit` |
| `transit` | `{ stop: 511, x: null, y: null, scale: 1 }`: CATA stop id (511 Vairo Blvd at The Pointe Inbound, 512 Outbound); panel top-left as a fraction of the window (null = default spot); size. Placement is written by assigning to `settings.transit` then `saveSettings()`, since a patch can't clear a value back to null |

### `data` (synced with the bridge)

`DEFAULT_DATA` in `extension/js/store.js`. Stored as `gh.data`.

| Key | Shape | Written by |
| --- | --- | --- |
| `tasks` | `[{ id, title, done, list: 'today' or 'inbox', createdAt, doneAt, source }]` | `tasks.js`, bridge |
| `goal` | `{ text, date: 'YYYY-MM-DD', done }` | `goal.js`, bridge |
| `top` | `{ items: [{ id, title, why, done }], at, source }`. The bridge owns the list (and keeps the last 30 finished titles); dashboards only change `done` | `top.js`, bridge |
| `focusLog` | `{ 'YYYY-MM-DD': seconds }` | `focus.js` `logFocus` |
| `focusSessions` | `{ 'YYYY-MM-DD': count }` | `focus.js` `complete` |
| `widgets` | `{ clocks: [{ id, label, tz }], countdowns: [{ id, title, date }], metrics: [{ id, label, value, unit, updatedAt }] }` | `widgets.js`, bridge |
| `notes` | `[{ id, text, updatedAt, source }]` | `notes.js`, bridge |
| `cards` | agent cards (see section 10) | bridge; client removes on dismiss or `removeOnAction` |
| `schedules` | read-only mirror of bridge schedules | bridge; client removes on cancel |
| `updatedAt` | ms timestamp, stamped by `mutate` | `store.js`, bridge `commit` |

### All `localStorage` keys

| Key | Owner | Contents |
| --- | --- | --- |
| `gh.settings` | `store.js` | settings |
| `gh.data` | `store.js` | data |
| `gh.timer` | `focus.js` | timer state `{ active, phase, running, endsAt, remaining, segStart, count, intent }`. Shared across tabs via the `storage` event |
| `gh.photoState` | `background.js` | `{ key: period, id }` current photo for this period |
| `gh.photoHistory` | `background.js` | last 60 photo ids |
| `gh.quoteHistory` | `quote.js` | last 40 quotes |
| `gh.mantraHistory` | `mantras.js` | last 30 mantras |
| `gh.taskView` | `tasks.js` | `today`, `inbox` or `done` |
| `gh.tasksOpen` | `tasks.js` | `'1'` keeps Tasks open |
| `gh.soundTab` | `soundsui.js` | `scenes` or `spotify` |
| `gh.spotify` | `spotify.js` | `{ access, refresh, expiresAt }` tokens |
| `gh.weather` | `weather.js` | cached forecast (20 min TTL) |
| `gh.autoPlace` | `weather.js` | geolocated place (6 h) |
| `gh.events` | `calendar.js` | cached events (10 min TTL) |
| `gh.cata` | `transit.js` | CATA stops and routes (7 day TTL) |
| `gh.cloudQueue` | `cloud.js` | ops not yet acked by the cloud, each tagged with its account `sub`, kept across reloads and sign-outs (at most 5000) |
| `gh.cloudPendingMode` | `cloud.js` | `merge`, `replace` or `import`, set until the server answers it |
| `gh-cloud-session` | `cloud.js` | the sign-in session, used only when `chrome.storage` is missing (tests) |

`sessionStorage` `gh.spotifyVerifier` holds the PKCE verifier and state during the bridge-page redirect sign-in. `resetAll()` removes every `gh.*` key in localStorage and clears the `chrome.storage.local` backup; the Settings Reset button also deletes the IndexedDB database.

### `chrome.storage.local` backup (extension only)

The cloud sign-in session lives in `chrome.storage.local` under the key `cloudSession` (`gh-cloud-session` in localStorage without it). It is kept out of `settings` and out of exports, and `resetAll()` removes it.

`write` in `extension/js/store.js` mirrors every store write (`gh.settings`, `gh.data`) to `chrome.storage.local` (needs the `storage` permission). `restoreFromBackup()` runs first in `start()`: if localStorage has no `gh.settings` but the backup does, it copies both keys back and the page reloads. Other `gh.*` keys (timer, caches, history, Spotify tokens) are not backed up.

### IndexedDB

Database `golden-hour`, store `photos` (keyPath `id`), records `{ id: 'mine-...', title, blob }`. Owned by `extension/js/userphotos.js`. Photos join the pool with `category: 'mine'`.

### Synced vs local

- Synced through the bridge: everything in `data` (tasks, goal, focusLog, focusSessions, widgets, notes, cards, schedules).
- Synced through the cloud: `tasks`, `goal`, `top`, `focusLog`, `focusSessions`, `widgets` and `notes` (`SYNCED` in `cloud.js`). The cloud keeps cards and schedules itself. The calendar snapshot is sent for `get_calendar`, but ICS links are never sent.
- Pushed to the bridge but not part of `data`: `settings.calendar.sources` (PUT `/api/calendar/sources`) and presence (focus, timer, sound, photo).
- Local only: all other `settings`, timer state, photo state and history, quote and mantra history, caches, Spotify tokens, uploaded photos.

## 7. Event bus

| Event | Payload | Emitters | Listeners |
| --- | --- | --- | --- |
| `settings` | `settings` | `store.js` `saveSettings` (called from many modules) | `app.js` (`applyVisibility`), `background.js`, `appearance.js`, `balance.js`, `bookmarks.js`, `clock.js`, `quote.js`, `focus.js`, `below.js`, `cards.js`, `bridge.js` (reconnect when url/token/enabled change) |
| `data` | `data` | `store.js` `mutate`, `replaceData` (unless `silent`) | `goal.js`, `tasks.js`, `notes.js`, `widgets.js`, `stats.js`, `focus.js`, `board.js`, `cards.js` |
| `op` | op object | `store.js` `mutate` when an op is given | `bridge.js` |
| `timer` | timer state | `focus.js` `save` | `bridge.js` (presence) |
| `sound` | `{ playing }` or `{ error }` | `sounds.js` `play`, `stop`, `togglePause` | `soundsui.js`, `bridge.js` (presence) |
| `photo` | photo object | `background.js` `show` | `appearance.js` (photo tint), `bridge.js` (presence) |
| `spotify` | `{ loggedIn, profile? }` | `spotify.js` `logout`, `loadProfile` | `soundsui.js` |
| `spotify-now` | `{ name, track, playing }` or null | `soundsui.js` `renderAll` | `bridge.js` (presence) |
| `events` | calendar events array | `calendar.js` `refreshEvents` | `board.js`, `below.js`, `agenda.js` |
| `calendar-sources` | sources (optional) | `calendar.js` `connectView`, `settings.js` (Calendar section add/remove) | `calendar.js` (`refreshEvents(true)`), `bridge.js` (`pushCalendars`) |
| `local-import` | none | `settings.js` `importAll` | `bridge.js` (PUT `/api/state` with the imported data, or mark dirty if offline) |

Client op types sent on `op` (all handled by `applyClientOp` in `bridge/server.mjs`):

| Op | Sent from |
| --- | --- |
| `task.add`, `task.update`, `task.delete`, `task.order` | `tasks.js` |
| `goal.set`, `goal.done`, `goal.clear` | `goal.js` |
| `top.done` (`id`, `done`) | `top.js` |
| `focus.log`, `focus.session` | `focus.js` |
| `card.event` (`eventType`: action, check, reply), `card.dismiss` | `cards.js`, `settings.js` (Agents remove) |
| `schedule.cancel` | `settings.js` (Agents) |
| `note.add`, `note.update`, `note.delete` | `notes.js` |
| `widgets.set` (`kind`, `items`) | `widgets.js` |

## 8. Sync with the bridge

All client logic is in `extension/js/bridge.js`.

1. Connect. `initBridge` calls `probe()`: GET `/api/health` (2 s timeout). Success opens `EventSource` on `/api/stream` (token as `?token=` if set). Failure sets status and retries every 15 s. `settings.bridge.enabled = false` stops it.
2. On SSE `open`: status "Connected", `pushCalendars()` (PUT `/api/calendar/sources`), `presence()`.
3. Local change. A module calls `mutate(fn, op)` in `store.js`: applies `fn`, stamps `data.updatedAt`, writes `gh.data`, emits `data` then `op`.
4. `on('op')` in `bridge.js`: if connected, POST `/api/ops` with `{ op }`. If not connected, or the POST fails, set `dirty = true`.
5. Server. `route` in `bridge/server.mjs` handles POST `/api/ops`: `applyClientOp(op)` for each op (accepts `op` or `ops`), then `commit()`: stamps `state.updatedAt`, writes `state.json`, broadcasts SSE `state` with `publicState()`.
6. Client receives `state`: `onServerState(server)`. If `dirty` or `data.updatedAt > server.updatedAt`, it PUTs its whole `data` to `/api/state`; the server keeps the body only if `body.updatedAt > state.updatedAt` (and copies only tasks, goal, focusLog, focusSessions, widgets, notes), then returns its state, which the client applies with `replaceData`. Otherwise the client simply calls `replaceData(server)`.
7. SSE `error`: close, status off, back to `probe()`.
8. Backup import. `importAll` in `settings.js` stamps the imported data with `updatedAt: Date.now()` and emits `local-import`; `bridge.js` PUTs it to `/api/state` (so it wins as newest) and applies the reply, or sets `dirty` if offline.

The bridge is off by default (`settings.bridge.enabled: false`); nothing is probed until it is turned on in Settings > Connections.

`dirty` lives in memory only. After a reload, the `updatedAt` comparison is what pushes offline edits.

### Commands over SSE

Agents trigger `command(cmd)` in `bridge/server.mjs`, which broadcasts SSE `command` to every open dashboard (returns a "no dashboard is open" message if none). `runCommand` in `extension/js/remote.js`:

| `cmd.type` | Fields | Handler |
| --- | --- | --- |
| `focus.start` | `minutes`, `intent`, `sound` | `focus.enter`, then `sound.play` if `sound` |
| `focus.stop` | | `focus.exit` |
| `sound.play` | `scene` | `sounds.play` |
| `sound.stop` | | `sounds.stop` |
| `photo.next` | | `background.next` |
| `board` | `open` | `toggleBoard(open !== false)` |
| `spotify.play` | `query` | `sounds.stop`, then `playSpotifyQuery` in `soundsui.js` |
| `spotify.stop` | | `stopSpotify` |
| `notify` | `text` | `toast(text, { timeout: 7000, kind: 'ai' })` |

### Presence

`presence()` POSTs `/api/presence` with `{ focusMode, timer: { phase, running, minutesLeft }, sound, photo }`. Triggered on SSE open, on `timer`, `sound`, `photo`, `spotify-now` events and every 30 s. The server stores it in memory (`presence`) and `summary()` uses it for `get_dashboard` if it is under 90 s old.

### Calendar through the bridge

`refreshEvents` in `extension/js/calendar.js` first fetches each ICS directly (`direct`, with `parseICS`; the manifest allows Google, Outlook and iCloud hosts), then falls back to GET `/api/calendar/events?days=7` (`fromBridge`, only when the bridge is enabled). The bridge fetches ICS with the same parser (`calendarEvents`, 5 min cache) so `get_calendar` works for agents.

## 8b. Sync with the cloud

All client logic is in `extension/js/cloud.js`; the server side is `cloud/src/` (`sync.mjs` for the messages, `user-dash.mjs` for the Durable Object).

1. Sign in. Settings > Connections calls `chrome.identity.launchWebAuthFlow` on `https://golden.ishaannarang.xyz/auth/extension?ext=<id>`. The Worker sends the user through Google (scopes `openid email profile`) and hands back a session, which `setCloudSession` saves under `cloudSession` in `chrome.storage.local`. Only extension ids listed in `EXTENSION_IDS` may sign in.
2. Connect. With `settings.cloud.enabled` and a session, `signInCloud` or `connect(mode)` opens a WebSocket to `/sync`. The first sign-in in a browser sends the local data as `merge`; another account than `lastSub` asks, then uses `replace` and drops the queue; the same account again, or sync turned back on, replays the queue. If the server has no saved dashboard for the account (new, or deleted from another browser), its states say `empty: true` and a replaying tab switches to `merge` instead of taking the empty copy. `import` follows a restored backup. A queue past 5000 ops falls back to `merge`.
3. Local change. A module calls `mutate(fn, op)`; `on('op')` in `cloud.js` queues the op in `gh.cloudQueue`, tagged with the account (`sub`) it was made under, and sends it. Once `lastSub` is set, ops are queued with sync off and after sign-out too, but only sent when that account is connected again. A socket sends only its own account's ops. The server acks them and replies with the dashboard as `state`, which the client applies with `replaceData`. Ops are de-duplicated by id (the server remembers the last 500). Every tab follows `cloudSession`: when another tab signs out or in, it closes its socket and starts again with the saved session.
4. Assistants. Claude or ChatGPT call tools at `/mcp` after the OAuth consent page. The Durable Object changes the dashboard and pushes `state` and `command` messages to every open tab.
5. Errors arrive as `{ t: 'error', code, re }`; the client acts on `code` and `re`. Over the 5 MB cap, refused ops are dropped after three resends.
6. Sign out and delete. Sign out calls `POST /auth/signout`, which ends that session and closes its open tabs' sync (4001). "Delete my cloud data" calls `DELETE /account`, which signs out every extension session and closes every open tab's sync with 4002, disconnects the connectors, and then erases the user's data. Every tab that gets 4002 signs out and clears its queue and `lastSub`. This browser keeps its copy.

Limits per user: 5,000,000 bytes of data, 120 MCP calls a minute, 600 sync messages a minute.

Local testing: `cd cloud && npx wrangler dev` with `cloud/.dev.vars` as described in the README, then `npm run smoke`.

## 9. Bridge reference

### Startup and flags

`node bridge/server.mjs` starts HTTP on `HOST:PORT`. `--tunnel` also spawns `cloudflared` and prints the public MCP and OpenAPI URLs (`startTunnel`). `--stdio` runs MCP over stdin/stdout (`startStdio`); if another bridge owns the port, stdio forwards each JSON-RPC line to `http://127.0.0.1:PORT/mcp` with the token. Env: `PORT` or `GOLDEN_HOUR_PORT` (7788), `GOLDEN_HOUR_HOST` (127.0.0.1; Docker uses 0.0.0.0), `GOLDEN_HOUR_HOME` (`~/.golden-hour`; Docker uses `/data`), `TZ` (the bridge's "today" and cron time zone; the `Dockerfile` sets `TZ=UTC` with a comment to change it). `Dockerfile` at repo root builds the hosted bridge. `npm run bridge` is a shortcut for `node bridge/server.mjs`.

### Auth rules (`authorized`)

1. If an `Origin` header is present it must match `ALLOWED_ORIGIN`: `chrome-extension://<32 letters a-p>` or `http(s)://localhost` / `127.0.0.1` with any port. Otherwise 401.
2. If the server listens on 127.0.0.1/localhost and the request comes from loopback without proxy headers (`x-forwarded-for`, `cf-connecting-ip`, `cf-ray`), it is allowed with no token. `public: true` in `config.json` (set by `--public`) turns this off.
3. Otherwise the token is required: path token (`/mcp/<token>`), `Authorization: Bearer`, or `?token=`. Compared with `timingSafeEqual`.
4. `agentKey` (Bearer only, never from a page with an `Origin`) is checked first on `/api/`: POST `get_dashboard` and `set_top_tasks` work, anything else is 403. It does not work on `/mcp`. `--dot <https url>` prints a prompt with it.

CORS headers are set for allowed origins. OPTIONS returns 204 with no auth.

### HTTP routes

| Method and path | Auth | Purpose |
| --- | --- | --- |
| `OPTIONS *` | none | CORS preflight |
| `POST /mcp`, `POST /mcp/<token>` | authorized | MCP Streamable HTTP (JSON responses, no streaming). Session id in `Mcp-Session-Id` |
| `GET /mcp` | authorized | 405 |
| `DELETE /mcp` | authorized | End MCP session |
| `GET /openapi.json` | none | OpenAPI 3.1 for Custom GPT actions |
| any non-`/api/` path | none | Static files from `extension/`; `/` and `/spotify` serve `index.html` |
| `GET /api/health` | authorized | `{ ok, version, dashboards }` |
| `GET /status` | none | Status page (`bridge/status.html`), no data until given the token |
| `GET /api/status` | authorized | `{ startedAt, public, publicUrl, dashboards, agentAt, top }` |
| `GET /api/tools` | authorized | Tool list with input schemas |
| `GET /api/guide` | authorized | `bridge/AGENT_GUIDE.md` |
| `POST /api/tools/<name>` | authorized, or `agentKey` for `get_dashboard` and `set_top_tasks` | Call a tool; agent name from `X-Agent` header or `body.agent` |
| `GET /api/state` | authorized | `publicState()` |
| `PUT /api/state` | authorized | Client push after offline; newest `updatedAt` wins |
| `POST /api/ops` | authorized | Apply client ops, commit, broadcast |
| `POST /api/presence` | authorized | Store dashboard presence |
| `GET /api/summary` | authorized | Same as `get_dashboard` |
| `GET /api/tasks?list=` | authorized | Tasks (default `all`) |
| `POST /api/tasks` | authorized | Add task (`source` from body or `ai`) |
| `PATCH /api/tasks/:id` | authorized | Update task by id or title |
| `DELETE /api/tasks/:id` | authorized | Delete task by id or title |
| `PUT /api/goal` | authorized | Set text and/or done |
| `POST /api/commands` | authorized | Broadcast any command object to dashboards |
| `GET /api/calendar/sources` | authorized | Source names only |
| `PUT /api/calendar/sources` | authorized | Replace sources (http, https, webcal only), clears cache |
| `GET /api/calendar/events?days=&refresh` | authorized | Parsed events |
| `GET /api/stream` | authorized | SSE: initial `state`, then `state` and `command`; `: ping` every 25 s |

### MCP methods

`handleRpc`: `initialize` (records `clientInfo.name` for agent labels), `ping`, `tools/list`, `tools/call`, `resources/list`, `resources/read` (`golden-hour://guide`, `golden-hour://design-kit.css`), `prompts/list` (empty). Notifications get no reply. Batches are supported (`handleRpcBody`).

### MCP tools (`TOOLS`, handled by `callTool`)

| Tool | Purpose |
| --- | --- |
| `get_guide` | Return the agent guide |
| `put_card` | Create or update a card (`canvas.putCard`) |
| `remove_card` | Remove a card by id |
| `list_cards` | List cards, `mine` filters to the caller |
| `get_events` | User events on cards since last call (`peek`, `all`) |
| `schedule` | Add a schedule (`at` or `cron`, `do` card/message/task) |
| `list_schedules` | List schedules |
| `cancel_schedule` | Cancel by id |
| `get_dashboard` | `summary()`: goal, today tasks, inbox count, focus, events, cards, presence |
| `list_tasks` | today, inbox, done or all |
| `add_tasks` | Add tasks with caller's source label |
| `update_task` | Rename, move list, done/undone (id or title) |
| `complete_task` | Mark done |
| `delete_task` | Delete |
| `clear_completed` | Remove done tasks |
| `set_main_goal` | Set today's goal |
| `complete_main_goal` | Mark goal done or not |
| `set_top_tasks` | Replace the top three (`ops.setTop`); a title finished in the last day stays checked |
| `get_calendar` | Upcoming events from bridge-side sources |
| `start_focus` | Command `focus.start` |
| `stop_focus` | Command `focus.stop` |
| `play_sound` | Command `sound.play` |
| `stop_sound` | Command `sound.stop` |
| `play_spotify` | Command `spotify.play` |
| `stop_spotify` | Command `spotify.stop` |
| `set_metric` | Upsert metric by label in `state.widgets.metrics` |
| `add_countdown` | Add countdown |
| `add_note` | Add note |
| `list_notes` | Read notes |
| `next_photo` | Command `photo.next` |
| `show_message` | Command `notify` (160 chars max) |
| `show_today_board` | Command `board` |

Agent identity: `sourceFor(clientName)` maps to `chatgpt`, `claude`, `friday` or `ai` (task `source`, shown as a label in Tasks). `displayAgent` gives the card sender name.

### Scheduler loop

A 20 s `setInterval` at the bottom of `bridge/server.mjs`: `canvas.pruneExpired(state)` removes cards past `expiresAt`; `canvas.runDue(state, run)` runs schedules whose `nextRun` has passed. Actions: `card` puts the card; `task` adds a task; `message` sends a `notify` command if a dashboard is open, otherwise puts a `msg-<id>` text card for 12 h. Cron schedules get the next run from `nextCron` (server local time); one-shot schedules are removed. Errors are saved as `lastError`. Commits if anything changed.

### Storage files (`~/.golden-hour/`, or `GOLDEN_HOUR_HOME`)

| File | Contents |
| --- | --- |
| `config.json` | `{ token, agentKey, public?, publicUrl? }`, created on first run, mode 0600 |
| `state.json` | `tasks, goal, top, focusLog, focusSessions, widgets, notes, updatedAt, calendarSources, cards, events, schedules`. Written atomically via `state.json.tmp` |

`publicState()` (what dashboards receive) excludes `events` and `calendarSources`.

## 10. Agent cards pipeline

1. Agent calls `put_card` (MCP or `POST /api/tools/put_card`). `callTool` runs `canvas.putCard(state, card, agent)` in `core/canvas.mjs`:
   - `clean` validates `place` (stack, center, tile, overlay), `kind` (text, list, stat, progress, chart, html), `accent`, html length (120,000), items (50), actions (4), chart type, dates; turns `ttlMinutes` into `expiresAt`; normalizes items and actions; sets `agent`.
   - Same `id` merges into the existing card. New cards get defaults `place: 'stack'`, `kind: 'text'`, `dismissible: true`, `priority: 'normal'`, plus `createdAt`/`updatedAt`. Max 40 cards.
2. `commit()` writes and broadcasts SSE `state`; `bridge.js` calls `replaceData`, which emits `data`.
3. `render` in `extension/js/cards.js` filters with `visible` (showAt, expiresAt, hidden agents, `allowHtml`) and routes by `place`: stack (`.card-stack`), tile (`.agent-tiles`), center (`.center-card`, the sibling after `.below-wrap`; hidden when empty, and it toggles `.has-center` on `.below-wrap`), overlay (pill plus `.ac-sheet`). `keyed` reuses DOM when the card JSON is unchanged so HTML frames keep their state. Also re-renders every 30 s for time windows.
4. Kinds render in `content`: `md` for text (bold, italic, links, bullets), list with checks, stat, progress (`gh-bar`), `chartSvg` (bar or line, 3 series), `htmlFrame` for html.

### HTML cards and `card.html`

- In the extension (`chrome-extension:`), the iframe loads `card.html`, which the manifest registers as a sandbox page with its own CSP: inline scripts only (`script-src 'self' 'unsafe-inline'`, no remote scripts, per the Web Store rule on remotely hosted code), styles inline or from https, fonts and images from https/data, `fetch` to https, no `frame-src`.
- On the bridge page (`http://localhost:7788`), sandboxed frames cannot load local documents, so `cards.js` fetches `card.html` once and sets it as `srcdoc`.
- The iframe has `sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"` (no same-origin), so it cannot read dashboard storage.
- `kit.css` is fetched by `cards.js` and sent with each render, since the frame cannot fetch it.

postMessage protocol (frame code is inline in `extension/card.html`; parent handler is the `message` listener in `initCards`):

| Message | Direction | Meaning |
| --- | --- | --- |
| `gh-ready` | frame to parent | Frame loaded. Parent finds the card by `e.source` and replies |
| `gh-render` | parent to frame | `{ cardId, html, css }`. Frame injects CSS, sets body HTML, re-creates scripts, wires `[data-action]` clicks, starts a ResizeObserver |
| `gh-size` | frame to parent | `{ height }`. Parent sets iframe height unless `card.height` is set (cap 420 px, 2000 px for overlay) |
| `gh-action` | frame to parent | `{ action, value }` from `gh.action(id, value)` or `data-action`. Parent calls `send(card, { eventType: 'action', ... })` |

### Events back to the agent

- Client: `send` / `dismiss` in `cards.js` call `mutate` with op `card.event` or `card.dismiss` (and apply `removeOnAction` and checks locally).
- Server: `applyClientOp` calls `canvas.addEvent` (records `{ id, at, agent, cardTitle, delivered: false, cardId, type, action, itemId, value }`, keeps the last 300, applies `removeOnAction` and checks) and `canvas.removeCard` for dismiss.
- Agent: `get_events` calls `canvas.takeEvents`, filtered to the caller unless `all`, and marks them delivered unless `peek`.

## 11. Extension specifics

### Manifest (`extension/manifest.json`)

- Name "Golden Hour: Calm New Tab", version 1.0.0, `minimum_chrome_version` 116, icons 16/32/48/128 in `extension/icons/` (rendered by `tools/build_icons.swift`).
- `chrome_url_overrides.newtab` = `index.html`. Background service worker `sw.js`. Sandbox page `card.html`. Extension pages CSP `script-src 'self'` (so no inline scripts in `index.html`). Sandbox CSP: see section 10.

Required permissions:

| Permission | Used by |
| --- | --- |
| `geolocation` | `locate` in `extension/js/weather.js` (`navigator.geolocation`) |
| `alarms` | `extension/sw.js` unblock alarm at timer end |
| `notifications` | No `chrome.notifications` calls. `notify` in `focus.js` uses the web `Notification` API (shown only when the tab is hidden) |
| `identity` | `extension/js/spotify.js` (`chrome.identity.getRedirectURL`, `launchWebAuthFlow`) |
| `storage` | `chrome.storage.local` backup in `extension/js/store.js` |
| `declarativeNetRequest` | Focus site blocker: `extension/sw.js` dynamic block rules. Required, because Chrome does not allow it as an optional permission |

Optional permissions, requested with `ensurePermission` (`extension/js/ui.js`, uses `chrome.permissions.contains` / `request`, must run in a click handler) when a feature is first turned on:

| Permission | Requested by | Used by |
| --- | --- | --- |
| `bookmarks` | Settings toggle `linksOpts.bookmarksBar` (`NEEDS` in `settings.js`) | `extension/js/bookmarks.js` (`getTree`, `onChanged`, `onCreated`, `onRemoved`) |
| `topSites` | Settings toggles `below.launchpad`, `linksOpts.topSitesFolder` | `buildLaunchpad` in `below.js`; Top sites folder in `bookmarks.js` |
| `tabs` | Stash button (`stashTabs` in `focus.js`) | `chrome.tabs.getCurrent`, `query`, `remove`. Restore in `settings.js` uses `chrome.tabs.create`, which needs no permission |

Code that uses these checks for the API object (`chrome.topSites`, `chrome.bookmarks`) and falls back quietly when the permission is missing.

Host permissions: the bridge on localhost and 127.0.0.1:7788, Open-Meteo forecast and geocoding, `calendar.google.com`, `outlook.office365.com`, `outlook.live.com`, `*.icloud.com` (direct ICS fetch), Spotify API and accounts. Images (Wikimedia, Google favicons, Spotify covers) and Google Fonts load as normal page resources. Permission justifications for the store are in `store/LISTING.md`; `cloud/public/privacy.html` is the privacy policy.

### Service worker (`extension/sw.js`)

Messages from `block` in `focus.js`:

- `{ type: 'block', sites, until }`: clears rules with id >= 1000, adds one `block` rule per domain for `main_frame`, sets alarm `unblock` at `until` (timer `endsAt`).
- `{ type: 'unblock' }`: clears the alarm and the rules.
- `chrome.alarms.onAlarm` `unblock` clears the rules.

`block(true)` is sent on `start` in the focus phase; `block(false)` on `exit` and on switching to a break. Nothing is sent unless `focusMode.blockSites` is on and the page runs as the extension.

### Running outside the extension

On the bridge page there is no `chrome.*`: no storage backup, bookmarks bar is skipped, Launchpad falls back to Links, stash and blocker show a toast, `ensurePermission` returns true, Spotify uses a full-page redirect to `http://127.0.0.1:7788/spotify` (`login`, `completeRedirect`), HTML cards use `srcdoc`.

## 12. Recipe: add a new widget or feature

1. **Decide where state lives.** User preference: add a key to `DEFAULT_SETTINGS` in `extension/js/store.js` and change it with `saveSettings`. Something agents should read or write: add a key to `DEFAULT_DATA` and change it only through `mutate(fn, op)`.
2. **Create the module.** `extension/js/<name>.js` with an `init<Name>(container)` that builds DOM with `h` and `iconEl` from `extension/js/ui.js`. Popovers: a `.pop` element inside an `.anchor` wrapper, opened with `toggleOpen` from the button, closed with `dismissible(pop, close, [button])` registered once (or call its returned remover before re-registering). Copy `extension/js/notes.js` as the template.
3. **Place it.** Pass the region from `start()` in `extension/js/app.js` (`topLeft`, `topRight`, `#dock`, `#bottom-left`) and call your init before `applyVisibility()`. Respect the boot order notes in section 5. Add styles in `extension/css/app.css` near similar widgets.
4. **Visibility toggle.** Put `data-widget="<key>"` on the wrapper, add `<key>: true` to `settings.show`, and add `toggle('show.<key>', 'Label')` to the General section in `SECTIONS` in `extension/js/settings.js`. If it should vanish in focus mode or downtime, add selectors to the `body.focus-mode` and `body.downtime` rules in `app.css` (and a `focusExtras` toggle if users should choose).
5. **Settings section (optional).** Add an entry to `SECTIONS` and `NAV` in `settings.js`, built from `card`, `toggle`, `select`, `seg`, `number`, `text`.
6. **React to changes.** `on('data', render)` for synced data, `on('settings', render)` for preferences. Emit a new bus event only if other modules need it, and add it to section 7.
7. **Sync (if in `data`).** Pick op names like `<thing>.add`, `<thing>.update`. Handle them in `applyClientOp` in `bridge/server.mjs`, add the key to the initial `state` object, to `publicState()`, and to the `PUT /api/state` merge if offline edits should survive.
8. **Agent control (optional).** Add a tool to `TOOLS` (name, description, `inputSchema`, `annotations`) and a `case` in `callTool` that changes `state` then calls `commit()`. For on-screen actions with no stored state, send `command({ type: '<thing>.do', ... })` and add the `case` to `runCommand` in `extension/js/remote.js`. Add REST routes in `route` only if non-MCP clients need a specific shape (`POST /api/tools/<name>` already covers every tool), and update `openapi()` (including the `/api/commands` enum) if Custom GPTs should see it.
9. **Shortcut (optional).** Add the key to `shortcuts` in `app.js` (or the module's own keydown listener, skipping inputs and modifiers) and to `HOTKEYS` in `settings.js`.
10. **Chrome APIs.** Prefer `optional_permissions` in `extension/manifest.json`. Request with `ensurePermission(name)` from a click, or add the setting path to `NEEDS` in `settings.js` if a toggle turns it on. Guard calls with `typeof chrome !== 'undefined' && chrome.runtime?.id` (or check the API object) so the bridge page still works. Add the justification to `store/LISTING.md` and update `cloud/public/privacy.html` if new data leaves the device.
11. **Tests.** Add a unit test in `tests/unit/` for bridge or parser logic, and a UI step in `tests/ui/ui.tests.js` that clicks the new control. Add a fixture to `tests/ui/stubs.js` if it calls a new external API.
12. **Docs.** Update `README.md` (screen table, shortcuts, tool list, project layout), `bridge/AGENT_GUIDE.md` (tool table, formats) if agents use it, `CONNECTING.md` if the connection surface changes, and this file.

## Testing and release

No dependencies to install. Needs Node 18+ and Google Chrome. Scripts in `package.json`:

| Command | What it runs |
| --- | --- |
| `npm test` | Unit tests, then the UI suite |
| `npm run test:unit` | `node --test 'tests/unit/*.test.mjs'` |
| `npm run test:ui` | `node tests/ui/run.mjs` |
| `npm run bridge` | `node bridge/server.mjs` |
| `npm run package` | `node scripts/package.mjs` (tests, then zips the committed `extension/`; publishing steps in `store/PUBLISHING.md`) |
| `npm run mac-setup` | `node scripts/mac-setup.mjs`: zip with the committed bridge, extension and `setup/Setup.command` for another Mac |

Unit tests (`node:test`):

- `tests/unit/canvas.test.mjs`: cron parsing and next run, card create/update/validate/remove, TTL pruning, events (actions, checks, `removeOnAction`, delivered once per agent), schedules.
- `tests/unit/ics.test.mjs`: time zones, weekly recurrence with EXDATE and moved instances, all-day, duration, cancelled, folded lines, escapes, meeting links, monthly rules with COUNT.
- `tests/unit/core-*.test.mjs`, `cloud-*.test.mjs`: the shared `core/` logic, the cloud's sign-in, storage and sync protocol. `cloud/scripts/smoke.mjs` (`npm run smoke` in `cloud/`) checks the running Worker end to end.
- `tests/unit/bridge.test.mjs`: spawns `bridge/server.mjs` on a random port with a temp `GOLDEN_HOUR_HOME`; covers health, guide, tool list, tasks and goal over `/api/tools`, cards and client events, schedules, MCP initialize/list/call/resources, and security (foreign origins, proxied requests, path traversal).

UI suite (`tests/ui/`):

- `serve.mjs` serves the repo on 127.0.0.1 and, for `/extension/index.html?test`, injects `stubs.js` before the app. Run it alone (`node tests/ui/serve.mjs`, port 7793 by default) and open the printed URL to watch the tests.
- `stubs.js` fakes Open-Meteo forecast and geocoding responses, geolocation and `Notification` (denied), and records uncaught errors in `window.__ghErrors` so the suite fails on them.
- `runner.html` loads `TESTS` from `ui.tests.js`, which clicks and keys through every control: onboarding, clock menu, greeting, goal, below-center switcher, Links, Tasks and the Today board, focus mode, Sounds, Notes, widgets, Focus Stats, weather, calendar, bus times and calendar panels, photo controls and peek, quotes, every settings section, shortcuts, agent cards and Balance.
- `run.mjs` launches headless Chrome (`CHROME` env var overrides the path) with `--dump-dom`, reads base64 results from the page, prints pass/fail and exits 1 on any failure.

Release:

1. `npm run package` checks that every manifest icon exists and the description is 132 characters or less, runs `npm test` (skip with `--skip-tests`), then zips `extension/` to `dist/golden-hour-<version>.zip`.
2. `store/LISTING.md` has the Web Store copy and permission justifications. Store images live in `store/` (`promo-440x280.png`, `screenshot-1-main.png` to `screenshot-5-settings.png`).
3. `node tools/screenshots.mjs` rebuilds the 1280x800 screenshots with headless Chrome via `tools/screenshots/shot.html` and the test server. `tools/build_icons.swift` renders the icons and promo tile (macOS, `swiftc`). `tools/build_photos.py` rebuilds `extension/js/photos.js`.
4. The privacy policy is served at https://golden.ishaannarang.xyz/privacy from `cloud/public/privacy.html`; use that URL for the listing.

## Known issues

- **Hosted bridge time zone.** The bridge uses its own clock and time zone for "today" (`today()` in `bridge/server.mjs`, used by `setGoal`, `goalDone`, `summary`) and for cron (`nextCron` in `core/canvas.mjs`). If the bridge's zone differs from the browser's, an agent-set goal can carry a date the dashboard does not treat as today, and cron fires at the wrong local hour. Mitigation: set `TZ` (the `Dockerfile` defaults to `TZ=UTC`).
- **Clock skew.** Sync is "newest `updatedAt` wins" (`onServerState` in `bridge.js`, `PUT /api/state` in `server.mjs`), comparing the browser's clock with the bridge's. With a hosted bridge and a skewed clock, a dashboard can keep pushing its whole copy, or have its offline edits rejected.
- **Offline push is wholesale.** `PUT /api/state` replaces tasks, goal, focus logs, widgets and notes with the client copy when it is newer, so agent changes made while the dashboard was offline are dropped. Cards and schedules are not part of the push.
- **Bookmarks listeners.** `initBookmarks` attaches `chrome.bookmarks` change listeners only if the permission was already granted at page load, so after first enabling the bar, edits to bookmarks show up only after a reload.
- **Bookmarks folder listeners.** `render` in `bookmarks.js` rebuilds every folder on each `settings` event and `folder` calls `dismissible` without removing the old listeners, so document listeners pile up over a long session.
- **HTML cards differ by host.** In the extension the sandbox CSP blocks remote scripts; on the bridge page the `srcdoc` frame is not under that CSP, so a card that loads a CDN script works there but not in the extension. `bridge/AGENT_GUIDE.md` tells agents to inline scripts.
