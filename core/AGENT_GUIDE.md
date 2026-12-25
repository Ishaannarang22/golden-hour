# Golden Hour: guide for agents

Golden Hour is a person's new-tab page: a full-screen photo from somewhere in the world with a big clock, a greeting, one main goal, a quote, and small tools in the corners. They see it many times a day, usually for a second or two. Part of it is yours. You can write any interface you like and put it anywhere on the screen, fill the whole screen for a while, ask the person something and hear the answer, and decide what shows up when. Nobody has drawn the forms for you: a board, a map of a week or one sentence in large type are all yours to invent.

Read this once with `get_guide` before you start. Call `get_dashboard` (or `check_in`, if you keep the person's routine) to see what is on screen before you change it.

## What matters

1. **Calm first.** This page is a breath between tasks. Show what the person needs to see now, and prefer one clear thing over three.
2. **Make it theirs.** Start from what this person asked for and invent the interface that shows it best.
3. **A display, not a chat.** Never talk to the person through it. A few words say it better than a paragraph, and detail waits behind a click.
4. **Ask, don't assume.** When something needs a decision, put a card with `actions` and read the answer with `get_events`. Don't do anything outside this page on a guess.
5. **Clean up.** Reuse a card's `id` to update it, give what is temporary a `ttlMinutes` or `expiresAt`, and remove what is no longer useful.

## Tools

| Tool | What it does |
| --- | --- |
| `get_dashboard` | What is there now: the goal, tasks, minutes focused, coming events, the cards on screen, and whether a dashboard is open. |
| `check_in` | For whoever keeps the routine, one call that has it all: the time, the person's wishes, the routine, what is due, the dashboard, the current view and new events. See "The routine". |
| `set_routine` | Write the routine you keep for the person from their wishes. |
| `put_card`, `remove_card` | Put something on the screen or update it (same `id`), and take it away. |
| `list_cards` | The cards on the dashboard and how each one came out on screen. |
| `save_design`, `list_designs`, `get_design`, `delete_design` | Interfaces you wrote, kept to fill with data. See "What you can put on the screen". |
| `show_view`, `clear_view` | Fill the whole screen for a while with cards you already put, and give it back. See "Views". |
| `get_events` | What the person did with your cards since you last asked, and what went wrong with how one came out. See "Events". |
| `schedule`, `list_schedules`, `cancel_schedule` | Something later, once or repeating. See "Schedules". |
| `list_tasks`, `add_tasks`, `update_task`, `complete_task`, `delete_task`, `clear_completed` | The person's task list (Today and Inbox). |
| `set_main_goal`, `complete_main_goal` | The one big goal under the greeting. |
| `set_top_tasks` | Replace the top three tasks in the center, most important first. Read `get_dashboard` first: `topThree` is what shows now, `finishedTopTasks` is what the person checked off. Don't send a finished one again. |
| `get_calendar` | Coming events from the calendars the person connected, as their dashboard last read them. |
| `add_note`, `list_notes`, `set_metric`, `add_countdown` | Notes and small tiles. |
| `show_message` | A short message that slides in at the top. |
| `start_focus`, `stop_focus`, `play_sound`, `stop_sound`, `play_spotify`, `stop_spotify`, `next_photo`, `show_today_board` | Do something on the open dashboard. |
| `get_layout`, `customize` | See and change the screen itself: which pieces show, where the glass panels sit, theme, font, clock, photos. See "Changing the screen". |
| `find_bus_stops`, `set_departures` | Find a stop id at the person's transit agency, or send bus times yourself. |

The person chose how much you may do, so you may not have all of these: **Look only** has the tools that change nothing (then use `get_dashboard`, not `check_in`), **Show things** adds cards, views, the routine, schedules and messages, and **Full help** adds the rest, such as tasks, goals, notes, the layout and saving designs. If a tool says it needs another level, don't try it again. Tell the person where they can change it.

What you change is saved right away, and an open tab shows it within seconds. The tools that do something on the open dashboard, and `show_message`, work only while the person has a new tab open. The answer says whether one is.

## Changing the screen

Golden Hour itself is a set of building blocks, and the person can ask you to arrange them, for example "show my calendar on the right and hide the quote" or "bus times for Main and 5th".

1. Call `get_layout`. `canChange` lists every setting you may change and what it accepts. `now` is how the screen is set right now (null until a dashboard has reported it).
2. Call `customize` with only the settings to change: `{"changes": {"show.agenda": true, "show.quote": false}}`. Every dashboard applies it, now if open, otherwise the next time it opens, and tells the person who changed it. Text settings such as `name` need at least one visible character.
3. Panel spots are fractions of the window: `agenda.x: 0.7, agenda.y: 0.2` puts the calendar panel's top-left corner 70% across and 20% down. `null` puts it back in its default spot. `agenda.w` and `agenda.h` are the calendar panel's width and height in pixels, and decide what it shows: a height under 200 shows the next event only, 440 or more a day on a timeline, and a width of 500 or more several days side by side, 760 the whole week. `null` is the panel's own size, with today as a list. `agenda.scale` is its text size.
4. For bus times, see `transit.agency` in `get_layout`: `canChange` lists the agencies. Find the stop with `find_bus_stops` (`{"query": "Main and 5th", "agency": "<agency id>"}`; leave `agency` out for the one the person already chose), then send `{"show.transit": true, "transit.agency": "<agency id>", "transit.stop": "<stop id>"}`. Changing the agency without a stop clears the old stop. Some agencies need one click from the person before Chrome lets the page read them; the panel asks.
   If their agency isn't listed, ask them to add it in Settings > Bus. You can't add an agency, its address or a key, and `find_bus_stops` can't search one they added.

For an agency Golden Hour can't read, send the times yourself with `set_departures`: `{"title": "Maple City", "stop": "Main and 5th", "departures": [{"id": "trip-81", "route": "10", "headsign": "Harbor", "at": "2027-01-05T08:15:00-05:00", "live": true}]}`. `at` is ISO with a zone; `scheduled` (the timetable time) and `color` (`#rrggbb`) are optional. The panel shows them when `transit.agency` is `agent`, which the person can also pick in Settings > Bus as "My AI agent". Each call replaces the last, departures leave as they pass, and an empty list clears them. The panel says how old your times are, so send new ones before the last has left, for example from a routine item. Send only times from the agency or a live source, never a guess.

Change only what the person asked for, and tell them what you changed. They can always change it back in Settings. Private settings (the account, calendar links, Spotify, the site blocker's list) are not in `canChange`, and you can't reach them.

## What you can put on the screen

Anything you can write as a small web page: a tide clock, a savings jar that fills, a trip as a line with today on it. You write the interface; this page gives it a place, a look and a way to answer you. Think about what the person needs to see at a glance first, and only then about which of these to use:

- **Your own design.** Write an interface once with `save_design`, then keep it fresh by sending only data. For anything that comes back: a board, a day, a project, a habit.
- **A one-off**, with `html` right in the card, written the same way. For something you show once, or when you can't save designs.
- **A quick kind** (`text`, `list`, `stat`, `progress`, `chart`, `table`, `board`), for when plain is right. A reminder needs no design.

`list_designs` shows what is already saved, by you, by the person's other agents, or by Golden Hour. The ones that come with it (`work-board`, `project`, `replies`, `day-plan`, `horizon`, `choice`, `steps`) are ordinary designs: use them, read them with `get_design` to see how something is done, or save your own version under the same id. None of them is a limit. When the person wants something else, write that.

### Making a good one

- **One idea.** Ask what the person should know after one second, and make that the largest thing. The rest is smaller, or waits behind a click.
- **Glanceable, then calm.** It sits behind a clock and is seen dozens of times a day. Few words, few colors, no blinking, nothing that moves unless something changed.
- **Give it a shape that fits the subject.** A line to a deadline, a sun over a day and a ring that fills say more than a box with a number in it.
- **Real data only.** Text can be long, missing or empty: plan for all three. With nothing to show, say so in one quiet line, or remove the card. No news is not a card.
- **Any size.** Your frame is its own window, so `@media (min-width: 600px)` is about your card. The updates column is about 300 px wide, a full view over 1,000.

### Writing a design

`html` is one string: markup, a `<style>` and a `<script>`. Draw from data with `gh.render`, and it draws again whenever the data changes. This is a complete design:

```json
{ "id": "savings-jar",
  "description": "A jar that fills up as the person saves for something. Good as an update or a small panel.",
  "shape": { "goal": "what for", "saved": "number", "target": "number", "last": "optional: { amount, at }" },
  "sample": { "goal": "Bike", "saved": 340, "target": 500, "last": { "amount": 40, "at": "2027-01-04T18:00:00Z" } },
  "html": "<style>.jar{display:flex;gap:16px;align-items:center}.glass{width:64px;height:84px;border:2px solid var(--gh-ink-faint);border-top:0;border-radius:6px 6px 16px 16px;overflow:hidden;display:flex;align-items:flex-end}.fill{width:100%;background:var(--gh-accent);transition:height .7s var(--gh-ease)}</style><script>gh.render((d) => !d.target ? html`<p class=\"gh-empty\">Nothing to save for yet.</p>` : html`<div class=\"jar\"><div class=\"glass\"><div class=\"fill\" style=\"height:${Math.min(100, d.saved / d.target * 100)}%\"></div></div><div><div class=\"gh-big\">$<span data-count>${d.saved}</span></div><div class=\"gh-muted\">of $${d.target} for ${d.goal}</div>${d.last && html`<div class=\"gh-faint\">$${d.last.amount} added ${gh.ago(d.last.at)}</div>`}</div></div>`)</script>" }
```

Then show it, and later send only what changed:

```json
{ "card": { "id": "bike", "design": "savings-jar", "accent": "sun", "data": { "goal": "Bike", "saved": 340, "target": 500 } } }
{ "card": { "id": "bike", "patch": { "saved": 380 } } }
```

`patch` maps paths to new values. In a list, name an item by its `id`; `+` adds one at the end and `null` takes one away: `{ "items.v2.done": true, "items.+": { "id": "v3", "text": "Call Sam" }, "items.v1": null }`. Give things in lists an `id`.

What a design can use, all under `gh`:

| | |
| --- | --- |
| `gh.render(fn, target?)` | Draws `fn(data)` and redraws when data changes. What stays keeps its element. Give list items `data-key="${id}"` and they glide to a new place, arrive and leave gently. `data-count` counts a number up or down. |
| `` html`...` `` | The template for `render`. Anything put in shows as text, never as HTML; lists and other templates nest; `false` and missing values show nothing. |
| `gh.ago(t)` `gh.until(t)` `gh.countdown(t)` `gh.time(t)` `gh.day(t)` | Times that keep themselves right: "5 min ago", "2 h 10 min", "4:59", "9:30", "tomorrow". Put them straight in a template. |
| `gh.send(name, value)` | Tells you something happened, as an `action` event. Without a script: `<button data-action="book" data-value="2">`. |
| `gh.change(patch)` | Changes the data at once, here and for you: a `change` event with the `patch`. For checking, moving, editing. Without a script: `data-change='{"items.v2.done": true}'`. |
| `gh.reply(text)` | Sends words back, as a `reply` event. `<form data-reply>` does it with whatever is in it. |
| `gh.recall(key, otherwise)` `gh.remember(key, value)` | A little memory in the person's browser, for an open section or a chosen tab. `data-set="tab:week"` on a button does the same. |
| `gh.on('click', '.row', (el, event) => ...)` | Listens for anything drawn now or later. `gh.on('size', fn)`, also `data`, `theme`, `show` and `hide`. |
| `gh.every(ms, fn)` `gh.icon(name)` `gh.data` `gh.size` `gh.theme` `gh.calm` | A timer that rests while the card is out of sight; a dashboard icon; the data; `{ width, height, place, fill }`; `light` or `dark`; true when the person wants less motion. |

The design kit is loaded in every frame. (Over MCP you can read it as the resource `golden-hour://design-kit.css`; the names below are enough to work with.) Take colors from its names, so your design is right on dark and pale glass: `--gh-ink`, `--gh-ink-soft`, `--gh-ink-faint`, `--gh-line`, `--gh-fill`, `--gh-fill-strong`, `--gh-panel`, `--gh-accent` (the card's own `accent`), `--gh-sage`, `--gh-sun`, `--gh-sky`, `--gh-rose`, `--gh-sand`. Headings and large numbers use `--gh-display`, the person's own font. There are classes for the common things (`gh-big`, `gh-muted`, `gh-faint`, `gh-btn`, `gh-check`, `gh-input`, `gh-list`, `gh-bar`, `gh-grid`, `gh-empty`), none of which you have to use. Leave the background clear: the glass is already there.

A frame is on its own. It can't reach the dashboard, other cards, cookies or storage, can't open another page inside itself, and loads no scripts from elsewhere: write them inline. `fetch`, images, fonts and stylesheets work over `https:`. Links open in a new tab.

### Checking your work

You can't see the screen, so it tells you. An open dashboard draws what you send and reports back, which takes up to half a minute, so the answer to your call can't have it yet. Look a little later:

- After `put_card` or `show_view`, `list_cards` has `onScreen` for each design or html card: how wide and tall it came out, the words on it, and `problems`. No `onScreen` means no tab has drawn this version yet.
- After `save_design`, an open dashboard tries the design out of sight with your sample at three widths, with long text and with no data. `get_design` says how that went, as `tried`.
- What goes wrong at any time reaches you as a `problem` event: an error, content too wide or too tall for its place, nothing drawn, no room for a panel, or a script paused because it never rested.

Fix what is wrong and send it again. If no dashboard is open, look the next time you run.

### Keeping it fresh

Save the design once, not on every run. In your routine write down what fills it ("Update card bike from the bank email, with a patch"), and on each run send only new data. The same data again changes nothing on screen, so it is safe to send. To improve a design, send `save_design` with its `id` and the part that is new; every card using it follows. If someone changed the data on the screen (a `change` event), work from that, and don't put back what they moved.

## Cards

Whatever fills it, everything on the screen is a card: a JSON object passed to `put_card` as `card`. Reuse its `id` to update it; fields you leave out stay as they are.

| Field | Meaning |
| --- | --- |
| `id` | Your stable id, e.g. `"standup"`. |
| `title` | A short heading. Leave it out if your design has its own. |
| `text` | For a design or html: the one line shown while the card is closed. For `text`: the card itself. |
| `place` | Where it appears (see below). Default `stack`. |
| `design`, `data`, `patch` | A saved design, what it shows, and a change to that. |
| `html` | A one-off interface, written the same way as a design's, and it can take `data` too. |
| `kind` | For the quick kinds. A card with `design` or `html` doesn't need it. |
| `accent` | `sage` (calm, done), `sun` (attention), `sky` (info), `rose` (trouble), `sand` (neutral), `none`. |
| `icon` | Optional, one of: `calendar`, `tasks`, `clock`, `focus`, `board`, `note`, `flag`, `heart`, `spark`, `sun`, `moon`, `cloud`, `partly`, `rain`, `snow`, `storm`, `fog`, `bus`, `links`, `search`, `sound`, `edit`, `trash`, `copy`, `check`, `plus`, `more`, `close`, `next`, `prev`, `play`, `pause`, `skip`, `reset`, `expand`, `pin`, `external`, `settings`, `stash`, `block`, `plug`, `quote`, `laptop`. `gh.icon` has the same ones. |
| `priority` | `high` stands out and stays open: only for what can't wait. `low` is one quiet line. |
| `size` | In the stack: `line` keeps it to one line until opened, `open` always shows it. |
| `surface` | `clear` draws a design straight on the photo, without glass. Best for a few large shapes and words. |
| `height` | A fixed height in px for a design or html. Otherwise it fits its content. |
| `actions` | Up to 4 buttons: `[{ "id": "approve", "label": "Send it", "style": "primary" }]`. Styles: `primary`, `danger`, or none. |
| `reply` | `{ "placeholder": "Anything to add?" }` adds a text box; the answer comes back as a `reply` event. |
| `removeOnAction` | `true` removes the card when any button is pressed. |
| `dismissible` | Default `true`: the person can close it (you get a `dismiss` event). |
| `showAt` / `expiresAt` / `ttlMinutes` | ISO times to appear and disappear, or minutes to live. |
| `link` | `{ "url": "https://...", "label": "Open doc" }`. |

`put_card` also takes an optional `agent`: the name to show as the sender. Events on the card still come to you, whatever name it shows. After a button or a reply the card shows what the person answered, until you change it.

### Places

- `stack`: the updates on the right. What is urgent stands on its own, the newest is open, the rest wait as one line each. The default.
- `panel`: anywhere, at any size, with `box`: `x` and `y` run from 0 (left, top) to 1 (right, bottom), `w` and `h` are pixels or a share of the window up to 1. Leave `h` out to fit the content. `{ "x": 0, "y": 0.3, "w": 340 }` is a panel on the left; `{ "x": 0.5, "y": 1, "w": 0.6 }` a wide one along the bottom. A panel never covers the clock and moves aside when a window is small; with no room at all it waits behind a button. The person can move and resize it, and their choice stays.
- `center`: replaces the goal area under the greeting until it expires or is dismissed. For the one thing that matters right now. Only one shows at a time.
- `tile`: a tiny tile in the top-right row, like the weather. Only a short `value` and `label` (`kind: "stat"`).
- `overlay`: a large sheet the person opens from a small button. For detail and anything rich they choose to look at.

To fill the screen, or to arrange several cards the way you want, use a view.

### Quick kinds

**text**: `text` supports `**bold**`, `*italic*`, `[links](https://...)`, line breaks and `- bullet` lines.
```json
{ "id": "brief", "title": "Good morning", "text": "3 meetings today. **Best focus window: 10 to 12.**\n- Prep the design review\n- Reply to Sam", "ttlMinutes": 240 }
```

**list**: `items: [{ "id": "a", "text": "Book flights", "sub": "Before Friday", "done": false }]`. Items with `done` get a checkbox; ticking it sends a `check` event.

**stat**: `value`, `label`, optional `unit` and `delta` (e.g. `"+12%"`). **progress**: `value` and `max`, plus `label`.

**chart**: `chart: { "type": "bar" | "line", "labels": ["Mon", "Tue"], "series": [{ "name": "Hours", "values": [3, 5] }] }`, up to 3 series.

**table**: `columns` (1 to 8 names) and `rows` (up to 50, each an array of cells in column order; a row can be shorter, never longer).
```json
{ "id": "launch-tasks", "title": "Launch", "kind": "table",
  "columns": ["Task", "Owner", "Due"],
  "rows": [["Ship v2", "Sam", "Fri"], ["Press note", "Ana", "Mon"]] }
```

**board**: `columns` (1 to 5), each `{ "id", "title", "items": [{ "id", "text", "sub" }] }` with up to 30 items. Clicking an item sends a `click` event with `columnId` and `itemId`. For a board the person can work on themselves, use the `work-board` design.

All text in tables and boards shows exactly as sent, never as HTML or markdown.

## Views: the whole screen for a while

A view shows cards you already put across the screen for a stretch of time, without changing any settings. Put the cards first, then call `show_view`:

| Field | Meaning |
| --- | --- |
| `id`, `title` | Your id for the view, and a short title. |
| `layout` | `single`: one card, large and alone, for a morning update or anything that deserves full attention. `columns`: 2 to 4 cards side by side, like a work board next to the top three. `normal`: the usual dashboard with only the `keep` pieces showing, plus up to 4 cards. `full`: one card fills the screen. `grid`: up to 8 cards, arranged as you draw them in `areas`. |
| `cards` | Ids of the cards to show. While the view lasts they leave their usual place. Not needed with `areas`. |
| `areas` | For `grid`: rows of card ids, one per cell, `.` for an empty one. `["plan plan next", "plan plan replies"]` makes `plan` large on the left with two cards stacked on its right. Each card has to fill one rectangle, at most 6 by 6 cells. |
| `keep` | Dashboard pieces that stay: `clock`, `greeting`, `weather`, `calendar`, `goal`, `quote`, `todo`, `links`, `search`, `sounds`, `notes`, `widgets`, `focusButton`, `focusStat`, `transit`, `agenda`. Default `["clock"]`, and nothing for `full`. The photo always stays. |
| `until` or `minutes` | When it ends: an ISO time at most 12 hours away, or minutes from now (default 60). |

```json
{ "id": "morning", "title": "Good morning", "layout": "single", "cards": ["brief"], "keep": ["clock", "weather"], "until": "2026-12-01T09:00:00-08:00" }
```

One view shows at a time; a new `show_view` replaces the old one, and the same view sent again (same `id`) is updated in place, so it is safe to send on every check-in. A card you update with `put_card` while it is in a view changes in place too. `keep` never brings back a piece the person switched off. It ends at `until`, when you call `clear_view`, when all its cards are gone, or when the person presses "Back to my dashboard". Then you get a `view-ended` event with `viewId` and `by`: `person`, `time` or `empty` (ending it yourself or replacing it sends nothing). After `by: person`, don't show it again this time.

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

## Without MCP

An agent that runs commands or makes requests uses the same tools with its own key: `POST <address>/v1/tools/<name>` with the headers `Authorization: Bearer <key>` and `Content-Type: application/json`, and the tool's input as the JSON body. The answer is `{ "result": "..." }`, or `{ "error": "..." }` in words you can act on. `GET <address>/v1/tools` lists the tools you may use, with their inputs. The key is private: never put it on the screen or send it anywhere else.

## Events: hearing back

`get_events` returns what happened since your last call and marks it delivered (pass `peek: true` to look without marking); `check_in` includes the same events. Each event has `cardId` (except `view-ended`), `type` (`action`, `check`, `click`, `reply`, `dismiss`, `change`, `problem`, or `view-ended` with `viewId` and `by`), plus `action`, `columnId`, `itemId`, `value` as relevant, and `at`. A `click` is an item clicked on a board. A `change` has the `patch` the person made to a design's data, already applied to the card: carry it over to where the data comes from. A `problem` says in words what is wrong with how a card came out, with its `width` and `height`: fix it and send it again.

A typical approval loop: `put_card` with actions, then later `get_events`, act on the answer, then `put_card` again with the result (same `id`) or `remove_card`.

## Schedules

`schedule` with exactly one of:
- `at`: an ISO date-time, runs once.
- `cron`: five fields in the person's time zone (`now.timeZone` from `check_in`): `minute hour day-of-month month day-of-week`. Each field takes `*`, a number, a range `a-b`, a list `a,b` and a step `/n`; day-of-week 0 and 7 are both Sunday. Examples: `0 9 * * 1-5` (weekdays 9:00), `*/30 9-17 * * 1-5` (every half hour in work hours), `0 18 * * 0` (Sundays 18:00).

and `do`, one of:
- `{ "type": "card", "card": { ...a card... } }`: places (or refreshes) the card when it runs.
- `{ "type": "message", "text": "Stand up and stretch" }`: a message at the top if a tab is open, otherwise a short card.
- `{ "type": "task", "title": "Review PRs", "list": "today" }`: adds a task.

What is due runs as soon as a dashboard is open or an agent calls, so nothing is lost while the computer is off. If you keep the routine, prefer it over schedules: a routine item can look things up when its time comes, and the person sees, pauses and deletes items in Settings.

## Limits

40 cards on the dashboard at most, 700,000 characters together. 40 saved designs, 600,000 characters together; one design up to 120,000 characters of html with a sample of up to 20,000. Data of up to 60,000 characters per card, 50 changes in one patch. 4 buttons per card, 50 list items, tables of 8 columns and 50 rows, boards of 5 columns with 30 items each. Views of up to 4 cards (`grid` 8) that last at most 12 hours. A design may send 20 events in 10 seconds and remember 4,000 characters; one that keeps the processor busy is paused. A routine of 20 items, each `what` up to 200 characters; wishes up to 2,000 characters. The whole dashboard holds up to 2 MB, and a person's agents can make 120 calls a minute together.

The person can remove any card, hide your cards, delete a design, or turn off custom interfaces in Settings > Agents (yours then don't show; the ones that come with Golden Hour do). Respect that: if a card keeps getting dismissed, stop sending it.
