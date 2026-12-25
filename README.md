# Golden Hour

A calm new tab for Chrome: a beautiful photo from somewhere in the world, a big clock, and the one thing that matters today. Tell your own AI agent what you want to see, and it keeps the page useful through your day.

![A photo behind a big clock, with today's goal and tasks](store/screenshot-1-main.png)

It works on its own, with no account. You get:

- 248 photos from every inhabited continent, each with its place and photographer. Pick the parts of the world and kinds of scene you like, or add your own.
- A clock, a daily goal, tasks, notes, a focus timer with a site blocker, and soundscapes made in your browser. Spotify too, if you use it.
- Weather, your calendar with Join buttons, and the next buses from your stop, in panels you can move and resize.

What you write stays in your browser. If you sign in, it is kept on the server too, so your agents and your other browsers can reach it. [PRIVACY.md](PRIVACY.md) says exactly what is stored and sent.

## Install

Golden Hour is on its way to the Chrome Web Store. Until then, load it from here:

1. Download this repository.
2. Open `chrome://extensions`, turn on Developer mode, press "Load unpacked" and choose the `extension` folder.
3. Open a new tab. A short setup starts, and all it needs is your name.

Signing in needs the store version, or a server of your own that knows your copy (see below), because Chrome gives every unpacked copy its own id.

## Connect your agent

1. Sign in, in setup or in Settings > Account, with Google or a code by email.
2. In setup or Settings > Agents, pick ChatGPT, Claude, another app that takes an MCP address, or an agent that runs commands. It shows the few steps for each.
3. Choose how much it may do: look only, show things, or full help. You can change that or disconnect it at any time.
4. Say in your own words what your screen should do for you, and send your agent the starting message that is ready to copy.

From then on your agent checks in through the day. Nothing has to run on your computer for Golden Hour.

## What agents can do

Golden Hour is a screen for your agent to use. It never thinks for itself and has no chat box.

An agent can design an interface nobody has made before: your morning as the sun's way across the sky, a project as a path with the next step lit, one sentence in large type. It writes the interface once, sends new data when something changes, and can look at how it came out. It can put it anywhere, at any size, or take the whole screen for a while, always with a way back. When you click, check or answer something, the agent hears about it.

For plain things there are ready cards: text, lists, tables, boards, charts and numbers. With full help, an agent can also keep your tasks, goal and notes, start a focus session or a sound, and rearrange the screen when you ask.

What you move, pause, delete or hide stays that way. Agents never see calendar links or your sign-ins, and what they design runs closed off from the rest of the page.

[core/AGENT_GUIDE.md](core/AGENT_GUIDE.md) is what agents read.

## Run your own server

[server/README.md](server/README.md) explains how to run the server here or on Vercel with Neon. To point the extension at it, change `SERVER` in `extension/js/cloud.js` and the same address under `host_permissions` in `extension/manifest.json`, and add your extension's id to the server's `EXTENSION_IDS`.

## Develop

There is no build step and nothing to install for the extension. Edit a file in `extension/`, press reload on `chrome://extensions` and open a new tab.

| Folder | What is in it |
| --- | --- |
| `extension/` | The new tab |
| `core/` | The dashboard's logic and the tools agents call |
| `server/` | Sync, agents, sign-in, the website and emails |
| `tests/` | Unit tests, and UI tests in a real Chrome |
| `tools/` | Builds the photo list, the icons and the store images |
| `store/` | The Chrome Web Store listing and how to publish |

[docs/MAP.md](docs/MAP.md) describes every screen, module and event, and has a recipe for adding a feature.

## Test

You need Node 22 or 24, and Google Chrome.

```bash
npm test                              # unit and UI tests
cd server && npm install && npm test  # the server, with a database inside the test
```

No test reaches the live server. GitHub runs all of them on every pull request.

## Credits

Photos are by the contributors of Wikimedia Commons, under the license shown with each photo. Weather comes from Open-Meteo.

Made by [Ishaan Narang](https://ishaannarang.xyz).
