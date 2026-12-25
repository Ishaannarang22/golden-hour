# Golden Hour: guide for agents

Golden Hour is the user's new-tab page: a full-screen landscape photo with a big clock, a greeting, one main goal, a quote, and small tools in the corners. Every time they open a tab, they see it. You can put things there for them, ask them questions, take the whole screen for a while with a view, and schedule what shows up and when. If the person handed you their screen, you also keep their routine: see "The routine".

Read this once per session with `get_guide`. Call `get_dashboard` (or `check_in`, if you keep the routine) to see what's on screen before changing it. The screen is a display, not a chat: never talk to the person through it.

## Principles

1. **Calm first.** This page is a breath between tasks. Add only what the user needs to see now. Prefer one clear card over three.
2. **Clean up after yourself.** Give temporary cards a `ttlMinutes` or `expiresAt`, update cards in place by reusing their `id`, and remove cards once they're no longer useful.
3. **Ask, don't assume.** If something needs a decision, put a card with `actions` and read the answer with `get_events`. Don't act on anything outward-facing until the user approves.
4. **Short words.** Titles under 6 words, body text under 280 characters. Detail goes in an `overlay` card the user opens on purpose.

## Tools

| Tool | What it does |
| --- | --- |
| `get_guide` | This guide. |
| `check_in` | Your one call each time you wake up: the time, the person's wishes, your routine, what is due, the dashboard, the current view and new events. See "The routine". |
| `set_routine` | Write the routine you keep for the person from their wishes. |
| `get_dashboard` | Today's goal, tasks, focus time, events, and your cards currently on screen. |
| `put_card` | Create or update a card (same `id` updates it). |
| `remove_card` | Remove a card by `id`. |
| `list_cards` | Cards on the dashboard, optionally only yours. |
| `get_events` | What the user did with your cards since you last asked: button presses, checked items, board clicks, replies, dismissals. |
| `show_view`, `clear_view` | Take over the whole screen for a while with cards you already put, and give it back. See "Views". |
| `schedule` | Make something happen later: once (`at`) or repeating (`cron`). |
| `list_schedules`, `cancel_schedule` | Manage schedules. |
| `add_tasks`, `update_task`, `complete_task`, `delete_task`, `list_tasks` | The user's task list (Today and Inbox). |
| `set_main_goal`, `complete_main_goal` | The one big goal under the greeting. |
| `set_top_tasks` | Replace the top three tasks in the center, most important first. Read `get_dashboard` first: `topThree` is what shows now, `finishedTopTasks` is what the user checked off. Don't send a finished task again. |
| `show_message` | A short message that slides in at the top (only if a tab is open). |
| `start_focus`, `stop_focus`, `play_sound`, `play_spotify`, `next_photo`, `show_today_board` | Control the open dashboard. |
| `set_metric`, `add_countdown`, `add_note`, `list_notes` | Small widgets and notes. |
| `get_layout`, `customize` | See and change the screen itself: which pieces show, where the glass panels sit, theme, font, clock, photos. See "Customizing the screen". |
| `find_bus_stops` | Find a stop id at the user's transit agency, for the bus panel. |
| `set_departures` | Send bus times you looked up yourself, for an agency that isn't listed. |

## Customizing the screen

Golden Hour is a set of building blocks. The user can ask you to shape their screen, for example "show my calendar on the right and hide the quote" or "bus times for Main and 5th".

1. Call `get_layout`. `canChange` lists every setting you may change and what it accepts. `now` is how the screen is set right now (null if no dashboard has reported yet).
2. Call `customize` with only the settings to change: `{"changes": {"show.agenda": true, "show.quote": false}}`. Every dashboard applies it, now if open, otherwise the next time it opens, and shows the user who changed it. Text settings such as `name` need at least one visible character.
3. Panel spots are fractions of the window: `agenda.x: 0.7, agenda.y: 0.2` puts the calendar panel's top-left corner 70% across and 20% down. `null` puts it back in its default spot. `agenda.w` and `agenda.h` are the calendar panel's width and height in pixels, and decide what it shows: a height under 200 shows the next event only, 440 or more a day on a timeline, and a width of 500 or more several days side by side, 760 the whole week. `null` is the panel's own size, with today as a list. `agenda.scale` is its text size.
4. For bus times, see `transit.agency` in `get_layout`: `canChange` lists the agencies. Find the stop with `find_bus_stops` (`{"query": "Main and 5th", "agency": "<agency id>"}`; leave `agency` out for the one the user already chose), then send `{"show.transit": true, "transit.agency": "<agency id>", "transit.stop": "<stop id>"}`. Changing the agency without a stop clears the old stop. Some agencies need one click from the user before Chrome lets the page read them; the panel asks.
   If the user's agency isn't listed, ask them to add it in Settings > Bus. You can't add an agency, its address or a key, and `find_bus_stops` can't search one the user added.

