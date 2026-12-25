# Golden Hour

A calm new-tab dashboard for Chrome, built around vivid photos from around the world. Big Playfair Display clock, a daily main goal, tasks, a focus timer with soundscapes, weather and your calendar. It works on its own, with no account. Sign in and ChatGPT, Claude or any other agent can read and update it, and your own agent can keep it useful through your day: a morning update when you start, your work board during the day, a wrap-up in the evening. The dashboard never thinks for itself; your agent decides what it shows and when.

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

**First run**: a short, scenic setup, one photo per step. Your name (the only thing it needs), what you want on your screen, the look (theme, font, photos), signing in, connecting your agent, your day in your own words, and one message to hand it all to your agent, then its first check-in arriving. Signing in is optional; without it, setup goes straight to the finish. It ends with "Welcome, Sam." and the dashboard assembling piece by piece. Skip setup is there from the second step on, and Settings > General > Run setup again brings it back. A reload in the middle picks up where you were.

**Focus mode** (press F): ring timer with Focus and Break, "I will focus on..." line, automatic breaks, chime, focus stats, mantras, optional blur, site blocker and tab stash.

**Sounds**: rainfall, thunderstorm, ocean, creek, forest, wind, campfire, train, binaural, white, pink and brown noise, all generated in the browser. You can also paste any audio stream URL.

**Spotify**: sign in with your Spotify account inside Sounds, browse your playlists, Liked Songs and recent albums, or search. With Premium the dashboard controls playback on any open Spotify app (play, pause, skip, volume) and shows the current track. Without Premium, or with no Spotify app open, it plays in an embedded Spotify player. Any playlist can be set as your focus playlist so it starts with every focus session.

**Dashboard extras**: clock styles (classic, percent of the day, analog), a switcher under the greeting (your goal, top three, search and links, or next events), a Launchpad of top sites, Focus Stats (click "Focused today" for your week), and Add widgets for world clocks, countdowns and metrics. Notes live in the top left.

**Bus times** (Settings > Bus): a frosted glass panel on the left with the next departures from your stop (three until you make it taller). It is off until you turn it on. Pick your agency, then find your stop by name or with Near me.

- **On the list, no key needed:** Boston, Seattle, Minneapolis, Denver, State College, Halifax, Edmonton, Kraków, Vilnius, Tokyo (Toei Bus), Jakarta, Brisbane, Adelaide and Wellington. Tokyo, Jakarta and Wellington show the timetable; the others add live times.
- **Add your own:** any agency with a GTFS timetable link (live times and a key are optional), an InfoPoint bus tracker, or a OneBusAway server and key.
- **No public data at all?** Pick "My AI agent" and the panel shows the departures your agent sends, with how old they are.

It counts down to the second, marks what is tracked live and how late it is, and switches direction with one click where the agency names its stops that way. Chrome asks before the page reads a new agency's address, and only for that address. Drag the panel's top to move it, drag the bottom-right corner to resize it (down to see more, up to ten; double-click the top to put it back), and click the stop name to change stop or agency.

**Settings** cover General (including Run setup again), Appearance (dark, light, system or photo-matched theme, eight fonts, labels on hover, low performance, contrast boost), Focus Mode (count up, top task in center, what stays visible), Calendar, Mantras (your own, favorites, history, how often they replace the greeting), Photos (history, favorites, upload your own), Quotes (yours, favorites, history), Links & Bookmarks (Chrome bookmarks bar, top sites), Balance (hide work features outside your hours), Weather, Bus, Agents (your day, your agent's routine, the agents you connected and what each may do, and every card and schedule they placed), Account, Data and Help.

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

248 high-resolution photos from Wikimedia Commons, from every inhabited continent: Mount Fuji, Ha Long Bay and the Li River, the Sahara, Madagascar and the Drakensberg, the Dolomites, Tuscany and Lofoten, Patagonia, Uyuni and Rio de Janeiro, Milford Sound, Uluru and Sydney, Yosemite, Big Sur and the Grand Canyon, and many more. In Settings > Photos, pick the parts of the world and the kinds of scene you like: mountains, lakes and rivers, waterfalls, forests, coasts and islands, deserts, countryside, cities and landmarks, or your own photos. Pick nothing and you get everything.

They were picked for beauty: strong light, atmosphere and clean composition, calm enough to sit behind a clock. The build tool refuses anything under 3840 x 2100, panoramas and portrait shots that would be cropped or stretched to fill the screen, licenses other than Creative Commons and public domain, and photos with no photographer to credit. Each photo shows its place, photographer and license, and loads from Wikimedia one at a time. To change the set, edit the lists in `tools/build_photos.py`, one per part of the world, and run it again.

## Connecting AI assistants

1. **Sign in** in setup or in Settings > Account, with Google or a code by email. What is already in your browser comes along, and every browser you sign in to shows the same dashboard.
2. **Connect your agent** in setup or in Settings > Agents. For ChatGPT, Claude or another app that takes an MCP address, it shows the few steps and the address to paste. An agent that runs commands (a Dot, a coding agent, a script) gets its own key, shown once, inside a ready message.
3. **Choose how much it may do.** Look only, show things, or full help. Change it or disconnect the agent at any time.

There is nothing to install or keep running. Changes you make while offline wait in the browser and are sent once. If you sign out, everything stays in that browser. Agents read [bridge/AGENT_GUIDE.md](bridge/AGENT_GUIDE.md) (the `get_guide` tool) to learn the tools and design system. What the server keeps is in [PRIVACY.md](PRIVACY.md).

### Hand your screen to your agent

Golden Hour is a display. Your own agent (ChatGPT, Claude, a Dot) has the context, so it decides what your screen shows and when. Setting that up takes three things, and the onboarding walks through all of them:

1. **Your day.** In your own words, what your screen should do for you, for example "a morning update when I start, my work board during work hours, an evening wrap-up". Tap a suggestion or type it. You can change it any time in Settings > Agents.
2. **The routine.** Your agent turns your day into a routine: a short list of times (in your time zone) and what to do at each. You see it in Settings > Agents in plain words ("Weekdays at 7:30 AM: Morning update") and can pause or delete any item. Your agent keeps your pauses and deletions when it writes the routine again.
3. **One check-in.** Your agent creates one recurring task on its own platform that calls `check_in` every 15 minutes (or the shortest it is allowed, at most 30). Each check-in returns the time, your day and whether it changed, what is due, the dashboard, the current view and what you did since (checks, board clicks, dismissals). If nothing is due, it changes nothing.

All of that comes from one starting message, which setup and Settings > Agents copy for you. When the first check-in arrives, the onboarding's live line turns into "ChatGPT set up a routine of 5 items" (with your agent's name) and the list. If your agent stops checking in while something is due, a quiet line says so in Settings > Agents, never on the main screen. If another agent writes the routine, it takes over and a small note tells you.

