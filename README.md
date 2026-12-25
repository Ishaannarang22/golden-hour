# Golden Hour

A calm new-tab dashboard for Chrome, built around vivid photography of California and Pennsylvania (pick one state or both). Big Playfair Display clock, a daily main goal, tasks, a focus timer with soundscapes, weather and your calendar. A small local bridge lets ChatGPT, Claude, a Dot or any other agent read and update it over MCP or REST, and your own agent can keep it useful through your day: a morning update when you start, your work board during the day, a wrap-up in the evening. The dashboard never thinks for itself; your agent decides what it shows and when.

## What's on the screen

| Where | What |
| --- | --- |
| Top left | Links, Focus, Sounds (and an optional search box) |
| Top right | Minutes focused today, next calendar event, weather |
| Center | Clock, greeting, and one choice under the greeting: your main goal, the top three, search and links, or next events |
| Bottom left | Settings, photo location. Hover for photographer, license, favorite, pin, previous/next. Rest the pointer on the location for a moment and everything else fades so you see just the photo |
| Bottom center | Quote of the day (a focus mantra during focus mode) |
| Bottom right | Tasks with Today, Inbox and Done |
| Left (optional) | Bus times: the next departures from your stop, live, for almost any transit agency. Move and resize it anywhere, and make it taller to see more |
| Right (optional) | Calendar: the next event, your day or your week, depending on how big you make it, with Join buttons. Move and resize it anywhere |
| Right middle | Cards your agent puts up, three at a time |
| Whole screen (for a while) | A view your agent shows, like a morning update alone on screen, with "Back to my dashboard" at the top |

**First run**: a short, scenic setup, one photo per step. Your name (the only thing it needs), what you want on your screen, the look (theme, font, photos), bringing your agent, your day in your own words, and one prompt to hand it all to your agent. It ends with "Welcome, Sam." and the dashboard assembling piece by piece. Skip setup is there from the second step on, and Settings > General > Run setup again brings it back. A reload in the middle picks up where you were.

**Focus mode** (press F): ring timer with Focus and Break, "I will focus on..." line, automatic breaks, chime, focus stats, mantras, optional blur, site blocker and tab stash.

**Sounds**: rainfall, thunderstorm, ocean, creek, forest, wind, campfire, train, binaural, white, pink and brown noise, all generated in the browser. You can also paste any audio stream URL.

**Spotify**: sign in with your Spotify account inside Sounds, browse your playlists, Liked Songs and recent albums, or search. With Premium the dashboard controls playback on any open Spotify app (play, pause, skip, volume) and shows the current track. Without Premium, or with no Spotify app open, it plays in an embedded Spotify player. Any playlist can be set as your focus playlist so it starts with every focus session.

**Dashboard extras**: clock styles (classic, percent of the day, analog), a switcher under the greeting (your goal, top three, search and links, or next events), a Launchpad of top sites, Focus Stats (click "Focused today" for your week), and Add widgets for world clocks, countdowns and metrics. Notes live in the top left.

**Bus times** (Settings > Bus): a frosted glass panel on the left with the next departures from your stop (three until you make it taller). It is off until you turn it on. Pick your agency, then find your stop by name or with Near me.

- **On the list, no key needed:** Boston, Seattle, Minneapolis, Denver, State College, Halifax, Edmonton, Kraków, Vilnius, Tokyo (Toei Bus), Jakarta, Brisbane, Adelaide and Wellington. Tokyo, Jakarta and Wellington show the timetable; the others add live times.
- **Add your own:** any agency with a GTFS timetable link (live times and a key are optional), an InfoPoint bus tracker, or a OneBusAway server and key.
- **No public data at all?** Pick "My AI agent" and the panel shows the departures your agent sends, with how old they are.

It counts down to the second, marks what is tracked live and how late it is, and switches direction with one click where the agency names its stops that way. Chrome asks before the page reads a new agency's address, and only for that address. Drag the panel's top to move it, drag the bottom-right corner to resize it (down to see more, up to ten; double-click the top to put it back), and click the stop name to change stop or agency.

