# Golden Hour Cloud Plugin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A hosted Golden Hour MCP server at `https://golden.ishaannarang.xyz/mcp` with Google sign-in. It keeps each user's dashboard in a Cloudflare Durable Object and syncs it live with the Chrome extension, so ChatGPT and Claude can connect from their directories.

**Architecture:** The bridge's tool, op and card logic moves into `core/`, pure ES modules with no Node APIs. Both the local bridge (`bridge/server.mjs`) and a Cloudflare Worker (`cloud/`) use it. The Worker's default export is `@cloudflare/workers-oauth-provider` wrapping two handlers: an MCP API at `/mcp`, and a default handler for consent, Google sign-in, extension sessions, `/sync` and `/account`. Each user gets one SQLite-backed Durable Object, `UserDash`. The extension gets `extension/js/cloud.js`, a WebSocket client that replays queued ops.

**Tech Stack:** Plain ES modules (`.mjs` in `core/` and `cloud/`, `.js` in `extension/`). Cloudflare Workers and Durable Objects. `@cloudflare/workers-oauth-provider` 1.4.x. Wrangler 4 (dev only). `node:test` for unit tests. The existing headless-Chrome UI harness.

**Spec:** `docs/superpowers/specs/2026-12-01-cloud-plugin-design.md` (approved 2026-12-04). Read it before any task.

## Global Constraints

- Public origin `https://golden.ishaannarang.xyz`. MCP resource `https://golden.ishaannarang.xyz/mcp`. Google redirect `https://golden.ishaannarang.xyz/callback`. Claude callback `https://claude.ai/api/mcp/auth_callback` must work through dynamic client registration.
- Google scopes are exactly `openid email profile`. The server never stores or receives ICS links or Spotify tokens.
- Dependencies: `cloud/package.json` has only `@cloudflare/workers-oauth-provider` (dependency) and `wrangler` (devDependency). No MCP SDK, no `agents`, no vitest. Root `package.json` stays dependency-free.
- `core/` must not import any `node:*` module or `cloudflare:*`. IDs come from `crypto.getRandomValues`.
- Tool names and arguments stay exactly as in today's bridge. Every tool sets `title`, `annotations.readOnlyHint`, `annotations.destructiveHint` and `annotations.openWorldHint`.
- The extension renders from local storage first and must work fully when signed out or offline. Sign-in is offered only in Settings.
- The extension keeps its no-build-step ES modules. No new required permissions in `extension/manifest.json`.
- Copy and docs: calm tone, no em dashes, no emojis. README keeps its "Run it" section last. CSS: no gradients or glows.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Work only on branch `cloud-plugin-design` in `/Users/ishaan/Projects/golden-hour-cloud-design`.
- Limits: per-user data cap 5,000,000 bytes (JSON length). 120 MCP calls a minute per user. 600 sync messages a minute per user. Op de-duplication memory: last 500 op IDs.
- Support contact: `ishaannarang22@gmail.com`. Listing name `Golden Hour`. Short description `Your calm new tab, from chat`.

## Review Focus

1. **Two browsers edit while one is offline.** When it reconnects, its queued ops apply on top of the other browser's changes. Nothing is overwritten. Test: Task 6, `sync: queued ops from a second browser apply on top`.
2. **An op is resent after a dropped connection.** It applies once, so focus minutes are not doubled. Tests: Task 3, `applyClientOp ignores a repeated opId`, and Task 6.
3. **A user in New York sets a goal at 11:30 pm.** It belongs to their day, even though the server's clock (UTC) is on the next day. Test: Task 3, `goal date follows the user's time zone and the op's time`.
4. **The session token is revoked or the account is deleted elsewhere.** The tab signs out quietly and keeps working locally. Test: Task 10, UI test `Cloud: a revoked session signs out and the page keeps working`.
5. **An assistant uses a tab-only tool when no tab is open, or goes over the rate or size limit.** It gets a plain sentence back, never a crash. Tests: Task 3 (`tab commands with no tab open`) and Task 5 (`storage: over the size cap throws a clear error and keeps the old copy`).

---

## Part A: Shared core

### Task 1: Time zone and ID helpers

**Files:**
- Create: `core/ids.mjs`, `core/time.mjs`
- Test: `tests/unit/core-time.test.mjs`

**Interfaces:**
- Produces:
  - `uid(): string`: 8 base64url characters from `crypto.getRandomValues`.
  - `localTimeZone(): string`
  - `safeZone(tz: string | undefined): string`: returns `tz` if `Intl` accepts it, otherwise `'UTC'`.
  - `dayIn(tz: string, ms?: number): string`: `'YYYY-MM-DD'`.
  - `zonedFields(ms: number, tz: string): {y, mo, d, h, mi, dow}`: `mo` is 1-12, `dow` is 0-6 (Sunday is 0).
  - `zonedToUtc({y, mo, d, h, mi}, tz: string): number`: epoch ms.

- [ ] **Step 1: Write the failing tests**

```js
test('dayIn uses the zone, not the machine clock', () => {
  const t = Date.UTC(2026, 11, 2, 4, 30); // 11:30 pm Dec 1 in New York
  assert.equal(dayIn('America/New_York', t), '2026-12-01');
  assert.equal(dayIn('UTC', t), '2026-12-02');
});
test('zonedToUtc round-trips and handles both DST changes', () => {
  assert.equal(zonedToUtc({ y: 2026, mo: 12, d: 1, h: 9, mi: 0 }, 'America/New_York'), Date.UTC(2026, 11, 1, 14, 0));
  assert.equal(zonedToUtc({ y: 2026, mo: 7, d: 1, h: 9, mi: 0 }, 'America/New_York'), Date.UTC(2026, 6, 1, 13, 0));
  assert.equal(zonedFields(Date.UTC(2026, 6, 1, 13, 0), 'America/New_York').h, 9);
});
test('safeZone falls back to UTC and uid is url-safe', () => {
  assert.equal(safeZone('Not/AZone'), 'UTC');
  assert.match(uid(), /^[A-Za-z0-9_-]{8}$/);
});
```

