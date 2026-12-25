# Publishing to the Chrome Web Store

## Before the first upload

- The server is live and its privacy page is up to date: https://golden-hour-tab.vercel.app/privacy
- Sign-in emails come from your own sender, and Google sign-in from your own Google client. Neon's shared ones are for trying things out (see [server/README.md](../server/README.md)).
- You have a [developer account](https://chrome.google.com/webstore/devconsole) with the one-time fee paid, two-step verification on and a verified contact email.

## First upload

1. Build the zip. This runs the tests and packs only committed files.

   ```bash
   npm run package
   ```

2. In the developer dashboard, press **New item** and upload `dist/golden-hour-<version>.zip`.
3. Fill in the tabs from [LISTING.md](LISTING.md): the store listing with its images, the privacy answers, and the notes for the reviewer.
4. Under **Distribution**, choose **Unlisted** to share it by link first, or **Public** so anyone can find it.
5. Copy the item's id, 32 letters, from the dashboard. Add it to `EXTENSION_IDS` on the server and deploy, or nobody can sign in from the store copy, the reviewer included.
6. Press **Submit for review**. The first review can take from a few days to a few weeks.

When it is approved, put the store link in two places: "Add it to Chrome" in `server/public/support.html`, and Install in `README.md`.

## Moving from an unpacked copy

The store copy has its own id, so it starts empty.

1. In the unpacked copy, sign in, or go to Settings > Data and press Export.
2. Install the store copy, and remove the unpacked one in `chrome://extensions` so they don't compete for the new tab.
3. Open a new tab. Sign in and your dashboard comes along, or import the file in Settings > Data. The file also brings settings that stay in one browser, like calendar links. Delete it when you are done.
4. Add photos you uploaded again. They are not in the file.

If you use Spotify, add `https://<id>.chromiumapp.org/spotify` to your Spotify app's Redirect URIs, with the store copy's id.

## Each update

1. Raise `version` in `extension/manifest.json`. The store refuses a version it has seen.
2. Merge it, run `npm run package`, and upload the zip under **Package** in the item.
3. If what is stored or sent has changed, update `PRIVACY.md`, `server/public/privacy.html` and the privacy answers first.
4. Submit for review. Chrome updates everyone within a few hours of approval.

A new permission that comes with a warning turns the extension off for everyone until they accept it. Make it optional when you can.