**Settings** cover General (including Run setup again), Appearance (dark, light, system or photo-matched theme, eight fonts, labels on hover, low performance, contrast boost), Focus Mode (count up, top task in center, what stays visible), Calendar, Mantras (your own, favorites, history, how often they replace the greeting), Photos (history, favorites, upload your own), Quotes (yours, favorites, history), Links & Bookmarks (Chrome bookmarks bar, top sites), Balance (hide work features outside your hours), Weather, Bus, Agents (your day, your agent's routine, the prompt for your agent, and every card and schedule agents placed), Connections, Data and Help.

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

The bridge keeps your tasks, goal, the cards agents put up, your day and your agent's routine in `~/.golden-hour/state.json`, and pushes every change to open dashboards instantly.

### Hand your screen to your agent

Golden Hour is a display. Your own agent (ChatGPT, Claude, a Dot) has the context, so it decides what your screen shows and when. Setting that up takes three things, and the onboarding walks through all of them:

1. **Your day.** In your own words, what your screen should do for you, for example "a morning update when I start, my work board during work hours, an evening wrap-up". Tap a suggestion or type it. You can change it any time in Settings > Agents.
2. **The routine.** Your agent turns your day into a routine: a short list of times (in your time zone) and what to do at each. It lives on the bridge, so you see it in Settings > Agents in plain words ("Weekdays at 7:30 AM: Morning update") and can pause or delete any item. Your agent keeps your pauses and deletions when it writes the routine again.
3. **One check-in.** Your agent creates one recurring task on its own platform that calls `check_in` every 15 minutes (or the shortest it is allowed, at most 30). Each check-in returns the time, your day and whether it changed, what is due, the dashboard, the current view and what you did since (checks, board clicks, dismissals). If nothing is due, it changes nothing.

All of that comes from one prompt, generated by the bridge with the right address and key, in two forms:

- **Tools**, for ChatGPT, Claude or another app on this computer, or a connector. It starts with how to connect, filled in with this bridge's address and port: the command for Claude Code or Codex, the settings for Claude Desktop, the ChatGPT app or Cursor, and a plain command for an agent without MCP. Paste it into a new chat.
- **Commands**, for a Dot or another agent in the cloud. It holds ready-to-run `curl` commands with your public address and your agent key, so give it only to your agent. The bridge checks the public address reaches it before saving it. A `localhost` or `127.0.0.1` address is accepted too, and Golden Hour says it works only for an agent on this computer.

Copy either form in the last onboarding step or in Settings > Agents, which also shows the saved public address and lets you change it. On the command line, `node bridge/server.mjs --dot https://<your public address>` prints the commands form. When the first check-in arrives, the onboarding's live line turns into "ChatGPT set up a routine of 5 items" (with your agent's name) and the list. If your agent stops checking in while something is due, a quiet line says so in Settings > Agents and on the status page, never on the main screen. If another agent writes the routine, it takes over and a small note tells you. Your day, pauses and deletes you make while the bridge is away wait in the browser and reach it once it is back.

### What agents can show

- **Cards** anywhere on the dashboard: text, lists, stats, progress, charts, tables, boards, or any interface the agent invents (see Designs). They can ask questions with buttons and read the answers, and **schedule** cards, messages and tasks with cron.
- **Designs**: your agent writes its own interface once and then only sends new data. Improve it and every card using it follows. A few come ready to use or copy: a work board, one big project, replies waiting, a day plan, the day as the sun's way across the sky, a choice to make, and one step at a time.
- **Any place, any size**: updates on the right, the center, or a free panel you can drag and resize. Your choice wins and is remembered.
- **Tables**: up to 8 columns and 50 rows of plain text, like tasks with an owner and a due date.
- **Boards**: up to 5 columns (Not started, In progress, Done) with up to 30 items each. Clicking an item tells your agent which one. Text from agents in tables and boards always shows as text.
- **Views**: your agent can take the whole screen for a while. `single` is one large card alone on screen, like a morning update. `columns` is 2 to 4 cards side by side, like a work board next to your top three. `normal` is your usual dashboard with only some pieces kept. `full` gives one card the whole screen, and `grid` arranges up to 8 the way your agent draws it. The dashboard drifts out and the cards rise in. A "Back to my dashboard" pill is always at the top, and every view ends by itself within 12 hours.
- **Your screen itself**, with `customize`: show or hide any piece, move the glass panels, set the transit agency and stop, and change the theme, font, clock and photos. Ask in your own words, like "show my calendar on the right and hide the quote". Connections, tokens and other private settings stay out of its reach.

You manage all of it in Settings > Agents: hide an agent's cards, turn off custom interfaces, delete designs, look back at earlier updates, remove cards and cancel schedules. Tasks added by an assistant carry a small label (ChatGPT, Claude, Friday) so you can tell where they came from.

### Tools

