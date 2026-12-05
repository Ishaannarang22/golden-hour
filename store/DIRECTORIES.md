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

You sign in with Google, and Golden Hour keeps your Google name, email and account ID, the dashboard data you create (tasks, goal, notes and cards), and a snapshot of your next seven days of calendar events if you have added a calendar. It never receives your calendar links or your Spotify sign-in. You can delete everything it stores from Settings in the extension, and your assistants are disconnected when you do. The extension works fully signed out, and the plugin needs it installed to show anything.

## Tools

Generated from `TOOLS` in `core/dashboard.mjs`. "Changes the dashboard" means a write that is not destructive.

| Tool | Title | Type |
| --- | --- | --- |
| `get_guide` | Read the guide | Read-only |
| `put_card` | Place a card | Changes the dashboard |
| `remove_card` | Remove a card | Destructive |
| `list_cards` | List cards | Read-only |
| `get_events` | Get card events | Changes the dashboard |
| `schedule` | Schedule something | Changes the dashboard |
| `list_schedules` | List schedules | Read-only |
| `cancel_schedule` | Cancel a schedule | Destructive |
| `get_dashboard` | Get today's overview | Read-only |
| `list_tasks` | List tasks | Read-only |
| `add_tasks` | Add tasks | Changes the dashboard |
| `update_task` | Edit a task | Changes the dashboard |
| `complete_task` | Complete a task | Changes the dashboard |
| `delete_task` | Delete a task | Destructive |
| `clear_completed` | Clear completed tasks | Destructive |
| `set_main_goal` | Set the main goal | Changes the dashboard |
| `complete_main_goal` | Complete the main goal | Changes the dashboard |
| `set_top_tasks` | Set the top three | Changes the dashboard |
| `get_calendar` | Get calendar events | Read-only |
| `start_focus` | Start a focus session | Changes the dashboard |
| `stop_focus` | Stop focus mode | Changes the dashboard |
| `play_sound` | Play a soundscape | Changes the dashboard |
| `stop_sound` | Stop the soundscape | Changes the dashboard |
| `play_spotify` | Play Spotify | Changes the dashboard |
| `stop_spotify` | Stop Spotify | Changes the dashboard |
| `set_metric` | Set a metric | Changes the dashboard |
| `add_countdown` | Add a countdown | Changes the dashboard |
| `add_note` | Add a note | Changes the dashboard |
| `list_notes` | Read notes | Read-only |
| `next_photo` | Next photo | Changes the dashboard |
| `show_message` | Show a message | Changes the dashboard |
| `show_today_board` | Show today's board | Changes the dashboard |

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

1. Deploy the Worker, so the website, privacy policy, terms and support pages go live. Steps are in the README under "Cloud service".
2. Upload an extension build that includes sign-in to the Chrome Web Store ([PUBLISHING.md](PUBLISHING.md)).
3. After the first store upload, add the store extension id to `EXTENSION_IDS` in `cloud/wrangler.jsonc` (comma-separated, keeping the dev id `moebefmmgjkahejhjffdgnbofgidegpp`) and deploy again.
4. Replace the `#` store link on `/` (`cloud/public/index.html`) with the store link.
5. Create the reviewer Google account and preload it (above).
6. Check the connector yourself in Claude and in ChatGPT developer mode: add `https://golden.ishaannarang.xyz/mcp`, approve consent, add a task and place a card, and see both on the new tab.
7. **Claude:** submit at claude.ai/directory/manage, which needs a paid plan.
8. **OpenAI:** complete individual verification at platform.openai.com, then submit in the Plugin directory with the "With MCP" option.
