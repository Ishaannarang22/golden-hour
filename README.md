# Golden Hour

A calm new-tab dashboard for Chrome, built around vivid photography of California and Pennsylvania (pick one state or both). Big Playfair Display clock, a daily main goal, tasks, a focus timer with soundscapes, weather and your calendar. A small local bridge lets ChatGPT, Claude, Friday or any other assistant read and update it over MCP or REST.

## What's on the screen

| Where | What |
| --- | --- |
| Top left | Links, Focus, Sounds (and an optional search box) |
| Top right | Minutes focused today, next calendar event, weather |
| Center | Clock, greeting, "What is your main goal for today?" |
| Bottom left | Settings, photo location. Hover for photographer, license, favorite, pin, previous/next. Rest the pointer on the location for a moment and everything else fades so you see just the photo |
| Bottom center | Quote of the day (a focus mantra during focus mode) |
| Bottom right | Tasks with Today, Inbox and Done |
| Left (optional) | Bus times: the next CATA buses at a State College stop you pick, live. Move and resize it anywhere, and make it taller to see more buses |
| Right (optional) | Calendar: your next events by day, with Join links. Move and resize it anywhere |

**Focus mode** (press F): ring timer with Focus and Break, "I will focus on..." line, automatic breaks, chime, focus stats, mantras, optional blur, site blocker and tab stash.

**Sounds**: rainfall, thunderstorm, ocean, creek, forest, wind, campfire, train, binaural, white, pink and brown noise, all generated in the browser. You can also paste any audio stream URL.

**Spotify**: sign in with your Spotify account inside Sounds, browse your playlists, Liked Songs and recent albums, or search. With Premium the dashboard controls playback on any open Spotify app (play, pause, skip, volume) and shows the current track. Without Premium, or with no Spotify app open, it plays in an embedded Spotify player. Any playlist can be set as your focus playlist so it starts with every focus session.

**Dashboard extras**: clock styles (classic, percent of the day, analog), a switcher under the greeting (your goal, top three, search and links, or next events), a Launchpad of top sites, Focus Stats (click "Focused today" for your week), and Add widgets for world clocks, countdowns and metrics. Notes live in the top left.

**Bus times** (Settings > Bus): a frosted glass panel on the left with the next CATA buses (three until you make it taller) at the State College stop you pick (off until you turn it on; there is no default stop, so pick one in Settings or ask your assistant). It reads CATA's live tracking feed every 15 seconds, counts down to the second, marks buses that are being tracked live and how late they are, and switches between inbound and outbound with one click. Drag its top to move it, drag the bottom-right corner to resize it (drag it down to see more buses, up to ten; double-click the top to put it back), and click the stop name to search for another stop.

**Settings** cover General, Appearance (dark, light, system or photo-matched theme, eight fonts, labels on hover, low performance, contrast boost), Focus Mode (count up, top task in center, what stays visible), Calendar, Mantras (your own, favorites, history, how often they replace the greeting), Photos (history, favorites, upload your own), Quotes (yours, favorites, history), Links & Bookmarks (Chrome bookmarks bar, top sites), Balance (hide work features outside your hours), Weather, Bus, Connections, Data and Help.

**Today board** (press T): a full-screen list of today's tasks, your main goal and today's events.

### Keyboard shortcuts

| Key | Action |
| --- | --- |
| F | Focus mode on or off |
| Space | Pause or resume the timer (in focus mode) |
| T | Today board |
| K | Tasks |
| N | Next photo |
| , | Settings |
| / | Search (when the search box is shown) |
| Esc | Close panels, leave focus mode |

## Photos

102 high-resolution photos from Wikimedia Commons, 63 from California and 39 from Pennsylvania. Pick one state or both in Settings > Photos. California: Yosemite, Big Sur, Point Reyes, the Lost Coast, Tahoe, Mono Lake, Shasta, Death Valley, Joshua Tree, Carrizo Plain, the Golden Gate, San Francisco, Malibu and Los Angeles. Pennsylvania: Pine Creek Gorge, Ricketts Glen, Loyalsock, the Delaware Water Gap, the Poconos, Longwood Gardens, Valley Forge, Penns Valley, Philadelphia and Pittsburgh. They were picked for beauty: golden or blue hour light, atmosphere and clean composition, from about 2,000 candidates, then checked at full size for softness and noise. The build tool refuses anything under 3840 x 2100, and panoramas or portrait shots that would be cropped and stretched to fill the screen. Each photo shows its location, photographer and license. To change the set, edit the `CALIFORNIA` or `PENNSYLVANIA` list in `tools/build_photos.py` and run it again.

## Connecting AI assistants