- [ ] **Step 2: Run them and see them fail**
  - Run: `node --test tests/unit/core-time.test.mjs`
  - Expected: FAIL (module not found).

- [ ] **Step 3: Implement both modules**
  - Use `Intl.DateTimeFormat('en-US', {timeZone, hourCycle: 'h23', year, month, day, hour, minute, weekday: 'short'}).formatToParts`.
  - `zonedToUtc`:
    1. `guess = Date.UTC(fields)` and `off(ms) = Date.UTC(zonedFields(ms)) - floorToMinute(ms)`.
    2. Return `guess - off(guess - off(guess))`.
    3. A wall time inside a spring-forward gap lands an hour later. That is acceptable.

- [ ] **Step 4: Run the tests and see them pass**
  - Run: `node --test tests/unit/core-time.test.mjs`
  - Expected: PASS.

- [ ] **Step 5: Commit**: `git add core tests/unit/core-time.test.mjs && git commit -m "Add time zone and id helpers for the shared core"`

### Task 2: Move the canvas into the core with time-zone-aware schedules

**Files:**
- Move: `bridge/canvas.mjs` to `core/canvas.mjs` with `git mv`. Replace `node:crypto` with `uid` from `core/ids.mjs`.
- Modify: `tests/unit/canvas.test.mjs` (import path, plus new tests).

**Interfaces:**
- Consumes: Task 1 (`uid`, `zonedFields`, `zonedToUtc`, `localTimeZone`).
- Produces: the same exports as today's `bridge/canvas.mjs`, with these signature changes:
  - `nextCron(expr, from = new Date(), timeZone = localTimeZone()): Date`
  - `addSchedule(state, spec, agent, timeZone = localTimeZone())`
  - `runDue(state, run, timeZone = localTimeZone()): boolean`
  - New: `nextWake(state): number | null`, the earliest `schedules[].nextRun` or `cards[].expiresAt` in epoch ms.

- [ ] **Step 1: Point the existing tests at `../../core/canvas.mjs` and add the new ones**

```js
test('cron runs in the given zone', () => {
  const from = new Date(Date.UTC(2026, 11, 1, 12, 0));
  assert.equal(nextCron('0 9 * * *', from, 'America/New_York').toISOString(), '2026-12-01T14:00:00.000Z');
  assert.equal(nextCron('0 9 * * *', from, 'Asia/Tokyo').toISOString(), '2026-12-02T00:00:00.000Z');
});
test('cron is never earlier than from when clocks fall back', () => {
  const from = new Date(Date.UTC(2026, 10, 1, 5, 45)); // 1:45 am EDT, before the repeat hour
  assert.ok(nextCron('30 1 * * *', from, 'America/New_York') > from);
});
test('nextWake is the earliest schedule or card expiry', () => {
  const s = { cards: [{ id: 'a', expiresAt: '2026-12-01T10:00:00Z' }], schedules: [{ nextRun: '2026-12-01T09:00:00Z' }], events: [] };
  assert.equal(nextWake(s), Date.parse('2026-12-01T09:00:00Z'));
  assert.equal(nextWake({ cards: [], schedules: [], events: [] }), null);
});
```

- [ ] **Step 2: Run and see the new tests fail**
  - Run: `node --test tests/unit/canvas.test.mjs`
  - Expected: FAIL on the new tests. The old ones pass once the import path is fixed.

- [ ] **Step 3: Rewrite `nextCron`**
  - Keep the minute loop, but step a "wall clock" Date with UTC getters and setters. It starts from `zonedFields(from, timeZone)`.
  - Convert each match with `zonedToUtc`, and skip a match whose instant is `<= from`.

- [ ] **Step 4: Update the import in `bridge/server.mjs`**: `import * as canvas from '../core/canvas.mjs'`.

- [ ] **Step 5: Run the tests and see them pass**
  - Run: `npm run test:unit`
  - Expected: all PASS. This includes `bridge.test.mjs`, which is unchanged.

- [ ] **Step 6: Commit**: `git commit -am "Move the canvas into core and run schedules in the user's time zone"`

### Task 3: Dashboard core (state, ops, tools)

**Files:**
- Create: `core/dashboard.mjs`
- Test: `tests/unit/core-dashboard.test.mjs`

**Interfaces:**
- Consumes: Tasks 1-2.
- Produces:
  - `createState(): State`: today's bridge defaults plus `cards: [], events: [], schedules: [], seenOps: []`, without `calendarSources`.
  - `SYNCED_KEYS = ['tasks','goal','focusLog','focusSessions','widgets','notes','cards','schedules']`
  - `publicState(state): object`: the `SYNCED_KEYS` fields plus `updatedAt`.
  - `applyClientOp(state, op, {timeZone}): boolean`: false when `op.opId` was already seen. It throws on an unknown `op.type`.
  - `TOOLS: Array<{name, title, description, inputSchema, annotations}>`
  - `callTool(name, args, ctx): Promise<string>`
  - `summary(ctx): Promise<object>`
  - `sourceFor(client)` and `displayAgent(client)`, moved from the bridge.
  - The `ctx` passed to `callTool` and `summary`:
    - `{state, timeZone, agent, source, guide}`
    - `commit(): void`
    - `command(cmd): string`: sends to open tabs and returns the sentence for the agent.
    - `tabsOpen(): number`
    - `presence(): object | null`
    - `calendar(days): Promise<{events, asOf: number | null}>`

- [ ] **Step 1: Write the failing tests**
  - Build `ctx` with an in-memory state, `commit` as a counter, `command` that records, `tabsOpen` returning 0 or 1, and `calendar` returning a fixed snapshot.

