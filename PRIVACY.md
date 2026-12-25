# Golden Hour privacy policy

Last updated: December 25, 2026

Golden Hour is a new-tab page for Chrome. It works without an account, and then the developer receives nothing you type or set. If you choose to sign in, your dashboard is kept on Golden Hour's server so your AI agents and your other browsers can reach it. There are no ads, and nothing is sold.

## Without an account

Everything you type or set (your name, main goal, tasks, notes, quotes, mantras, links, settings, focus history, uploaded photos) is stored in your browser: in the extension's local storage and IndexedDB, with a copy in Chrome's extension storage as a backup. It doesn't go to the developer unless you sign in. No usage is counted either.

## When you sign in

Signing in is your choice, in setup or in Settings > Account. The first time, what is already in this browser is added to your account. The [privacy page](https://golden-hour-tab.vercel.app/privacy) says what the server does in full. In short:

- **Kept on the server:** your email address, your name if you give one, and your time zone; your tasks, goal, notes, wishes, routine, focus time, widgets, and the cards, designs, views, schedules and bus times your agents make; where you put their panels, and how their cards came out on your screen (size, the card's own text and any errors), so they can fix them; the names of your agents and browsers.
- **Sent while a tab is open:** whether a tab is open, the focus timer, the sound and photo that are on, your screen settings, and upcoming events from calendars you connected (title, time, place, meeting link and which calendar), so your agents can plan around them.
- **Stays in this browser:** private calendar links, blocked sites, bookmarks, uploaded photos, your quotes and mantras, saved links, Spotify sign-in, your location, and transit agencies you added with their keys. If your browser may not read a calendar link itself, the server reads it for you once and keeps neither the link nor the calendar file.
- **Usage counts:** which features get used, such as "a focus session was started", with a random number and never what you write, your name or your email. They start only after you sign in, go through PostHog, and stop when you turn them off in Settings > Account or when your browser sends Do Not Track or Global Privacy Control.
- **Emails:** a sign-in code and one welcome email. The morning summary and weekly recap are off until you turn them on.
- **Who handles it:** Vercel runs the server, Neon keeps the database and sign-in, and Resend delivers emails, only to do that work.
- **Leaving:** Settings > Account can download everything, sign out, or delete your account, which removes your data from the server. What is in your browser stays there.

Your sign-in is kept in the extension's own storage, apart from your dashboard, and is never part of a backup you export.

## Services the page talks to

To show its content, Golden Hour requests data from these services, with or without an account. None of them receive your tasks, notes or name.

| Service | Why | What is sent |
| --- | --- | --- |
| Wikimedia Commons (upload.wikimedia.org) | Background photos | A normal image request |
| Open-Meteo (open-meteo.com) | Weather and city search | Your approximate coordinates, or the city name you typed |
| Google Fonts and Google's favicon service | Fonts and link icons | A normal font or icon request, including the domain of a link you saved |
| Your calendar provider (Google, Outlook, iCloud) | Upcoming events, only if you add a private calendar link | A request to that link |
| The transit agency you pick or add in Settings > Bus | Bus times, only if you turn them on | A request for its timetable, stops or live times, with the stop you picked where the agency works that way, and its key if you gave one. With Near me on a OneBusAway agency, your approximate coordinates |
| Spotify | Music, only if you sign in to Spotify | Spotify sign-in and playback requests, handled under Spotify's privacy policy |

Location is used to look up local weather, and to list stops close to you when you click Near me. For most agencies the closest stops are worked out on your computer; a OneBusAway agency is sent the coordinates. You can type a city or a stop name instead.

## Optional connections you control

- **AI agents.** Agents reach your dashboard only after you sign in and connect them. You choose how much each may do: look only, show things, or full help. You can change that or disconnect it at any time in Settings > Agents. What an agent reads goes to the company that runs it, under that company's own terms. Cards an agent makes run in a sandboxed frame that cannot read your data or your sign-in.
- **The older local bridge.** People who ran Golden Hour's own small server (`bridge/server.mjs`) can keep using it until they sign in, and bring everything over to their account in one step. It runs on a computer or server they chose, and the developer never receives that data.

## Permissions

The extension asks for some permissions only when you turn on the feature that needs them: bookmarks (bookmarks bar), top sites (Launchpad), tabs (tab stash), and access to a transit agency's own address when you pick or add that agency. You can say no, and removing an agency you added gives its access back. Site blocking is granted at install, because Chrome does not let it be asked for later, but it only blocks the sites you list, during focus sessions you start with the blocker on. See the store listing for why each permission is needed.

## Your setup and other services

- The services listed above, Spotify, your calendar provider and any AI agent you connect are run by others under their own terms and privacy policies. The developer does not control them and is not responsible for how they handle your data.
- You are responsible for the agents you connect and what you let them do, and for keeping their keys safe.
- Golden Hour is provided as is, without warranty of any kind. To the extent the law allows, the developer is not liable for lost data or for any harm from using the extension. Export a backup from Settings > Data if your data matters to you.
- Golden Hour is not directed at children under 13 and does not knowingly collect data from them.

## Changes to this policy

This policy describes what Golden Hour does today. Before any update changes what data is collected, where it is sent or how it is used, this policy will be updated first, and the date above will change with it. The developer receives your dashboard only if you sign in, and never before.

## Contact

Questions: use the support link on the Golden Hour page in the Chrome Web Store.
