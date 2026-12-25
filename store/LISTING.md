# Chrome Web Store listing

Copy for the developer dashboard. Upload `dist/golden-hour-<version>.zip` from `npm run package`. The steps for the first upload, each update and moving a Mac over are in [PUBLISHING.md](PUBLISHING.md).

## Basics

- **Name:** Golden Hour: Calm New Tab
- **Summary (132 max):** A calm new tab with photos from around the world: big clock, daily goal, tasks, focus timer, soundscapes, weather, calendar.
- **Category:** Productivity (alternative: Workflow & Planning)
- **Language:** English
- **Visibility (Distribution tab):** Unlisted. Only people with the link can install it, and it does not show up in search. Switch to Public later if you want anyone to find it.
- **Icon:** `extension/icons/icon128.png`
- **Small promo tile (440x280):** `store/promo-440x280.png`
- **Screenshots (1280x800):** `store/screenshot-1-main.png` through `store/screenshot-5-settings.png` (rebuild with `node tools/screenshots.mjs`)

## Description

Golden Hour turns every new tab into a calm moment: a beautiful photo from somewhere in the world, a big clock, and the one thing that matters today.

Everything is free, with no ads. It works without an account; sign in when you want your own AI agent to fill the screen, or the same dashboard in every browser.

WHAT YOU GET
- 248 vivid photos from every inhabited continent, from the baobabs of Madagascar and Mount Fuji to Patagonia and Milford Sound. Choose the parts of the world and the kinds of scene you like. The place and the photographer are always shown, and resting your pointer on the place leaves just the photo.
- A big clock, a greeting, and "What is your main goal for today?"
- Tasks with Today, Inbox and Done, plus a full-screen Today board
- Focus mode: a ring timer with breaks, focus stats, mantras, a site blocker and tab stash
- Soundscapes made in your browser (rain, ocean, forest, campfire, white noise and more), or your own Spotify playlists
- Weather, your calendar (Google, Outlook, iCloud), world clocks, countdowns, metrics and notes
- Glass panels you can move and resize: your next events, and the next buses from your stop, for transit agencies around the world
- Make it yours: light or dark theme, 8 font styles, your own photos, quotes and mantras
- Balance mode hides work features outside your work hours

FOR AI AGENTS
Sign in, connect ChatGPT, Claude or your own agent, and say what you want your day to look like. You choose how much each agent may do. Agents can add tasks, set your goal, keep your top three tasks up to date, show cards with charts or their own UI, ask you questions with buttons, and schedule reminders. Nothing to install or run.

PRIVATE BY DESIGN
Without an account, your data stays in your browser. If you sign in, it is kept on our server so your agents and other browsers can reach it, and you can download or delete it at any time. Permissions like bookmarks and tabs are only requested when you turn on the feature that uses them.

Photos: Wikimedia Commons contributors, under the licenses shown on each photo.

## Single purpose

Golden Hour replaces the new tab page with a calm personal dashboard (clock, daily goal, tasks, focus timer and related widgets).

## Permission justifications

| Permission | Justification |
| --- | --- |
| New tab override | The extension's single purpose is a new tab dashboard. |
| `storage` | Back up the user's settings and tasks in extension storage so they survive cleared site data, and keep the user's sign-in apart from the page's own storage. |
| `geolocation` | Show local weather, and list transit stops nearby when the user clicks Near me. Users can type a city or stop name instead. |
| `alarms` | End the focus site blocker when the timer finishes, even if the new tab is closed. |
| `notifications` | Tell the user a focus session or break has ended while they are in another tab. |
| `identity` | Sign in to a Golden Hour account, or to Spotify, in Chrome's secure sign-in window (with PKCE), only when the user chooses to. |
| `bookmarks` (optional) | Show the user's bookmarks bar on the dashboard, only after they turn it on. |
| `topSites` (optional) | Show most-visited sites in the Launchpad, only after they turn it on. |
| `tabs` (optional) | Stash open tabs during focus mode and restore them later, only when the user clicks Stash. |
| `offscreen` | Play the soundscapes the user starts (rain, ocean and the like, made on the fly with Web Audio) in an offscreen document, so they keep playing when the new tab reloads. It only plays audio, and closes when the sound stops or the tab that started it closes. |
| `declarativeNetRequest` | Block sites the user lists, only during focus sessions they start and only when they turn the blocker on. Rules are removed when the session ends. |
| Optional hosts: `https://*/*`, `http://*/*` | Read bus times from the transit agency the user picks or adds. Agencies publish their timetables on their own sites, so the address can't be known in advance. Nothing is granted at install: Chrome asks for that one agency's address when the user picks it, never for all sites. |
| Host: `golden-hour-tab.vercel.app` | Golden Hour's own server. For users who sign in: keep the dashboard the same in every browser and let the agents they connect reach it. Nothing is sent to it before sign-in. |
| Host: `localhost:7788`, `127.0.0.1:7788` | For users of the older setup, which ran on their own computer: keep it working, and bring their data over to their account. |
| Host: `api.open-meteo.com`, `geocoding-api.open-meteo.com` | Weather and city search. |
| Host: `calendar.google.com`, `outlook.office365.com`, `outlook.live.com`, `*.icloud.com` | Read the private calendar links the user adds. |
| Host: `api.spotify.com`, `accounts.spotify.com` | Spotify sign-in and playback control for users who connect Spotify. |

## Remote code

No remotely hosted code. All extension scripts ship in the package. Cards created by the user's own AI agents run in a sandboxed page (`card.html`, declared under `sandbox` in the manifest) with no access to extension APIs or user data, and that sandbox does not load scripts from other sites.

## Data usage disclosures (Privacy practices tab)

- Collects: **Location** (approximate, to fetch weather and, only when the user clicks Near me, to list transit stops; sent to Open-Meteo or the user's transit agency, not to the developer).
- Collects, only from users who sign in: **Personally identifiable information** (email address, and a name if given), **Authentication information** (a sign-in token), **Personal communications and website content the user types** (tasks, notes, goal), and **User activity** (focus time, and counts of which features get used, which the user can turn off). Upcoming calendar events are sent so the user's agents can plan around them.
- Not sold, not used for unrelated purposes, not used for creditworthiness.
- Privacy policy URL: https://gist.github.com/Ishaannarang22/60ef565f4714fb3bcf8701eb0a73251b (a public copy of `PRIVACY.md`; update the gist whenever the policy changes).

## Before you submit

See [PUBLISHING.md](PUBLISHING.md).
