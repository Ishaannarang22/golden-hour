# Chrome Web Store listing

Copy for the developer dashboard. Upload `dist/golden-hour-<version>.zip` from `npm run package`. The steps for the first upload, each update and moving a Mac over are in [PUBLISHING.md](PUBLISHING.md).

## Basics

- **Name:** Golden Hour: Calm New Tab
- **Summary (132 max):** A calm new tab with California and Pennsylvania photos: big clock, daily goal, tasks, focus timer, soundscapes, weather, calendar.
- **Category:** Productivity (alternative: Workflow & Planning)
- **Language:** English
- **Visibility (Distribution tab):** Unlisted. Only people with the link can install it, and it does not show up in search. Switch to Public later if you want anyone to find it.
- **Icon:** `extension/icons/icon128.png`
- **Small promo tile (440x280):** `store/promo-440x280.png`
- **Screenshots (1280x800):** `store/screenshot-1-main.png` through `store/screenshot-5-settings.png` (rebuild with `node tools/screenshots.mjs`)

## Description

Golden Hour turns every new tab into a calm moment: a beautiful photo of California or Pennsylvania, a big clock, and the one thing that matters today.

Everything is free. No account, no ads, no tracking.

WHAT YOU GET
- Vivid photos of Yosemite, Big Sur, the Golden Gate, Tahoe, Ricketts Glen, Pine Creek Gorge, Philadelphia and more, from California, Pennsylvania or both, with the place and photographer always shown. Rest your pointer on the location to see just the photo.
- A big clock, a greeting, and "What is your main goal for today?"
- Tasks with Today, Inbox and Done, plus a full-screen Today board
- Focus mode: a ring timer with breaks, focus stats, mantras, a site blocker and tab stash
- Soundscapes made in your browser (rain, ocean, forest, campfire, white noise and more), or your own Spotify playlists
- Weather, your calendar (Google, Outlook, iCloud), world clocks, countdowns, metrics and notes
- Glass panels you can move and resize: your next events, and live CATA bus times in State College
- Make it yours: light or dark theme, 8 font styles, your own photos, quotes and mantras
- Balance mode hides work features outside your work hours

FOR AI AGENTS
Connect ChatGPT, Claude or your own agent through the optional open-source bridge. Agents can add tasks, set your goal, keep your top three tasks up to date, show cards with charts or their own UI, ask you questions with buttons, and schedule reminders. Off by default.

PRIVATE BY DESIGN
Your data stays in your browser. Permissions like bookmarks and tabs are only requested when you turn on the feature that uses them.

Photos: Wikimedia Commons contributors, under the licenses shown on each photo.

## Single purpose

Golden Hour replaces the new tab page with a calm personal dashboard (clock, daily goal, tasks, focus timer and related widgets).

## Permission justifications

| Permission | Justification |
| --- | --- |
| New tab override | The extension's single purpose is a new tab dashboard. |
| `storage` | Back up the user's settings and tasks in extension storage so they survive cleared site data. |
| `geolocation` | Show local weather. Users can type a city instead. |
| `alarms` | End the focus site blocker when the timer finishes, even if the new tab is closed. |
| `notifications` | Tell the user a focus session or break has ended while they are in another tab. |
| `identity` | Sign in to Spotify with Chrome's secure sign-in window (OAuth with PKCE) when the user chooses to. |
| `bookmarks` (optional) | Show the user's bookmarks bar on the dashboard, only after they turn it on. |
| `topSites` (optional) | Show most-visited sites in the Launchpad, only after they turn it on. |
| `tabs` (optional) | Stash open tabs during focus mode and restore them later, only when the user clicks Stash. |
| `declarativeNetRequest` | Block sites the user lists, only during focus sessions they start and only when they turn the blocker on. Rules are removed when the session ends. |
| Host: `localhost:7788`, `127.0.0.1:7788` | Talk to the optional bridge the user runs on their own computer. |
| Host: `api.open-meteo.com`, `geocoding-api.open-meteo.com` | Weather and city search. |
| Host: `calendar.google.com`, `outlook.office365.com`, `outlook.live.com`, `*.icloud.com` | Read the private calendar links the user adds. |
| Host: `api.spotify.com`, `accounts.spotify.com` | Spotify sign-in and playback control for users who connect Spotify. |

## Remote code

No remotely hosted code. All extension scripts ship in the package. Cards created by the user's own AI agents run in a sandboxed page (`card.html`, declared under `sandbox` in the manifest) with no access to extension APIs or user data, and that sandbox does not load scripts from other sites.

## Data usage disclosures (Privacy practices tab)

- Collects, when the user signs in (optional, in Settings): **Personal communications** (notes and tasks) and **Personally identifiable information** (Google name and email), stored on Cloudflare to provide sync and assistant access. Location is approximate, only used to fetch weather, and sent to Open-Meteo, not to the developer. Without signing in the developer collects nothing.
- Not sold, not used for unrelated purposes, not used for creditworthiness.
- The final categories are confirmed against the form when the update is submitted.
- Privacy policy URL: https://golden.ishaannarang.xyz/privacy (served from `cloud/public/privacy.html`).

## Before you submit

See [PUBLISHING.md](PUBLISHING.md).
