# Golden Hour

A calm new-tab dashboard for Chrome, built around California photography. Big Playfair Display clock, a daily main goal, tasks, a focus timer with soundscapes, weather and your calendar. A small local bridge lets ChatGPT, Claude, Friday or any other assistant read and update it over MCP or REST.

## What's on the screen

| Where | What |
| --- | --- |
| Top left | Links, Focus, Sounds (and an optional search box) |
| Top right | Minutes focused today, next calendar event, weather |
| Center | Clock, greeting, "What is your main goal for today?" |
| Bottom left | Settings, photo location. Hover for photographer, license, favorite, pin, previous/next. Rest the pointer on the location for a moment and everything else fades so you see just the photo |
| Bottom center | Quote of the day (a focus mantra during focus mode) |
| Bottom right | Tasks with Today, Inbox and Done |

**Focus mode** (press F): ring timer with Focus and Break, "I will focus on..." line, automatic breaks, chime, focus stats, mantras, optional blur, site blocker and tab stash.

**Sounds**: rainfall, thunderstorm, ocean, creek, forest, wind, campfire, train, binaural, white, pink and brown noise, all generated in the browser. You can also paste any audio stream URL.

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

56 high-resolution photos from Wikimedia Commons: Yosemite, waterfalls, greenery, the Golden Gate, San Francisco, Sonoma and Napa, Big Sur, Point Reyes, Tahoe, Shasta, Los Angeles and San Diego. Each one shows its location, photographer and license. To change the set, edit the `CURATED` list in `tools/build_photos.py` and run it again.

## Connecting AI assistants

The bridge stores tasks and the main goal in `~/.golden-hour/state.json` and pushes every change to open dashboards instantly. Assistants get these MCP tools:

`get_dashboard`, `list_tasks`, `add_tasks`, `update_task`, `complete_task`, `delete_task`, `clear_completed`, `set_main_goal`, `complete_main_goal`, `get_calendar`, `start_focus`, `stop_focus`, `play_sound`, `stop_sound`, `next_photo`, `show_message`, `show_today_board`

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

ChatGPT needs a public HTTPS address, so start the bridge with a tunnel (requires `cloudflared`):

```bash
node bridge/server.mjs --tunnel
```

It prints an MCP URL that ends in your access token. In ChatGPT, turn on developer mode (Settings, Apps & Connectors, Advanced), create a connector, paste that URL and choose no authentication. The token in the path is what protects it, so keep the URL private. The tunnel URL changes each time it restarts.

For a Custom GPT, use `https://<tunnel>/openapi.json` as the Actions schema with Bearer authentication and the same token.

### REST

Local requests need no token. Remote requests need `Authorization: Bearer <token>`. The token is printed at startup and saved in `~/.golden-hour/config.json`.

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
  js/tasks.js         tasks panel
  js/focus.js         focus mode, timer, site blocker, tab stash
  js/sounds.js        Web Audio soundscapes
  js/weather.js       Open-Meteo weather
  js/calendar.js      upcoming events
  js/ics.js           iCal parser (shared with the bridge)
  js/settings.js      settings panel
  js/board.js         full-screen Today board
  js/bridge.js        sync with the local bridge
  sw.js               service worker for the site blocker
bridge/server.mjs     REST + live updates + MCP, no dependencies
tools/build_photos.py rebuilds js/photos.js from Wikimedia Commons
```

## Run it

1. In Chrome, open `chrome://extensions`, turn on Developer mode, click "Load unpacked" and choose the `extension` folder. Open a new tab.
2. Start the bridge so assistants can connect (Node 18 or newer):

```bash
node bridge/server.mjs
```

3. Optional: open http://localhost:7788 in any browser for a full-screen dashboard, for example on a second monitor.