### What agents can show

- **Cards** anywhere on the dashboard: text, lists, stats, progress, charts, tables, boards, or any interface the agent invents (see Designs). They can ask questions with buttons and read the answers, and **schedule** cards, messages and tasks with cron.
- **Designs**: your agent writes its own interface once and then only sends new data. Improve it and every card using it follows. A few come ready to use or copy: a work board, one big project, replies waiting, a day plan, the day as the sun's way across the sky, a choice to make, and one step at a time.
- **Any place, any size**: updates on the right, the center, or a free panel you can drag and resize. Your choice wins and is remembered.
- **Tables**: up to 8 columns and 50 rows of plain text, like tasks with an owner and a due date.
- **Boards**: up to 5 columns (Not started, In progress, Done) with up to 30 items each. Clicking an item tells your agent which one. Text from agents in tables and boards always shows as text.
- **Views**: your agent can take the whole screen for a while. `single` is one large card alone on screen, like a morning update. `columns` is 2 to 4 cards side by side, like a work board next to your top three. `normal` is your usual dashboard with only some pieces kept. `full` gives one card the whole screen, and `grid` arranges up to 8 the way your agent draws it. The dashboard drifts out and the cards rise in. A "Back to my dashboard" pill is always at the top, and every view ends by itself within 12 hours.
- **Your screen itself**, with `customize`: show or hide any piece, move the glass panels, set the transit agency and stop, and change the theme, font, clock and photos. Ask in your own words, like "show my calendar on the right and hide the quote". Connections, tokens and other private settings stay out of its reach.

You manage all of it in Settings > Agents: hide an agent's cards, turn off custom interfaces, delete designs, look back at earlier updates, remove cards and cancel schedules. Tasks added by an assistant carry a small label (ChatGPT, Claude, or AI for any other) so you can tell where they came from.

### Tools

`check_in`, `set_routine`, `get_guide`, `put_card`, `remove_card`, `list_cards`, `show_view`, `clear_view`, `get_events`, `schedule`, `list_schedules`, `cancel_schedule`, `get_dashboard`, `list_tasks`, `add_tasks`, `update_task`, `complete_task`, `delete_task`, `clear_completed`, `set_main_goal`, `complete_main_goal`, `set_top_tasks`, `get_calendar`, `start_focus`, `stop_focus`, `play_sound`, `stop_sound`, `play_spotify`, `stop_spotify`, `set_metric`, `add_countdown`, `add_note`, `list_notes`, `next_photo`, `show_message`, `show_today_board`, `get_layout`, `customize`, `find_bus_stops`, `set_departures`

### Spotify setup

1. Load the extension, open Sounds, then the Spotify tab. It shows the exact Redirect URI to use.
2. At developer.spotify.com/dashboard, create an app, tick Web API, and add that Redirect URI. For the bridge page also add `http://127.0.0.1:7788/spotify`.
3. Paste the app's Client ID into the Spotify tab and click Log in with Spotify.

Sign-in uses PKCE, so no client secret is stored anywhere. Assistants can then use `play_spotify` (for example "play my Deep Focus playlist") and `stop_spotify`.

### The older local bridge

