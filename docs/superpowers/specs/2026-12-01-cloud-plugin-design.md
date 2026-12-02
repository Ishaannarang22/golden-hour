# Golden Hour cloud plugin: design

Date: 2026-12-01
Status: draft, waiting for approval

## 1. Intent

Today an AI assistant can only reach a Golden Hour dashboard through the local bridge (`bridge/server.mjs`). The user has to run Node in a terminal, copy an access token into settings, and for ChatGPT also run a `cloudflared` tunnel whose URL changes on every restart. Almost nobody will do that.

The goal is a hosted plugin that anyone can add from the ChatGPT and Claude directories. A person installs the extension, signs in with Google, then finds "Golden Hour" in ChatGPT or Claude, clicks connect, signs in with the same Google account, and it works. No terminal, no tokens, no URLs to copy. Target: under a minute from "I want this" to "Claude added a task to my new tab".

Success looks like:

- Golden Hour is listed in OpenAI's Plugin directory (ChatGPT and Codex) and in Claude's Connectors directory.
- A user who has never seen the bridge can connect either assistant and see changes on their new tab within a second or two.
- The extension still works fully for people who never sign in.

## 2. Goals, non-goals, anti-goals

**Goals**

- A hosted remote MCP server at `https://golden.ishaannarang.xyz/mcp` that passes both directories' review.
- A cloud copy of each user's synced data (tasks, main goal, focus history, widgets, notes, agent cards, schedules), so assistants can read and change it while no tab is open.
- Google sign-in, used both by the extension and by the assistants' OAuth flow, so one Google account ties everything together.
- Live updates: a change from an assistant shows on an open new tab without a reload, and a change on the tab is visible to the assistant on its next call.
- The same tools the bridge has today, so the agent guide and card system carry over.

**Non-goals (for this version)**

- Sign-in with anything other than Google (email, Apple, GitHub).
- Shared or team dashboards.
- A mobile app or web app beyond the existing page.
- Syncing settings (photos, theme, layout) between browsers. Settings stay local.
- Friday or other local agents through the cloud. They keep using the local bridge.
- ChatGPT Apps SDK UI widgets inside the chat. See approaches.

**Anti-goals (would be a failure even if it works)**

- The server storing private calendar ICS links or Spotify tokens.
- Any path where one user's token or agent can read or change another user's data.
- The extension needing sign-in for its basic features, or nagging people to sign in.
- The new tab loading slower, or breaking, when offline or when the service is down. Local data stays the source the page renders from.

## 3. Constraints

**Claude Connectors directory**

- Remote MCP over HTTPS (Streamable HTTP).
- OAuth 2.0 for user data, with PKCE S256, authorization server metadata discovery and dynamic client registration.
- Allowed callback: `https://claude.ai/api/mcp/auth_callback`.
- Every tool needs a `title` and a `readOnlyHint` or `destructiveHint` annotation.
- A test account for reviewers, documentation, privacy policy, support contact and an icon.
- Submitted from the user's paid Claude plan at claude.ai/directory/manage.

**OpenAI Plugin directory (ChatGPT and Codex)**

- Submitted through the "With MCP" option with a stable public HTTPS endpoint.
- Name and short description are 30 characters at most each.
- HTTPS URLs for website, support, privacy policy and terms.
- Identity verification as an individual on platform.openai.com, since the listing goes under the user personally.
- Tool changes after approval are picked up automatically, so tool names and meanings must be stable from the first submission.

**Platform and project**

- Cloudflare Workers with Durable Objects, on the user's Cloudflare account. The domain `ishaannarang.xyz` is moving to Cloudflare DNS (the user is doing this). Existing Vercel, MX, SPF and DMARC records stay DNS only.
- The extension is plain ES modules with no build step. That stays.
- Keep dependencies minimal: Wrangler as a dev tool, and `@cloudflare/workers-oauth-provider` in the Worker. No MCP SDK, no Agents SDK.
- The local bridge keeps working for self-hosters and Friday.
- Chrome Web Store: the listing's data disclosures and the privacy policy must describe the cloud copy before the extension update ships.