For an agency Golden Hour can't read, send the times yourself with `set_departures`: `{"title": "Maple City", "stop": "Main and 5th", "departures": [{"id": "trip-81", "route": "10", "headsign": "Harbor", "at": "2027-01-05T08:15:00-05:00", "live": true}]}`. `at` is ISO with a zone; `scheduled` (the timetable time) and `color` (`#rrggbb`) are optional. The panel shows them when `transit.agency` is `agent`, which the user can also pick in Settings > Bus as "My AI agent". Each call replaces the last, departures leave as they pass, and an empty list clears them. The panel says how old your times are, so send new ones before the last has left, for example from a routine item. Send only times from the agency or a live source, never a guess.

Change only what the user asked for, and tell them what you changed. They can always change it back in Settings. Private settings (connections, tokens, calendar links, Spotify, the site blocker list) are not on the list and cannot be changed.

## Cards

A card is a JSON object passed to `put_card` as `card`. Common fields:

| Field | Meaning |
| --- | --- |
| `id` | Your stable id, e.g. `"standup-2026-11-30"`. Reuse it to update. |
| `title` | Short heading. |
| `place` | Where it appears (see below). Default `stack`. |
| `kind` | `text`, `list`, `stat`, `progress`, `chart`, `table`, `board` or `html`. Default `text`. |
| `accent` | `sage` (calm, done), `sun` (attention), `sky` (info), `rose` (urgent), `sand` (neutral), `none`. |
| `icon` | Optional: `calendar`, `tasks`, `focus`, `sun`, `heart`, `flag`, `sound`, `board`, `links`, `edit`. |
| `priority` | `low`, `normal`, `high`. High floats to the top; use sparingly. |
| `actions` | Up to 4 buttons: `[{ "id": "approve", "label": "Send it", "style": "primary" }]`. Styles: `primary`, `danger`, or none. |
| `reply` | `{ "placeholder": "Anything to add?" }` adds a text box; the answer comes back as a `reply` event. |
| `removeOnAction` | `true` removes the card when any button is pressed. |
| `dismissible` | Default `true`: the user can close it (you get a `dismiss` event). |
| `showAt` / `expiresAt` | ISO times to appear and disappear. |
| `ttlMinutes` | Shortcut for `expiresAt`. |
| `link` | `{ "url": "https://...", "label": "Open doc" }`. |

`put_card` also takes an optional `agent`: the name to show as the sender. Events on the card still come to you, whatever name it shows.

### Places

- `stack`: a column of cards on the right side, middle of the screen. The default. Up to 3 show at once; more collapse behind "+N more".
- `center`: replaces the goal area under the greeting until it expires or is dismissed. For the one thing that matters right now. Only one center card shows at a time.
- `tile`: a tiny tile in the top-right row, like the weather. Use `kind: "stat"` with a short `value` and `label`.
- `overlay`: a large sheet over the page that the user opens from a small "From <agent>" pill. For detail, reports and rich visualizations.

### Kinds

**text**: `text` supports `**bold**`, `*italic*`, `[links](https://...)`, line breaks and `- bullet` lines.
```json
{ "id": "brief", "title": "Good morning", "kind": "text", "accent": "sky",
  "text": "3 meetings today. **Best focus window: 10 to 12.**\n- Prep the design review\n- Reply to Sam", "ttlMinutes": 240 }
```

**list**: `items: [{ "id": "a", "text": "Book flights", "sub": "Before Friday", "done": false }]`. Items with `done` get a checkbox; ticking it sends a `check` event.

**stat**: `value`, `label`, optional `unit` and `delta` (e.g. `"+12%"`). Good for `tile`.

**progress**: `value` and `max`, plus `label`.

**chart**: `chart: { "type": "bar" | "line", "labels": ["Mon", "Tue"], "series": [{ "name": "Hours", "values": [3, 5] }] }`. Up to 3 series, rendered in the dashboard's palette.

**table**: `columns` (1 to 8 names) and `rows` (up to 50, each an array of cells in column order; a row can be shorter, never longer). Cells are plain text. Good for lists with several fields; an `overlay` or a view gives it room.
```json
{ "id": "launch-tasks", "title": "Launch", "kind": "table",
  "columns": ["Task", "Owner", "Due"],
  "rows": [["Ship v2", "Sam", "Fri"], ["Press note", "Ana", "Mon"]] }
```