`check_in`, `set_routine`, `get_guide`, `put_card`, `remove_card`, `list_cards`, `show_view`, `clear_view`, `get_events`, `schedule`, `list_schedules`, `cancel_schedule`, `get_dashboard`, `list_tasks`, `add_tasks`, `update_task`, `complete_task`, `delete_task`, `clear_completed`, `set_main_goal`, `complete_main_goal`, `set_top_tasks`, `get_calendar`, `start_focus`, `stop_focus`, `play_sound`, `stop_sound`, `play_spotify`, `stop_spotify`, `set_metric`, `add_countdown`, `add_note`, `list_notes`, `next_photo`, `show_message`, `show_today_board`, `get_layout`, `customize`, `find_bus_stops`, `set_departures`

### The agent key

A cloud agent uses its own key instead of the bridge token, as a Bearer header on `POST /api/tools/<name>` only. It can keep your screen: `get_guide`, `get_dashboard`, `check_in`, `set_routine`, `put_card`, `remove_card`, `list_cards`, `get_events`, `show_view`, `clear_view`, `set_top_tasks`, `get_layout`, `customize`, `find_bus_stops`, `set_departures`, `list_tasks`, `add_tasks`, `update_task`, `complete_task`, `set_main_goal`, `set_metric`, `add_countdown`, `get_calendar` and `show_message`. It can't read notes, delete tasks, schedule, control focus, sounds or Spotify, read raw state or fetch the prompt, and it doesn't work over MCP. If it leaks, delete `agentKey` from `~/.golden-hour/config.json`, restart the bridge and copy the prompt again.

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

### A Dot or another cloud agent

A cloud agent needs a public HTTPS address that reaches the bridge on a Mac that stays on, for example a Tailscale Funnel, with the bridge in public mode so every request needs a key. With Tailscale on that Mac, the onboarding's "Bring your agent" step (Commands) and Settings > Agents find the address and turn it on in one click; any other address you can paste there. Then copy the commands form of the prompt and send it to your agent. [CONNECTING.md](CONNECTING.md) has the steps, and `npm run mac-setup` builds one file that sets up another Mac.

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
- Requests from web pages are refused unless they come from the extension or localhost, so a website cannot quietly edit your tasks. A local request without the token must also be addressed to `localhost` or `127.0.0.1`, which stops sites that point their own name at your computer.
- Anything arriving through the tunnel or a public address must carry the token, or the agent key for the tools on its list.
- The prompt, which can hold the agent key, goes only to the extension and the bridge's own pages, never to other pages on `localhost`. The bridge token is never in it.
- A public address is checked before it is saved: the bridge asks it for a one-time value without sending any secret, and refuses an address that would let requests in without the token.

## Calendar

Settings, Calendar: paste a private iCal link.

- Google Calendar: open settings for a calendar, then copy "Secret address in iCal format".
- Outlook: Settings, Calendar, Shared calendars, Publish a calendar, then copy the ICS link.

Turn on the calendar panel in Settings, Calendar to keep your day on the dashboard in a frosted glass panel. Drag the top to move it and the corner to resize it. It shows more as it grows: the next event with a countdown, today as a list with your free time, a day on a timeline, then several days or the week. Click the date to pick another day from a month, and an event for its place, notes and links. Each calendar has a color you can change in Settings.

Recurring events, time zones, exceptions and moved meetings are handled, and meeting links show a Join button.

## Project layout

