# Golden Hour server

One hosted server for everyone, so nobody runs anything on their own computer. It keeps each person's dashboard, syncs it with their open tabs, and lets their agents work on it. It runs on Vercel, with Neon Postgres for data and Neon Auth for sign-in.

## How it works

```
extension  --  /v1/sync, /v1/ops, ...  --+
agents     --  /v1/tools/<name>, /mcp  --+--  src/app.mjs  --  Postgres
browser    --  /connect, /account      --+        |
                                                core/  (the dashboard's logic)
```

- `api/index.mjs` is the only Vercel function. It hands every request to `src/app.mjs`, where all routes are in one table.
- `src/adapter.mjs` is the only file that imports `core/`. What a tool, op, view or schedule does is decided there, not here.
- **Changes take turns.** Every change is one transaction that locks that person's row (`change` in `src/dashboards.mjs`), runs what is due, does the work and saves once. If the work fails, nothing is saved. Calendar links and bus stops are read without the lock.
- **Bus stops** come from the agencies the extension ships with, never from an address an agent sends (`src/stops.mjs`). One read may take 15 seconds, 40 MB for a whole timetable and 10 MB for its list of stops; past that the agent gets a sentence that says so. Lists are kept for a day, in the instance and in Vercel's Runtime Cache.
- **Sync is polling.** A tab asks `GET /v1/sync` with the revision it has. Usually the answer is "nothing new", from one small query. The answer also says when to ask again, so the pace can change without a new extension.
- **Ops apply once.** Each has an id, and an op that arrives again is reported as a duplicate. `src/shapes.mjs` checks every op and rebuilds it from known keys. A bad one is refused by itself and the rest still apply.
- **No clock runs.** Schedules, expiring cards and views happen when a tab or an agent next asks after they are due. `next_run` says when that is.
- **Moving in.** `POST /v1/import` adds a browser's own copy to the account (`merge`), or puts a backup in its place (`replace`). A merge also takes the cards, designs, panel places, schedules, routine, top three and bus times a browser may still have from before accounts existed. Each goes through `core/` like any other, what the account already has wins, and anything that doesn't fit is left out.
- **Agents have levels.** `read`, `show` or `full`, chosen by the person for each agent and decided in `src/permissions.mjs`. A tool that file doesn't know needs `full`.
- **Sign-in.** `src/neonauth.mjs` calls Neon Auth from the server and keeps its cookies on this origin, so no third-party cookies are needed. The extension gets a one-time code and trades it, with a secret only it knows, for a session. Neon Auth is also the OAuth server for ChatGPT, Claude and other MCP clients, and `/connect/consent` is its consent page.
- **Secrets** (sessions, agent keys, codes) are stored as SHA-256 hashes.
- `public/` holds the static pages. Photos come from Wikimedia and lettering from Google Fonts, as in the extension.

## Run it here

Needs Node 22 or 24. No accounts or keys are needed.

```
cd server
npm install
npm run dev     # http://localhost:8787
npm test
```

`npm run dev` uses a database in memory and a stand-in for Neon Auth, and prints sign-in codes in the terminal. To sign in from an unpacked extension, set `EXTENSION_IDS` to its id. Set `DATABASE_URL` to use a real database.

`npm test` runs a real Postgres inside the process (PGlite) and never uses the network. With `TEST_DATABASE_URL`, pointing at a Postgres where tests may create databases, the same tests run there with many connections at once. GitHub runs both.

## Environment

| Name | Needed | What it is |
| --- | --- | --- |
| `DATABASE_URL` | yes | Neon's pooled connection string, for the role that owns the database |
| `NEON_AUTH_BASE_URL` | yes | The Auth URL from the Neon console, like `https://ep-x.neonauth.us-east-2.aws.neon.tech/neondb/auth` |
| `PUBLIC_ORIGIN` | yes | This site's address, like `https://example.com`, with no slash at the end |
| `EXTENSION_IDS` | yes | Extension ids that may sign in, separated by commas |
| `CRON_SECRET` | for the daily job | A long random string. Vercel sends it with the cron request |
| `RESEND_API_KEY`, `EMAIL_FROM` | for emails | Without both, no emails are sent |
| `POSTHOG_KEY`, `POSTHOG_HOST` | for analytics | Without the key, nothing is sent. The host is `https://us.i.posthog.com` unless set |
| `POLL_MS`, `POLL_FAST_MS` | no | How often a visible tab asks: normally (15000), and for two minutes after an agent did something (3000) |

## Migrations

SQL files in `migrations/` run in name order, once each, in one transaction.

```
DATABASE_URL=... npm run migrate
```

It is safe to run again. Run it before deploying code that needs the change. Never edit a file that has run somewhere: add a new one.

## Deploy

**Vercel project**

- Root Directory `server`, with "Include source files outside of the Root Directory in the Build Step" on. The function imports `../core`, and reads `core/AGENT_GUIDE.md` and two files from `../extension`.
- Framework preset "Other". Build, output and region settings come from `vercel.json`. The region is `cle1`, next to the database in `aws-us-east-2`.
- Node 22 or 24, and the environment above for Production. Don't give preview deployments the production database.

**Neon Auth**

- "Sign-up and Sign-in with Email" on, with email one-time codes as the way to verify. Google on if you want it.
- Trusted domain: `PUBLIC_ORIGIN`.
- OAuth provider on, with login page `PUBLIC_ORIGIN/connect`, consent page `PUBLIC_ORIGIN/connect/consent` and MCP server URL `PUBLIC_ORIGIN/mcp`. Scopes `openid` and `offline_access`.
- Before real use: your own email sender (SMTP) and your own Google client, whose redirect address is `NEON_AUTH_BASE_URL/callback/google`. The shared ones are for trying things out.

**Order:** run the migration, deploy, then check `/v1/health`, sign in at `/account`, and connect one agent to `/mcp`.

## The daily job

Vercel calls `/v1/cron/daily` once a day at 12:00 UTC, or within the hour after on the free plan. It sends the emails people turned on and clears out what has expired. Each email is claimed in the database before it is sent, so running the job twice sends nothing twice. One run sends for up to 45 seconds, which is a little over 100 emails. More than that needs a queue or more runs.

## What it costs

Free plan limits as of December 2026. Check them before relying on them.

| Service | Free | What uses it up |
| --- | --- | --- |
| Vercel Hobby | 1,000,000 function calls and 4 hours of active CPU a month, personal use only | Polling. A tab that stays visible asks 240 times an hour, so about 4,000 hours of visible tabs a month |
| Neon | 100 compute hours a month, 1 GB of storage, 5 GB sent out | Being awake. The database sleeps after 5 minutes without queries, and at its smallest size 100 hours last 400 hours awake. With people active around the clock, that is about 16 days |
| Resend | 100 emails a day, 3,000 a month | Morning summaries, and sign-in codes too if Neon Auth sends through it |
| PostHog | 1,000,000 events a month | Tool calls and extension events |

Neon's compute runs out first. Raising `POLL_MS` lowers Vercel calls. It only helps Neon when there are gaps of over 5 minutes with nobody active.

## Limits for each person

2 MB for a dashboard, 200 ops in a request, 1 MB for a request, 120 tool calls a minute, 20 agents and 20 browsers. They are all in `src/config.mjs`. A browser stays signed in for 60 days after it was last used.
