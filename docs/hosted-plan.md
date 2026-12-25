# Golden Hour, hosted

What we are building, and the decisions every part follows.

## The idea

Golden Hour is a beautiful screen that a person's own agent fills. We don't guide people into our idea of a dashboard. They tell their agent what they want, and when they open a tab, what matters is already there. The dashboard never thinks for itself: the agent knows the person, and we give it a great canvas.

Nobody runs anything on their computer. People install the extension, sign in, and connect an agent to our server.

## Parts

| Part | What it is |
| --- | --- |
| `extension/` | The new tab. Works without an account; signing in adds agents and sync. |
| `core/` | The dashboard's logic, with no storage or network of its own. |
| `server/` | The hosted server on Vercel: sync, agent tools, MCP, sign-in pages, website, emails. |
| Neon Postgres | One row of dashboard state per person, plus sessions, agent keys and tab commands. |
| Neon Auth | Sign-in by emailed code or Google, and the OAuth server for ChatGPT, Claude and other MCP clients. |
| PostHog | Which features get used. Event names only, sent by our server, with an off switch. |
| Resend | A welcome email, and a morning summary and weekly recap for people who turn them on. |

The bridge on a person's own computer goes away once the hosted server does everything it did.

## The canvas belongs to the agent

Cards, tables, boards and charts are a starting point, not the list of what is possible. An agent can invent whatever shows its person's day best.

- **Designs.** An agent writes its own interface once (`save_design`: HTML, the data it takes and a sample), then fills it by sending only data (`put_card` with `design` and `data`). It can improve a design later and every card using it follows.
- **Examples, made the same way.** Work board, project progress, timeline to a deadline, replies waiting, day plan. They ship as designs an agent can use, read, copy and change, so they teach what is possible.
- **Any place, any size.** Cards can sit anywhere on the screen at any size, or take all of it. When a person moves or resizes one, their choice wins.
- **Live.** Designs animate when their data changes, keep small bits of their own state (an open section, a tab), and send the person's clicks and replies back to the agent.
- **Agents can check their work.** A design that breaks, overflows or is empty is reported back, so the agent can fix what it can't see.
- **Safe.** Designs run in a sandboxed frame with no access to the page, the account or other cards. The person can remove any card or design, and choose how much each agent may do.

## For anyone, anywhere

No city, agency, school or person is built in. Bus times work with any agency, or from the agent itself. Defaults are neutral, and everything personal is a setting.

## Quality

- Unit, integration, regression and UI tests for everything, run on GitHub for every pull request, side by side so they stay quick.
- Looks are checked in a real browser at several sizes, with reduced motion and low-performance modes.
- The privacy policy says exactly what we store and send, and changes with the code.

## Order

1. Faster tests, shared logic in `core/`, any bus agency.
2. The server.
3. The extension on the hosted server: sign-in, connect an agent, sync.
4. The open canvas, a better calendar and a better place for updates.
5. Removing the local bridge, then the store listing, privacy policy and package.
