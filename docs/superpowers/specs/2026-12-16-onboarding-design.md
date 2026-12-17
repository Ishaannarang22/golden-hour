# Onboarding design

## Why

The GitHub repo is a base anyone can install and make their own. Today a new user is asked only for their name; everything else hides in Settings, and connecting an agent (which can then change anything with `customize`) is a manual Settings > Connections step. The onboarding should let someone set up what they want in a minute, and it should feel like the product: scenic, calm and beautiful, with animations in and out of every step.

## Goals

- A short, skippable walk-through: name, what's on the screen, how it looks, optionally connect an agent.
- Every change applies to real settings, so what they pick is what they get.
- Scenic and animated: full-screen photography, glass cards, and an entrance and exit animation for every step and every piece.
- Can be run again from Settings.

## Non-goals

- Per-assistant setup flows (ChatGPT, Claude, Dot). The agent step connects the bridge and links to `CONNECTING.md`.
- Accounts or anything hosted.
- New dependencies or a build step.

## Anti-goals

- Long or naggy: no step may be required except the name.
- Showing to existing users who already set a name.
- Motion that ignores "reduce motion" or the low-performance setting.

## Approaches

- **A. They choose for themselves:** name, building blocks, look, agent optional. Works for everyone, more screens.
- **B. Agent first:** name, connect agent, agent does the rest. Shortest, but a bare screen without an agent.
- **C. Both, kept short (picked):** name, one screen of building blocks with sensible ones on, the look, then an optional agent step. Everything after the name can be skipped.

## The design

Four scenes over a full-bleed photo, then a finale.

1. **Welcome.** "Good evening. What's your name?" Words rise in one by one. Enter continues.
2. **Your screen.** "What do you want to see?" A grid of glass tiles with an icon and a short line: Tasks, Main goal, Top three, Focus, Weather, Next event, Calendar panel, Bus times, Quote, Sounds, Notes, Search, Clocks and metrics. Today's defaults start on. Tiles pop in staggered; tapping one springs and checks it. Picking Bus times opens an inline stop search.
3. **Make it yours.** Theme (Dark, Light, Photo match), font (each option shows their greeting in that font) and photos (California, Pennsylvania, both). Choosing photos crossfades the background to one of them.
4. **Bring your agent (optional).** One line on what an agent can do ("Ask it to show your calendar on the right, hide the quote, anything"), bridge URL and token fields, a Test button with a live status, and a link to the connection guide. "Skip for now" is as big as "Connect".
5. **Finale.** "Welcome, Sam." fades in and out, the glass card dissolves, and the real dashboard assembles: clock, greeting, then each chosen piece rises in, staggered.

Look and motion:
- Each scene has its own photo from the collection, with a slow Ken Burns drift; scenes crossfade.
- Scene enter: content rises 16px from a soft blur to sharp, children staggered about 70 ms. Scene exit: content drifts up and blurs out while the next photo crossfades in.
- A thin progress line at the top with four dots; Back and Skip in the corners.
- "Reduce motion" and low performance swap all of this for plain fades.

Behavior:
- Shown when there is no name yet (as today). Existing users never see it unless they choose Settings > General > Run setup again.
- Esc or Skip on any step after the name ends it with the choices made so far.
- Choices save as they are made, so closing the tab midway keeps them.

## Left to the builder

Exact copy, photo choice per scene, easing curves and timings, tile icons (from the existing icon set), and how the tests drive each scene.
