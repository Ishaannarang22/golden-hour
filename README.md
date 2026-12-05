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
| Left (optional) | Bus times: the next CATA buses at a State College stop, live. Move and resize it anywhere, and make it taller to see more buses |
| Right (optional) | Calendar: your next events by day, with Join links. Move and resize it anywhere |

**Focus mode** (press F): ring timer with Focus and Break, "I will focus on..." line, automatic breaks, chime, focus stats, mantras, optional blur, site blocker and tab stash.

**Sounds**: rainfall, thunderstorm, ocean, creek, forest, wind, campfire, train, binaural, white, pink and brown noise, all generated in the browser. You can also paste any audio stream URL.

**Spotify**: sign in with your Spotify account inside Sounds, browse your playlists, Liked Songs and recent albums, or search. With Premium the dashboard controls playback on any open Spotify app (play, pause, skip, volume) and shows the current track. Without Premium, or with no Spotify app open, it plays in an embedded Spotify player. Any playlist can be set as your focus playlist so it starts with every focus session.

**Dashboard extras**: clock styles (classic, percent of the day, analog), a switcher under the greeting (your goal, top three, search and links, or next events), a Launchpad of top sites, Focus Stats (click "Focused today" for your week), and Add widgets for world clocks, countdowns and metrics. Notes live in the top left.

**Bus times** (Settings > Bus): a frosted glass panel on the left with the next CATA buses (three until you make it taller) at any State College stop, Vairo Blvd at The Pointe by default. It reads CATA's live tracking feed every 15 seconds, counts down to the second, marks buses that are being tracked live and how late they are, and switches between inbound and outbound with one click. Drag its top to move it, drag the bottom-right corner to resize it (drag it down to see more buses, up to ten; double-click the top to put it back), and click the stop name to search for another stop.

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

**The easy way is the hosted plugin.** In Settings > Connections, sign in with Google, then add `https://golden.ishaannarang.xyz/mcp` as a custom connector in Claude or in ChatGPT developer mode. Your tasks, goal and cards sync through your account, so assistants work even when your Mac is asleep, and schedules run in the cloud. It never receives your calendar links or Spotify sign-in. The website, privacy policy, terms and support page are at https://golden.ishaannarang.xyz.

**Advanced: the local bridge.** [CONNECTING.md](CONNECTING.md) covers how any agent connects over MCP or plain HTTP, and how to host the bridge yourself. Only one sync runs at a time: the bridge or the cloud. Agents read [bridge/AGENT_GUIDE.md](bridge/AGENT_GUIDE.md) (also served at `/api/guide`) to learn the tools and design system.

Agents can place **cards** anywhere on the dashboard (text, lists, stats, progress, charts, or their own sandboxed HTML UI using the design kit), ask questions with buttons and read the answers, and **schedule** cards, messages and tasks with cron. You manage all of it in Settings > Agents.

The bridge stores tasks and the main goal in `~/.golden-hour/state.json` and pushes every change to open dashboards instantly. Assistants get these MCP tools:

`get_guide`, `put_card`, `remove_card`, `list_cards`, `get_events`, `schedule`, `list_schedules`, `cancel_schedule`, `get_dashboard`, `list_tasks`, `add_tasks`, `update_task`, `complete_task`, `delete_task`, `clear_completed`, `set_main_goal`, `complete_main_goal`, `set_top_tasks`, `get_calendar`, `start_focus`, `stop_focus`, `play_sound`, `stop_sound`, `play_spotify`, `stop_spotify`, `set_metric`, `add_countdown`, `add_note`, `list_notes`, `next_photo`, `show_message`, `show_today_board`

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
core/                 shared by the bridge and the cloud, no node: or cloudflare: imports
  canvas.mjs          agent cards, events, schedules (cron)
  dashboard.mjs       state, ops, the tool list (TOOLS) and what each tool does
  mcp.mjs             MCP request handling and server instructions
  ids.mjs, time.mjs   ids from crypto.getRandomValues, date helpers