```js
test('every tool has a title and all three hints', () => {
  for (const t of TOOLS) {
    assert.ok(t.title, t.name);
    for (const k of ['readOnlyHint', 'destructiveHint', 'openWorldHint']) assert.equal(typeof t.annotations[k], 'boolean', `${t.name}.${k}`);
  }
  const by = Object.fromEntries(TOOLS.map((t) => [t.name, t.annotations]));
  assert.equal(by.get_events.readOnlyHint, false);
  for (const n of ['delete_task', 'clear_completed', 'remove_card', 'cancel_schedule']) assert.equal(by[n].destructiveHint, true);
  for (const n of ['get_guide', 'list_cards', 'list_schedules', 'get_dashboard', 'list_tasks', 'get_calendar', 'list_notes']) assert.equal(by[n].readOnlyHint, true);
  assert.deepEqual(TOOLS.filter((t) => t.annotations.openWorldHint).map((t) => t.name), ['play_spotify']);
});
test('applyClientOp ignores a repeated opId', () => {
  const s = createState();
  const op = { type: 'focus.log', day: '2026-12-01', seconds: 600, opId: 'x1', at: Date.now() };
  assert.equal(applyClientOp(s, op, { timeZone: 'UTC' }), true);
  assert.equal(applyClientOp(s, op, { timeZone: 'UTC' }), false);
  assert.equal(s.focusLog['2026-12-01'], 600);
});
test("goal date follows the user's time zone and the op's time", () => {
  const s = createState();
  applyClientOp(s, { type: 'goal.set', text: 'Ship', opId: 'g', at: Date.UTC(2026, 11, 2, 4, 30) }, { timeZone: 'America/New_York' });
  assert.equal(s.goal.date, '2026-12-01');
});
test('tab commands with no tab open say so and do not throw', async () => {
  for (const name of ['start_focus', 'play_sound', 'next_photo', 'show_message', 'show_today_board']) {
    assert.match(await callTool(name, { scene: 'rain', text: 'hi' }, ctx({ tabs: 0 })), /No dashboard is open/);
  }
});
test('get_calendar reports how old the snapshot is', async () => {
  assert.match(await callTool('get_calendar', {}, ctx({ calendar: { events: [], asOf: null } })), /No calendar has been shared/);
});
```

- [ ] **Step 2: Run and see them fail**
  - Run: `node --test tests/unit/core-dashboard.test.mjs`
  - Expected: FAIL (module not found).

- [ ] **Step 3: Implement `core/dashboard.mjs`**
  - Move `ops`, `findTask`, `applyClientOp`, `fmtMin`, `summary`, `SCENES`, `cardSchema`, `TOOLS` and `callTool` out of `bridge/server.mjs`, so they work on `ctx.state` instead of the module global.
  - "Today" is `dayIn(ctx.timeZone)`. For `goal.set` it is `dayIn(timeZone, op.at ?? Date.now())`.
  - `seenOps` keeps the last 500 `opId`s.
  - `get_calendar` returns JSON `{asOf, events}`. When `asOf` is null it says: `No calendar has been shared from the dashboard yet. Calendars are added in the dashboard's Settings.`
  - Write a short human title for each tool, for example `Add tasks`.

- [ ] **Step 4: Run and see them pass**
  - Run: `node --test tests/unit/core-dashboard.test.mjs`
  - Expected: PASS.

- [ ] **Step 5: Commit**: `git add core tests/unit/core-dashboard.test.mjs && git commit -m "Add the shared dashboard core"`

### Task 4: MCP handler in core, bridge as a thin wrapper

**Files:**
- Create: `core/mcp.mjs`
- Modify: `bridge/server.mjs`. Delete everything Task 3 moved, and keep HTTP, SSE, stdio, ICS fetching and the tunnel.
- Test: `tests/unit/core-mcp.test.mjs`. The existing `tests/unit/bridge.test.mjs` stays unchanged.

**Interfaces:**
- Consumes: Task 3.
- Produces:
  - `handleRpc(msg, session, ctx): Promise<object | null>`. `session` is `{client: string}` and is mutated on `initialize`. `ctx` is Task 3's ctx minus `agent` and `source`, plus `kit` (CSS string) and `version`. The function derives `agent` and `source` from `session.client || ctx.defaultClient`.
  - `handleRpcBody(body, session, ctx)`, which handles batches.
  - `SERVER_INSTRUCTIONS: string`, today's `instructions` text.

- [ ] **Step 1: Write the failing tests**
  - `initialize` returns `serverInfo.name === 'golden-hour'` and stores the client name.
  - `tools/list` returns `TOOLS`.
  - `tools/call add_tasks` from client `claude-ai` adds a task with `source: 'claude'`.
  - An unknown tool gives `isError: true`.
  - `notifications/initialized` returns null.
  - `resources/read golden-hour://guide` returns `ctx.guide`.

- [ ] **Step 2: Run and see them fail**: `node --test tests/unit/core-mcp.test.mjs`

- [ ] **Step 3: Move `handleRpc` and `handleRpcBody` into `core/mcp.mjs`, then rewire the bridge**
  - In `bridge/server.mjs`, build one `ctx` factory with:
    - `state` is the module state.
    - `timeZone` is `localTimeZone()`.
    - `command` is today's SSE `command`.
    - `tabsOpen` is `() => clients.size`.
    - `presence` is the recent presence.
    - `calendar(days)` returns `{events: await calendarEvents(days), asOf: Date.now()}`.
    - `guide` is `GUIDE`, `kit` is `KIT`, and `version` is `VERSION`.
  - Pass that `ctx` to `handleRpcBody`, the REST tool route and the scheduler.

- [ ] **Step 4: Run the whole suite**
  - Run: `npm test`
  - Expected: every unit test and all 25 UI tests pass, with `bridge.test.mjs` untouched.

- [ ] **Step 5: Commit**: `git commit -am "Share the MCP handler between the bridge and the cloud"`

---

## Part B: Cloud service

### Task 5: Cloud project and per-user storage

