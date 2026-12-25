# Golden Hour code map

An internal map of where everything lives and how it connects. It describes the code as it is in this branch. File references are relative to the repo root. Function names are given so you can jump straight to them.

## 1. Overview

Golden Hour is a Chrome new-tab page (`extension/index.html`) built from plain ES modules with no build step. `extension/js/app.js` boots every module in order. Modules share state through `extension/js/store.js`: `settings` (local only) and `data` (synced), both saved in `localStorage` under the `gh.` prefix (mirrored to `chrome.storage.local` as a backup in the extension), plus a tiny event bus (`on` / `emit`). When someone signs in, `extension/js/cloud.js` keeps the synced `data` the same as their account's on the hosted server (`server/`), which is where agents and other browsers reach it. The older way still works for people who use it: a zero-dependency Node bridge (`bridge/server.mjs`) keeps the synced `data` in `~/.golden-hour/state.json`, pushes changes to every open dashboard over Server-Sent Events, and exposes the same operations to AI agents over MCP (stdio or HTTP) and plain REST. The logic itself is in `core/` (see "Core" in section 9), which knows nothing about HTTP, files or accounts, so another server can run it for many people. The bridge keeps only HTTP, storage, live updates, stdio, tokens, calendar fetching and Tailscale: `bridge/tailscale.mjs` finds the Tailscale address and turns on Funnel for the dashboard's one-click public address. The bridge also serves the `extension/` folder at `http://localhost:7788`, so the same dashboard runs in a normal browser tab. New people get a scenic first-run setup (`extension/js/onboarding.js`) that ends by handing the screen to their agent; an agent can then take the whole screen for a while with a view (`extension/js/views.js`). The maker's credit is a signature that rises in above the photo location while you peek (`.signature` in `renderInfo`, background.js), plus a line at the bottom of Settings > Help. Chrome puts its own footer under a new tab page from an extension, and no API hides or detects it, so `extension/js/footertip.js` shows a one-time note in the extension on how to hide it (`settings.tips.footer`: Got it, or three showings, ends it). The extension's service worker (`extension/sw.js`) runs the focus site blocker and tells the offscreen sound player when a tab closes. Soundscapes play in an offscreen document (`extension/offscreen.html`) in the extension, so they carry on through a reload of the new tab (see "Sounds across a reload" in section 11). Agent HTML cards run in a sandboxed frame (`extension/card.html`).

```mermaid
flowchart LR
  subgraph Browser["New tab page (extension/index.html)"]
    APP["app.js boot"] --> MODS["UI modules<br/>clock, goal, tasks, focus, sounds,<br/>weather, calendar, cards, views, settings ..."]
    APP -- "needsOnboarding" --> OB["onboarding.js<br/>first-run scenes"]
    OB --> STORE
    MODS <--> STORE["store.js<br/>settings, data, on/emit bus"]
    STORE <--> LS[("localStorage gh.*")]
    STORE -. "backup / restoreFromBackup" .-> CSL[("chrome.storage.local")]
    MODS --> IDB[("IndexedDB golden-hour/photos")]
    STORE -- "op events" --> SYNC["sync.js"]
    SYNC -- "replaceData" --> STORE
    SYNC --> CL["cloud.js<br/>signed in"]
    SYNC --> BR["bridge.js<br/>older way"]
    CL <-- "session" --> CSL
    MODS --> FRAME["card.html sandboxed iframe<br/>(interfaces agents wrote)"]
    FRAME -- "postMessage" --> MODS
  end
  SW["sw.js service worker<br/>declarativeNetRequest + alarms"]
  MODS -- "chrome.runtime.sendMessage block/unblock" --> SW
  OFF["offscreen.html<br/>soundhub.js + soundengine.js"]
  MODS -- "'sounds' port: what to play" --> OFF
  SW -- "sounds.tab-closed" --> OFF
  CL -- "GET /v1/sync, POST /v1/ops,<br/>/v1/import, /v1/account, /v1/agents" --> HOSTED["server/<br/>core/ + Postgres, one row a person"]
  HAGENTS["Agents: ChatGPT, Claude, a Dot, scripts"] -- "/mcp, POST /v1/tools/name" --> HOSTED
  BR -- "POST /api/ops, PUT /api/state,<br/>POST /api/presence (time zone), PUT /api/calendar/sources,<br/>GET /api/agent-prompt, PUT /api/public-url,<br/>GET+POST /api/public-setup" --> BRIDGE
  BRIDGE -- "SSE /api/stream: state, command, layout" --> BR
  subgraph Node["bridge/server.mjs"]
    CORE["core/<br/>state, ops, tools, MCP,<br/>views, routine, schedules"] <-- "state, ctx" --> BRIDGE
    BRIDGE["HTTP router, SSE, stdio,<br/>tokens, housekeeping timer"] <--> FILES[("~/.golden-hour/state.json, config.json")]
  end
  AGENTS["Agents: Claude, ChatGPT, others, scripts"] -- "MCP stdio / POST /mcp / REST /api/tools" --> BRIDGE
  CLOUD["Cloud agents (a Dot)"] -- "agent key, POST /api/tools/name<br/>check_in every 15 min" --> BRIDGE
  MODS --> WIKI["Wikimedia Commons photos"]
  MODS --> OM["Open-Meteo forecast + geocoding"]
  MODS --> SPOT["Spotify accounts + Web API + embed"]
  MODS --> ICS["Calendar ICS links (direct fetch)"]
  BRIDGE --> ICS
  MODS --> GOOG["Google favicons + Google Fonts"]
```

### What it is, and what it isn't

- The dashboard never thinks for itself. It calls no AI model, holds no model's API key and has no chat box; people talk to their agent where it lives.
- Everything works without an account, and setup needs nothing but a name.
- Agents never reach tokens, connections, calendar links or Spotify, and every view of theirs ends by itself with a way back.
- Movement follows reduced motion and low performance.
- The extension has no build step and no dependencies.

Not yet: other languages, Edge and Firefox, photos that match the time of day, tasks kept in step with other task apps.

## 2. Screens and regions

### Screens and states

| Screen / state | How you get there | Where it lives | Body class or element |
| --- | --- | --- | --- |
| Onboarding | First run (`settings.name` empty), a reload in the middle of it (`settings.onboarding.started` and not `done`), or Settings > General > Run setup again | `runOnboarding` in `extension/js/onboarding.js` (see "Onboarding" below) | `.ob` (`role="dialog"`), everything else on the page `inert` |
| Main dashboard | Default | `extension/index.html` regions, filled by modules | `#app` |
| View | An agent calls `show_view`; ends at `until`, with `clear_view`, when its cards are gone, or with "Back to my dashboard" | `extension/js/views.js` (see "Views" below) | `body.viewing`, `body.view-on`, `body.view-single` / `view-columns` / `view-normal`, `.view` in `.region.center`, `.view-bar` |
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
- View (`viewing`, `view-on`): every dashboard piece not in the view's `keep` gets `.view-piece.view-hide` (drifts up and blurs out; in the middle of the screen it then gives its room to the view with `display: none`). The pieces are named as in `PIECES` in `views.js`: `clock`, `greeting`, `goal` (`.below-wrap`), `quote`, `weather`, `calendar` (`#next-event`), `links` (and the Launchpad), `search`, `sounds`, `notes`, `todo`, `widgets`, `focusButton`, `focusStat`, `transit`, `agenda`. `single` and `columns` views also hide the agent's other cards (`.card-stack`, `.agent-tiles`, `.center-card`, `.ac-pills`); `normal` keeps them. The photo, the settings gear and photo info always stay. `keep` never shows a piece the person switched off (it keeps `.off`).
- Onboarding: `.ob` covers the page (z-index 45) and every other child of `body` except `#bg`, `#scrim` and `#toasts` is `inert`, so nothing behind it can be reached and the dashboard's shortcuts stay quiet.

Visibility toggles: every element with `data-widget="<key>"` gets class `.off` (opacity 0, no pointer events) when `settings.show[key]` is false. This runs in `applyVisibility` in `extension/js/app.js`, on start and on every `settings` event.

### Onboarding (`extension/js/onboarding.js`)

A full-screen overlay over slowly drifting photos (`.ob-photo`, two layers that crossfade; each scene has its own photos in `PICKS`, a few in order of preference, and drift in `DRIFT`; `pickFor` takes the first that fits the chosen places and kinds of scene, or else one of the photos that do). A thin progress line with a dot per scene (seven; the finale has none), Back top left, Skip setup top right (both hidden on the first scene). Scenes rise in from a soft blur, children staggered (`.ob-p` plain pieces, `.ob-g` glass that frosts in); leaving drifts them up (`leave`, 620 ms), Back reverses the direction (`--dir`). Every choice saves the moment it is made, and the scene index is saved in `settings.onboarding.step`, so a reload resumes the scene (`runOnboarding({ from: 'start' })`). `skips(key)` says which scenes don't apply and `near` steps over them: your account where nobody can sign in (the bridge's page), your agent and your day without an account, and the message without an agent of the kind that needs one, so "Not now" on the account goes straight to the finale. Focus rings show only for someone moving with the keyboard: Tab adds `.keys` to `.ob`, a pointer press takes it off, so a choice the page focuses by itself shows none.

| Scene | What it does | Saves |
| --- | --- | --- |
| 1. Welcome (`welcome`) | "Good evening. What's your name?" word by word; Enter continues. The only required step | `settings.name`, `onboarding.started` |
| 2. Your screen (`screen`) | One choice for under the greeting (`SLOT`: Main goal, Top three, Search and links, Next events), then glass tiles (`TILES`) for each piece. Bus times opens the agency and stop picker (`busPicker`, see `transit/picker.js`) | `below.mode`, `show.*`, `transit.agency`, `transit.stop` |
| 3. Make it yours (`look`) | Theme (Dark, Light, Photo match), where photos are from (Whole world or any parts of it, with a thumbnail from `THUMBS`) and what they show (Everything or any kinds of scene); the background crossfades to the one just picked, font (each option shows the whole greeting in that face, wrapping for a long name; `loadFonts` loads every font at once) | `appearance.theme`, `appearance.font`, `photos.where`, `photos.what` |
| 4. Your account (`account`) | Why sign in (`REASONS`), Sign in (`signInButton`), "Not now". Signed in, it says who, and offers "Bring them over" when an older bridge still answers (`bringOver` in `bridge.js`). The fine print about usage counts (`FINE_PRINT`) stands here, before any count is sent | the session, in `chrome.storage.local` |
| 5. Your agent (`agent`) | `connectAgent` from `connect.js`: ChatGPT, Claude, another app, or one that runs commands. The steps with the address to copy, or a key made on the spot; it turns into "ChatGPT is connected" with the level to choose when the agent arrives. Continue waits for one; "Later" goes to the finale | `onboarding.agent` (`'app'` or `'key'`) |
| 6. Your day (`day`) | Suggestion chips (`CHIPS`) that add or remove a line, and a text box (2,000 characters). Saved on each tap and 700 ms after typing stops | `data.wishes` (op `wishes.set`) |
| 7. Hand it to your agent (`hand`) | The starting message (`startingMessage`), with a key masked on screen and the real text copied; where to paste it; a live line: "Waiting for your agent's first check-in" turns into "<owner> set up a routine of N items" with the list (`routineList` from `settings.js`, read-only) when `data.routine` gets items. Then the message box shrinks and the lines fold away (`.arrived`), so a five-item routine fits at 1280x720. Done goes to the finale | none |
| Finale | "Welcome, Sam." on a pane of glass, then the glass dissolves and the dashboard assembles piece by piece (`assemble`, class `.ob-rise`) | `onboarding.done` |

`needsOnboarding(settings)`: never once setup is done; otherwise no name yet, or started and not done. People who had a name before setup existed never see it, and an agent clearing the name cannot bring it back. Reduce motion and low performance (`body.fades`) turn every move into a plain fade and hold the photos still.

### Views (`extension/js/views.js`)