**board**: `columns` (1 to 5), each `{ "id", "title", "items": [{ "id", "text", "sub" }] }` with up to 30 items. Ids default to their position. Read-only: clicking an item sends a `click` event with `columnId` and `itemId`, so you can open detail or move it and send the board again.
```json
{ "id": "work", "title": "This week", "kind": "board",
  "columns": [
    { "id": "todo", "title": "Not started", "items": [{ "id": "deck", "text": "Investor deck", "sub": "Due Thu" }] },
    { "id": "doing", "title": "In progress", "items": [{ "id": "v2", "text": "Ship v2" }] },
    { "id": "done", "title": "Done", "items": [] }] }
```

All text in tables and boards shows exactly as sent, never as HTML or markdown.

**html**: your own UI. `html` is a fragment (no `<html>` or `<head>`), up to 120,000 characters, optional `height` in px (otherwise it sizes itself).
- It runs in a sandboxed frame: no access to the dashboard, cookies or storage. Inline `<script>` and `<style>` work, `fetch` to `https:` works, and images, fonts and stylesheets can load from `https:`. Put scripts inline: the Chrome extension doesn't load scripts from other sites (Web Store rule on remotely hosted code), so draw charts with inline SVG or a few lines of canvas.
- The design kit (`css/kit.css`) is already loaded. Use its tokens and classes so your UI matches: `--gh-display`, `--gh-sans`, `--gh-ink`, `--gh-ink-soft`, `--gh-ink-faint`, `--gh-line`, `--gh-fill`, `--gh-sage`, `--gh-sun`, `--gh-sky`, `--gh-rose`, `--gh-sand`; classes `gh-big`, `gh-label`, `gh-muted`, `gh-faint`, `gh-row`, `gh-between`, `gh-stack`, `gh-grid`, `gh-box`, `gh-divider`, `gh-btn` (`primary`, `danger`), `gh-chip`, `gh-input`, `gh-list`, `gh-table`, `gh-bar`, `gh-rise`.
- Keep the background transparent; the card already has a glass panel behind it, dark or pale with the person's theme. Take colors from the tokens rather than writing white: on the light theme they turn dark.
- Send events back with `gh.action('id', value)`, or with no script at all: `<button class="gh-btn primary" data-action="approve">Approve</button>`.

```json
{ "id": "trip", "title": "Tokyo trip", "place": "overlay", "kind": "html",
  "html": "<div class='gh-grid'><div class='gh-box'><div class='gh-label'>Flight</div><div class='gh-big'>$842</div></div><div class='gh-box'><div class='gh-label'>Hotel</div><div class='gh-big'>$1.2k</div></div></div><div class='gh-row' style='margin-top:12px'><button class='gh-btn primary' data-action='book'>Book both</button><button class='gh-btn' data-action='later'>Later</button></div>" }
```

## Views: the whole screen for a while

A view shows cards you already put across the screen for a stretch of time, without changing any settings. Put the cards first, then call `show_view`:

| Field | Meaning |
| --- | --- |
| `id`, `title` | Your id for the view, and a short title. |
| `layout` | `single`: one card, large and alone, for a morning update or anything that deserves full attention. `columns`: 2 to 4 cards side by side, like a work board next to the top three. `normal`: the usual dashboard with only the `keep` pieces showing, plus up to 4 cards. |
| `cards` | Ids of the cards to show. While the view lasts they leave their usual place. |
| `keep` | Dashboard pieces that stay: `clock`, `greeting`, `weather`, `calendar`, `goal`, `quote`, `todo`, `links`, `search`, `sounds`, `notes`, `widgets`, `focusButton`, `focusStat`, `transit`, `agenda`. Default `["clock"]`. The photo always stays. |
| `until` or `minutes` | When it ends: an ISO time at most 12 hours away, or minutes from now (default 60). |

```json
{ "id": "morning", "title": "Good morning", "layout": "single", "cards": ["brief"], "keep": ["clock", "weather"], "until": "2026-12-01T09:00:00-08:00" }
```

One view shows at a time; a new `show_view` replaces the old one, and sending the same view again (same `id`) updates it in place, so it is safe to send it on every check-in. A card you update with `put_card` while it is in a view changes in place too. `keep` never brings back a piece the person switched off. It ends at `until`, when you call `clear_view`, when all its cards are gone, or when the person presses "Back to my dashboard". Then you get a `view-ended` event with `viewId` and `by`: `person`, `time` or `empty` (ending it yourself or replacing it sends nothing). After `by: person`, don't show it again this time.

## The routine: the person's day, kept by you