**Files:**
- Create:
  - `cloud/package.json`: scripts `dev` (`wrangler dev`), `deploy` (`wrangler deploy`), `smoke` (`node scripts/smoke.mjs`).
  - `cloud/wrangler.jsonc`
  - `cloud/src/storage.mjs`
- Modify: `.gitignore` (add `cloud/.wrangler/` and `cloud/.dev.vars`)
- Test: `tests/unit/cloud-storage.test.mjs`

**Interfaces:**
- `wrangler.jsonc` sets these values:
  - `"name": "golden-hour"`, `"main": "src/index.mjs"`, `"compatibility_date": "2026-11-01"`
  - `"routes": [{"pattern": "golden.ishaannarang.xyz", "custom_domain": true}]`
  - `"durable_objects": {"bindings": [{"name": "USER_DASH", "class_name": "UserDash"}]}`
  - `"migrations": [{"tag": "v1", "new_sqlite_classes": ["UserDash"]}]`
  - `"kv_namespaces": [{"binding": "OAUTH_KV", "id": "<filled in Task 12>"}]`
  - `"assets": {"directory": "./public"}`
  - `"rules": [{"type": "Text", "globs": ["**/*.md", "**/*.css"], "fallthrough": true}]`
  - `"vars": {"PUBLIC_ORIGIN": "https://golden.ishaannarang.xyz", "EXTENSION_IDS": "<dev id from Task 11>"}`
- Produces:
  - `createStore(storage): {load(): Promise<State>, save(state): Promise<void>}`.
    - `storage` is the async DO KV API (`get`, `put`, `delete`, `list({prefix})`).
    - Keys: `doc` holds the state minus `cards`, and `card:<id>` holds one card each.
    - `save` writes `doc` and only the cards whose JSON changed since the last load or save, and deletes removed ones.
  - `MAX_BYTES = 5_000_000`

- [ ] **Step 1: Write the failing tests**
  - They run against a `Map`-backed fake storage.
  - Round trip: save, then a fresh `createStore` loads an equal state.
  - Saving after changing one card writes exactly one `card:` key, and removing a card deletes its key.
  - `storage: over the size cap throws a clear error and keeps the old copy`. It throws `/over 5 MB/`, and a fresh load still returns the previous state.
  - A fresh account loads `createState()`.

- [ ] **Step 2: Run and see them fail**: `node --test tests/unit/cloud-storage.test.mjs`

- [ ] **Step 3: Implement `cloud/src/storage.mjs`**
  - Measure the size before writing.
  - Error text: `Your Golden Hour data is over 5 MB. Remove some cards or notes and try again.`

- [ ] **Step 4: Run and see them pass**, then check that `cd cloud && npm install` installs only the two packages.

- [ ] **Step 5: Commit** `cloud/`, `.gitignore`, the test file and `cloud/package-lock.json`.

### Task 6: Sync protocol, first sign-in merge, rate limits (pure)

**Files:**
- Create: `cloud/src/sync.mjs`, `cloud/src/merge.mjs`, `cloud/src/limits.mjs`
- Test: `tests/unit/cloud-sync.test.mjs`

**Interfaces:**
- Messages are JSON with a `t` field.
  - Tab to server:
    - `{t:'hello', timeZone, mode:'replay'|'merge'|'replace', data?}`
    - `{t:'ops', ops:[op...]}`, where each op carries `opId` and `at`.
    - `{t:'presence', focusMode, timer, sound, photo, timeZone}`
    - `{t:'calendar', at, events:[{title, start, end, allDay, link, calendar}]}`
    - `{t:'import', data}`
  - Server to tab:
    - `{t:'state', state}`
    - `{t:'ack', opIds}`
    - `{t:'command', command}`
    - `{t:'error', message}`
- Produces:
  - `handleSyncMessage(state, msg, {timeZone}): {changed: boolean, reply: object[], broadcastState: boolean, timeZone?: string, presence?: object, calendar?: object}`
    - Ops apply in order through `applyClientOp`.
    - An unknown op type is skipped, and its ID is still acked.
    - `hello` with `merge` calls `mergeFirstSignIn`.
    - `replace` and `replay` change nothing and reply with the state.
    - `import` replaces the `SYNCED_KEYS` except `cards` and `schedules`.
  - `mergeFirstSignIn(cloud, local): State`:
    - Union tasks, notes and widgets (each kind) by `id`, with the cloud copy winning on the same ID. Notes with the same ID keep the newer `updatedAt`.
    - Keep the goal with the later `date`; on a tie the cloud wins.
    - Take the larger value per day for `focusLog` and `focusSessions`.
    - Cards, schedules and events come from the cloud.
  - `createLimiter(perMinute): {take(now?: number): boolean}` (sliding one-minute window).

- [ ] **Step 1: Write the failing tests**
  - `sync: queued ops from a second browser apply on top`: the cloud has a task added by an agent. Browser B replays `task.add` and `task.update` ops made offline. Both the agent's task and B's tasks are present, and the reply ends with `ack` and then `state`.
  - The same op batch sent twice gives the same state, and the second ack still lists the IDs.
  - The merge keeps both sides' tasks, the larger focus value per day and the cloud's cards.
  - `import` does not touch cards.
  - The limiter allows 120 calls, refuses the 121st, and allows again after 60 s.

- [ ] **Step 2: Run and see them fail**: `node --test tests/unit/cloud-sync.test.mjs`

- [ ] **Step 3: Implement the three modules.** They import only `core/`.

- [ ] **Step 4: Run and see them pass**: `node --test tests/unit/cloud-sync.test.mjs`

- [ ] **Step 5: Commit**: `git add cloud/src tests/unit/cloud-sync.test.mjs && git commit -m "Add the sync protocol, first sign-in merge and rate limits"`

### Task 7: The `UserDash` Durable Object

**Files:**
- Create: `cloud/src/user-dash.mjs`, `cloud/scripts/smoke.mjs`
- Create, temporarily: `cloud/src/index.mjs`. It only exports `UserDash` plus a dev-only `/__dev/<name>/...` router that forwards to the DO. Task 8 replaces it.