`state.view` from the bridge (see section 9) is mirrored in `data.view`. `activeView()` returns it unless `until` has passed. `sync` (on `data`, `settings`, every 30 s, and at the view's `until`) moves between four cases: `enter` (pieces drift out, then the cards rise in, staggered), `update` (the same view sent again: cards that leave fade and give their room back, new ones rise in, changed ones crossfade in place through `keyed` and `morph` in `cards.js`), `replace` (another view: old cards leave, new ones rise in, no dashboard in between) and `leave` (the reverse of enter). Kept pieces in the middle glide to their new place (`glide`). The view's cards leave their usual place while it lasts (`setAway` in `cards.js`). Missing and hidden cards are skipped; a `single` or `columns` view with none left shows the dashboard, and a view from an agent the person hid is ignored. A page opened during a view shows it at once (`view-instant`). Layouts: `single` one large card (wider for a board, table or chart), `columns` 2 to 4 side by side (a board gets twice the room, a table 1.5 times), `normal` the usual dashboard plus up to 4 cards. Rows share the height left and a long card scrolls inside itself. The person's own pieces in the middle keep their size and the view gives way on a short screen (in `normal`, the clock and greeting also get smaller below 760 px high). In `replace`, pieces the next view keeps wait until the old cards have left (`mark(want, true)` only hides), so nothing squeezes the leaving cards. Reduce motion and low performance give plain fades.

The pill (`.view-bar`, top center, always visible during a view) shows the view's title and agent and "Back to my dashboard", which calls `end`: it clears `data.view` and sends op `view.end` with `viewId` and `startedAt`, so an end that races a newer view leaves the newer one. Pressed while the server is away, the end waits with the other changes and is sent later (see section 8).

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
| Next event (`#next-event`, `data-widget="calendar"`) | Shows time to next event. Click opens Calendar popover | `extension/js/calendar.js` | `drawTile`, `drawPop` |
| Weather (`#weather`, `data-widget="weather"`) | Temperature and place. Click opens Weather popover | `extension/js/weather.js` | `render`, `load` |

### Center (`.region.center`)

| Control | What it does | Module | Handler |
| --- | --- | --- | --- |
| Clock (`#clock`) | Digital, percent of day, or analog (`settings.clockStyle`) | `extension/js/clock.js` | `render`, `analog` |
| Clock options button (`...` beside clock) | Opens the clock menu | `extension/js/clock.js` | `clockMenu` |
| Timer (`#timer`, focus mode only) | Ring timer, see Focus mode below | `extension/js/focus.js` | `build`, `render` |
| Launchpad (`.launchpad`, under clock) | 8 sites: most visited (`chrome.topSites`) when `below.launchpadSource` is `top`, otherwise your Links (also the fallback). Off by default | `extension/js/below.js` | `buildLaunchpad` |
| Greeting (`#greeting`, `data-widget="greeting"`) | "Good morning, Name." or a mantra (never before a name is set). Pencil or double-click edits name | `extension/js/clock.js` | `renderGreeting`, `editName`, `greetingMantra` in `mantras.js` |
| View (`.view`, last child of `.region.center`, hidden when no view shows) | An agent's view: its cards in `.view-slot`s, sized by layout | `extension/js/views.js` | `sync`, `update` |
| View pill (`.view-bar`, top center of `#app`) | Title, agent and "Back to my dashboard" (ends the view) | `extension/js/views.js` | `end` |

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
| Top three mode (`.top-mode`) | Frosted glass card (`.top-card`) with `data.top` from an agent: checkbox, title, why, and who updated it when. Checks send `top.done`. Empty: "Connect your agent" (opens Settings > Agents) | `extension/js/top.js` | `buildTop`, `render` |
| Search mode: big input | Enter searches with `settings.search.engine` | `extension/js/below.js` | `buildSearch` |
| Search mode: quick links | First 8 of `settings.links` (respects `linksOpts.newTab`) | `extension/js/below.js` | `buildSearch` |
| Events mode | The event that matters now (about to start, on now or next) with a countdown and Join, or "Connect a calendar" (opens Settings > Calendar) | `extension/js/below.js` | `buildEvents`, `nextUp` in `calview.js` |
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
| Updates (`aside.card-stack`, fixed right middle) | `place: "stack"` cards. Urgent ones on their own warm glass, the newest open, the rest one line each on a single sheet (click to open). A dot marks what has not been looked at; many get a count, "Earlier" and "Clear". On windows under 900 px they wait behind one button | `extension/js/updates.js` | `renderUpdates` |
| Earlier updates | What left the list lately (this browser only), from "Earlier" or Settings > Agents | `extension/js/updates.js` | `lookBack` |
| Free panels (`.panel`) | `place: "panel"` cards anywhere at any size. Drag the top, size by the corner, double-click the top to put back, arrow keys (Shift for size). With no clear room they fold into a pill at the bottom | `extension/js/panels.js`, `place.js` | `renderPanels`, `arrange` |
| Card header x | Dismiss card | `extension/js/cards.js` | `dismiss` |
| Card action buttons | Send `action` event, optional remove | `extension/js/cards.js` | `send` |
| List item checks | Send `check` event | `extension/js/cards.js` | `send` |
| Reply input | Enter sends `reply` event | `extension/js/cards.js` | `send` |
| Overlay pills (`.ac-pills`, bottom center above quote) | One pill per `place: "overlay"` card. Click opens sheet | `extension/js/cards.js` | `openSheet` |
| Overlay sheet | Full card. Close button, backdrop click or Esc | `extension/js/cards.js` | `setOpen(sheetEl, false)` |
| Toasts (`#toasts`, top center) | Short messages, including agent `notify` and "<agent> now keeps your routine" when a different agent takes over the routine | `extension/js/ui.js` (`setData` in `sync.js` for the routine toast) | `toast` |
| Bus times (`aside.transit`, left middle until moved, `data-widget="transit"`) | Frosted glass panel with the next departures at the chosen stop of the chosen agency (`settings.transit`), three by default; dragging the corner down or up adds or removes a row (1 to 10, `settings.transit.rows`, `rows` option of `glassPanel`), with a note when fewer are known: route badge in the route's color, destination, clock time, live status (pulsing dot, minutes late or early when a vehicle is tracked, otherwise Scheduled) and a countdown (m:ss under ten minutes). A direction switch appears when the stop has a twin across the street. Footer shows freshness (live, from the timetable, offline, or who sent it and when for an agent's times) and links to the agency's live map when there is one. States: choose an agency, find a stop, quiet shapes while loading (with progress for a big timetable), Chrome needs your OK, trouble with Try again, no more buses. Click the stop name to change stop or agency (`togglePicker`): the picker unfolds in place of the rows. Hidden below 900 px wide and during peek | `extension/js/transit.js`, `extension/js/transit/picker.js` | `poll`, `render`, `reconcile`, `renderHeader`, `renderFoot`, `message` |
| Calendar panel (`aside.agenda`, right middle until moved, `data-widget="agenda"`) | Frosted glass panel that shows more as it grows (`agendaView`, on `data-view` of the card). Under 200 px tall: the next event with a live countdown. Then: today as a list in parts (now with its progress, next, later) with the free gaps, and the days after if there is room. From 440 px tall: a day on a timeline with the line of the present, overlaps side by side and all-day events on top. From 500 px wide: three to seven days. The date opens a month with a dot per calendar on busy days; arrows move a day or a page of days, Today comes back. An event opens its details in place, or over the timeline. Join shows from 15 minutes before a meeting. A calendar that did not load is named, with its last good copy still shown. The connect form when no calendar is linked. Footer shows freshness; click refreshes. A week in its usual spot moves the middle of the page over (`body.cal-aside`). Shorter when agent cards are showing. Hidden below 900 px wide, during peek and downtime, and in focus mode when Calendar is off there | `extension/js/agenda.js` | `draw`, `agendaView`, `openOver` |
| Bookmarks bar (top) | Chrome bookmarks bar items, folders as popovers, optional Top sites folder and manager link | `extension/js/bookmarks.js` | `render`, `folder`, `link` |

### Today board (`#board`)

`extension/js/board.js` `render`: date, "Today" title, main goal, Today tasks (open then done) with checks (`updateTask`), "Add a task for today" input (`addTask`), today's events (`dayList` in `calview.js`), "X of Y done". Close button or Esc or T.

### Settings panel (`#settings`)

`extension/js/settings.js`. Left nav from `NAV`, body from `SECTIONS[section]()`. Building blocks: `toggle`, `select`, `seg`, `number`, `text`, `tabs`, `card`. They write through `set(path, value)` which calls `saveSettings()`. `toggle` checks the `NEEDS` map (setting path to optional Chrome permission) and calls `ensurePermission` when a switch is turned on; if the user declines, the switch flips back with a toast. Closes on Esc, close button, or pointerdown outside (except the gear).

| Section | Contents | Notes |
| --- | --- | --- |
| General | Show toggles for every `show.*` key; Center (clock style, name, 24h, seconds, AM/PM); Below the center (mode, Launchpad, "Launchpad shows" most visited or my links); Search engine; Setup: "Run setup again" | Turning on Launchpad asks for `topSites`. Run setup again closes Settings and calls `runOnboarding({ from: 'settings' })`, which starts at the first scene |
| Appearance | Theme (dark, light, system, photo match), font grid (`FONTS` in `appearance.js`), labels always/hover; Comfort: low performance, contrast boost | Applied by `apply` in `extension/js/appearance.js` |
| Focus Mode | "Start focusing" button; showTasks, topTaskInCenter, Pomodoro/Count up; show during focus (links, calendar, widgets); timer lengths, long break interval, auto breaks, chime; site blocker toggle and list (`blockedSites`), blur; focus mantras, sound when focus starts; Stashed tabs with Restore (`stashes`) | Restore uses `chrome.tabs.create` |
| Calendar | List of `calendar.sources` with a color (`calendarColors`) and remove, and a word on one that did not load; add form (`calendarForm`); Calendar panel toggle (`show.agenda`), Shows (`agendaSize`: a size for each view), Text size (`agenda.scale`), Reset position | Emits `calendar-sources`, `events` |
| Mantras | enabled, frequency (rarely 12%, often 40%, always); feeds (built-in, mine); My / Favorites / History (`mantrasCard`) | |
| Photos | Rotation frequency, favorites only, slow drift; Your photos (`choiceCard`): chips for Where (Whole world, the parts of the world, and California or Pennsylvania for someone who had picked one) and What (Everything, the kinds of scene, `mine`), each with how many photos it adds, and a line when nothing matches both; Gallery tabs All / History / Favorites / My photos, Add photo upload (`gallery`) | A choice re-renders the section and moves the background to a photo that fits, unless it is pinned; uploading adds `mine` to a chosen What |
| Quotes | My quotes (add/remove), Favorites, History (`quotesCard`, `customQuotes`) | |
| Links & Bookmarks | newTab, stayOpen; bookmarks bar, icons only, top sites folder, manager shortcut; list of links with remove | Bookmarks bar asks for `bookmarks`, top sites folder for `topSites` |
| Balance | enabled; hours preset or custom (`hourInput`); days weekdays/every/custom chips | |
| Weather | Units; location with "Use my location" reset | |
| Bus | Your stop: the agency and stop picker (`stopPicker`); `show.transit` toggle; Size (`transit.scale`); Reset position and rows (`resetPlacement` in `panel.js`) | See "Bus times: agencies and providers" in section 5 |
| Agents | Signed in: Your agents (`agentsCard` in `connect.js`: each with its level, when it was last used and Disconnect; the starting message; Connect an agent), first until a routine exists. Signed in or on a bridge: Your day (`dayCard`: wishes, Save or Cmd/Ctrl+Enter, op `wishes.set`; an update from elsewhere never overwrites a draft) and Your agent's routine (`routineCard`: who keeps it, last check-in, a quiet "hasn't checked in since" line when `routine.staleSince` is set, each item in plain words via `cronWords` with a pause switch (op `routine.pause`) and delete (op `routine.delete`)). Signed out: a calm line and Sign in. Then Permissions (allow HTML cards, per-agent Hide/Show cards), cards on the dashboard with remove (op `card.dismiss`), schedules with cancel (op `schedule.cancel`) | Reads `data.wishes`, `data.routine`, `data.cards`, `data.schedules`. The routine rows update in place as `data` changes (`live` cards, `routineList`) |
| Account | `accountSection` in `account.js`. Signed out: why, and Sign in. Signed in: who, whether everything is saved, Sign out; "Bring them over" when an older bridge answers; emails (morning summary, weekly recap); browsers signed in, each with Sign out; usage counts on or off; Download my data; Delete my account | The server's list is read when it opens and kept in memory (`loadAccount`) |
| Local bridge | `bridgeSection` in `bridge.js`: on or off, address, token, status, the prompt for each kind of agent. The nav shows it only to people who use a bridge (`inUse`) | |
| Data | Export JSON (`exportAll`); import (`importAll`: saves settings, `replaceData` with a fresh `updatedAt`, emits `local-import`); "Reset this browser" (`resetAll`, which also clears the `chrome.storage.local` backup, plus `indexedDB.deleteDatabase('golden-hour')`, then reload) | Reset signs out first, so the account keeps its copy; so does a bridge |
| Help | Rotating tip (`TIPS`), keyboard shortcuts (`HOTKEYS`), links to README and issues | |

## 3. Popovers and panels

All popovers are `.pop` elements from `extension/js/ui.js` helpers. Buttons call `toggleOpen(el)`, which decides by the `.open` class (`isPanelOpen`), not `hidden`, so a panel still fading out reopens on click. `setOpen(el, open)` unhides, forces a reflow, then adds `.open`; closing removes `.open` and sets `hidden` after the transition (or 450 ms). `dismissible(panel, onClose, ignore)` closes on outside pointerdown or Esc and returns a function that removes its listeners. Most modules register it once at init; `renderGoal` in `goal.js` removes the previous one before registering again.

| Popover | Module / function | Contents and actions |
| --- | --- | --- |
| Links | `extension/js/links.js` `initLinks` | Rows from `settings.links` with Google favicon and remove x; add form (name, URL, adds `https://` if missing). Opens in a new tab if `linksOpts.newTab`. Stays open if `linksOpts.stayOpen` |
| Sounds: Soundscapes tab | `extension/js/soundsui.js` `initSoundsUI`, `renderGrid` | 12 scene buttons from `SCENES` (`extension/js/soundengine.js`), click plays or stops; custom stream URL form plays `custom`. Tab remembered in `gh.soundTab` |
| Sounds: Spotify tab | `extension/js/soundsui.js` `spotifyView`, `setupView`, `tile` | No Client ID: setup steps with Redirect URI and Copy. Not logged in: "Log in with Spotify", "Change Client ID". Logged in: profile and Premium/Free badge, Log out, search box (Enter), Jump back in (recent), Your playlists (Liked Songs first). Each tile: play (`playSpotifyItem`), focus-target button (sets `timer.focusSpotify`, `timer.focusSound = 'spotify'`). Embedded player iframe shows when not using remote playback |
| Notes | `extension/js/notes.js` `renderList` | New note, list sorted by updated, delete, textarea editor with 400 ms autosave (`updateNote`) |
| Weather | `extension/js/weather.js` `render`, `placeSearch` | Now (place, label, feels like, wind, humidity), 5 days, sunrise/sunset, units switch, change location input (Open-Meteo geocoding). Error state asks for location |
| Calendar | `extension/js/calendar.js` `drawPop` | A month to pick a day from, and that day as a list; or connect form with Google/Outlook hints |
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
| Enter | Submit: goal, task, weather place, city search, Spotify search, card reply, mantra add | each module |
| Enter | Onboarding: the scene's next step (Continue, or the name on the first scene); not inside buttons, links or fields with their own Enter (`data-own-enter`); in the wishes box Cmd/Ctrl+Enter | `onKey` in `extension/js/onboarding.js` |
| any key | While onboarding shows, no dashboard shortcut runs (keys stop at `.ob`; a capturing `guard` stops the rest) | `mount` in `extension/js/onboarding.js` |
| Cmd/Ctrl+Enter | Save Your day in Settings > Agents | `dayCard` in `extension/js/settings.js` |
| Enter / Esc | Commit / cancel inline edits (name, goal, task title, focus intent blur) | `clock.js` `editName`, `goal.js` `editGoal`, `tasks.js` `row`, `focus.js` `build` |

## 5. Module map

Bus events: "listens" means `on(...)`, "emits" means `emit(...)`. `mutate` in `store.js` always emits `data`, and `op` when an op is passed.