**Start with [CONNECTING.md](CONNECTING.md)**: how any agent connects over MCP or plain HTTP, how to host the bridge, and the options for the Chrome Web Store, open source and a hosted service. Agents read [bridge/AGENT_GUIDE.md](bridge/AGENT_GUIDE.md) (also served at `/api/guide`) to learn the tools and design system.

Agents can place **cards** anywhere on the dashboard (text, lists, stats, progress, charts, or their own sandboxed HTML UI using the design kit), ask questions with buttons and read the answers, and **schedule** cards, messages and tasks with cron. You manage all of it in Settings > Agents.

The bridge stores tasks and the main goal in `~/.golden-hour/state.json` and pushes every change to open dashboards instantly. Assistants get these MCP tools:

`get_guide`, `put_card`, `remove_card`, `list_cards`, `get_events`, `schedule`, `list_schedules`, `cancel_schedule`, `get_dashboard`, `list_tasks`, `add_tasks`, `update_task`, `complete_task`, `delete_task`, `clear_completed`, `set_main_goal`, `complete_main_goal`, `set_top_tasks`, `get_calendar`, `start_focus`, `stop_focus`, `play_sound`, `stop_sound`, `play_spotify`, `stop_spotify`, `set_metric`, `add_countdown`, `add_note`, `list_notes`, `next_photo`, `show_message`, `show_today_board`, `get_layout`, `customize`, `find_bus_stops`

With `customize`, a connected assistant can shape the screen for you: show or hide any piece, move the glass panels, set the bus stop, and change the theme, font, clock and photos. Ask it in your own words, like "show my calendar on the right and hide the quote". Connections, tokens and other private settings stay out of its reach.

Tasks added by an assistant carry a small label (ChatGPT, Claude, Friday) so you can tell where they came from.

### Claude Desktop, Claude Code, Friday (stdio)

Add this MCP server (use the absolute path to this folder):

```json
{
  "mcpServers": {
    "golden-hour": {
      "command": "node",
      "args": ["/path/to/golden-hour/bridge/server.mjs", "--stdio"]
    }
  }
}
```

For Claude Code:

```bash
claude mcp add golden-hour -- node /path/to/golden-hour/bridge/server.mjs --stdio
```

If a bridge is already running, the stdio process forwards to it, so everything stays in one place.

### ChatGPT

**Top three tasks, updated every hour.** The ChatGPT desktop app can keep the three tasks under the greeting up to date on a schedule, while your Mac is on and the app is open. [CONNECTING.md](CONNECTING.md) has the steps and the prompt.

ChatGPT on the web needs a public HTTPS address, so start the bridge with a tunnel (requires `cloudflared`):

```bash
node bridge/server.mjs --tunnel
```

It prints an MCP URL that ends in your access token. In ChatGPT, turn on developer mode (Settings, Apps & Connectors, Advanced), create a connector, paste that URL and choose no authentication. The token in the path is what protects it, so keep the URL private. The tunnel URL changes each time it restarts.

For a Custom GPT, use `https://<tunnel>/openapi.json` as the Actions schema with Bearer authentication and the same token.

### Spotify setup

1. Load the extension, open Sounds, then the Spotify tab. It shows the exact Redirect URI to use.
2. At developer.spotify.com/dashboard, create an app, tick Web API, and add that Redirect URI. For the bridge page also add `http://127.0.0.1:7788/spotify`.
3. Paste the app's Client ID into the Spotify tab and click Log in with Spotify.

Sign-in uses PKCE, so no client secret is stored anywhere. Assistants can then use `play_spotify` (for example "play my Deep Focus playlist") and `stop_spotify`.

### REST

Local requests need no token unless the bridge runs with `--public`. Remote requests need `Authorization: Bearer <token>`. The token is printed at startup and saved in `~/.golden-hour/config.json`.

```bash
curl -X POST localhost:7788/api/tasks -H 'Content-Type: application/json' -d '{"title":"Book flights","list":"today"}'
curl -X POST localhost:7788/api/commands -H 'Content-Type: application/json' -d '{"type":"focus.start","minutes":50,"intent":"Write the essay"}'
```

### Security

- The bridge listens on 127.0.0.1 only.
- Requests from web pages are refused unless they come from the extension or localhost, so a website cannot quietly edit your tasks.
- Anything arriving through the tunnel must carry the token.

## Calendar

Settings, Calendar: paste a private iCal link.

- Google Calendar: open settings for a calendar, then copy "Secret address in iCal format".
- Outlook: Settings, Calendar, Shared calendars, Publish a calendar, then copy the ICS link.