**Interfaces:**
- Consumes: Tasks 3-6. Text imports `../../bridge/AGENT_GUIDE.md` and `../../extension/css/kit.css`.
- Produces:
  - `class UserDash extends DurableObject`, with state loaded in the constructor under `ctx.blockConcurrencyWhile`.
  - RPC `setAccount({sub, email, name}): Promise<void>`
  - RPC `mcp(body, {sessionId, clientName}): Promise<{status: number, json: object | null, sessionId: string}>`
    - It keeps a `sessionId -> client` map in memory and falls back to `clientName`.
    - When the limiter refuses, it returns a tool error: `Too many requests. Try again in a minute.`
  - `fetch(request)`: WebSocket upgrade only.
    - `ctx.acceptWebSocket(server)`.
    - Responds `101` with header `Sec-WebSocket-Protocol: golden-hour`.
    - Then sends `{t:'state'}`.
  - `webSocketMessage(ws, msg)`: runs `handleSyncMessage`, saves when `changed`, and sends replies.
    - It broadcasts state to every socket when `broadcastState`.
    - It stores presence in `ws.serializeAttachment`.
    - It persists `timeZone` under key `tz` and the calendar snapshot under key `calendar`.
  - `alarm()`: runs `runDue` (scheduled `message` uses `command` or falls back to a card, as in the bridge) and `pruneExpired`, saves, then `setAlarm(nextWake)`. The alarm is also reset after every save that changes schedules or card expiry.
  - RPC `deleteEverything(): Promise<void>`: `storage.deleteAll()`, `deleteAlarm()`, then closes every socket with code `4001` and reason `deleted`.
  - `ctx` for core:
    - `command` sends `{t:'command'}` to every socket.
    - `tabsOpen` is `ctx.getWebSockets().length`.
    - `presence` is the newest attachment that is under 90 s old.
    - `calendar` reads the `calendar` key.

- [ ] **Step 1: Write `cloud/scripts/smoke.mjs`**
  - Base URL comes from an argument, defaulting to `http://localhost:8787`.
  - In dev mode, it:
    1. Opens a WebSocket on `/__dev/test/sync` with protocol `golden-hour`.
    2. Sends `hello` and an `ops` batch with a `task.add`, and expects `ack` and then `state` containing the task.
    3. Calls `/__dev/test/mcp` `tools/call add_tasks` and expects a `state` broadcast on the socket.
    4. Calls `schedule` with `at` 5 s ahead and a `message`, and expects a `{t:'command'}` within 15 s.
    5. Calls `/__dev/test/delete` and expects close code 4001.
  - It uses Node 24's global `WebSocket` and `fetch`.

- [ ] **Step 2: Run and see it fail**
  - Run: `cd cloud && npx wrangler dev` in the background, then `npm run smoke`.
  - Expected: FAIL. The DO does not exist yet.

- [ ] **Step 3: Implement `user-dash.mjs` and the temporary dev router.**

- [ ] **Step 4: Run the smoke script**
  - Run: `npm run smoke`
  - Expected: every step prints `ok`.
  - Also run `npm run test:unit` from the root. Expected: PASS.

- [ ] **Step 5: Commit**: `git add cloud && git commit -m "Add the per-user Durable Object"`

### Task 8: Worker entry, Google sign-in, consent, extension sessions

**Files:**
- Rewrite: `cloud/src/index.mjs`. Its default export is `new OAuthProvider({...})`, and it also exports `UserDash`. Remove the `/__dev` router.
- Create: `cloud/src/auth.mjs` (default handler), `cloud/src/auth-utils.mjs` (pure), `cloud/src/consent.html.mjs` (exports `consentPage({clientName, state})`)
- Modify: `cloud/scripts/smoke.mjs`. Production mode checks only public endpoints. Dev mode reaches the DO through a session token minted by `DEV_SESSION=1` (only honored when `PUBLIC_ORIGIN` starts with `http://localhost`).
- Test: `tests/unit/cloud-auth.test.mjs`

**Interfaces:**
- OAuthProvider options:
  - `apiRoute: '/mcp'`, `apiHandler: {fetch}`, `defaultHandler: {fetch: handleDefault}`
  - `authorizeEndpoint: '/authorize'`, `tokenEndpoint: '/token'`, `clientRegistrationEndpoint: '/register'`
  - `scopesSupported: ['dashboard']`
  - `resourceMetadata: {resource: env.PUBLIC_ORIGIN + '/mcp', resource_name: 'Golden Hour'}`
  - `refreshTokenTTL: 60 * 60 * 24 * 90`
- `apiHandler.fetch(req, env, ctx)`:
  - `GET` returns 405.
  - `POST` goes to `env.USER_DASH.getByName('google:' + ctx.props.sub).mcp(body, {sessionId: header 'mcp-session-id', clientName: ctx.props.clientName})`. Respond with `json` (202 when null) and `Mcp-Session-Id`.