Before the hosted server, each person ran a small server on their own computer (`bridge/server.mjs`). It still works for people who use it, and it will be removed. While it is on, Settings shows a "Local bridge" section. After signing in, "Bring them over" in Settings > Account adds everything from it to your account: tasks, notes, goal, widgets, wishes, cards with their designs, schedules and routine. Then the bridge can be turned off. [CONNECTING.md](CONNECTING.md) has how it works.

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
  js/onboarding.js    first-run setup
  js/photos.js        the photo list (generated by tools/build_photos.py)
  js/photochoice.js   where in the world photos are from and what they show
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
  js/settings.js      settings panel, including Agents (your day, the routine)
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
  js/sync.js          keeps the dashboard in step with a server: the account's, or the older bridge
  js/cloud.js         Golden Hour's server: signing in, the queue of changes, sync between tabs and browsers
  js/ops.js           what each change does to the data, the same as on the server
  js/account.js       signing in, and Settings > Account
  js/connect.js       connecting an agent, and what it may do
  js/usage.js         counts of which features get used, only when signed in
  js/bridge.js        the older local bridge, and bringing its data to an account
  sw.js               service worker for the site blocker
core/                 the dashboard logic, with no HTTP, files or accounts, so any server can run it
  dashboard.mjs       the state, what dashboards send, the overview, timed work
  tools.mjs           the tools agents call
  mcp.mjs             MCP messages, without a transport
  canvas.mjs          agent cards, events, views, schedules
  routine.mjs         your day, the routine, what's due, check-ins
  prompt.mjs          the prompt that hands your screen to your agent
  time.mjs, ids.mjs   time zones and cron, short ids
bridge/server.mjs     the older way: runs core on your computer: REST, live updates, MCP, storage. No dependencies
bridge/status.html    status page at /status
bridge/AGENT_GUIDE.md what agents read: tools, card formats, views, the routine, design system
server/               the hosted server: sync, agent tools, sign-in, website, emails (see server/README.md)
setup/Setup.command   sets everything up on another Mac (npm run mac-setup)
Dockerfile            hosted bridge
tools/build_photos.py rebuilds js/photos.js from Wikimedia Commons
tools/build_icons.swift icons and the store promo tile
tools/screenshots.mjs store screenshots (headless Chrome)
tests/unit/           unit tests and a real bridge over HTTP and MCP (node:test)
server/tests/         the hosted server, and the extension's sync against it, on a Postgres inside the test
tests/ui/             the UI suite in headless Chrome, with a pretend server and a pretend bridge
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

Unit tests cover agent cards, tables and boards, views, events, cron schedules in your time zone (including DST nights), the routine and check-ins, the agent prompt, the iCal parser, the calendar arithmetic, every transit reader (timetables, live updates and an agent's own times), and the bridge over HTTP and MCP (including its security checks and the agent key). One test plays a whole agent day against a real bridge: your day, the first check-in, the routine, items coming due, cards and a view, you ending the view, and the agent hearing it. The UI suite opens the dashboard in headless Chrome and clicks through every control: the onboarding (forward and back, a reload in the middle, signed in and without an account), signing in, the account, connecting an agent, being offline or signed out, clock menu, greeting, goal, the area under the greeting, Links, Tasks and the Today board, focus mode, Sounds, Notes, widgets, Focus Stats, weather, calendar, photo controls and peek, quotes, every settings section including Agents, keyboard shortcuts, agent cards, tables and boards, every view entering and leaving, Balance mode and bus times. A pretend server and a pretend bridge in `tests/ui/stubs.js` stand in for the real ones, so no test reaches the live address. One more test loads the real extension and signs in through Chrome's own sign-in window against a small server on this computer. To watch it run, start `node tests/ui/serve.mjs` and open the printed URL. Both suites run on GitHub for every push and pull request.

## Publish to the Chrome Web Store

Publish it as an unlisted item so every Mac installs it from one link and updates by itself. [store/PUBLISHING.md](store/PUBLISHING.md) has the steps for the first upload, moving each Mac from the unpacked copy, and each update.

1. `npm run package` runs every test, then writes `dist/golden-hour-<version>.zip` from the committed `extension/` folder.
2. Upload the zip in the Chrome Web Store developer dashboard and paste the copy, screenshots and permission justifications from `store/LISTING.md`.
3. Privacy policy URL for the listing: https://gist.github.com/Ishaannarang22/60ef565f4714fb3bcf8701eb0a73251b (public copy of `PRIVACY.md`).

## Run it

1. In Chrome, open `chrome://extensions`, turn on Developer mode, click "Load unpacked" and choose the `extension` folder. Open a new tab and the setup starts.
2. Optional, for AI agents: sign in, in setup or in Settings > Account.

To work on the server too, see [server/README.md](server/README.md). `SERVER` in `extension/js/cloud.js` is the one place in code that says where it lives; `extension/manifest.json` lists the same address so Chrome lets the extension reach it.

Made by [Ishaan Narang](https://ishaannarang.xyz).