Turn on the calendar panel in Settings, Calendar to keep your next five events on the dashboard in a frosted glass panel on the right. Drag the top to move it and the corner to resize it.

Recurring events, time zones, exceptions and moved meetings are handled, and meeting links show a Join button.

## Project layout

```
extension/            Chrome extension (also served by the bridge at http://localhost:7788)
  index.html          page skeleton
  css/app.css         all styles
  js/app.js           entry point
  js/background.js    photos, rotation, credits, peek
  js/clock.js         clock, greeting, name prompt
  js/goal.js          main goal
  js/top.js           top three tasks, set by an agent
  js/tasks.js         tasks panel
  js/focus.js         focus mode, timer, site blocker, tab stash
  js/sounds.js        Web Audio soundscapes
  js/soundsui.js      Sounds panel, Spotify tab and now-playing pill
  js/spotify.js       Spotify sign-in (PKCE) and Web API
  js/weather.js       Open-Meteo weather
  js/calendar.js      upcoming events
  js/ics.js           iCal parser (shared with the bridge)
  js/settings.js      settings panel
  js/appearance.js    themes, fonts, comfort options
  js/mantras.js       mantras
  js/balance.js       Balance mode
  js/notes.js         notes
  js/bookmarks.js     Chrome bookmarks bar
  js/below.js         switcher under the greeting, Launchpad
  js/stats.js         Focus Stats
  js/widgets.js       world clocks, countdowns, metrics
  js/panel.js         movable, resizable glass panels
  js/agenda.js        calendar panel
  js/transit.js       bus times panel
  js/cata.js          CATA live departures feed
  js/userphotos.js    your uploaded photos (IndexedDB)
  js/board.js         full-screen Today board
  js/bridge.js        sync with the local bridge
  sw.js               service worker for the site blocker
setup/Setup.command   sets everything up on another Mac (npm run mac-setup)
bridge/status.html    status page at /status
bridge/server.mjs     REST + live updates + MCP, no dependencies
bridge/canvas.mjs     agent cards, events, schedules (cron)
bridge/AGENT_GUIDE.md what agents read: tools, card formats, design system
extension/card.html   sandboxed frame for agent HTML cards
extension/css/kit.css design kit for agent UI
extension/js/cards.js renders agent cards
Dockerfile            hosted bridge
tools/build_photos.py rebuilds js/photos.js from Wikimedia Commons
tools/build_icons.swift icons and the store promo tile
tools/screenshots.mjs store screenshots (headless Chrome)
tests/                unit tests (node:test) and the UI suite (headless Chrome)
scripts/package.mjs   tests, then zips the committed extension/ for the Web Store
docs/MAP.md           map of every screen, control, module, event and route
store/LISTING.md      Web Store listing copy and permission justifications
store/PUBLISHING.md   first upload, moving each Mac over, and updates
PRIVACY.md            privacy policy
```

## Tests

No dependencies to install. You need Node 18+ and Google Chrome.

```bash
npm test
```

Unit tests cover agent cards, events, cron schedules, the iCal parser, the CATA departures parser, and the bridge over HTTP and MCP (including its security checks). The UI suite opens the dashboard in headless Chrome and clicks through every control: onboarding, clock menu, greeting, goal, the area under the greeting, Links, Tasks and the Today board, focus mode, Sounds, Notes, widgets, Focus Stats, weather, calendar, photo controls and peek, quotes, every settings section, keyboard shortcuts, agent cards, Balance mode and bus times. To watch it run, start `node tests/ui/serve.mjs` and open the printed URL. Both suites run on GitHub for every push and pull request.

## Publish to the Chrome Web Store

Publish it as an unlisted item so every Mac installs it from one link and updates by itself. [store/PUBLISHING.md](store/PUBLISHING.md) has the steps for the first upload, moving each Mac from the unpacked copy, and each update.

1. `npm run package` runs every test, then writes `dist/golden-hour-<version>.zip` from the committed `extension/` folder.
2. Upload the zip in the Chrome Web Store developer dashboard and paste the copy, screenshots and permission justifications from `store/LISTING.md`.
3. Privacy policy URL for the listing: https://gist.github.com/Ishaannarang22/60ef565f4714fb3bcf8701eb0a73251b (public copy of `PRIVACY.md`).

## Run it

1. In Chrome, open `chrome://extensions`, turn on Developer mode, click "Load unpacked" and choose the `extension` folder. Open a new tab.
2. Optional, for AI agents: start the bridge (Node 18 or newer), then turn it on in Settings > Connections. It is off by default.

```bash
node bridge/server.mjs
```

3. Optional: with the bridge running, open http://127.0.0.1:7788 in any browser for a full-screen dashboard, for example on a second monitor.