- Default handler routes (KV keys all in `OAUTH_KV`):
  - `GET /authorize`:
    1. `parseAuthRequest` and `lookupClient`.
    2. Store `gh-auth:<state>` with `{kind:'mcp', req, clientName}`, TTL 600.
    3. Render the consent page: "<clientName> wants to read and change your Golden Hour tasks, goal, notes and cards." It has Allow and Cancel buttons.
  - `POST /authorize` (form `state`, `decision`):
    - Allow redirects to Google.
    - Cancel redirects to `req.redirectUri` with `error=access_denied` and the original `state`.
  - `GET /auth/extension?ext=<id>`: the ID must be in `EXTENSION_IDS`, otherwise 400. Store `gh-auth:<state>` with `{kind:'ext', ext}`, then redirect to Google.
  - `GET /callback`:
    1. Take and delete `gh-auth:<state>` (single use; a missing key gives 400).
    2. Exchange the code at `https://oauth2.googleapis.com/token`.
    3. Fetch `https://openidconnect.googleapis.com/v1/userinfo`.
    4. Call `stub.setAccount`.
    - `mcp`: `completeAuthorization({request, userId: sub, metadata: {label: clientName}, scope: req.scope, props: {sub, email, clientName}})`, then 302.
    - `ext`: mint a session token (32 random bytes, base64url). Store `gh-sess:<sha256>` as `{sub, email, name, createdAt}` and `gh-user-sess:<sub>:<sha256>` as `1`. Then 302 to `https://<ext>.chromiumapp.org/cloud#token=..&email=..&sub=..&name=..`.
  - `GET /sync`:
    - `Origin` must be `chrome-extension://<allowed id>`.
    - `Sec-WebSocket-Protocol` must contain `golden-hour` and `token.<token>`.
    - It must be a WebSocket upgrade.
    - Then forward to the user's DO `fetch`. Otherwise 401, 403 or 426.
  - `GET /auth/session` (Bearer): returns `{email, sub}` or 401.
  - `POST /auth/signout` (Bearer): deletes this session.
  - `DELETE /account` (Bearer, checked origin):
    1. `stub.deleteEverything()`.
    2. Loop `listUserGrants(sub)` and `revokeGrant` each.
    3. Delete every `gh-user-sess:<sub>:` and its `gh-sess:` key.
    4. Return 204.
  - CORS for `/auth/session`, `/auth/signout` and `/account`:
    - Answer `OPTIONS` preflights.
    - Set `Access-Control-Allow-Origin` to the request's `Origin` only when it is `chrome-extension://<allowed id>`.
    - Allow headers `Authorization, Content-Type` and methods `GET, POST, DELETE`.
    - The extension has no host permission for this origin, so these requests depend on CORS.
  - No cookies are used, so the spec's cookie key is not needed. State is single-use KV entries, and the consent click guards against silent sign-in.
- `auth-utils.mjs` produces:
  - `allowedExtension(id, list): boolean`
  - `parseSyncProtocols(header): {ok, token}`
  - `hashToken(token): Promise<string>` (SHA-256 hex)
  - `googleAuthUrl({clientId, redirectUri, state}): string`. It must contain `scope=openid+email+profile` and `prompt=select_account`.
  - `extensionRedirect(ext, fields): string`
  - `userDashName(props): string`, which returns `'google:' + props.sub` and throws if `sub` is missing.

- [ ] **Step 1: Write the failing tests for `auth-utils.mjs`**
  - An unknown extension ID is refused, and so is the empty list.
  - Protocols `golden-hour, token.abc` gives `{ok: true, token: 'abc'}`, and a missing `golden-hour` gives `ok: false`.
  - The Google URL has exactly those three scopes.
  - The token goes in the fragment, not the query.
  - `userDashName({})` throws.

- [ ] **Step 2: Run and see them fail**: `node --test tests/unit/cloud-auth.test.mjs`

- [ ] **Step 3: Implement `index.mjs`, `auth.mjs`, `auth-utils.mjs` and `consent.html.mjs`**
  - The consent page uses the same small stylesheet as Task 9's pages.
  - `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` come from secrets, and from `cloud/.dev.vars` locally (git-ignored).

- [ ] **Step 4: Run the unit tests and the smoke script**
  - Run: `npm run test:unit`, then `cd cloud && npx wrangler dev`, then `npm run smoke`.
  - Expected: PASS. The smoke script also checks:
    - `/.well-known/oauth-authorization-server` lists `S256`.
    - `/.well-known/oauth-protected-resource/mcp` names the resource.
    - `POST /mcp` without a token gives 401 with `WWW-Authenticate`.
    - `/sync` from a disallowed origin gives 403.
    - An `OPTIONS /account` preflight from the dev extension origin is allowed, and one from `https://example.com` is not.

- [ ] **Step 5: Commit**: `git add cloud tests/unit/cloud-auth.test.mjs && git commit -m "Add Google sign-in, consent and extension sessions"`

### Task 9: Website, privacy policy, terms and support pages

**Files:**
- Create:
  - `cloud/public/index.html`, `privacy.html`, `terms.html`, `support.html`
  - `cloud/public/site.css`
  - `cloud/public/icon.png`, a copy of `extension/icons/icon128.png`
- Delete: `PRIVACY.md`. `cloud/public/privacy.html` becomes the only policy.
- Modify: `README.md` (lines that mention `PRIVACY.md` and the gist), `store/LISTING.md` (privacy URL and data disclosures)

- [ ] **Step 1: Write the pages**
  - `index.html`: what Golden Hour is, the Chrome Web Store link (a placeholder `#` until the store ID exists, noted in Task 12), and how to add it in ChatGPT and Claude.
  - `privacy.html`: everything in today's `PRIVACY.md`, plus spec section 5.7's full list.
    - What is stored on Cloudflare when signed in: Google name and email, time zone, tasks, goal, notes, focus history, clocks, countdowns, metrics, agent cards and your responses to them, schedules, a 7-day calendar snapshot.
    - What an open tab reports: focus timer, current sound, photo title.
    - What stays on the device: location, photos, settings, ICS links, Spotify sign-in.
    - Deletion through Settings > Connections > Delete my cloud data.
    - Contact `ishaannarang22@gmail.com`.
    - Last updated date.
  - `terms.html`: a short, plain set of terms (free service, as is, acceptable use, may change, contact).
  - `support.html`: email contact, a short FAQ, connecting steps and how to delete data. It is also the directory documentation URL.
  - Style: Playfair Display headings, system sans body, no gradients or glows.

- [ ] **Step 2: Check the pages are served**
  - Run: `npx wrangler dev`, then `npm run smoke`.
  - Add checks that `/`, `/privacy`, `/terms` and `/support` return 200 HTML and that `/privacy` contains `ishaannarang22@gmail.com`.