## 4. Approaches considered

1. **Hosted remote MCP on Cloudflare Workers with a Durable Object per user (picked).** One small Worker handles OAuth, MCP and the extension's connection. Each user's data lives in their own Durable Object with SQLite storage, so isolation between users is structural. Alarms run schedules, and WebSocket hibernation keeps live connections cheap. Trade-off: Cloudflare-specific code, and the Durable Object model is new to this project.
2. **Keep the local bridge, improve the tunnel.** Cannot be submitted: both directories need one stable public endpoint with real per-user OAuth, and a per-user tunnel URL is neither. It stays as the advanced option.
3. **Railway or Vercel with Postgres (for example Neon).** A conventional server plus database works, but live push needs a separate pub/sub piece and schedules need a cron service. The user chose Cloudflare.
4. **ChatGPT Apps SDK UI widgets.** Rich cards rendered inside ChatGPT. Not needed to be listed, and the dashboard already is the UI. Possible later on top of the same server.

## 5. Design

The user decided these things: make it a plugin for the OpenAI and Claude directories instead of a self-run MCP server, make it user friendly, keep a cloud copy of tasks, goal and cards, host on Cloudflare, Google sign-in first, the address `golden.ishaannarang.xyz`, listings under the user personally, and the user's personal email as the support contact. Everything else in this document, including the goals and limits in section 2, is a proposal by the writer for the user to approve or change. **(my call)** marks the ones most worth checking.

### 5.1 Pieces

```
Chrome extension (new tab)  --WebSocket-->  Worker  -->  Durable Object (one per user)
ChatGPT / Claude            --MCP + OAuth-> Worker  -->  same Durable Object
Worker                      --OAuth------>  Google (openid email profile)
```

- **Worker** (`cloud/` in this repo, **my call**): routes `/mcp`, the OAuth endpoints, `/callback`, `/auth/extension`, `/sync` (WebSocket), and the static pages `/`, `/privacy`, `/terms`, `/support`.
- **Durable Object `UserDash`**: one per user, addressed by `idFromName("google:" + sub)`, where `sub` is the Google account's stable ID. It holds the user's data, runs tool calls, keeps WebSocket connections to open tabs, and owns the schedule alarm.
- **Shared core** (`core/`, **my call**): the tool definitions, `callTool`, task operations and card/schedule logic, moved out of `bridge/server.mjs` and `bridge/canvas.mjs`. It uses no Node-only APIs (IDs from `crypto.getRandomValues`), and takes the state and the user's time zone as inputs instead of using a global and the machine's clock. Both the local bridge and the Durable Object import it. The bridge becomes a thin Node wrapper around it.

### 5.2 Data

- The Durable Object stores the same synced `data` shape the extension already has (`extension/js/store.js` `DEFAULT_DATA`): `tasks`, `goal`, `focusLog`, `focusSessions`, `widgets`, `notes`, `cards`, `schedules`, `updatedAt`. It also keeps the bridge's server-side card `events`, account info (Google `sub`, email, name) and the user's time zone. The cloud copy covers notes, focus history and widgets as well as the tasks, goal and cards the user named, because the tools read and change all of them **(my call)**.
- **Storage (my call):** one JSON document for everything except cards, and one row per card. Up to 40 cards of 120,000 characters of HTML each could exceed Cloudflare's 8 MB limit for a single value. A total size cap per user gives a clear error instead of a failed write.
- Card and schedule behavior stays as in `canvas.mjs`, except for time. "Today" for the main goal and `nextCron` currently use the machine's local time. Both must use the user's time zone in the cloud.
- **Calendar (my call):** the server never sees ICS links. When signed in, the extension sends a snapshot of the next 7 days of parsed events (title, start, end, all-day, meeting link, calendar name) after each calendar refresh. `get_calendar` reads that snapshot and says how old it is.