| File | Responsibility | Exports | Imports | Listens | Emits |
| --- | --- | --- | --- | --- | --- |
| `app.js` | Entry point; boot order, `applyVisibility`, global shortcuts | none | almost every module | `settings` | none |
| `store.js` | Settings, data, persistence (localStorage plus `chrome.storage.local` backup), bus, helpers. `bridgeConfig` gives the bridge address (on the bridge page, its own origin) and whether sync is on | `DEFAULT_SETTINGS`, `settings`, `data`, `on`, `emit`, `restoreFromBackup`, `saveSettings`, `replaceData`, `mutate`, `bridgeConfig`, `today`, `uid`, `resetAll` | none | none | `settings`, `data`, `op` |
| `ui.js` | DOM helper `h`, SVG icons, toasts, popover helpers, optional permissions | `h`, `icon`, `iconEl`, `toast`, `dismissible`, `setOpen`, `isPanelOpen`, `toggleOpen`, `ensurePermission`, `escapeHtml` | none | none | none |
| `background.js` | Photo pool (`photosFor`), rotation (`photoFor`), crossfade, credits, favorites, pin, peek. `sized` swaps 3840 px URLs for 1920 px unless the screen needs more than 2200 px; `show` stops after 3 failed retries (`failures`) and shows one offline toast; `initBackground` waits at most 400 ms for IndexedDB photos | `allPhotos`, `photoHistory`, `next`, `prev`, `mountPhotoInfo`, `showPhoto`, `initBackground`, `currentPhoto` | `photos.js`, `photochoice.js`, `userphotos.js`, `store.js`, `ui.js` | `settings` | `photo` |
| `photos.js` | Generated list of 248 Wikimedia photos (26 from Africa, 31 from Asia, 28 from Europe, 115 from North America, 23 from Oceania, 25 from South America), in an order that keeps changing region. Each has a `region`, a `category` (kind of scene), a place, the photographer and the license; the ones from California and Pennsylvania also have an `area` (do not edit; `tools/build_photos.py`) | `PHOTOS` | none | none | none |
| `photochoice.js` | Which photos someone wants, shared by the dashboard, setup and `layout.js`, pure. `photosFor` lets go of favorites, then the kind of scene, then the place when nothing matches, so there is always a photo; `photoFor` picks a part of the world first, then a photo there, so each comes up as often; `migratePhotos` turns choices saved before into `where` and `what` | `WHERE`, `OLD_WHERE`, `WHAT`, `labelOf`, `fits`, `photosFor`, `photoFor`, `tapped`, `migratePhotos` | none | none | none |
| `userphotos.js` | User uploads in IndexedDB, downscaled to 3840 px JPEG | `loadUserPhotos`, `userPhotos`, `addUserPhotos`, `removeUserPhoto`, `renameUserPhoto` | none | none | none |
| `clock.js` | Clock styles, greeting, name edit, clock menu, part of the day | `partOfDay`, `initClock` | `store.js`, `ui.js`, `mantras.js` | `settings` | `settings` (name, clock menu) |
| `goal.js` | Daily main goal | `setGoal`, `toggleGoal`, `initGoal`, `currentGoal` | `store.js`, `ui.js` | `data` | `data`, `op` (via `mutate`) |
| `quote.js` | Quote of the day, focus mantra mode | `quoteHistory`, `setQuoteMode`, `initQuote` | `quotes.js`, `store.js`, `ui.js`, `mantras.js` | `settings` | none |
| `quotes.js` | Built-in quotes | `QUOTES` | none | none | none |
| `mantras.js` | Mantra pool, greeting mantra (once per load, none until a name is set), focus mantra (daily) | `BUILTIN`, `pool`, `history`, `greetingMantra`, `focusMantra`, `toggleFavorite` | `store.js` | none | none |
| `links.js` | Links popover, search box | `initLinks`, `initSearch` | `store.js`, `ui.js` | none | none |
| `focus.js` | Focus mode, timer state machine (`tick` every 250 ms via `setTimeout`, so it keeps running in background tabs), focus log, site blocker messages, tab stash, focus tools | `focusedToday`, `start`, `pause`, `reset`, `setPhase`, `enter`, `exit`, `isActive`, `initFocus`, `timerState` | `store.js`, `ui.js`, `quote.js`, `goal.js`, `stats.js`, `sounds.js`, `soundsui.js` | `settings`, `data`; window `storage` for `gh.timer` | `timer`, `data`, `op` |
| `stats.js` | Focus Stats popover | `initStats` | `store.js`, `ui.js` | `data` | `settings` (goal select) |
| `sounds.js` | What the dashboard calls for soundscapes. In the extension it sends what this tab wants playing to the offscreen document over a `sounds` port (making the document when needed) and mirrors what it hears back; on the bridge page it runs `soundengine.js` in the page. Keeps `gh.nowPlaying` in sessionStorage; `restoreSounds` (from `initSoundsUI`) shows what already plays or picks this tab's sound back up after a reload. On the bridge page a sound the browser holds back after a reload shows paused and starts on the first click or key | `SCENES`, `play`, `stop`, `setVolume`, `playing`, `isPaused`, `togglePause`, `sceneLabel`, `restoreSounds` | `store.js`, `soundengine.js` | none | `sound` |
| `soundengine.js` | The Web Audio synthesizer: scenes and the custom stream, one at a time; asking for the one already playing keeps it going; pause suspends the AudioContext. Runs in the offscreen document or the bridge page | `SCENES`, `sceneLabel`, `start`, `stop`, `setVolume`, `pause`, `resume`, `held`, `state`, `onError` | none | none | none |
| `soundhub.js` | The offscreen document's rules, free of `chrome.*`: one sound for every tab, owned by the tab that last asked; ends at once when that tab closes, or after `GRACE` (1.5 s) once it leaves Golden Hour (a reload beats the grace); closes the document after `IDLE` (5 s) with nothing playing | `createHub`, `GRACE`, `IDLE` | none | none | none |
| `offscreen.js` | Entry of `offscreen.html`: wires `soundhub.js` to `sounds` ports and the service worker's `sounds.tab-closed` | `hub` | `soundengine.js`, `soundhub.js` | none | none |
| `soundsui.js` | Sounds panel, now-playing pill, Spotify tab and playback (`spotify-now` only emitted when the now-playing value changes) | `playSpotifyItem`, `stopSpotify`, `playSpotifyQuery`, `initSoundsUI`, `spotifyPlaying` | `store.js`, `ui.js`, `sounds.js`, `spotify.js` | `sound`, `spotify` | `spotify-now` |
| `spotify.js` | PKCE sign-in, token refresh, Web API calls | `redirectUri`, `isLoggedIn`, `me`, `login`, `completeRedirect`, `logout`, `api`, `loadProfile`, `isPremium`, `playlists`, `recent`, `search`, `state`, `devices`, `playContext`, `pause`, `resume`, `nextTrack`, `prevTrack`, `volume`, `likedUri`, `embedUrl` | `store.js` | none | `spotify` |
| `weather.js` | Open-Meteo weather tile and popover, geolocation | `initWeather` | `store.js`, `ui.js` | none | `settings` (units, place) |
| `calendar.js` | Next-event tile and its popover | `initCalendar` | `store.js`, `ui.js`, `events.js`, `dayplan.js`, `calview.js`, `settings.js` | `events`, `settings` | none |
| `events.js` | The one source of calendar events: fetches each link (`fetchCalendar`, separate from parsing), falls back to the bridge, keeps the last good copy per calendar, loads more when a view looks further (`showRange`), gives calendars their names and colors | `events`, `calendarState`, `showRange`, `refreshEvents`, `colorOf`, `COLORS`, `initEvents` | `store.js`, `ics.js`, `dayplan.js` | `calendar-sources`, `bridge` | `events` |
| `dayplan.js` | Pure calendar arithmetic: a day's events, now/next/later, free gaps, overlap lanes, month and week days | `onDay`, `plan`, `freeGaps`, `headline`, `lanes`, `bars`, `monthDays` and more | none | none | none |
| `calview.js` | The pieces every calendar view is made of: rows, the next event, timeline, month, details, connect form. One clock (`live`, `onMinute`) for all moving parts: once a minute, once a second only during a countdown, never while the tab is hidden. `paint` redraws only what changed and keeps the focus | `dayList`, `nextUp`, `timeline`, `monthPicker`, `details`, `paint`, `live`, `onMinute` and more | `store.js`, `ui.js`, `ics.js`, `events.js`, `dayplan.js` | none | `calendar-sources` |
| `ics.js` | iCal parser: time zones (known names, the file's own rules, or the `timeZone` asked for), RRULE, RDATE, EXDATE, changed and cancelled instances, meeting links. Work per file is bounded whatever its rules say. Shared with the bridge | `parseICS`, `meetingService`, `safeUrl`, `localDay` | none | none | none |
| `board.js` | Full-screen Today board | `toggleBoard`, `initBoard` | `store.js`, `ui.js`, `tasks.js`, `goal.js`, `dayplan.js`, `calview.js` | `data`, `events` | none |
| `tasks.js` | Tasks popover, task CRUD, drag reorder | `addTask`, `updateTask`, `deleteTask`, `openTasks`, `initTasks` | `store.js`, `ui.js` | `data` | `data`, `op` |
| `notes.js` | Notes popover and CRUD | `addNote`, `initNotes` | `store.js`, `ui.js` | `data` | `data`, `op` |
| `widgets.js` | World clocks, countdowns, metrics, Add popover | `initWidgets` | `store.js`, `ui.js` | `data` | `data`, `op` |
| `panel.js` | Glass panels: drag the header (`.gp-head`) to move, the corner grip (`.gp-resize`) to resize (CSS `zoom` on `.gp-card`, 0.75 to 1.6), double-click the header to reset. With the `size` option the grip sets a width and height instead (`w`, `h`). Re-applies the saved spot on settings changes and window resize, kept on screen | `glassPanel`, `resetPlacement` | `store.js`, `ui.js` | `settings` | `settings` |
| `agenda.js` | Calendar panel. Redraws only when its content changes | `initAgenda`, `agendaView`, `AGENDA_SIZES` | `store.js`, `ui.js`, `panel.js`, `events.js`, `dayplan.js`, `calview.js`, `settings.js` | `events`, `settings` | none |
| `transit.js` | Bus times panel. Asks the provider again every 15 to 60 s (`provider.every`) while the tab is visible (and at once on focus or back online); ticks every second from the last reply so a departed bus is replaced right away; keyed rows slide in and out. Never knows which provider it has | `initTransit` | `store.js`, `ui.js`, `panel.js`, `transit/` (`times`, `picker`, `access`) | `settings`, `data` | `settings` (direction switch) |
| `transit/agencies.js` | The agency list as data (`PRESETS`), the person's own, checking a new one, the addresses Chrome must allow, the move from CATA-only settings. Pure, shared with the bridge and `layout.js` | `PRESETS`, `AGENT`, `agencyOf`, `matchAgencies`, `originsOf`, `cleanAgency`, `guessType`, `migrateTransit` | `transit/times.js` | none | none |
| `transit/provider.js` | Turns an agency into its provider; the interface is described at the top | `providerFor` | the four providers | none | none |
| `transit/times.js` | Shapes and pure helpers every provider shares: departures, countdowns, stop names and search, distance, errors in plain words (`TransitError`), one request (`get`) | `departure`, `nextUp`, `countdown`, `matchStops`, `nearest`, `oppositeStop`, `TransitError`, `get` | none | none | none |
| `transit/infopoint.js`, `transit/onebusaway.js` | Availtec InfoPoint (stops and routes kept a week by `transit/cache.js`) and OneBusAway (with a key) | `infopoint`, `onebusaway` | `transit/times.js` | none | none |
| `transit/gtfs.js` | Any GTFS timetable, with GTFS-Realtime trip updates when there are some. Hands the work to a module worker (`gtfsworker.js`, which runs `gtfsreader.js`); in Node it runs in place | `gtfs` | `transit/gtfsreader.js` | none | none |
| `transit/feed.js`, `transit/protobuf.js` | Reads a zip in parts, its lists row by row, one stop's timetable, and lays live updates over it; a tiny protobuf reader | `openZip`, `buildTimetable`, `board`, `readTripUpdates` | `transit/times.js` | none | none |
| `transit/agent.js` | `data.transit`: its shape, its check (`checkTransit`, pure, used by `core/` for `set_departures`), what dashboards get (`stillToCome`) and the provider that shows it | `checkTransit`, `agentProvider`, `NO_TRANSIT` | `transit/times.js` | none | none |
| `transit/findstops.js` | Stop search for the bridge and the hosted server (`ctx.stops`), over `PRESETS` only, with limits on time and size and an optional cache. The page doesn't use it | `createStopSearch` | `transit/` (`agencies`, `feed`, `infopoint`, `times`) | none | none |
| `transit/picker.js`, `transit/access.js` | Choosing an agency (list, your own, your agent) and a stop (by name or near you), used by the panel, Settings and onboarding; Chrome's permission for one agency's address | `stopPicker`, `allow`, `currentAgency`, `currentProvider`, `setTransit`; `canRead`, `askToRead`, `giveBack` | `store.js`, `ui.js`, `transit/` | `settings` | `settings` |
| `layout.js` | What agents may change (`LAYOUT` allowlist) and pure helpers, shared with the bridge | `LAYOUT`, `checkChanges`, `describe`, `applyChanges`, `currentLayout` | none | none | none |
| `top.js` | Top three tasks set by an agent | `buildTop` | `store.js`, `ui.js`, `settings.js` | `data` | `data`, `op` |
| `below.js` | Below-greeting switcher, search mode, events mode, Launchpad | `initBelow` | `store.js`, `ui.js`, `events.js`, `calview.js`, `settings.js`, `top.js` | `settings`, `events` | `settings` |
| `appearance.js` | Theme, fonts, labels, low performance, contrast, photo tint | `FONTS`, `tintFromImage`, `apply`, `initAppearance` | `store.js`, `background.js` | `settings`, `photo` | none |
| `balance.js` | Downtime detection | `HOURS`, `isDowntime`, `initBalance` | `store.js` | `settings` | none |
| `bookmarks.js` | Chrome bookmarks bar (extension only) | `initBookmarks` | `store.js`, `ui.js` | `settings`; `chrome.bookmarks` change events | none |
| `cards.js` | Agent cards by place: center, tile, overlay here, updates and panels in their own modules; tables and boards (agent text as text only); in-place crossfade of a changed card (`morph`); leaves out the cards a view is showing | `visible`, `cardEl`, `bodyOf`, `keyed`, `setChildren`, `setAway`, `openSheet`, `initCards` | `store.js`, `ui.js`, `patch.js`, `frames.js`, `updates.js`, `panels.js` | `data`, `settings` | `data`, `op` |
| `frames.js` | The sandboxed frames for `html` and `design` cards: loading, limits, pausing, checked messages, reports, trying a saved design out of sight | `isLive`, `nameOf`, `designOf`, `liveEl`, `update`, `drop`, `noRoom`, `initFrames`, `tryDesign` | `store.js`, `ui.js`, `appearance.js` | `settings` | `op` (`card.report`) |
| `updates.js` | The updates on the right, and looking back at them | `hasPast`, `lookBack`, `renderUpdates`, `initUpdates` | `store.js`, `ui.js`, `cards.js`, `frames.js` | none | `data`, `op` |
| `panels.js` | Free panels, moved and sized with `drag` from `panel.js` | `renderPanels`, `initPanels` | `store.js`, `ui.js`, `panel.js`, `cards.js`, `frames.js`, `place.js` | `settings` | `op` (`card.place`) |
| `place.js` | Where free panels go, pure: from fractions of the free room to pixels, clear of the clock, the corners, the updates and each other | `sizeOf`, `spotOf`, `boxOf`, `covers`, `arrange` | none | none | none |
| `patch.js` | Small changes to a card's data by path, pure, shared with `core/` | `applyPatch`, `MAX_PATCH` | none | none | none |
| `settings.js` | Settings panel and all sections; Agents: your day, the routine (`routineList`, also used read-only by onboarding); General: Run setup again | `routineList`, `openSettings`, `initSettings` | `store.js`, `sounds.js`, `ui.js`, `background.js`, `userphotos.js`, `quote.js`, `quotes.js`, `mantras.js`, `appearance.js`, `focus.js`, `transit/picker.js`, `transit/agencies.js`, `panel.js`, `cloud.js`, `sync.js`, `account.js`, `connect.js`, `bridge.js`, `usage.js`, `routine.js`, `onboarding.js` | `data` (updates the Agents cards in place), `sync`, `events` | `settings`, `calendar-sources`, `local-import`, `data`, `op` |
| `sync.js` | Keeps the dashboard in step with a server: `cloud.js` when signed in, otherwise `bridge.js`. Runs commands, applies agents' layout changes, gathers what the tab is doing (presence, layout, calendar), and the toasts about it | `initSync`, `isConnected`, `applyLayout` | `store.js`, `layout.js`, `ui.js`, `events.js`, `dayplan.js`, `cloud.js`, `bridge.js`, `focus.js`, `sounds.js`, `background.js`, `board.js`, `soundsui.js` | `op`, `local-import`, `timer`, `sound`, `photo`, `spotify-now`, `settings`, `events` | `data` (via `replaceData`), `sync` |
| `cloud.js` | Golden Hour's server: signing in, the session, the queue of changes, sync, one tab leading the others. `createCloud(env)` has no DOM or Chrome of its own, so Node can test it | `cloud`, `createCloud`, `backoff`, `SERVER`, `fetchCalendar` | `ops.js` | none | none (tells `sync.js`) |
| `ops.js` | What each op does to `data`, the same as `applyClientOp` in core (a test compares them), pure | `applyOp`, `SHRINKS`, `REPORTS`, `about`, `replaces` | `patch.js` | none | none |
| `account.js` | Signing in, and Settings > Account | `signIn`, `signInButton`, `loadAccount`, `knownAccount`, `accountSection`, `FINE_PRINT`, `REASONS` | `cloud.js`, `store.js`, `ui.js`, `bridge.js`, `routine.js`, `usage.js` | none | none |
| `connect.js` | Connecting an agent (setup and Settings), its level, the starting message | `LEVELS`, `AGENTS`, `connectAgent`, `agentsCard`, `startingMessage`, `copyButton` | `cloud.js`, `store.js`, `ui.js`, `account.js`, `routine.js`, `usage.js` | none | none |
| `usage.js` | Counts which features get used: names on the server's list only, signed in only, off with the switch, Do Not Track or Global Privacy Control. Sent together, at most every 30 minutes | `count`, `initUsage` | `cloud.js`, `focus.js`, `store.js` | the bus, for what it counts | none |
| `bridge.js` | The older local bridge: the same interface as `cloud.js` over SSE, its op queue (`gh.opQueue`), its Settings section with the prompts and public address, and `bringOver`, which adds its data to the account and turns it off | `bridge`, `bringOver`, `bridgeSection`, `inUse`, `getPublicSetup`, `runPublicSetup` | `store.js`, `ui.js`, `cloud.js`, `tailscale.js` | `calendar-sources`, `settings` | `bridge` (true or false when the connection comes or goes) |
| `views.js` | Views: an agent takes the screen for a while (`single`, `columns`, `normal`, `full`, `grid`); pieces drift out, the view's cards rise in, the pill ends it | `activeView`, `initViews` | `store.js`, `ui.js`, `cards.js` | `data`, `settings` | `data`, `op` (`view.end`) |
| `routine.js` | Routine times in plain words, pure (Node tests it): `cronWords('30 7 * * 1-5')` is "Weekdays at 7:30 AM"; `sinceWords` for "Last check-in" lines | `clockWords`, `cronWords`, `sinceWords` | none | none | none |
| `onboarding.js` | First-run setup: seven scenes and a finale over drifting photos, saved as you go, resumed after a reload | `needsOnboarding`, `runOnboarding` | `store.js`, `ui.js`, `photos.js`, `photochoice.js`, `appearance.js`, `clock.js`, `transit/picker.js`, `cloud.js`, `account.js`, `connect.js`, `bridge.js`, `usage.js`, `settings.js` | `settings` (theme), `data` (the live routine line) | `settings`, `data`, `op` (`wishes.set`) |

Boot order in `start()` (`extension/js/app.js`): `restoreFromBackup` (reloads the page if it restored), `completeRedirect` (Spotify, bridge page), `initBackground` (awaited), `initAppearance`, `initBalance`, `initBookmarks`, `initSettings`, `mountPhotoInfo`, `initClock`, `initGoal`, `initQuote`, `initLinks`, `initFocus`, `initSoundsUI`, `initNotes`, `initSearch`, `initTasks`, `initWeather`, `initCalendar`, `initWidgets`, `initTransit`, `initAgenda`, `initBelow`, `initCards`, `initViews`, `initBoard`, `initUsage`, `initSync`, `applyVisibility`, `shortcuts`, then, once the saved session has been read, `runOnboarding({ from: 'start' })` (awaited) if `needsOnboarding(settings)`. `initCards` must run after `initBelow` because it inserts `.center-card` right after `.below-wrap`; `initViews` after `initCards` and `initBelow`, since it appends `.view` to `.region.center` and a view already on when the page opens (saved in `gh.data`) is drawn at once with `cardEl`. The dashboard is built in full under the onboarding, so the finale can assemble it piece by piece.

### Bus times: agencies and providers

An agency is data (`transit/agencies.js`), a provider is the code that reads one kind of source, and the panel only sees the interface in `transit/provider.js`: `search`, `near`, `stop`, `departures`. To list another agency, add it to `PRESETS` once you have seen it return departures with no key; if any page may read it (open CORS), set `open: true` so Chrome isn't asked. `origins` holds other addresses its links hand over to. To add a kind of source, write a provider with the same interface, add it to `MAKE` in `provider.js` and to `TYPES`, and give it a line in `KINDS` in `picker.js`.

GTFS reading, step by step: `openZip` asks for the end of the zip (its table of contents) and then for one list at a time when the server can send parts of a file, or fetches the whole zip once (80 MB at most). `buildTimetable` streams `stop_times.txt` row by row and keeps only the chosen stop's trips for the next eight days. The result is kept in IndexedDB, checked for a newer feed after a day and read again before its days run out. Live updates are fetched every 30 s and laid over it (`board`); when they fail the panel says it is showing the timetable only.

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
| `photos` | `{ frequency: 'daily', where: [], what: [], favoritesOnly, favorites: [], hidden: [], pinned: null, motion: true }`. `where` holds ids from `WHERE` (and `OLD_WHERE`), `what` from `WHAT`; empty is everything. Older saves, backups and agents' changes with `region` (`ca`, `pa`, `both`), `off` or `categories` go through `migratePhotos` |
| `timer` | `{ work: 25, short: 5, long: 15, longEvery: 4, autoBreaks: true, chime: true, focusSound: 'none', focusSpotify: null }` |
| `spotify` | `{ clientId: '' }` |
| `sound` | `{ volume: 0.5, last: 'rain', customUrl: '' }` |
| `focusMode` | `{ blockSites: false, blocked: [7 sites], blurBackground: false, mantras: true, stashes: [] }` |
| `weather` | `{ units: 'f', place: null }` |
| `calendar` | `{ sources: [{ name, url, color }] }` (names are made unique; color is given when missing) |
| `bridge` | `{ url: 'http://localhost:7788', token: '', enabled: false }`, plus `optedOut` once the switch in Settings > Local bridge is used. For people who still use a bridge; nothing turns it on for anyone else. On a page the bridge serves, sync is on unless `optedOut`, and the default URL means the page's own origin (`bridgeConfig` in `store.js`) |
| `agents` | `{ allowHtml: true, hidden: [agent names] }` |
| `links` | 4 defaults (Gmail, Calendar, GitHub, ChatGPT) |
| `quotes` | `{ favorites: [], custom: [{ text, author }] }` |
| `mantras` | `{ enabled: true, frequency: 'rarely', useBuiltin: true, useMine: true, custom: [{ text }], favorites: [] }` |
| `appearance` | `{ theme: 'dark', font: 'classic', labels: 'always', lowPerformance: false, contrast: 'off' }` |
| `balance` | `{ enabled: false, hours: '9-5', customStart: 9, customEnd: 17, days: 'weekdays', customDays: [1..5] }` |
| `linksOpts` | `{ newTab, stayOpen, bookmarksBar, iconsOnly: false, topSitesFolder: true, bookmarksManager: false }` |
| `focusExtras` | `{ showTasks: true, topTaskInCenter: false, countUp: false, showLinks: true, showCalendar: true, showWidgets: false }` |
| `search` | `{ engine: 'google' }` (also `duckduckgo`, `bing`, `chatgpt`) |
| `agenda` | `{ x: null, y: null, scale: 1, w: null, h: null }`: spot of the calendar panel as for `transit`, text size, and width and height in px (null = its own size) |
| `transit` | `{ agency: null, stop: null, own: [], x: null, y: null, scale: 1 }`. `agency`: an id from `PRESETS`, one of `own`, or `agent`; `null` until the person or their agent picks one. `stop`: that agency's stop id, as text. `own`: agencies the person added, `[{ id: 'my-...', name, place, type, url, realtime?, key?, keyName?, keyIn? }]`; agents never see or set these. Then the panel's top-left as a fraction of the window (null = default spot), size, and `rows` once changed. A number in `stop` from before other agencies existed becomes `agency: 'cata'` and the same stop (`migrateTransit`, on load, on import and for old layout entries). Written with `setTransit` or by assigning then `saveSettings()`, since a patch can't clear a value back to null |
| `onboarding` | `{ done: false, step: 0, started: false, agent: '' }`: the scene you are on (`step`), whether setup started and finished, and how your agent connects (`'app'` or `'key'`). Written as you go by `ob()` in `onboarding.js` |
| `layoutAt` | `0`: bridge time of the last agent layout change applied in this browser (`applyLayout`) |

### `data` (synced with the account, or a bridge)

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
| `cards` | agent cards (see section 10) | bridge; client removes on dismiss or `removeOnAction`, and changes a design's `data` |
| `designs` | `[{ id, description, agent, ready?, version, updatedAt, html? }]`: `html` only for the ones a card uses | bridge; client deletes (op `design.delete`) |
| `spots` | `{ [cardId]: box }`: where the person put a panel; wins over the card's own `box` | client (op `card.place`) |
| `schedules` | read-only mirror of bridge schedules | bridge; client removes on cancel |
| `view` | `null` or `{ id, title, layout: 'single', 'columns', 'normal', 'full' or 'grid', cards: [ids], areas?, keep: [piece names], until, agent, startedAt }` | bridge; client clears it on "Back to my dashboard" (op `view.end`) |
| `timeZone` | the person's IANA zone as the bridge knows it (`''` until a dashboard reports one) | bridge (from presence) |
| `wishes` | `{ text, updatedAt }`: what the person wants from their screen, up to 2,000 characters | onboarding scene 6, Settings > Agents (op `wishes.set`), bridge |
| `routine` | `{ owner, items: [{ id, when, what, enabled, createdAt, handedAt }], lastCheckIn, staleSince }`: the routine the agent keeps. The person's paused and deleted ids stay on the bridge | bridge (`set_routine`, `check_in`); client pauses (op `routine.pause`) and deletes (op `routine.delete`) |
| `transit` | `{ title, stop, departures: [{ id, route, headsign, at, scheduled?, live?, color? }], updatedAt, source }`: departures the agent sends for the bus panel (`at` and `scheduled` ISO with a zone, `color` `#rrggbb`, `updatedAt` ms). Shape and check: `checkTransit` in `extension/js/transit/agent.js` | an agent (`set_departures`); departures that have left are not sent to dashboards |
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
| `gh.events` | `events.js` | cached events and the range they cover, `{ at, events, from, to }` (10 min TTL) |
| `gh.transit` | `transit/cache.js` | an InfoPoint agency's stops and routes, `{ of: url, stops, routes }`, for the agency in use only (7 day TTL) |
| `gh.cloud` | `cloud.js` | `{ user, seq, send, sent }`: the last account here, the last command seen, whether a whole copy waits (`merge` or `replace`), and digests of the layout and calendar last sent. Never the session |
| `gh.q.<id>` | `cloud.js` | one waiting change each, `{ opId, at, user, op }`, until the server has taken it |
| `gh.usage` | `usage.js` | `{ names, sentAt, openedOn }`: counts not sent yet |
| `gh.opQueue` | `bridge.js` | the same for a bridge: `view.end`, `wishes.set`, `routine.pause`, `routine.delete` and design and panel ops (`CANVAS`) it has not taken yet |

`sessionStorage` `gh.spotifyVerifier` holds the PKCE verifier and state during the bridge-page redirect sign-in, and `gh.nowPlaying` (`sounds.js`) holds this tab's soundscape `{ id, url, paused }`, which a reload of the tab picks back up and closing the tab forgets. `resetAll()` removes every `gh.*` key in localStorage and clears the `chrome.storage.local` backup; the Settings Reset button also deletes both IndexedDB databases.

### `chrome.storage.local` backup (extension only)

`write` in `extension/js/store.js` mirrors every store write (`gh.settings`, `gh.data`) to `chrome.storage.local` (needs the `storage` permission). `restoreFromBackup()` runs first in `start()`: if localStorage has no `gh.settings` but the backup does, it copies both keys back and the page reloads. Other `gh.*` keys (timer, caches, history, Spotify tokens) are not backed up.

The key `cloud` there holds the session, `{ token, email, name, counts }`. It is only ever there: not in `localStorage`, the backup or an export, and an agent's card, which runs in a sandboxed frame, has no way to it.

### IndexedDB

Database `golden-hour`, store `photos` (keyPath `id`), records `{ id: 'mine-...', title, blob }`. Owned by `extension/js/userphotos.js`. Photos join the pool with `category: 'mine'`.

Database `gh-transit`, store `timetable`, one record under the key `stop`: the chosen GTFS stop's timetable for the next eight days, `{ of: url, stop, tag, checked, table }`. Owned by `extension/js/transit/gtfsworker.js`. The feed itself is never kept.

### Synced vs local

- Synced: everything in `data` (tasks, goal, focusLog, focusSessions, widgets, notes, cards, schedules, view, timeZone, wishes, routine, top, transit). Cards, schedules, the view and the routine are the server's; the dashboard changes them only through ops.
- Sent but not part of `data`: presence (focus, timer, sound, photo), the layout (only what `layout.js` lists), the time zone, and upcoming events reduced to title, times, place, meeting link and calendar name.
- Never sent: every other setting. That includes `transit.own` (agencies you added, with their keys) and `calendar.sources` (private links), except that one link at a time goes to `POST /v1/calendar` when the browser may not read it itself. A bridge on your own computer does get `calendar.sources`.
- Local only: timer state, photo state and history, quote and mantra history, caches, Spotify tokens, uploaded photos.

## 7. Event bus

| Event | Payload | Emitters | Listeners |
| --- | --- | --- | --- |
| `settings` | `settings` | `store.js` `saveSettings` (called from many modules) | `app.js` (`applyVisibility`), `background.js`, `appearance.js`, `balance.js`, `bookmarks.js`, `clock.js`, `quote.js`, `focus.js`, `below.js`, `cards.js`, `views.js`, `panel.js`, `agenda.js`, `transit.js`, `onboarding.js` (theme), `sync.js` (the layout), `bridge.js` (reconnect when url/token/enabled change) |
| `data` | `data` | `store.js` `mutate`, `replaceData` (unless `silent`) | `goal.js`, `tasks.js`, `notes.js`, `widgets.js`, `stats.js`, `focus.js`, `board.js`, `top.js`, `cards.js`, `views.js`, `settings.js` (Agents cards), `onboarding.js` (the live routine line in the last scene) |
| `op` | op object | `store.js` `mutate` when an op is given | `sync.js` |
| `timer` | timer state | `focus.js` `save` | `sync.js` (presence) |
| `sound` | `{ playing }` or `{ error }` | `sounds.js` `play`, `stop`, `togglePause` | `soundsui.js`, `sync.js` (presence) |
| `photo` | photo object | `background.js` `show` | `appearance.js` (photo tint), `sync.js` (presence) |
| `spotify` | `{ loggedIn, profile? }` | `spotify.js` `logout`, `loadProfile` | `soundsui.js` |
| `spotify-now` | `{ name, track, playing }` or null | `soundsui.js` `renderAll` | `sync.js` (presence) |
| `events` | calendar events array | `events.js` `refreshEvents`, `settings.js` (a color changed) | `calendar.js`, `board.js`, `below.js`, `agenda.js`, `settings.js`, `sync.js` (what agents see) |
| `calendar-sources` | sources (optional) | `calview.js` `addCalendar`, `settings.js` (remove) | `events.js` (`refreshEvents(true)`), `bridge.js` (`pushCalendars`) |
| `local-import` | none | `settings.js` `importAll` | `sync.js` (the backup takes the place of the account's or the bridge's copy) |
| `sync` | none | `sync.js` | `settings.js`, `events.js`, `usage.js`: the connection or the account changed |
| `bridge` | true or false | `bridge.js` | `events.js` (try failed calendars again) |

Client op types sent on `op` (all handled by `applyClientOp` in `core/dashboard.mjs`):

| Op | Sent from |
| --- | --- |
| `task.add`, `task.update`, `task.delete`, `task.order` | `tasks.js` |
| `goal.set`, `goal.done`, `goal.clear` | `goal.js` |
| `top.done` (`id`, `done`) | `top.js` |
| `focus.log`, `focus.session` | `focus.js` |
| `card.event` (`eventType`: action, check, reply, click with `columnId` and `itemId`), `card.dismiss` | `cards.js`, `settings.js` (Agents remove) |
| `card.data` (`cardId`, `patch`) | `cards.js`, when a design calls `gh.change` |
| `card.place` (`cardId`, `box` or null) | `panels.js` |
| `card.report` (`cardId`, `of`, `report`) | `frames.js`, `panels.js` (no room) |
| `design.report` (`id`, `version`, `tries`) | `frames.js`, after `tryDesign` |
| `design.delete` (`id`) | `settings.js` (Agents) |
| `schedule.cancel` | `settings.js` (Agents) |
| `view.end` (`viewId`, `startedAt`) | `views.js` ("Back to my dashboard") |
| `wishes.set` (`text`) | `onboarding.js` (Your day), `settings.js` (Agents, Your day) |
| `routine.pause` (`id`, `enabled`), `routine.delete` (`id`) | `settings.js` (`routineList`) |
| `note.add`, `note.update`, `note.delete` | `notes.js` |
| `widgets.set` (`kind`, `items`) | `widgets.js` |

## 8. Sync

`extension/js/sync.js` is all the dashboard knows about sync. It gives `cloud.js` and `bridge.js` the same `host` (read and replace `data`, run a command, apply a layout, say what the tab is doing) and each has `start(host)`, `stop()`, `push(op)`, `pushAll()`, `nudge()` and `connected()`. Signed in, the bridge is stopped; signed out, a bridge someone still uses comes back.

### With an account (`extension/js/cloud.js`)

1. **Signing in.** `signIn` makes a verifier and opens `/connect` in Chrome's own window (`chrome.identity.launchWebAuthFlow`) with its hash. The page returns a one-time code, traded at `POST /v1/auth/exchange` for a session, saved as `cloud` in `chrome.storage.local`. Every tab hears of it through `chrome.storage.onChanged`.
2. **The first account here** gets everything in this browser (`POST /v1/import`, `merge`). Another account later gets only what was changed while signed out, since the rest is the first one's.
3. **A change.** `mutate(fn, op)` shows it at once; `push` keeps it under `gh.q.<id>` and asks for a request 150 ms later. Several edits of the same text, or moves of one panel, wait as one (`replaces`); changes to a design's data add up, so each is sent. Each has an id the server applies once, so sending it twice is safe.
4. **One tab leads.** Whichever visible tab holds the Web Lock `gh-cloud` talks to the server; the others hear the answers over a `BroadcastChannel` of the same name. A hidden tab gives the lock up once its changes are sent.
5. **A request.** `POST /v1/ops` when there are changes or news, else `GET /v1/sync`. The answer says when to ask next (`poll`). `show` lays the changes still waiting over the server's state, so nothing typed flashes back. `soon` only ever brings the next request forward.
6. **Trouble.** After a failure the wait doubles, up to 5 minutes, with some chance in it, and never under the server's `Retry-After`. Coming back to the tab or to the network tries at once. A rejected change is dropped, everything is asked for again and a toast says why (not for `REPORTS`, which the dashboard sends by itself). After a 400 or 413 changes go one at a time. When the account is full, what makes room (`SHRINKS`) goes first and the rest waits. A 401 forgets the session and keeps everything here.
7. **The calendar** for agents goes along only when it changed, `null` when no calendar is connected.

### With the older bridge (`extension/js/bridge.js`)

1. Connect. `start` calls `probe()`: GET `/api/health` (2 s timeout). Success opens `EventSource` on `/api/stream` (token as `?token=` if set). Failure sets status and retries every 15 s. Sync off (`bridgeConfig().enabled` false) stops it.
2. On SSE `open`: status "Connected", `sendQueued()` (the ops waiting in `gh.opQueue`, one POST; on failure it tries again in 5 s), `pushCalendars()` (PUT `/api/calendar/sources`), `presence()` with the time zone.
3. Local change. A module calls `mutate(fn, op)` in `store.js`: applies `fn`, stamps `data.updatedAt`, writes `gh.data`, emits `data` then `op`.
4. `push(op)` in `bridge.js`: `view.end`, `wishes.set` (stamped with `at`), `routine.pause`, `routine.delete` and the design and panel ops (`CANVAS`, only for a bridge that knows designs) go to the op queue `gh.opQueue` and are sent from there, so they survive a reload and the bridge being away. Any other op: if connected, POST `/api/ops` with `{ op }`; if not connected, or the POST fails, set `dirty = true`.
5. Server. `route` in `bridge/server.mjs` handles POST `/api/ops`: `applyClientOp(state, op)` for each op (accepts `op` or `ops`), then `commit(ctx)`, both from `core/dashboard.mjs`: ends a view whose cards just went away (`canvas.settleView`), stamps `state.updatedAt`, writes `state.json`, broadcasts SSE `state` with `publicState()`. Bookkeeping that is not the person's data (check-ins, delivered events, the time zone, card expiry, the overdue flag) uses `save(ctx)`, which does the same without stamping `updatedAt`, so it never makes an offline dashboard's newer copy look old.
6. Client receives `state`: `onServerState(server)`. It applies the queued ops over it (`withQueued`: an ended view stays ended, new wishes and pauses and deletes stay). Then if `dirty` or `data.updatedAt > server.updatedAt`, it PUTs its whole `data` to `/api/state`; the server keeps the body only if `body.updatedAt > state.updatedAt` (and copies only tasks, goal, focusLog, focusSessions, widgets, notes), then returns its state, which the client shows with `setData` in `sync.js`. Otherwise the client shows the server's state. `setData` also notes the routine's keeper: a quiet toast "<agent> now keeps your routine" when it changes while the page is open, never for the first one or on load.
7. SSE `error`: close, status off, back to `probe()`.
8. Backup import. `importAll` in `settings.js` stamps the imported data with `updatedAt: Date.now()` and emits `local-import`; `bridge.js` PUTs it to `/api/state` (so it wins as newest) and applies the reply, or sets `dirty` if offline.

In the extension the bridge is off by default (`settings.bridge.enabled: false`) and nothing is probed. On a page the bridge serves, sync is on unless the person turned it off (`optedOut`).

`dirty` lives in memory only. After a reload, the `updatedAt` comparison is what pushes offline edits.

### Commands

Agents trigger `sendCommand(ctx, cmd)` in `core/dashboard.mjs`; the bridge's `ctx.command` broadcasts it as SSE `command` to every open dashboard (the reply is a "no dashboard is open" message if none). The hosted server hands them out with the next sync. `command` in `extension/js/sync.js`:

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
| `design.try` | `id`, `version`, `html`, `sample` | `tryDesign` in `frames.js` |
| `notify` | `text` | `toast(text, { timeout: 7000, kind: 'ai' })` |

### Layout changes

`customize` checks `changes` with `checkChanges` from `extension/js/layout.js` (text values such as `name` need at least one visible character; the `LAYOUT` allowlist: `show.*`, `below.*`, clock, appearance, photos (`photos.where` and `photos.what` take a list of ids; the old `photos.region` is still accepted, through `OLD_KEYS`), panel spots and sizes, `transit.agency` and `transit.stop` (never an address or a key; a new agency without a stop clears the old stop), timer lengths, Balance), appends `{ at, changes, source }` to `state.layout` (last 50) and broadcasts SSE `layout` with that entry. A new stream gets all of `state.layout` right after `state`. The hosted server sends the list with the state. `applyLayout` in `sync.js` applies, oldest first, every entry newer than `settings.layoutAt`, checking it again with `checkChanges`, then saves `layoutAt` and shows a toast naming the agent. Each change applies once per browser, so the user can undo it in Settings and it stays undone.

### Presence with the bridge

`presence()` POSTs `/api/presence` with `{ focusMode, timer: { phase, running, minutesLeft }, sound, photo, layout, timeZone }` (`layout` is `currentLayout(settings)`, what `get_layout` returns as `now`; `timeZone` is `Intl.DateTimeFormat().resolvedOptions().timeZone`, sent only when the stream opens or the zone changes, so the most recently opened dashboard sets it and two dashboards in different zones don't take turns). Triggered on SSE open, on `timer`, `sound`, `photo`, `spotify-now` events, 1 s after a settings change, and every 30 s. The server keeps what `notePresence` makes of it in memory (`presence`, with the last `layout` any dashboard reported) and `summary(ctx)` uses it for `get_dashboard` if it is under 90 s old. A valid zone is saved as `state.timeZone` (`canvas.setTimeZone`, which also moves every cron schedule's next run to the new zone).

### Calendars

`refreshEvents` in `extension/js/events.js` first fetches each ICS directly (`fetchCalendar`, then `parseICS`; the manifest allows Google, Outlook and iCloud hosts), then through the account when signed in (`POST /v1/calendar`, which returns the file's text), then for the ones that failed falls back to GET `/api/calendar/events?days=N` (`fromBridge`, only when the bridge is enabled). It loads this month and the next, and more when a view asks. The bridge fetches ICS with the same parser (`calendarEvents`, 5 min cache) so `get_calendar` works for agents.

An event is `{ id, title, start, end, allDay, location, link, calendar, notes, url, free }`: times in ms (end not included), `link` joins a meeting, `free` does not take up the time. All-day events also carry `day` and `endDay` (dates, `endDay` not included), so they stay on their day when a copy is read in another time zone.

## 9. Bridge reference

### Startup and flags

`node bridge/server.mjs` starts HTTP on `HOST:PORT`. Flags:

- `--tunnel` also spawns `cloudflared` and prints the public MCP and OpenAPI URLs (`startTunnel`).
- `--stdio` runs MCP over stdin/stdout (`startStdio`). If another bridge already owns the port, stdio forwards each JSON-RPC line to `http://127.0.0.1:PORT/mcp` with the token, and after a 404 (that bridge restarted and forgot the session) sends the client's `initialize` again so the agent keeps its name. A forwarding process never runs the housekeeping loop and never writes `state.json`: only the process that owns the port keeps the state.
- `--install` / `--uninstall` keep the bridge running at login with launchd on a Mac (`setBackground`). Add `--public` to require the token on every request, local ones too (saved as `public: true` in `config.json`).
- `--dot <https address>` saves the address as `publicUrl` and prints the commands form of the agent prompt, then exits.

Env: `PORT` or `GOLDEN_HOUR_PORT` (7788), `GOLDEN_HOUR_HOST` (127.0.0.1; Docker uses 0.0.0.0), `GOLDEN_HOUR_HOME` (`~/.golden-hour`; Docker uses `/data`), `TZ` (the bridge's own zone, used only until a dashboard reports the person's). `Dockerfile` at repo root builds the hosted bridge. `npm run bridge` is a shortcut for `node bridge/server.mjs`.

### Core (`core/`)

Everything about a dashboard that isn't a transport. No Node modules, files or environment variables, and nothing about a person is kept in a module: each call gets that person's `state` (a plain object) or a `ctx` holding it. The extension never imports it, since it is packaged alone; core imports `layout.js` (and through it `transit/agencies.js`), `patch.js` and `transit/agent.js` from `extension/js`. It makes no requests of its own.

| File | Contents |
| --- | --- |
| `dashboard.mjs` | `createState()`, `ensure(saved)` (fills in what an older saved state lacks), `publicState(state)`, `ops`, `applyClientOp(state, op, { timeZone })`, `mergeOffline(state, copy)`, `notePresence(last, body)`, `commit(ctx)`, `save(ctx)`, `sendCommand(ctx, cmd)`, `summary(ctx)`, `runDue(ctx)` |
| `tools.mjs` | `TOOLS`, `AGENT_TOOLS`, `callTool(name, args, ctx)`, `caller(clientName)` |
| `mcp.mjs` | `handleMcp(body, session, ctx)` |
| `canvas.mjs`, `routine.mjs`, `prompt.mjs` | Cards, events, views and schedules; wishes and the routine; the agent prompt |
| `designs.mjs`, `ready/` | Saved designs with their checks and limits, and what a dashboard reported about them; the designs that ship with the product, one file each |
| `time.mjs`, `ids.mjs` | Time zones and cron with `Intl`; `uid()` from the global Web Crypto (the bridge sets it on Node 18) |

`ctx` is what a host provides for one person, described at the top of `dashboard.mjs`: `state`, `timeZone`, `agent`, `source`, `commit({ layout })`, `command(cmd)`, `tabsOpen()`, `presence()`, `calendar(days)`, `stops({ agency, query })`, `guide`, `kit`, `version`. Its functions may be async. `state` is changed in place, so a host that serves requests at the same time must let one finish with a person's state before the next loads it. The bridge's `ctx` is near the top of `server.mjs`.

### Time zones

The dashboard reports the person's zone with presence; the bridge saves it as `state.timeZone` (`canvas.setTimeZone`). From then on "today" (`today(state)` in `core/dashboard.mjs`, used by the main goal and `get_dashboard`), cron for schedules and the routine, `check_in`'s `now`, and the end time in `show_view`'s reply all follow that zone, worked out with `Intl` (`wallTime`, `localDate`, `nextCron(expr, from, timeZone)` in `core/time.mjs`). A wall time a DST night skips moves an hour later; a repeated hour runs once. Until a dashboard reports a zone (`''`), the bridge's own zone is used. Another host can pass `ctx.timeZone` for that time instead.

### Auth rules (`authorized`, `usesAgentKey`, `ownOrigin`)

1. If an `Origin` header is present it must match `ALLOWED_ORIGIN`: `chrome-extension://<32 letters a-p>` or `http(s)://localhost` / `127.0.0.1` with any port. Otherwise 401.
2. Local name rule (`trustedLocal`): if the server listens on 127.0.0.1/localhost, the request comes from loopback without proxy headers (`x-forwarded-for`, `cf-connecting-ip`, `cf-ray`) and its `Host` is a local name (`localhost`, `127.0.0.1`, `[::1]`), it is allowed with no token. A site that points its own name at 127.0.0.1 (DNS rebinding) sends that name as `Host`, so it needs the token. `public: true` in `config.json` (set by `--public`) turns this exception off.
3. Otherwise the token is required: path token (`/mcp/<token>`), `Authorization: Bearer`, or `?token=`. Compared with `timingSafeEqual`.
4. Agent key (`usesAgentKey`): `Authorization: Bearer <agentKey>`, never with an `Origin` header and never from `?token=`. It is checked first on `/api/` and works only for `POST /api/tools/<name>` with a tool in `AGENT_TOOLS`; anything else is 403. It does not work on `/mcp`. Calls with it show as "Your agent" unless `X-Agent` names one, and set `agentAt` for the status page.
5. Prompt origin rule (`ownOrigin`): `GET /api/agent-prompt`, `PUT /api/public-url` and `/api/public-setup` also need no `Origin`, the extension's, or the bridge's own (same host), so another page on localhost can't get the prompt (it holds the agent key) or change the address. The agent key is refused there (403).

`AGENT_TOOLS` (the agent key list): `get_guide`, `get_dashboard`, `check_in`, `set_routine`, `put_card`, `remove_card`, `list_cards`, `save_design`, `list_designs`, `get_design`, `delete_design`, `get_events`, `show_view`, `clear_view`, `set_top_tasks`, `get_layout`, `customize`, `find_bus_stops`, `set_departures`, `list_tasks`, `add_tasks`, `update_task`, `complete_task`, `set_main_goal`, `set_metric`, `add_countdown`, `get_calendar`, `show_message`. Not: notes, deleting tasks, `clear_completed`, schedules, focus, sounds, Spotify, photos, raw state, the prompt or anything outside `/api/tools`.

Public address probe (`PUT /api/public-url`, `reachesThisBridge`): the address must look like `https://host[:port]` (or `http://localhost` / `127.0.0.1`). The bridge fetches `<address>/api/health?probe=<one-time value>` with no credentials and no redirects (4 s). Only a health request carrying a pending probe value gets `{ ok, instance }` without auth (`takeProbe`), and `INSTANCE` is random per process start, so a matching instance proves the address reaches this same bridge. If the probe arrived looking like a trusted local request, the address would let anyone in without the token, so it is refused until the bridge runs with `--public` (unless the address itself is a local name).

CORS headers are set for allowed origins. OPTIONS returns 204 with no auth.

### HTTP routes

| Method and path | Auth | Purpose |
| --- | --- | --- |
| `OPTIONS *` | none | CORS preflight |
| `POST /mcp`, `POST /mcp/<token>` | authorized | MCP Streamable HTTP (JSON responses, no streaming). Session id in `Mcp-Session-Id`; an unknown session id gets 404 (code -32001) unless the body is an `initialize` |
| `GET /mcp` | authorized | 405 |
| `DELETE /mcp` | authorized | End MCP session |
| `GET /openapi.json` | none | OpenAPI 3.1 for Custom GPT actions |
| any non-`/api/` path | none | Static files from `extension/`; `/` and `/spotify` serve `index.html` |
| `GET /status` | none | Status page (`bridge/status.html`), no data until given the token |
| `GET /api/health?probe=<value>` | the pending probe value | `{ ok, instance }`, for the public address check |
| `GET /api/health` | authorized | `{ ok, version, dashboards, instance }` |
| `GET /api/status` | authorized | `{ startedAt, public, publicUrl, dashboards, agentAt, top, routine: { owner, lastCheckIn, staleSince } }` |
| `GET /api/tools` | authorized | Tool list with input schemas |
| `GET /api/guide` | authorized | `bridge/AGENT_GUIDE.md` |
| `POST /api/tools/<name>` | authorized, or the agent key for `AGENT_TOOLS` | Call a tool; agent name from `X-Agent` header or `body.agent` |
| `GET /api/agent-prompt?form=tools\|commands` | authorized and own origin | `{ prompt }`. `commands` needs a saved `publicUrl` (409 "Set the public address first") |
| `PUT /api/public-url` | authorized and own origin | `{ url }`: checks it reaches this bridge, then saves `config.publicUrl`; 204, or 400 `{ error }` |
| `GET /api/public-setup` | authorized and own origin | `{ public, publicUrl, port, tailscale: { found, running, address, funnel } }` from `bridge/tailscale.mjs` (`GOLDEN_HOUR_TAILSCALE` points at another `tailscale`, for tests) |
| `POST /api/public-setup` | authorized and own origin | Turns on Funnel for this port, sets `config.public` (local requests need the token from then on: `localOnly()` reads it live), checks the Tailscale address and saves it. 200 `{ url, token }`, or 400 `{ error, step: install\|signin\|allow\|funnel\|wait, url? }`; `wait` also carries the token. The dashboard keeps the token (`runPublicSetup` in `bridge.js`) |
| `GET /api/state` | authorized | `publicState()` |
| `PUT /api/state` | authorized | Client push after offline; newest `updatedAt` wins |
| `POST /api/ops` | authorized | Apply client ops, commit, broadcast |
| `POST /api/presence` | authorized | Store dashboard presence; save `timeZone` if it changed |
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
| `GET /api/stream` | authorized | SSE: initial `state` (and `layout` if any), then `state`, `command` and `layout`; `: ping` every 25 s |

### MCP methods

`handleMcp(body, session, ctx)` in `core/mcp.mjs`; the bridge keeps the sessions: `initialize` (records `clientInfo.name` for agent labels), `ping`, `tools/list`, `tools/call`, `resources/list`, `resources/read` (`golden-hour://guide`, `golden-hour://design-kit.css`), `prompts/list` (empty). Notifications get no reply. A batch runs in order.

### MCP tools (`TOOLS`, handled by `callTool` in `core/tools.mjs`)

Each has a name, `title`, description, `inputSchema` and `annotations` (`READ` only reads, `WRITE` changes things, `DESTROY` removes data; `openWorldHint` marks the ones that reach another service).

| Tool | Purpose |
| --- | --- |
| `check_in` | The agent's one call per wake-up: settles expired cards and an ended view first, then `routine.checkIn` (time, wishes, routine, due items), plus the `get_dashboard` summary, the current view and new events for the caller. Marks due items and events handed out |
| `set_routine` | Replace the routine (`routine.setRoutine`); the caller keeps it from now on. Says which items stay paused or were left out because the person deleted them |
| `get_guide` | Return the agent guide |
| `put_card` | Create or update a card (`canvas.putCard`). For `html` and `design` cards on an open dashboard the answer says how it came out |
| `remove_card` | Remove a card by id |
| `list_cards` | List cards, `mine` filters to the caller |
| `save_design`, `list_designs`, `get_design`, `delete_design` | Interfaces agents write once and fill with data (`core/designs.mjs`) |
| `show_view` | Take over the screen with cards already put (`canvas.showView`); replaces any view |
| `clear_view` | End the view (no `view-ended` event) |
| `get_events` | User events on cards since last call (`peek`, `all`) |
| `schedule` | Add a schedule (`at` or `cron` in the person's zone, `do` card/message/task) |
| `list_schedules` | List schedules |
| `cancel_schedule` | Cancel by id |
| `get_dashboard` | `summary()`: goal, top three and finished ones, today tasks, inbox count, focus, events, cards, presence |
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
| `get_layout` | `LAYOUT` with a description of what each key accepts, plus the last layout a dashboard reported |
| `customize` | Append to `state.layout` and broadcast SSE `layout` (see section 8); 400 if nothing in `changes` is allowed |
| `find_bus_stops` | Asks the host through `ctx.stops` for the agency given, or the one the last dashboard reported. The bridge and the server both answer with `createStopSearch` in `extension/js/transit/findstops.js`, which reads only agencies from `PRESETS`. For an agency the person added (only their browser knows its address) or none, it answers with what to do instead |
| `set_departures` | Check with `checkTransit`, drop what has left, keep it as `state.transit` (`ops.setDepartures`); an empty list clears it, and a call with nothing usable changes nothing |

Agent identity (`caller(clientName)` in `core/tools.mjs`): `sourceFor(clientName)` maps to `chatgpt`, `claude` or `ai` (task `source`, shown as a label in Tasks; any other source, from an older version, shows as AI). `displayAgent` gives the card sender name, the view's agent and the routine's owner. Over HTTP the name comes from `X-Agent` (or `body.agent`), else "Your agent" with the agent key, else "Agent".

### Views (`core/canvas.mjs`)

`showView(state, v, agent)` checks the layout (`single` exactly 1 card, `columns` 2 to 4, `normal` 0 to 4, `full` 1, `grid` up to 8 placed by name in `areas`), that every card id exists ("No card with id X. Put it first."), that `keep` lists only `KEEPABLE` names (default `['clock']`), and that `until` (or `minutes`, default 60) is in the future and at most 12 hours away. It sets `state.view = { id, title, layout, cards, keep, until, agent, startedAt }`, replacing any view quietly. `endView(state, by, viewId, startedAt)` ends it; with `by` (`person`, `time`, `empty`) it adds a `view-ended` event for the view's agent, and with `viewId`/`startedAt` only that showing ends. `settleView` ends a view past `until` (`time`) or with all its cards gone (`empty`); `commit()`, `check_in` and the housekeeping loop call it.

### Wishes and routine (`core/routine.mjs`)

- `setWishes(state, text)`: up to 2,000 characters; new wishes also clear the person's deletions, so the agent may bring them back.
- `setRoutine(state, { items }, agent)`: up to 20 items `{ id (up to 60), when (5-field cron), what (up to 200), enabled }`, ids unique, each cron checked. Replaces the list; ids in `routine.deleted` are left out, ids in `routine.paused` stay disabled. Paused ids that match no item are let go here and when the wishes change (`prunePaused`). A resumed item or a new time counts from now. The caller becomes `owner`.
- `pauseItem`, `deleteItem`: the person's choices from the dashboard (ops `routine.pause`, `routine.delete`).
- `dueItems`: enabled items whose next cron time after `max(createdAt, handedAt)` has come; one entry per item however many runs were missed.
- `checkIn(state, agent)`: `now` (`iso`, `local`, `weekday`, `timeZone`), `wishes` (`changed` true once per change for the keeper, or anyone while nobody keeps it), `routine`, `owner`, `due` (`late` when over an hour late; only for the owner, who also gets `lastCheckIn` set) and a `note` naming the keeper for anyone else, or asking for a routine when there is none.
- `staleSince` / `updateStale`: the time the oldest due item came due, when that is over 2 hours ago with no check-in since; else 0. Shown as the overdue line in Settings > Agents and on the status page.

### The prompt (`core/prompt.mjs`)

`agentPrompt({ form, base, agentKey, tools, local })` returns the prompt that hands the screen to an agent: what Golden Hour is, set up once (read the guide, `check_in`, write a routine from the wishes, create one recurring task every 15 minutes or the shortest allowed, at most 30, tell the person once), every run (check in, rewrite the routine when wishes changed, show what is due with the building blocks, clean up, handle events, stop when there is nothing to do) and rules. `tools` names the tools, after a Connect part when `local` is given (`localConnect()` in server.mjs: the address, `process.execPath`, the absolute `server.mjs` path, `GOLDEN_HOUR_PORT`/`GOLDEN_HOUR_HOME` when not the defaults, and `shell` when local requests need no token, which adds the MCP URL and a `curl` example); `commands` gives a ready-to-run `curl` line for the main ones (`COMMANDS`) with the public address and the agent key, and lists the rest of `AGENT_TOOLS`. The bridge token never goes in; the key appears only inside the commands.

### Housekeeping loop

A 20 s `setInterval` (`housekeep`) near the bottom of `bridge/server.mjs`, started only in the process that owns the port (never in a `--stdio` process that forwards to another bridge), calls `runDue(ctx)` in `core/dashboard.mjs`: `canvas.pruneExpired` removes cards past `expiresAt`; `canvas.settleView` ends a view at its time or when its cards are gone; `routine.updateStale` updates the overdue flag; `canvas.runDue` runs schedules whose `nextRun` has passed. Actions: `card` puts the card; `task` adds a task; `message` sends a `notify` command if a dashboard is open, otherwise puts a `msg-<id>` text card for 12 h. Cron schedules get the next run from `nextCron` in the person's zone; one-shot schedules are removed. Errors are saved as `lastError`. A schedule that ran commits; expiry, a view ending or the overdue flag only `save`. Messages are sent after saving, so a failed send never runs a schedule twice.

### Storage files (`~/.golden-hour/`, or `GOLDEN_HOUR_HOME`)

| File | Contents |
| --- | --- |
| `config.json` | `{ token, agentKey, public?, publicUrl? }`, created on first run, mode 0600 |
| `state.json` | `tasks, goal, top (items, at, source, finished), layout, focusLog, focusSessions, widgets, notes, updatedAt, calendarSources, cards, events, schedules, timeZone, view, wishes, routine (owner, items, lastCheckIn, staleSince, paused, deleted, wishesSeen)`. Written atomically via `state.json.tmp`, only by the process that owns the port |
| `bridge.log` | stderr of the background bridge (`--install`) |

`publicState()` (what dashboards receive) excludes `events`, `calendarSources`, `layout` (sent as its own SSE event), `top.finished` and the routine's `paused`, `deleted` and `wishesSeen` (`routine.publicRoutine`).

### The hosted server (`server/`)

The server that takes the bridge's place, for many people. It runs `core/` the same way, through `server/src/adapter.mjs`, with a Postgres row for each person instead of `state.json` and polling instead of SSE. `extension/js/cloud.js` is its client. Routes are in one table in `server/src/app.mjs`; how it works, settings, tests and deploying are in `server/README.md`.

## 10. Agent cards pipeline

1. Agent calls `put_card` (MCP or `POST /api/tools/put_card`). `callTool` runs `canvas.putCard(state, card, agent)` in `core/canvas.mjs`:
   - `clean` validates `place` (stack, center, tile, overlay, panel), `kind` (text, list, stat, progress, chart, html, table, board, design), `accent`, html length (120,000), items (50), actions (4), chart type, dates; turns `ttlMinutes` into `expiresAt`; normalizes items and actions; sets `agent` (the display name, which the card may set) and `owner` (the caller who really put it, set on every update by that caller). Events on the card go to `owner`, whatever name it shows, and `list_cards` `mine` uses it too.
   - Tables: `columns` (1 to 8 names) and `rows` (up to 50, none longer than the columns); every value becomes a string. Boards: `columns` (1 to 5) of `{ id, title, items: [{ id, text, sub? }] }` (up to 30 items each); ids default to their position and must be unique. Other kinds never carry `columns` or `rows`, and a card that changes kind drops them.
   - Designs: `design` names a saved or ready design and `data` (or a `patch` of the data it has) fills it. Panels: `box` is `{ x, y, w, h }`, x and y from 0 to 1 along the free room, w and h in pixels; `surface: 'clear'` drops the glass.
   - Same `id` merges into the existing card. New cards get defaults `place: 'stack'`, `kind: 'text'`, `dismissible: true`, `priority: 'normal'`, plus `createdAt`/`updatedAt`. Max 40 cards.
2. `commit()` writes and broadcasts SSE `state`; `sync.js` calls `replaceData`, which emits `data`.
3. `render` in `extension/js/cards.js` filters with `visible` (showAt, expiresAt, hidden agents, `allowHtml`) and routes by `place`: stack (`.card-stack`), tile (`.agent-tiles`), center (`.center-card`, the sibling after `.below-wrap`; hidden when empty, and it toggles `.has-center` on `.below-wrap`), overlay (pill plus `.ac-sheet`), panel (`panels.js`). `keyed` reuses DOM when the card JSON is unchanged so HTML frames keep their state. Also re-renders every 30 s for time windows.
4. Kinds render in `content`: `md` for text (bold, italic, links, bullets), list with checks, stat, progress (`gh-bar`), `chartSvg` (bar or line, 3 series), `tableEl` (a header that stays while rows scroll under it; columns of numbers align right), `boardEl` (columns with a count, each item a button that sends `card.event` with `eventType: 'click'`, `columnId` and `itemId`), `liveEl` (frames.js) for html and design. Text in tables and boards is only ever set as text, never as HTML. Rows and items rise in, staggered.
5. A card that changes while on screen keeps its place: `keyed` reuses the element when the card is unchanged and `morph` crossfades the old content into the new one when it changed. Cards a view is showing leave their usual place (`setAway`, called by `views.js`) and come back after.

### Designs, HTML cards and `card.html`

A design is `{ id, description, shape, sample, html, agent, version }` in `state.designs`; the ready ones are in `core/ready/`. Saving under a ready id makes the person's own copy. A card holds only the design's id and `data`, so improving a design updates every card using it. Limits: 40 designs, 120,000 characters of html, 60,000 of data for a card, 20,000 of sample, 600,000 for all designs together.

- In the extension (`chrome-extension:`), the iframe loads `card.html`, which the manifest registers as a sandbox page with its own CSP: inline scripts only (`script-src 'self' 'unsafe-inline'`, no remote scripts, per the Web Store rule on remotely hosted code), styles inline or from https, fonts and images from https/data, `fetch` to https, no `frame-src`.
- On the bridge page (`http://localhost:7788`), sandboxed frames cannot load local documents, so `frames.js` fetches `card.html` once and sets it as `srcdoc`.
- The iframe has `sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"` (no same-origin), so it cannot read dashboard storage. What an agent wrote runs only there.
- `card.html` holds the runtime agents use (`gh.render`, `html`, `gh.on`, `gh.change`, `gh.action`, `gh.reply`, `gh.remember`, `gh.until` and more; the full list is in `bridge/AGENT_GUIDE.md`). New data redraws in place, without reloading the frame.
- `kit.css` is fetched by `frames.js` and sent with each render, since the frame cannot fetch it.
- Frames cost memory: only cards on screen have one, at most 8 at a time, and timers rest while the tab is hidden or the card is out of sight.
- A frame that sends too many messages, keeps the processor busy for 10 seconds, keeps trying to open another page or stops answering for 6 seconds is paused with a note and "Try again". All frames share one process apart from the page, so when one hangs `find` closes them all and tries them alone until it knows which.

postMessage protocol (the listener is in `initFrames`; it checks the sender, shape, size and rate of every message):

| Message | Direction | Meaning |
| --- | --- | --- |
| `gh-ready` | frame to parent | Frame loaded. Parent finds the card by `e.source` and replies |
| `gh-render` | parent to frame | The interface, its data, the kit, the look (theme, accent, fonts, calm motion), its place and room, and what it remembered |
| `gh-data` | parent to frame | New `data`; the frame redraws in place |
| `gh-look` | parent to frame | Theme, motion, place or room changed |
| `gh-pause` | parent to frame | Rest or go on |
| `gh-ping`, `gh-pong` | both ways | Every 2 seconds while in sight; the answer says how busy the frame was |
| `gh-size`, `gh-more` | frame to parent | Its height, and whether there is more below |
| `gh-action`, `gh-reply`, `gh-change` | frame to parent | An event for the agent, a reply, or a patch of its own data; at most 20 in 10 seconds |
| `gh-remember` | frame to parent | Small state kept for this card in this browser |
| `gh-report` | frame to parent | Its size, what it reads, and anything wrong |
| `gh-escape` | frame to parent | Esc was pressed inside |

How the agent hears: a report becomes op `card.report`. The first one for a card answers the `put_card` or `show_view` that is waiting (`seenAs` in `core/tools.mjs`, only where the host gives `ctx.wait`, so not on the hosted server); a problem also becomes a `problem` event. A saved design is tried out of sight on one open dashboard with its sample at three widths, with long text and with no data (`tryDesign`, op `design.report`).

### Events back to the agent

- Client: `send` / `dismiss` in `cards.js` call `mutate` with op `card.event` or `card.dismiss` (and apply `removeOnAction` and checks locally).
- Server: `applyClientOp` calls `canvas.addEvent` (records `{ id, at, agent (the card's `owner`), cardTitle, delivered: false, cardId, type, action, columnId, itemId, value }`, keeps the last 300, applies `removeOnAction` and checks) and `canvas.removeCard` for dismiss.
- Views: a view ended by the person (op `view.end`), by its time or because its cards are gone adds `{ type: 'view-ended', viewId, by: 'person' or 'time' or 'empty', agent }` for the view's agent.
- Agent: `get_events` (or `check_in`, which includes them) calls `canvas.takeEvents`, filtered to the caller unless `all`, and marks them delivered unless `peek`.

## 11. Extension specifics

### Manifest (`extension/manifest.json`)

- Name "Golden Hour: Calm New Tab", version 1.0.0, `minimum_chrome_version` 116, icons 16/32/48/128 in `extension/icons/` (rendered by `tools/build_icons.swift`).
- `chrome_url_overrides.newtab` = `index.html`. Background service worker `sw.js`. Sandbox page `card.html`. Extension pages CSP `script-src 'self'` (so no inline scripts in `index.html`). Sandbox CSP: see section 10.

Required permissions:

| Permission | Used by |
| --- | --- |
| `geolocation` | `locate` in `extension/js/weather.js` (`navigator.geolocation`); Near me in `extension/js/transit/picker.js`, only on click |
| `alarms` | `extension/sw.js` unblock alarm at timer end |
| `notifications` | No `chrome.notifications` calls. `notify` in `focus.js` uses the web `Notification` API (shown only when the tab is hidden) |
| `identity` | `cloud.js` (signing in to an account) and `spotify.js`, both with `chrome.identity.getRedirectURL` and `launchWebAuthFlow` |
| `storage` | `chrome.storage.local`: the backup in `extension/js/store.js` and the session in `extension/js/cloud.js` |
| `declarativeNetRequest` | Focus site blocker: `extension/sw.js` dynamic block rules. Required, because Chrome does not allow it as an optional permission |
| `offscreen` | `sounds.js` makes `offscreen.html` (reason `AUDIO_PLAYBACK`) to play soundscapes outside the tab. No install warning |

Optional permissions, requested with `ensurePermission` (`extension/js/ui.js`, uses `chrome.permissions.contains` / `request`, must run in a click handler) when a feature is first turned on:

| Permission | Requested by | Used by |
| --- | --- | --- |
| `bookmarks` | Settings toggle `linksOpts.bookmarksBar` (`NEEDS` in `settings.js`) | `extension/js/bookmarks.js` (`getTree`, `onChanged`, `onCreated`, `onRemoved`) |
| `topSites` | Settings toggles `below.launchpad`, `linksOpts.topSitesFolder` | `buildLaunchpad` in `below.js`; Top sites folder in `bookmarks.js` |
| `tabs` | Stash button (`stashTabs` in `focus.js`) | `chrome.tabs.getCurrent`, `query`, `remove`. Restore in `settings.js` uses `chrome.tabs.create`, which needs no permission |

Code that uses these checks for the API object (`chrome.topSites`, `chrome.bookmarks`) and falls back quietly when the permission is missing.

`optional_host_permissions` (`https://*/*`, `http://*/*`) grant nothing by themselves: `extension/js/transit/access.js` asks for one agency's own addresses when the person picks or adds it, and gives them back when they remove it.

Host permissions: the hosted server (the same address as `SERVER` in `cloud.js`), the bridge on localhost and 127.0.0.1:7788, Open-Meteo forecast and geocoding, `calendar.google.com`, `outlook.office365.com`, `outlook.live.com`, `*.icloud.com` (direct ICS fetch), Spotify API and accounts. Images (Wikimedia, Google favicons, Spotify covers) and Google Fonts load as normal page resources. Permission justifications for the store are in `store/LISTING.md`; `PRIVACY.md` is the privacy policy.

### Service worker (`extension/sw.js`)

Messages from `block` in `focus.js`:

- `{ type: 'block', sites, until }`: clears rules with id >= 1000, adds one `block` rule per domain for `main_frame`, sets alarm `unblock` at `until` (timer `endsAt`).
- `{ type: 'unblock' }`: clears the alarm and the rules.
- `chrome.alarms.onAlarm` `unblock` clears the rules.

`block(true)` is sent on `start` in the focus phase; `block(false)` on `exit` and on switching to a break. Nothing is sent unless `focusMode.blockSites` is on and the page runs as the extension.

`chrome.tabs.onRemoved` (no permission needed) sends `{ type: 'sounds.tab-closed', tabId }` to the offscreen document when one is open, so a sound ends the moment the tab that played it closes.

### Sounds across a reload

- Extension: the sound plays in `offscreen.html`, which outlives the tab. Each dashboard connects a `sounds` port and sends `{ type: 'set', seq, id, url, volume, paused, fade }`; the hub answers every port with `{ type: 'state', seq, id, url, paused, volume }` (a page skips answers older than its last `seq`, so the pill never flickers back) or `{ type: 'error' }` to the owner. A reload disconnects the port and the new page connects again well inside `GRACE`, so the sound never stops or starts over. Every Golden Hour tab shows the same sound and can control it; it belongs to the tab that last did. Closing that tab ends it at once; going to another site in it ends it after the grace. Chrome closes an `AUDIO_PLAYBACK` document after 30 s of silence (a long pause, volume 0): the page keeps showing the sound and the next press makes the document again.
- Bridge page: no offscreen documents, so `restoreSounds` restarts the tab's sound from `gh.nowPlaying` on a reload (navigation type `reload` only) with a 0.4 s fade in. A paused sound comes back paused and loads only when pressed.
- Spotify playback is not carried over yet: remote playback keeps playing on its device as before, and the embedded player starts empty.

### Running outside the extension

On the bridge page there is no `chrome.*`: no storage backup, bookmarks bar is skipped, Launchpad falls back to Links, stash and blocker show a toast, `ensurePermission` returns true, Spotify uses a full-page redirect to `http://127.0.0.1:7788/spotify` (`login`, `completeRedirect`), HTML cards use `srcdoc`.

## 12. Recipe: add a new widget or feature

1. **Decide where state lives.** User preference: add a key to `DEFAULT_SETTINGS` in `extension/js/store.js` and change it with `saveSettings`. Something agents should read or write: add a key to `DEFAULT_DATA` and change it only through `mutate(fn, op)`.
2. **Create the module.** `extension/js/<name>.js` with an `init<Name>(container)` that builds DOM with `h` and `iconEl` from `extension/js/ui.js`. Popovers: a `.pop` element inside an `.anchor` wrapper, opened with `toggleOpen` from the button, closed with `dismissible(pop, close, [button])` registered once (or call its returned remover before re-registering). Copy `extension/js/notes.js` as the template.
3. **Place it.** Pass the region from `start()` in `extension/js/app.js` (`topLeft`, `topRight`, `#dock`, `#bottom-left`) and call your init before `applyVisibility()`. Respect the boot order notes in section 5. Add styles in `extension/css/app.css` near similar widgets.
4. **Visibility toggle.** Put `data-widget="<key>"` on the wrapper, add `<key>: true` to `settings.show`, and add `toggle('show.<key>', 'Label')` to the General section in `SECTIONS` in `extension/js/settings.js`. To offer it in onboarding, add a tile to `TILES` in `onboarding.js`; so a view can keep or hide it, add it to `PIECES` in `views.js` and `KEEPABLE` in `core/canvas.mjs`. If it should vanish in focus mode or downtime, add selectors to the `body.focus-mode` and `body.downtime` rules in `app.css` (and a `focusExtras` toggle if users should choose).
5. **Settings section (optional).** Add an entry to `SECTIONS` and `NAV` in `settings.js`, built from `card`, `toggle`, `select`, `seg`, `number`, `text`.
6. **React to changes.** `on('data', render)` for synced data, `on('settings', render)` for preferences. Emit a new bus event only if other modules need it, and add it to section 7.
7. **Sync (if in `data`).** Pick op names like `<thing>.add`, `<thing>.update`. Handle them in `applyClientOp` in `core/dashboard.mjs`, and in the same file add the key to the defaults in `ensure`, to `publicState`, and to `mergeOffline` if offline edits should survive. Use `commit(ctx)` for the person's own data and `save(ctx)` for bookkeeping, so `updatedAt` only marks real changes. Teach the pretend bridge in `tests/ui/stubs.js` the new op too.
8. **Agent control (optional).** In `core/tools.mjs`, add a tool to `TOOLS` (name, `title`, description, `inputSchema`, `annotations`) and a `case` in `callTool` that changes `state` then awaits `commit(ctx)`. Anything it needs from the host goes through `ctx`; nothing about a person may live in a module variable. If a cloud agent with the agent key should reach it, add it to `AGENT_TOOLS` (never for private settings, notes or anything destructive) and to the agent key lists in `CONNECTING.md` and `README.md`; if the prompt should show a command for it, add a line to `COMMANDS` in `core/prompt.mjs`. For on-screen actions with no stored state, return `sendCommand(ctx, { type: '<thing>.do', ... })` and add the `case` to `runCommand` in `extension/js/bridge.js`. Add REST routes in `route` only if non-MCP clients need a specific shape (`POST /api/tools/<name>` already covers every tool), and update `openapi()` (including the `/api/commands` enum) if Custom GPTs should see it.
9. **Shortcut (optional).** Add the key to `shortcuts` in `app.js` (or the module's own keydown listener, skipping inputs and modifiers) and to `HOTKEYS` in `settings.js`.
10. **Chrome APIs.** Prefer `optional_permissions` in `extension/manifest.json`. Request with `ensurePermission(name)` from a click, or add the setting path to `NEEDS` in `settings.js` if a toggle turns it on. Guard calls with `typeof chrome !== 'undefined' && chrome.runtime?.id` (or check the API object) so the bridge page still works. Add the justification to `store/LISTING.md` and update `PRIVACY.md` if new data leaves the device.
11. **Tests.** Add a unit test in `tests/unit/` for bridge or parser logic (start bridges with `tests/unit/bridge-harness.mjs`, never on port 7788), and a UI step in `tests/ui/ui.tests.js` that clicks the new control. Add a fixture to `tests/ui/stubs.js` if it calls a new external API.
12. **Docs.** Update `README.md` (screen table, shortcuts, tool list, project layout), `bridge/AGENT_GUIDE.md` (tool table, formats) if agents use it, `CONNECTING.md` if the connection surface changes, and this file.

## Testing and release

No dependencies to install. Needs Node 18+ and Google Chrome. GitHub Actions (`.github/workflows/tests.yml`) runs the unit and UI suites on every push to main and every pull request, on Ubuntu with Node 22 and the runner's Chrome (`CI` set, so Chrome runs with `--no-sandbox`). Scripts in `package.json`:

| Command | What it runs |
| --- | --- |
| `npm test` | Unit tests, then the UI suite |
| `npm run test:unit` | `node --test 'tests/unit/*.test.mjs'` |
| `npm run test:ui` | `node tests/ui/run.mjs` (add `-- --part 2/4` for one part) |
| `npm run bridge` | `node bridge/server.mjs` |
| `npm run package` | `node scripts/package.mjs` (tests, then zips the committed `extension/`; publishing steps in `store/PUBLISHING.md`) |
| `npm run mac-setup` | `node scripts/mac-setup.mjs`: zip with the committed bridge, core, extension and `setup/Setup.command` for another Mac |

Unit tests (`node:test`):

- `tests/unit/canvas.test.mjs`: cron parsing and next run (also in a time zone: Los Angeles winter and summer, India's half hour, DST nights), card create/update/validate/remove, events going to whoever put a card, TTL pruning, tables and boards (limits, default ids, cleanup, changing kind), events (actions, checks, board clicks, `removeOnAction`, delivered once per agent), schedules and the saved zone, views (layouts, card counts, `keep`, time limits, replacing, ending by time, emptiness and the person, ending by id).
- `tests/unit/routine.test.mjs`: `check_in` in the person's zone, due once at the right time, missed runs once each and marked late, paused and deleted items surviving a resend until the wishes change, pauses for items that are gone let go, a second agent taking over, "wishes changed" once, bad input, the overdue time.
- `tests/unit/core-dashboard.test.mjs`: `core/` alone on an in-memory host (`core-harness.mjs`): nothing from Node in it and nothing in the extension importing it, the Dockerfile and Mac setup shipping it, old states filled in, what `publicState` leaves out, every dashboard op, offline copies, presence, the person's today, `runDue`, the top three.
- `tests/unit/core-tools.test.mjs`: titles and hints on every tool, what the tools answer, MCP without a transport, and two people served in turns and at the same time who never see or change each other.
- `tests/unit/routine-words.test.mjs`: `cronWords`, `clockWords` and `sinceWords` from `extension/js/routine.js`.
- `tests/unit/prompt.test.mjs`: both prompt forms carry every required step and rule; the commands form has a ready-to-run command per tool and the key only inside them; bad forms are refused.
- `tests/unit/ics.test.mjs`: time zones and clock changes, recurrence of every kind with EXDATE, moved and cancelled instances, all-day and overnight events, folded lines, escapes, meeting links, HTML in notes, rules that make no sense, and hostile files ending quickly.
- `tests/unit/dayplan.test.mjs`: a day's events, now/next/later, free gaps, overlap lanes, all-day bars, month and week days, across midnight and clock changes.
- `tests/unit/soundhub.test.mjs`: the offscreen sound hub with a fake engine and clock: what each tab hears, a reload inside the grace, leaving and closing the owner tab, the sound following the last tab, closing when idle, paused and custom scenes, errors to the owner only.
- `tests/unit/transit.test.mjs`, `tests/unit/gtfs.test.mjs`: every transit provider against small hand-made replies, agencies and permissions, the move from CATA-only settings, `checkTransit`, `find_bus_stops`; zip, CSV, service days, headways, protobuf and live updates over the made-up feed in `tests/fixtures/transit.js`.
- `tests/unit/designs.test.mjs`: designs and their limits, patches, panels and where they go, reports, old saved state.
- `tests/unit/designs-bridge.test.mjs`: the same over a real bridge, HTTP and MCP, with a stand-in dashboard on the stream.
- `tests/unit/layout.test.mjs`: the `LAYOUT` allowlist (a name that never becomes blank, an agency and stop but never a key, places and kinds of scene for photos and the old way of choosing them).
- `tests/unit/photos.test.mjs`: the generated photo list (ids, places, credits, licenses, regions, addresses, sizes, how regions are spread), choosing photos, a choice with none, the photo of the day, and choices saved before.
- `tests/unit/bridge-harness.mjs` (not a test file): the shared startup for the bridge tests: start `bridge/server.mjs` on a spare port with a temp `GOLDEN_HOUR_HOME`, wait until it answers, and small request helpers. Never port 7788 or `~/.golden-hour`.
- `tests/unit/bridge.test.mjs`: a real bridge over HTTP and MCP: health, guide, tool list, tasks and goal, top three, cards and client events, schedules, MCP (initialize, tools, resources, an unknown session, stdio forwarding across a restart), `customize`, the agent key (allowed and refused tools, the prompt's commands run as they are), public mode, the time zone, tables and boards, events going to the agent that put a card whatever name it shows, views, the routine, the public address check, offline edits, and security (foreign origins, proxied requests, path traversal, other localhost pages, DNS rebinding).
- `tests/unit/stdio.test.mjs`: a `--stdio` forwarder running next to a real bridge for longer than one housekeeping round never writes over the bridge's `state.json` (about 25 s).
- `tests/unit/day.test.mjs`: a whole agent day against a real bridge with the agent key, sent the way a cloud agent's request arrives: the dashboard saves wishes and its zone; `check_in` asks for a routine; `set_routine`; a restart with `state.json` moved back in time so items come due; `check_in` hands them out (one late); a table and a board go up and a view shows; a dashboard stream sees them; the person ends the view and the agent hears `view-ended` by person; nothing is due the second time. Then one round over MCP (initialize, `check_in`, `put_card`, `show_view`, `clear_view`). It does not depend on the machine's zone, date or time of day.

UI suite (`tests/ui/`):

- `serve.mjs` serves the repo on 127.0.0.1 and, for `/extension/index.html?test`, injects `stubs.js` before the app. Run it alone (`node tests/ui/serve.mjs`, port 7793 by default) and open the printed URL to watch the tests.
- `stubs.js` fakes Open-Meteo forecast and geocoding, the CATA feed (a test adds other addresses with `__ghFetch.push([pattern, answer])`), test calendars, geolocation and `Notification` (denied), has switches for offline and reduced motion, and records uncaught errors in `window.__ghErrors` so the suite fails on them. It also holds a pretend hosted server (`window.__ghCloud`, off by default): with it on, it stands in for `chrome.identity` and `chrome.storage` too, answers sign-in, sync, ops, import, account, agents, sessions, usage and calendar the way `server/` does, can be taken down, filled up or made to forget a session, and lets a test connect an agent or change the state. A request to the live address while it is off is recorded as an error, so no test can reach it. And a pretend bridge (`window.__ghBridge`, off by default, kept in `sessionStorage` across reloads): it answers health, stream, ops, presence, state, calendar sources, the agent prompt, the public address and `GET /api/status` the way `bridge/server.mjs` does, can refuse ops (`failOps`), can be started up or down or with a token, and lets a test act as an agent (`push`, `setRoutine`, `checkIn`) and read what an agent would hear (`events`).
- `runner.html` loads `TESTS` from `ui.tests.js`, which clicks and keys through every control: the onboarding (every scene forward and back, a reload in the middle, signing in, closing the window halfway, no account, each kind of agent, the first check-in arriving, Run setup again, people from before never seeing it, low performance, and at 1280x720 a long name in every font, focus rings only from the keyboard, Done in reach once a long routine arrives, and an agent clearing the name after setup never bringing back the Welcome), clock menu, greeting, goal, below-center switcher, Links, Tasks and the Today board, focus mode, Sounds, Notes, widgets, Focus Stats, weather, calendar, the bus panel, the calendar (each size of the panel, timeline, list, month, details, colors, a link that fails, clocks stopping in a hidden tab), photo controls and peek, quotes, the account (signing in and out, browsers, emails, usage counts, deleting it, being offline, full or signed out from elsewhere, what is sent about calendars and what never is), bringing everything over from a bridge, every settings section (Settings > Agents, also against the pretend bridge: routine rows, pause and delete, a pause the bridge could not take staying paused and sent again, wishes and a draft surviving the bridge going away, the overdue line, copying the prompt, the public address shown and changed, the owner-change toast), shortcuts, agent cards, tables and boards, a wide table staying inside the screen in `normal` and `columns`, every view layout entering, updating, being replaced (also by a `normal` view, the old cards keeping their size) and leaving (the pill, ending on time, missing cards, a `normal` view on a short screen, low performance and reduced motion), HTML cards on the light theme, and Balance.
- `run.mjs` splits the page tests into four parts, runs two headless Chromes at a time (`UI_JOBS=1` on a computer low on memory; the `CHROME` env var overrides the path) with `--dump-dom`, reads base64 results from each page, runs `extension.mjs` alongside (the real extension: sounds, and `signin.mjs`, which signs in through Chrome's own window against a small server on this computer), prints pass/fail and exits 1 on any failure. `--part 2/4` runs one part, which is how GitHub runs them side by side. Every part begins with the first test (a clean setup) and ends with the last, so a test can rely only on that first setup, never on another test. `UI_PARTS=100 npm run test:ui` runs every test on its own, which shows one that leans on another. A Chrome that gets stuck is stopped after 90 seconds and started once more, and the output says so.
- `extension.mjs` loads the real extension into its own headless Chrome over the DevTools pipe (`Extensions.loadUnpacked`, which needs `--enable-unsafe-extension-debugging` and `--remote-debugging-pipe`) and listens to the offscreen player every 40 ms while a tab reloads: a soundscape (with its volume), a paused one, and focus mode's sound never break off or start over; a second tab shows the same sound; closing the tab stops it at once and the document closes; going to another site stops it after the grace.
- The page suite also reloads the bridge-page dashboard with a sound playing, paused, held back by the browser (stub switch `gh-test-hold-audio` in sessionStorage) and in focus mode.

Release:

1. `npm run package` checks that every manifest icon exists and the description is 132 characters or less, runs `npm test` (skip with `--skip-tests`), then zips `extension/` to `dist/golden-hour-<version>.zip`.
2. `store/LISTING.md` has the Web Store copy and permission justifications. Store images live in `store/` (`promo-440x280.png`, `screenshot-1-main.png` to `screenshot-5-settings.png`).
3. `node tools/screenshots.mjs` rebuilds the 1280x800 screenshots with headless Chrome via `tools/screenshots/shot.html` and the test server. `tools/build_icons.swift` renders the icons and promo tile (macOS, `swiftc`). `tools/build_photos.py` rebuilds `extension/js/photos.js`.
4. Host `PRIVACY.md` at a public URL for the listing.

## Known issues

- **Clock skew, with a bridge.** Its sync is "newest `updatedAt` wins" (`onServerState` in `bridge.js`, `PUT /api/state` in `server.mjs`), comparing the browser's clock with the bridge's. With a hosted bridge and a skewed clock, a dashboard can keep pushing its whole copy, or have its offline edits rejected.
- **Offline push is wholesale, with a bridge.** `PUT /api/state` replaces tasks, goal, focus logs, widgets and notes with the client copy when it is newer, so agent changes made while the dashboard was offline are dropped. Cards and schedules are not part of the push. The wishes, the routine and the view are not part of it either: they change only through ops.
- **HTML cards differ by host.** In the extension the sandbox CSP blocks remote scripts; on the bridge page the `srcdoc` frame is not under that CSP, so a card that loads a CDN script works there but not in the extension. `bridge/AGENT_GUIDE.md` tells agents to inline scripts.
- **Two dashboards in two time zones.** The bridge keeps one zone, set by the most recently opened dashboard (presence sends it only when the stream opens or the zone changes). Routine times, "today" on the bridge and schedules follow that one. The dashboard itself shows "Last check-in" times and today's date in the browser's own zone.
- **Rotating the agent key.** There is no button for it. Delete `agentKey` from `config.json`, restart the bridge and copy the prompt again; the old prompt's commands stop working.
- **Side panels on narrow windows.** Around 1000 px wide, the calendar panel and the agent card stack on the right can overlap the top three card in the middle (the top three is 560 px wide and the right column about 300 px). Views keep clear of them; the usual dashboard does not.
- **Fonts for onboarding.** "Make it yours" loads every font from Google Fonts at once so each option can show the greeting in its face. Offline, the options fall back to the system font.