- [ ] **Step 3: Update `store/LISTING.md`**
  - Privacy URL becomes `https://golden.ishaannarang.xyz/privacy`.
  - Data disclosures say that signed-in users' personal communications (notes, tasks) and personally identifiable information (name, email) are stored to provide sync. They are not sold and not used for unrelated purposes. The final categories are confirmed against the form at submit time.
  - Also add host-permission wording only if a host permission is added. None is planned.

- [ ] **Step 4: Commit**: `git add -A cloud/public README.md store/LISTING.md && git rm PRIVACY.md && git commit -m "Add the website, privacy policy, terms and support pages"`

---

## Part C: Extension

### Task 10: Op stamping and the cloud sync client

**Files:**
- Modify:
  - `extension/js/store.js`: `mutate` stamps `opId: uid()` and `at: Date.now()` on every op. Add `cloud: {enabled: false, lastSub: ''}` to `DEFAULT_SETTINGS`.
  - `extension/js/bridge.js`: imports `runCommand` and `presenceSnapshot` from `remote.js`.
  - `extension/js/calendar.js`: no change, since it already emits `events`.
  - `extension/js/app.js`: call `initCloud()` after `initBridge()`.
  - `tests/ui/stubs.js`, `tests/ui/ui.tests.js`
- Create:
  - `extension/js/remote.js`: `runCommand(cmd)` and `presenceSnapshot()`, moved out of `bridge.js`.
  - `extension/js/cloud.js`

**Interfaces:**
- Produces, from `cloud.js`:
  - `initCloud(): void`
  - `cloudStatus(): 'off'|'connecting'|'connected'|'offline'|'signed-out'`
  - `cloudSession(): Promise<{token, email, sub, name} | null>`
  - `setCloudSession(session | null): Promise<void>`
    - Uses `chrome.storage.local` key `cloudSession` when `chrome.storage` exists, otherwise `localStorage` key `gh-cloud-session`.
    - Never stored in `settings`, so it stays out of exports.
  - `connect(mode: 'replay'|'merge'|'replace'): void`
  - `ORIGIN = 'https://golden.ishaannarang.xyz'`
  - Emits `cloud-status` on the store bus.
- Behavior:
  - It connects when `settings.cloud.enabled` is on and a session exists, with `new WebSocket(ORIGIN.replace('https', 'wss') + '/sync', ['golden-hour', 'token.' + token])`.
  - It sends `hello` with `timeZone` and the mode (`merge` sends `data`), then the queue.
  - The queue is persisted in `localStorage` key `gh.cloudQueue`. Every `op` event is appended, and sent at once when connected.
  - `ack` removes the acked IDs. A `state` message is applied with `replaceData` only when the queue is empty.
  - `command` messages run through `runCommand`. Presence goes out on the same events the bridge uses, and `events` sends a `calendar` snapshot for the next 7 days.
  - On `local-import` it sends `{t:'import', data}`.
  - Reconnects back off from 2 s up to 60 s, and reconnect at once on `online`.
  - Close code 4001, or three failed connects followed by `GET /auth/session` returning 401, clears the session, sets status `signed-out` and stops. Local data is untouched.

- [ ] **Step 1: Add a `FakeSocket` to `tests/ui/stubs.js`**
  - It replaces `window.WebSocket` when the URL starts with `wss://golden.ishaannarang.xyz`.
  - It records `sent` messages in `window.__ghSockets`.
  - Its helpers are `serverSend(obj)`, `serverClose(code)` and `open()`.
  - Also stub `fetch` for `https://golden.ishaannarang.xyz/auth/session`, returning `window.__ghSessionStatus` (default 200).

- [ ] **Step 2: Write the failing UI tests**
  - `Cloud: connects, says hello, replays queued ops in order`:
    1. Set `gh-cloud-session` and `settings.cloud.enabled`, then reload.
    2. Add a task while the socket is not yet open.
    3. Open it. Expect `hello` (mode `replay`) and then an `ops` batch whose op has an `opId` and an `at`.
    4. After `serverSend({t:'ack'})` the queue is empty.
  - `Cloud: server state and commands update the open tab`:
    - `serverSend({t:'state'})` with a new task shows it in the task list.
    - `serverSend({t:'command', command:{type:'notify', text:'Hi from Claude'}})` shows a toast.
  - `Cloud: a revoked session signs out and the page keeps working`:
    1. `serverClose(4001)`.
    2. The session is cleared and the status is `signed-out`.
    3. Adding a task still works locally.

- [ ] **Step 3: Run and see them fail**: `npm run test:ui` (the three new tests fail, the existing 25 pass).

- [ ] **Step 4: Implement `remote.js`, `cloud.js` and the `store.js` changes.**

- [ ] **Step 5: Run everything**
  - Run: `npm test`
  - Expected: all unit tests and 28 UI tests pass.

- [ ] **Step 6: Commit**: `git commit -am "Sync the dashboard with the cloud over a WebSocket"` (also `git add` the new files).

### Task 11: Settings account card, sign-in, account switching, dev extension ID

**Files:**
- Modify:
  - `extension/js/settings.js`: the `connections` section, plus `setCloudStatus`.
  - `extension/manifest.json`: add `"key"`.
  - `scripts/package.mjs`: strip `key` from the zipped manifest by zipping a temporary copy of `extension/`.
  - `tests/ui/ui.tests.js`
- Create: `scripts/devkey.mjs`
  - It generates an RSA-2048 key and prints the SPKI public key (base64) and its extension ID.
  - The ID is the first 32 hex characters of the SHA-256 of the DER key, with digits 0-f mapped to a-p.
  - The private key is never written to disk.