### 5.3 Sign-in

**Google OAuth client:** one web client, owned by the user in Google Cloud Console. The only redirect URI is `https://golden.ishaannarang.xyz/callback`. Scopes: `openid email profile` only. These are non-sensitive scopes, so Google needs brand verification only, which means a domain verification TXT record. Client ID, client secret and the cookie/encryption key are set by the user with `wrangler secret put`.

**From ChatGPT or Claude:** `@cloudflare/workers-oauth-provider` serves discovery metadata, dynamic client registration, `/authorize` and `/token` with PKCE S256. `/authorize` sends the person to Google, `/callback` gets their `sub`, and the provider issues an MCP access token bound to that user. Every MCP request is routed to that user's Durable Object only.

**From the extension (my call on the token details):**

1. The person clicks "Sign in with Google" in Settings.
2. The extension calls `chrome.identity.launchWebAuthFlow` on `https://golden.ishaannarang.xyz/auth/extension`.
3. The Worker runs the same Google flow, then redirects to `https://<extension-id>.chromiumapp.org/` with a session token.
4. The token is random, long-lived, stored hashed on the server, and revocable. It is cleared on sign-out and kept in `chrome.storage.local`.

The `identity` permission is already in the manifest. **(my call)** No new host permission is added, so there is no extra Chrome prompt. The Worker allows requests from the known extension origins, and checks the `Origin` header on `/sync`. The session token is left out of settings backups and exports.

**Only known extensions can receive a token (my call).** The Worker redirects session tokens only to `https://<id>.chromiumapp.org/` for an allow-list of extension IDs: the Chrome Web Store ID, plus one pinned development ID. The development ID is fixed by adding a `key` to the manifest, so unpacked builds get the same ID on every machine. Any other ID is refused, so another extension cannot collect a user's token.

### 5.4 Live sync

- When signed in, the extension opens a WebSocket to `/sync` with its session token. It speaks the same message types as today's bridge stream and REST calls in `extension/js/bridge.js`: server to tab `state` and `command`; tab to server `op` and `presence` (now including time zone). The transport changes from SSE plus fetch to one WebSocket.
- **Offline changes are replayed, not pushed as a whole copy (my call).** Today the bridge client only sets a `dirty` flag while disconnected and then sends its whole `data`, which wins if it is newer. In the cloud that would let one small offline edit wipe everything an assistant, a schedule or another browser added in the meantime. Instead `store.js` keeps a saved queue of the ops made while disconnected, and on reconnect sends them in order. The server applies each one the way `applyClientOp` already handles live edits, then sends back the full state. A full-state push is used only for a backup import and the first sign-in merge. Two details matter: each op carries a unique ID, so one resent after a dropped connection is not applied twice (focus time is additive), and the time it was made, so a goal set yesterday is not stamped as today's.
- **Several browsers (my call):** a user signed in on more than one browser gets the same data on all of them. Settings stay per browser.
- The Durable Object uses the WebSocket hibernation API so idle tabs cost almost nothing.
- **First sign-in merge (my call), also the fallback when a replay cannot apply:** if both the browser and the cloud already have data, union tasks, notes and widgets by ID, keep the newer main goal, and take the larger value per day for focus history. Cards and schedules come from the cloud. After that, normal sync takes over.
- **Switching accounts (my call):** signing out leaves the data in that browser. If a different Google account then signs in, its data replaces the browser's copy after a confirmation, and nothing is merged. Otherwise one person's tasks would land in another person's account.
- The page always renders from local storage first. The cloud connection only updates it. Offline or a service outage changes nothing visible except the status line in Settings.

### 5.5 Tools