```
extension/            Chrome extension (also served by the bridge at http://localhost:7788)
  index.html          page skeleton
  card.html           sandboxed frame for interfaces agents wrote
  css/app.css         all styles
  css/kit.css         design kit for agent UI
  js/app.js           entry point and boot order
  js/store.js         settings, synced data, event bus
  js/ui.js            DOM helper, icons, toasts, popovers
  js/onboarding.js    first-run setup, seven scenes
  js/photos.js        the photo list (generated by tools/build_photos.py)
  js/background.js    photos, rotation, credits, peek
  js/clock.js         clock and greeting
  js/goal.js          main goal
  js/quote.js         quote of the day (quotes.js holds the quotes)
  js/links.js         Links popover and search box
  js/top.js           top three tasks, set by an agent
  js/tasks.js         tasks panel
  js/focus.js         focus mode, timer, site blocker, tab stash
  js/sounds.js        Web Audio soundscapes
  js/soundsui.js      Sounds panel, Spotify tab and now-playing pill
  js/spotify.js       Spotify sign-in (PKCE) and Web API
  js/weather.js       Open-Meteo weather
  js/calendar.js      next-event tile and calendar popover
  js/events.js        the one source of calendar events
  js/dayplan.js       calendar arithmetic: gaps, overlaps, days
  js/calview.js       the pieces every calendar view is made of
  js/ics.js           iCal parser (shared with the bridge)
  js/settings.js      settings panel, including Agents (your day, the routine, the prompt)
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
  js/transit/         agencies, the readers for each kind of feed, the agency and stop picker
  js/userphotos.js    your uploaded photos (IndexedDB)
  js/board.js         full-screen Today board
  js/cards.js         agent cards, tables and boards
  js/views.js         views: an agent's whole-screen layouts and the way back
  js/routine.js       routine times in plain words
  js/layout.js        what agents may change on the screen
  js/bridge.js        sync with the bridge
  sw.js               service worker for the site blocker
core/                 the dashboard logic, with no HTTP, files or accounts, so any server can run it
  dashboard.mjs       the state, what dashboards send, the overview, timed work
  tools.mjs           the tools agents call
  mcp.mjs             MCP messages, without a transport
  canvas.mjs          agent cards, events, views, schedules
  routine.mjs         your day, the routine, what's due, check-ins
  prompt.mjs          the prompt that hands your screen to your agent
  time.mjs, ids.mjs   time zones and cron, short ids
bridge/server.mjs     runs core on your computer: REST, live updates, MCP, storage. No dependencies
bridge/status.html    status page at /status
bridge/AGENT_GUIDE.md what agents read: tools, card formats, views, the routine, design system
server/               the hosted server: sync, agent tools, sign-in, website, emails (see server/README.md)
setup/Setup.command   sets everything up on another Mac (npm run mac-setup)
Dockerfile            hosted bridge
tools/build_photos.py rebuilds js/photos.js from Wikimedia Commons
tools/build_icons.swift icons and the store promo tile
tools/screenshots.mjs store screenshots (headless Chrome)
tests/unit/           unit tests and a real bridge over HTTP and MCP (node:test)
tests/ui/             the UI suite in headless Chrome, with a pretend bridge
scripts/package.mjs   tests, then zips the committed extension/ for the Web Store
docs/MAP.md           map of every screen, control, module, event and route
docs/onboarding-design.md, docs/onboarding-plan.md  the design and build plan for onboarding, views and routines
store/LISTING.md      Web Store listing copy and permission justifications
store/PUBLISHING.md   first upload, moving each Mac over, and updates
PRIVACY.md            privacy policy
```

## Tests

No dependencies to install. You need Node 18+ and Google Chrome.

```bash
npm test
```

Unit tests cover agent cards, tables and boards, views, events, cron schedules in your time zone (including DST nights), the routine and check-ins, the agent prompt, the iCal parser, the calendar arithmetic, every transit reader (timetables, live updates and an agent's own times), and the bridge over HTTP and MCP (including its security checks and the agent key). One test plays a whole agent day against a real bridge: your day, the first check-in, the routine, items coming due, cards and a view, you ending the view, and the agent hearing it. The UI suite opens the dashboard in headless Chrome and clicks through every control: the onboarding (forward and back, a reload in the middle, with and without a bridge), clock menu, greeting, goal, the area under the greeting, Links, Tasks and the Today board, focus mode, Sounds, Notes, widgets, Focus Stats, weather, calendar, photo controls and peek, quotes, every settings section including Agents, keyboard shortcuts, agent cards, tables and boards, every view entering and leaving, Balance mode and bus times. A pretend bridge in `tests/ui/stubs.js` stands in for the real one. To watch it run, start `node tests/ui/serve.mjs` and open the printed URL. Both suites run on GitHub for every push and pull request.

## Publish to the Chrome Web Store

Publish it as an unlisted item so every Mac installs it from one link and updates by itself. [store/PUBLISHING.md](store/PUBLISHING.md) has the steps for the first upload, moving each Mac from the unpacked copy, and each update.

1. `npm run package` runs every test, then writes `dist/golden-hour-<version>.zip` from the committed `extension/` folder.
2. Upload the zip in the Chrome Web Store developer dashboard and paste the copy, screenshots and permission justifications from `store/LISTING.md`.
3. Privacy policy URL for the listing: https://gist.github.com/Ishaannarang22/60ef565f4714fb3bcf8701eb0a73251b (public copy of `PRIVACY.md`).

## Run it

1. In Chrome, open `chrome://extensions`, turn on Developer mode, click "Load unpacked" and choose the `extension` folder. Open a new tab and the setup starts.
2. Optional, for AI agents: start the bridge (Node 18 or newer). The setup's "Bring your agent" step finds it and turns sync on; you can also turn it on in Settings > Connections. It is off until then.

```bash
node bridge/server.mjs
```

3. Optional: with the bridge running, open http://127.0.0.1:7788 in any browser for a full-screen dashboard, for example on a second monitor.

Made by [Ishaan Narang](https://ishaannarang.xyz).