**Interfaces:**
- Consumes: Task 10's `cloudSession`, `setCloudSession`, `connect` and `cloudStatus`.
- Connections section, in this order:
  1. **Golden Hour account**
     - Signed out: a "Sign in with Google" button and the text "Let ChatGPT and Claude read and update this dashboard. Your tasks and notes are kept in sync."
     - Outside the extension, the button is disabled with "Sign-in works in the Chrome extension."
     - Signed in: the email, a status row (Connected / Connecting / Offline, changes will sync when you're back), the MCP URL `https://golden.ishaannarang.xyz/mcp` with a copy button, two short steps for adding it in ChatGPT and Claude, Sign out, and "Delete my cloud data".
  2. **Advanced: run your own bridge**: today's bridge card and steps.
- Sign-in flow:
  1. `chrome.identity.launchWebAuthFlow({url: ORIGIN + '/auth/extension?ext=' + chrome.runtime.id, interactive: true})`.
  2. Parse the fragment.
  3. If `settings.cloud.lastSub` is set and differs from `sub`, ask `confirm('Use <email>'s Golden Hour here? The tasks and notes in this browser will be replaced.')`.
     - Yes: mode `replace`.
     - No: `POST /auth/signout` and stop.
  4. If there is no `lastSub`, use mode `merge`. If it matches, use `replay`.
  5. Then set `lastSub`, `cloud.enabled = true`, `bridge.enabled = false` and `bridge.optedOut = true`, and connect.
- Turning the bridge on sets `cloud.enabled = false`, and the session stays. Sign out calls `POST /auth/signout`, clears the session and sets `cloud.enabled = false`. `lastSub` stays.
- Delete: `confirm('Delete everything Golden Hour keeps in the cloud for <email>? ChatGPT and Claude will be disconnected. This browser keeps its copy.')`, then `DELETE /account` and sign out.

- [ ] **Step 1: Write the failing UI tests**
  - `Settings: account card signed out offers Google sign-in` (outside the extension it is disabled, with the message).
  - `Settings: signed in shows email, status and the MCP URL; sign out clears the session`.
  - `Settings: turning on the local bridge turns the cloud off`.
  - `Settings: delete asks first and signs out`. Stub `confirm` to return true, `fetch DELETE /account` to return 204, and expect the session cleared.

- [ ] **Step 2: Run and see them fail**: `npm run test:ui`

- [ ] **Step 3: Implement the settings changes**
  - Run `node scripts/devkey.mjs`, then put the key in the manifest and the ID in `cloud/wrangler.jsonc` `EXTENSION_IDS`.
  - Strip `key` in `package.mjs`. Add a check that the zipped manifest has no `key`.

- [ ] **Step 4: Run everything**
  - Run: `npm test`, then `node scripts/package.mjs --skip-tests`, then `unzip -p dist/golden-hour-*.zip manifest.json | grep -c '"key"'`.
  - Expected: all tests pass and the grep prints `0`.

- [ ] **Step 5: Commit**: `git add -A extension scripts cloud/wrangler.jsonc tests && git commit -m "Add the Golden Hour account card and Google sign-in"`

---

## Part D: Docs, deploy and listings

### Task 12: Docs, deploy and connector check

**Files:**
- Modify:
  - `README.md`: add a "Connecting AI assistants" lead paragraph for the hosted plugin, keep bridge steps as advanced, add a "Cloud service" section before "Run it" (layout, `npm run dev`, deploy, secrets).
  - `docs/MAP.md`: overview diagram with Worker and DO; module map rows for `core/`, `cloud/src/*` and `extension/js/cloud.js`/`remote.js`; state section `settings.cloud`, `gh.cloudQueue` and `gh-cloud-session`; section 8 for cloud sync.
  - `bridge/AGENT_GUIDE.md`, line 104: schedules run in the cloud or on the bridge.
- Create: `store/DIRECTORIES.md`. It holds the listing copy for both directories:
  - Name, short description and a 2-3 paragraph long description.
  - The tool list with titles.
  - URLs: website `/`, privacy `/privacy`, terms `/terms`, support and docs `/support`.
  - Support email and icon path.
  - Reviewer test account steps.
  - A submission checklist. Claude: claude.ai/directory/manage on a paid plan. OpenAI: platform.openai.com individual verification, then the Plugin directory "With MCP".

- [ ] **Step 1: Write the docs above and commit them**: `git commit -am "Document the cloud plugin"`.

- [ ] **Step 2: Hand the user their steps, and wait for each to be done.** I cannot do these:
  1. Confirm the Cloudflare zone for `ishaannarang.xyz` is active.
  2. In Google Cloud Console:
     - Create a project and OAuth consent screen: app name Golden Hour, support email `ishaannarang22@gmail.com`, authorized domain `ishaannarang.xyz`, logo `cloud/public/icon.png`, privacy and terms URLs, scopes `openid email profile`.
     - Create a Web OAuth client with redirect URI `https://golden.ishaannarang.xyz/callback`.
     - Add the domain verification TXT record in Cloudflare DNS.
  3. Run `npx wrangler login` if `npx wrangler whoami` fails.
  4. Run `npx wrangler secret put GOOGLE_CLIENT_ID` and `npx wrangler secret put GOOGLE_CLIENT_SECRET` in `cloud/`.

- [ ] **Step 3: Create the KV namespace and deploy**
  - Run: `cd cloud && npx wrangler kv namespace create OAUTH_KV`. Put the ID in `wrangler.jsonc`.
  - Run: `npx wrangler deploy`, then `npm run smoke -- https://golden.ishaannarang.xyz`.
  - Expected: every public check prints `ok`.

- [ ] **Step 4: Connector check with the user**
  - Load the unpacked extension (pinned dev ID), sign in, and add a task.
  - Add `https://golden.ishaannarang.xyz/mcp` as a custom connector in Claude and in ChatGPT developer mode. Approve consent, ask each to add a task and place a card, and see both on the new tab within two seconds.
  - Delete cloud data and confirm both connectors stop working.

- [ ] **Step 5: Commit the KV ID, push the branch and open a PR** (only when the user asks to push).

- [ ] **Step 6: Before submitting, after the first Chrome Web Store upload**
  - Add the store extension ID to `EXTENSION_IDS` and redeploy.
  - Replace the `#` store link on `/`.
  - The user creates the reviewer Google account, preloads it, and submits both listings from `store/DIRECTORIES.md`.
