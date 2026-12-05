# Directory listings

Copy and steps for listing Golden Hour in the Claude and OpenAI connector directories. The Chrome Web Store listing is in [LISTING.md](LISTING.md). The extension and the hosted service are described in the README.

## Basics

- **Name:** Golden Hour
- **Short description (28 characters; OpenAI allows 30):** Your calm new tab, from chat
- **Developer:** Ishaan Narang, individually (no company)
- **Support email:** ishaannarang22@gmail.com
- **Icon:** `cloud/public/icon.png`
- **MCP server URL:** https://golden.ishaannarang.xyz/mcp

## URLs

| Page | URL |
| --- | --- |
| Website | https://golden.ishaannarang.xyz/ |
| Privacy policy | https://golden.ishaannarang.xyz/privacy |
| Terms | https://golden.ishaannarang.xyz/terms |
| Support and docs | https://golden.ishaannarang.xyz/support |

## Long description

Golden Hour is a calm new tab for Chrome: a vivid photo, a big clock, your main goal for the day, your tasks and a focus timer. With the Golden Hour plugin, you can run it from a chat with Claude or ChatGPT.

Ask your assistant to add tasks, set your main goal, choose your top three for the day, start a focus session, play a soundscape or leave a short note. It can also place small cards on your new tab (text, lists, stats, progress or charts), ask you a question with buttons, and schedule a reminder for later. Changes show up on your new tab within a couple of seconds, and what you change on the tab is what the assistant sees next.

You sign in with Google, and Golden Hour keeps your Google name, email and account ID, the dashboard data you create (tasks, goal, notes and cards), and a snapshot of your next seven days of calendar events if you have added a calendar. It never receives your calendar links or your Spotify sign-in. You can delete everything it stores from Settings in the extension, and your assistants are disconnected when you do. The extension works fully signed out. An assistant works with just the connector, and the extension shows the dashboard it changes.

## Tools

Copied from `TOOLS` in `core/dashboard.mjs`, with each tool's four hints. `play_spotify` is open world because it searches the user's Spotify; `set_top_tasks` is idempotent because sending the same three again changes nothing. A unit test (`tests/unit/store-directories.test.mjs`) checks this table against `TOOLS`.

| Tool | Title | Read-only | Destructive | Open world | Idempotent |
| --- | --- | --- | --- | --- | --- |
| `get_guide` | Read the guide | Yes | No | No | No |
| `put_card` | Place a card | No | No | No | No |
| `remove_card` | Remove a card | No | Yes | No | No |
| `list_cards` | List cards | Yes | No | No | No |
| `get_events` | Get card events | No | No | No | No |
| `schedule` | Schedule something | No | No | No | No |
| `list_schedules` | List schedules | Yes | No | No | No |
| `cancel_schedule` | Cancel a schedule | No | Yes | No | No |
| `get_dashboard` | Get today's overview | Yes | No | No | No |
| `list_tasks` | List tasks | Yes | No | No | No |
| `add_tasks` | Add tasks | No | No | No | No |
| `update_task` | Edit a task | No | No | No | No |
| `complete_task` | Complete a task | No | No | No | No |
| `delete_task` | Delete a task | No | Yes | No | No |
| `clear_completed` | Clear completed tasks | No | Yes | No | No |
| `set_main_goal` | Set the main goal | No | No | No | No |
| `complete_main_goal` | Complete the main goal | No | No | No | No |
| `set_top_tasks` | Set the top three | No | No | No | Yes |
| `get_calendar` | Get calendar events | Yes | No | No | No |
| `start_focus` | Start a focus session | No | No | No | No |
| `stop_focus` | Stop focus mode | No | No | No | No |
| `play_sound` | Play a soundscape | No | No | No | No |
| `stop_sound` | Stop the soundscape | No | No | No | No |
| `play_spotify` | Play Spotify | No | No | Yes | No |
| `stop_spotify` | Stop Spotify | No | No | No | No |
| `set_metric` | Set a metric | No | No | No | No |
| `add_countdown` | Add a countdown | No | No | No | No |
| `add_note` | Add a note | No | No | No | No |
| `list_notes` | Read notes | Yes | No | No | No |
| `next_photo` | Next photo | No | No | No | No |
| `show_message` | Show a message | No | No | No | No |
| `show_today_board` | Show today's board | No | No | No | No |

## Reviewer test account

Reviewers sign in with Google, so they need an account that has no personal data in it.

1. Create a dedicated Google account for review. Do not use a personal one.
2. Install the extension and open a new tab. Go to Settings > Connections, choose Sign in with Google, and sign in with the reviewer account.
3. Preload a few tasks (for example "Water the plants", "Send the invoice", "Book a dentist visit") and one card, so every read tool returns something.
4. Give the reviewer the account's email and password through the directory's private reviewer field. Do not put it in this repository.
5. Tell the reviewer to add the connector, approve the consent page, then ask the assistant to list tasks, add a task and place a card, and to look at the new tab.

For Claude, the callback `https://claude.ai/api/mcp/auth_callback` works through dynamic client registration (`/register`), so there is no client id or secret to enter.

## Submission checklist

Release order matters. The privacy page is the extension's privacy policy, and it promises to be updated before any data change.

1. Move the Cloudflare account to the paid Workers plan ($5 a month). The free plan allows 1,000 KV writes a day, which covers testing only: every sign-in and every token refresh from an assistant writes to KV. Changing plans is your decision.
2. Deploy the Worker, so the website, privacy policy, terms and support pages go live. Steps are in the README under "Cloud service".
3. In Google Cloud Console, set the OAuth consent screen's publishing status to **In production**. In testing mode only listed test users can sign in. Even in production, Google may show the reviewer's account a "Verify it's you" step when it signs in from a new device.
4. Upload an extension build that includes sign-in to the Chrome Web Store ([PUBLISHING.md](PUBLISHING.md)).
5. After the first store upload, add the store extension id to `EXTENSION_IDS` in `cloud/wrangler.jsonc` (comma-separated, keeping the dev id `moebefmmgjkahejhjffdgnbofgidegpp`) and deploy again.
6. Replace the `#` store link on `/` (`cloud/public/index.html`) with the store link.
7. Create the reviewer Google account and preload it (above).
8. Check the connector yourself in Claude and in ChatGPT developer mode: add `https://golden.ishaannarang.xyz/mcp`, approve consent, add a task and place a card, and see both on the new tab.
9. **Claude:** submit at claude.ai/directory/manage, which needs a paid plan.
10. **OpenAI:** complete individual verification at platform.openai.com, then submit in the Plugin directory with the "With MCP" option.