cloud/src/            Cloudflare Worker: OAuth, the UserDash Durable Object, sync, limits
cloud/scripts/smoke.mjs  end-to-end check of the Worker (npm run smoke)
extension/js/cloud.js    sync with the cloud over a WebSocket
extension/js/remote.js   commands and presence shared by the bridge and the cloud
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
store/DIRECTORIES.md  listing copy and checklist for the Claude and OpenAI directories
cloud/public/         website, privacy policy, terms and support pages
```

## Tests

No dependencies to install. You need Node 18+ and Google Chrome.

```bash
npm test
```

Unit tests cover agent cards, events, cron schedules, the iCal parser, the CATA departures parser, and the bridge over HTTP and MCP (including its security checks). The `core-*` tests cover the shared dashboard core (ops, tools, MCP and time zones), the `cloud-*` tests cover the Worker's sign-in, sessions, sync protocol, merge and storage with a fake environment, and `store-directories` checks the tool table in `store/DIRECTORIES.md`. The Worker and its Durable Object are tested end to end by `cloud/scripts/smoke.mjs` against `wrangler dev` (see Cloud service). The UI suite opens the dashboard in headless Chrome and clicks through every control: onboarding, clock menu, greeting, goal, the area under the greeting, Links, Tasks and the Today board, focus mode, Sounds, Notes, widgets, Focus Stats, weather, calendar, photo controls and peek, quotes, every settings section, keyboard shortcuts, agent cards, Balance mode and bus times. To watch it run, start `node tests/ui/serve.mjs` and open the printed URL.

## Publish to the Chrome Web Store

Publish it as an unlisted item so every Mac installs it from one link and updates by itself. [store/PUBLISHING.md](store/PUBLISHING.md) has the steps for the first upload, moving each Mac from the unpacked copy, and each update.

1. `npm run package` runs every test, then writes `dist/golden-hour-<version>.zip` from the committed `extension/` folder.
2. Upload the zip in the Chrome Web Store developer dashboard and paste the copy, screenshots and permission justifications from `store/LISTING.md`.
3. Privacy policy URL for the listing: https://golden.ishaannarang.xyz/privacy (served from `cloud/public/privacy.html`).

## Cloud service

The hosted plugin at https://golden.ishaannarang.xyz is a Cloudflare Worker with one Durable Object per Google user. It does what the local bridge does, but it is always on: the extension keeps a WebSocket open to sync tasks, goal, cards and notes, and Claude or ChatGPT call the same tools over MCP at `/mcp`. Sign-in uses Google with the scopes `openid email profile` only.

Where things live:

- `core/`: the dashboard logic and MCP handling, shared with the bridge.
- `cloud/src/`: the Worker. `index.mjs` routes, `auth.mjs` and `consent.html.mjs` handle sign-in and the connector consent page, `user-dash.mjs` is the Durable Object, and `sync.mjs`, `storage.mjs`, `merge.mjs` and `limits.mjs` support it.
- `cloud/public/`: the website, privacy policy, terms and support pages, plus the icon.

### Develop locally

```bash
cd cloud
npm install
npx wrangler dev
```

Create `cloud/.dev.vars` (git-ignored) with exactly these lines. The Google values are placeholders, because the smoke test never signs in with Google:

```
PUBLIC_ORIGIN=http://localhost:8787
EXTENSION_IDS=abcdefghijklmnopabcdefghijklmnop
GOOGLE_CLIENT_ID=dev-google-client-id
GOOGLE_CLIENT_SECRET=dev-google-client-secret
```

With `wrangler dev` running, `npm run smoke` in `cloud/` checks sign-in sessions, sync, MCP, limits and account deletion end to end.

### Deploy

These steps are yours to run, from `cloud/`:

1. Make sure the Cloudflare zone for `ishaannarang.xyz` is active. `wrangler.jsonc` serves the Worker at `golden.ishaannarang.xyz`.
2. In Google Cloud Console, create an OAuth consent screen and a Web OAuth client. The redirect URI is `https://golden.ishaannarang.xyz/callback` and the scopes are `openid email profile`.
3. Store the client's secrets: `npx wrangler secret put GOOGLE_CLIENT_ID`, then `npx wrangler secret put GOOGLE_CLIENT_SECRET`.
4. Create the OAuth store: `npx wrangler kv namespace create OAUTH_KV`, and put the id it prints in `wrangler.jsonc` under `kv_namespaces`.
5. `npx wrangler deploy`.
6. `npm run smoke -- https://golden.ishaannarang.xyz` runs the public checks against production.

`EXTENSION_IDS` in `wrangler.jsonc` lists the extension ids allowed to sign in, comma-separated. It starts with the pinned dev id `moebefmmgjkahejhjffdgnbofgidegpp`.

The Workers free plan allows 1,000 KV writes a day. Every sign-in, and every token exchange or refresh by a connected assistant, writes to KV, so the free plan covers testing only. The paid Workers plan ($5 a month) is needed before submitting to the directories. Changing plans is your decision.

### Release order

The privacy page is the extension's privacy policy, and it promises to be updated before any data change. So publish in this order:

1. Deploy the Worker, so the pages go live.
2. Upload an extension build that includes sign-in to the Chrome Web Store.
3. After the first store upload, add the store's extension id to `EXTENSION_IDS` (comma-separated, keeping the dev id) and deploy again.
4. Replace the `#` store link on the home page (`cloud/public/index.html`).

[store/DIRECTORIES.md](store/DIRECTORIES.md) has the same checklist plus the directory listings.

### Limits

Each user has 5 MB of dashboard data (5,000,000 bytes of JSON), 120 MCP calls a minute and 600 sync messages a minute. The server remembers the last 500 op ids, so a resend after a dropped connection is never applied twice. The sign-in routes (`/authorize`, `/auth/extension` and `/callback`) take 20 requests a minute from each IP address.

## Run it

1. In Chrome, open `chrome://extensions`, turn on Developer mode, click "Load unpacked" and choose the `extension` folder. Open a new tab.
2. Optional, for AI agents: start the bridge (Node 18 or newer), then turn it on in Settings > Connections. It is off by default.

```bash
node bridge/server.mjs
```

3. Optional: with the bridge running, open http://127.0.0.1:7788 in any browser for a full-screen dashboard, for example on a second monitor.

### Updating an existing unpacked install

The extension now has a pinned dev id, `moebefmmgjkahejhjffdgnbofgidegpp`, set by the `key` in `extension/manifest.json`. If you already loaded the unpacked extension, it gets a new id after you pull, so its local data and settings do not carry over. To keep them:

1. Before pulling, go to Settings > Data > Export.
2. Pull, then reload the extension in `chrome://extensions`.
3. Go to Settings > Data > Import and choose the file.
4. Photos you uploaded yourself are not in the export. Add them again in Settings > Photos.
5. If you use Spotify, add `https://moebefmmgjkahejhjffdgnbofgidegpp.chromiumapp.org/spotify` to the Redirect URIs of your Spotify app.
