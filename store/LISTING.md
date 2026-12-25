# Chrome Web Store listing

What to paste into the developer dashboard. The steps are in [PUBLISHING.md](PUBLISHING.md).

## Store listing

- **Name** (from the manifest): Golden Hour: Calm New Tab
- **Summary** (from the manifest): A calm new tab with photos from around the world: big clock, daily goal, tasks, focus timer, sounds, weather and AI agents.
- **Category:** Workflow & Planning
- **Language:** English
- **Icon:** `extension/icons/icon128.png`
- **Screenshots (1280x800):** `store/screenshot-1-main.png` to `store/screenshot-5-connect.png`, in that order
- **Small promo tile (440x280):** `store/promo-440x280.png`
- **Marquee promo tile (1400x560):** `store/promo-1400x560.png`
- **Homepage:** https://golden-hour-tab.vercel.app
- **Support:** https://golden-hour-tab.vercel.app/support

### Description

Golden Hour turns every new tab into a calm moment: a beautiful photo from somewhere in the world, a big clock, and the one thing that matters today.

It is free, with no ads, and works without an account.

ON YOUR NEW TAB
- 248 photos from every inhabited continent, from Madagascar's baobabs to Milford Sound. Choose the places and kinds of scene you like, or add your own.
- A big clock, a greeting and your main goal for today
- Tasks, notes, world clocks and countdowns
- Focus mode: a timer with breaks, and a blocker for the sites you choose
- Soundscapes such as rain, ocean and campfire, or your own Spotify playlists
- Weather, your calendar, and the next buses from your stop, in panels you can move and resize
- Light and dark themes, eight fonts, and settings for calm motion

YOUR AGENT CAN FILL IT
Sign in, connect an AI agent you already use, and say what you want your day to look like. It works with ChatGPT, Claude and other agents that can connect to an MCP server or run commands. Your agent can design its own cards, set out your morning, keep a work board up to date and ask you questions with buttons. You choose how much each agent may do, and can disconnect it at any time.

PRIVATE BY DESIGN
Without an account, what you write stays in your browser. If you sign in, your dashboard is kept on our server so your agents and other browsers can reach it. You can download or delete it at any time. Bookmarks, most visited sites and tabs are only asked for when you turn on something that uses them.

Photos are by the contributors of Wikimedia Commons, under the license shown with each photo. The photo of Rio de Janeiro in the last picture is by Donatas Dabravolskas (CC BY-SA 4.0). Golden Hour is not affiliated with ChatGPT, Claude or Spotify.

## Privacy

### Single purpose

Golden Hour replaces the new tab page with a calm personal dashboard that shows the person's day.

### Why each permission is needed

| Permission | Reason |
| --- | --- |
| `storage` | Keep a backup of the person's settings and tasks, and keep their sign-in apart from the page's own storage. |
| `geolocation` | Show local weather after the person agrees to it in setup or in the weather panel, and list stops nearby when they click Near me. They can type a city or a stop instead. |
| `search` | Search the web from the page's search box with the search engine the person already uses in Chrome. |
| `identity` | Sign in to a Golden Hour account, or to Spotify, in Chrome's own sign-in window. Only when the person chooses to. |
| `alarms` | End the focus site blocker when the timer finishes, even if the new tab is closed. |
| `notifications` | Say that a focus session or break has ended while the person is in another tab. |
| `declarativeNetRequest` | Block the sites the person lists, only during a focus session they start with the blocker on. The rules are removed when it ends. |
| `offscreen` | Play the soundscapes the person starts, so they don't stop when the new tab reloads. It only plays audio and closes when the sound ends. |
| `bookmarks` (optional) | Show the bookmarks bar on the dashboard, after the person turns it on. |
| `topSites` (optional) | Show most visited sites, after the person turns it on. |
| `favicon` (optional) | Show the icons of those bookmarks and sites from Chrome itself, so no other service learns which sites they are. Asked together with the two above. |
| `tabs` (optional) | Put open tabs away during focus and bring them back later, when the person clicks Stash. |

If the form has one box for all hosts:

> golden-hour-tab.vercel.app is Golden Hour's own server. It keeps the dashboard of people who sign in and lets the agents they connect reach it. Nothing is sent to it before sign-in. calendar.google.com, outlook.office365.com, outlook.live.com and icloud.com are where the private calendar links people paste live; the extension only reads those links. The optional access to https sites is for bus times: each transit agency publishes its timetable on its own site, so the address can't be known in advance. Nothing is granted at install. Chrome asks for that one agency's address when the person picks or adds it, never for all sites.

### Remote code

**No, I am not using remote code.** All of the extension's own scripts are in the package.

### Data usage

Tick these. They match `PRIVACY.md`.

| Tick | Why |
| --- | --- |
| Personally identifiable information | Email address, and a name if given, for people who sign in |
| Authentication information | The sign-in kept in the browser and checked by the server |
| Personal communications | Notes and calendar events the person's agents may read |
| Location | Rounded to about a kilometer for the weather (Open-Meteo), and for stops nearby. Never sent to our server |
| Web history | Icons for saved links come from Google, which sees their domains. Most visited sites are shown on the page and never leave the browser |
| User activity | Focus time, and counts of which features get used, for people who sign in. The counts can be turned off |
| Website content | Tasks, goals, links and cards the person or their agent puts on the page |

Leave unticked: health information, financial and payment information.

Then tick all three statements: data is not sold, not used for anything unrelated to the single purpose, and not used to judge credit.

**Privacy policy:** https://golden-hour-tab.vercel.app/privacy

## Notes for the reviewer

> Golden Hour works without an account: open a new tab, type a name and finish or skip the setup.
>
> People can sign in and connect their own AI agent, which can place cards on the page. An agent can write a card's HTML. It is shown only in card.html, a sandboxed page declared in the manifest, inside an iframe without same-origin access. It has no extension APIs and can't read the page, its storage or the sign-in. Its content rules allow no scripts from other sites. The extension checks every message from it, and it can only send clicks, replies and changes to its own card's data. The person can turn this off in Settings > Agents, "Allow custom interfaces".
>
> To try it: sign in with an email address, open Settings > Agents, choose "One that runs commands" and make a key. The message it shows has commands that can be run in any terminal.