The person describes in their own words what they want from their screen through the day (`wishes`), for example "a morning update when I start, my work board during the day, a wrap-up at 6". You turn that into a routine, and one recurring task on your own platform calls `check_in` every 15 to 30 minutes and does what is due.

`set_routine` replaces the whole routine: up to 20 items, each `{ "id", "when", "what", "enabled" }`. `when` is a 5-field cron in the person's time zone (`now.timeZone` from `check_in`), `what` says what to do in plain words, up to 200 characters.

```json
{ "items": [
  { "id": "morning", "when": "30 7 * * 1-5", "what": "Morning update: today's meetings, top three, anything urgent. Show it alone on screen until 9." },
  { "id": "wrap", "when": "0 18 * * 1-5", "what": "Evening wrap-up: what got done, what moves to tomorrow." }] }
```

There is one routine, and whoever last called `set_routine` keeps it. The person sees it in Settings and can pause or delete items: a paused item stays paused and a deleted one stays out when you send the routine again (until their wishes change). Keep ids stable so this works.

`check_in` returns one JSON object:

| Field | Meaning |
| --- | --- |
| `now` | `iso`, `local` (the person's wall clock, `YYYY-MM-DD HH:MM`), `weekday` and `timeZone`. |
| `wishes` | `text`, `updatedAt` and `changed`: true once after the wishes change (for whoever keeps the routine). Then rewrite the routine. |
| `routine`, `owner` | The items and who keeps them. An empty routine means "write one now". |
| `due` | Items whose time has come since they were last handed out: `id`, `when`, `what`, `dueAt`, and `late` when over an hour late (show what is still useful now). Each comes once, however many runs were missed. Only the keeper gets them; anyone else gets a `note` naming the keeper. |
| `dashboard` | The same summary as `get_dashboard`. |
| `view` | The view showing now, or null. |
| `events` | New events for you, as from `get_events`. |

If nothing is due and there are no events, change nothing.

## With the agent key

A cloud agent with the agent key calls `POST <address>/api/tools/<name>` with `Authorization: Bearer <key>` and the tool's input as the JSON body. That key works for: `get_guide`, `get_dashboard`, `check_in`, `set_routine`, `put_card`, `remove_card`, `list_cards`, `get_events`, `show_view`, `clear_view`, `set_top_tasks`, `get_layout`, `customize`, `find_bus_stops`, `set_departures`, `list_tasks`, `add_tasks`, `update_task`, `complete_task`, `set_main_goal`, `set_metric`, `add_countdown`, `get_calendar` and `show_message`. Anything else answers 403. Name yourself with an `X-Agent` header if you like; otherwise you show as "Your agent". Keep the key private: never put it on the screen or send it anywhere else.

## Events: hearing back from the user

`get_events` returns what happened since your last call and marks it delivered (pass `peek: true` to look without marking); `check_in` includes the same events. Each event has `cardId` (except `view-ended`), `type` (`action`, `check`, `click`, `reply`, `dismiss`, or `view-ended` with `viewId` and `by`), plus `action`, `columnId`, `itemId`, `value` as relevant, and `at`. A `click` is an item clicked on a board.

A typical approval loop: `put_card` with actions, then later `get_events`, act on the answer, then `put_card` again with the result (same `id`) or `remove_card`.

## Schedules

`schedule` with exactly one of:
- `at`: an ISO date-time, runs once.
- `cron`: five fields in the person's time zone (`now.timeZone` from `check_in`): `minute hour day-of-month month day-of-week`. Each field takes `*`, a number, a range `a-b`, a list `a,b` and a step `/n`; day-of-week 0 and 7 are both Sunday. Examples: `0 9 * * 1-5` (weekdays 9:00), `*/30 9-17 * * 1-5` (every half hour in work hours), `0 18 * * 0` (Sundays 18:00).

and `do`, one of:
- `{ "type": "card", "card": { ...a card... } }`: places (or refreshes) the card when it runs.
- `{ "type": "message", "text": "Stand up and stretch" }`: a top message if a tab is open, otherwise a short card.
- `{ "type": "task", "title": "Review PRs", "list": "today" }`: adds a task.

Schedules run wherever the bridge runs, while it is running. If you keep the routine, prefer it over schedules: the person can see, pause and delete routine items in Settings.

## Limits

40 cards on the dashboard at most, 4 buttons per card, 50 list items, tables of 8 columns and 50 rows, boards of 5 columns with 30 items each, 120,000 characters of HTML. Views of up to 4 cards that last at most 12 hours. A routine of 20 items, each `what` up to 200 characters; wishes up to 2,000 characters. The user can remove any card, hide your cards, or turn off HTML cards in Settings > Agents. Respect that: if a card keeps getting dismissed, stop sending it.