- The same tools the bridge has today, with unchanged names and arguments, so `bridge/AGENT_GUIDE.md` and existing agents carry over: tasks, goal, notes, metrics, countdowns, cards, events, schedules, calendar, focus, sounds, Spotify, photo, message and board.
- Each gets a human `title` plus a `readOnlyHint` or `destructiveHint`. `get_events` is not read-only, because it marks events as read. `openWorldHint` is false except for `play_spotify`, which searches Spotify.
- **Commands that act on the open tab** (`start_focus`, `stop_focus`, `play_sound`, `stop_sound`, `play_spotify`, `stop_spotify`, `next_photo`, `show_message`, `show_today_board`) only work while a tab is connected. With no tab connected they say so plainly instead of pretending. Scheduled messages fall back to a card, as the bridge does today.
- Schedules: a Durable Object alarm set for the next due schedule or card expiry replaces the bridge's 20-second timer. Cron expressions run in the user's time zone, taken from the last `presence`, with UTC as the fallback.
- The agent's name for card attribution comes from the MCP `clientInfo` (ChatGPT, Claude), as today.

### 5.6 Extension changes

- Settings > Connections gets a "Golden Hour account" card: Sign in with Google, the signed-in email, connection status, short steps for adding Golden Hour in ChatGPT and Claude, Sign out, and "Delete my cloud data" (with a confirmation). Delete wipes the Durable Object and revokes every token, including the assistants' tokens.
- The local bridge card stays, under an "Advanced: run your own bridge" heading. Only one of cloud or local bridge can be on at a time.
- Nothing prompts people to sign in outside Settings.

### 5.7 Pages, policy and listings

- The Worker serves `/` (what it is plus an install link), `/privacy`, `/terms` and `/support` as static pages. The support contact on `/support`, `/privacy` and both directory listings is `ishaannarang22@gmail.com`. `/privacy` replaces the gist as the policy URL everywhere.
- `PRIVACY.md` is rewritten. It must say that, if you sign in, your Google name and email, time zone, tasks, goal, notes, focus history, clocks, countdowns, metrics, agent cards and your responses to them, schedules and a 7-day calendar snapshot are stored on Cloudflare under your Google account, plus how to delete them. Location, photos, settings, ICS links and Spotify sign-in stay on the device. It also says that an open tab reports its focus timer, current sound and photo title so assistants can see them.
- `store/LISTING.md` data disclosures change to match, since today they say the developer collects nothing. The exact categories are chosen against the Chrome Web Store form when the update is submitted. The manifest description stays as it is. `/` and `/support` are also the listings' website and documentation.
- Listings: name "Golden Hour". Short description, for example "Your calm new tab, from chat" (28 characters). The developer is the user personally. The reviewer test account is a dedicated Google account the user creates, preloaded with a few tasks and a card.

### 5.8 Cost and limits

- Start on the Workers free plan, which includes SQLite-backed Durable Objects. Move to the $5 paid plan if usage passes the free limits.
- **(my call)** A per-user rate limit on tool calls and sync messages, so one misbehaving agent cannot run up usage.

## 6. Rollout

1. Move bridge logic into `core/`. The bridge and its tests keep passing unchanged.
2. Worker plus Durable Object plus MCP plus Google OAuth, deployed to `golden.ishaannarang.xyz`. Tested as a custom connector in Claude and in ChatGPT developer mode.
3. Extension sign-in and WebSocket sync, with tests.
4. Static pages, privacy policy, listing disclosures, extension version bump and Chrome Web Store update.
5. Directory submissions: Claude and OpenAI.

The user does the Cloudflare DNS move, the Google Cloud OAuth client, `wrangler secret put`, OpenAI identity verification, the reviewer Google account and both submissions. Every other step is code.

## 7. Left to the builder

- File layout inside `cloud/` and `core/`, and how the bridge imports `core/`.
- The test setup for the Worker (unit tests of `core/` in `node:test` at minimum).
- The exact WebSocket message envelope, as long as the message types match section 5.4.
- Wording of the static pages and Settings copy, in the existing calm tone.
