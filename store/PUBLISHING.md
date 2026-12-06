# Publishing to the Chrome Web Store

Golden Hour is published as an **unlisted** item: only people with the link can install it. Once it is installed from the store, Chrome updates it on every Mac by itself, so there is nothing to copy or unpack.

## 1. First upload (once)

1. Open the [developer dashboard](https://chrome.google.com/webstore/devconsole), sign in with the Google account you want to own the extension, pay the one-time $5 fee and verify your identity.
2. Build the zip. This runs every test and packs only committed files:

   ```bash
   npm run package
   ```

3. In the dashboard, click **New item** and upload `dist/golden-hour-<version>.zip`.
4. Fill in each tab from [LISTING.md](LISTING.md):
   - **Store listing:** description, category, language, the icon (`extension/icons/icon128.png`), the screenshots and the promo tile in this folder.
   - **Privacy:** single purpose, every permission justification, "No" for remote code, and the data usage answers. Use the privacy policy link https://golden.ishaannarang.xyz/privacy (also in LISTING.md).
   - **Distribution:** Unlisted, all regions.
5. Click **Submit for review**. The first review usually takes from a day to a few days, and Google emails you when it is done.
6. When it is approved, copy the item's link and its ID (32 letters, shown in the dashboard).

Before this upload, deploy the Worker so the privacy policy and pages are live, and once the item has an ID, add it to `EXTENSION_IDS` in `cloud/wrangler.jsonc` and deploy again so sign-in works from the store copy. The order is in [DIRECTORIES.md](DIRECTORIES.md).

## 2. Move each Mac to the store version (once per Mac)

The store copy has a different ID from the copy you loaded unpacked, so it starts empty. Bring your settings across:

1. In the current copy, open a new tab, go to **Settings > Data** and click **Export**.
2. Open the store link and click **Add to Chrome**. If Chrome asks which new tab page to keep, keep Golden Hour.
3. Open `chrome://extensions` and **Remove** the unpacked Golden Hour, so the two copies don't compete for the new tab.
4. Open a new tab, go to **Settings > Data**, choose **Import from a backup** and pick the exported file. Then delete the file: it holds your bridge token.
5. Photos you uploaded yourself are not in the export. Add them again in Settings > Photos.

Turn on Chrome sync for extensions and your other Macs signed in to the same Chrome profile install it by themselves. Each one still needs steps 3 to 5, because settings stay on each computer.

**Spotify:** sign-in uses the extension ID. Add `https://<id>.chromiumapp.org/spotify` to your app's Redirect URIs in the Spotify developer dashboard, with the store ID.

**Updating an existing unpacked install.** The extension has a pinned dev ID, `moebefmmgjkahejhjffdgnbofgidegpp`, set by the manifest `key`. An unpacked copy loaded before that gets a new ID after you pull, so its data does not carry over:

1. Before pulling, go to Settings > Data > Export.
2. Pull, then reload the extension.
3. Go to Settings > Data > Import.
4. If you use Spotify, add `https://moebefmmgjkahejhjffdgnbofgidegpp.chromiumapp.org/spotify` to the Spotify app's Redirect URIs.

**Mac mini setup:** `Setup.command` still loads the unpacked copy. On a Mac that has the store version, skip its extension step, and import the settings file it writes instead.

## 3. Each update

1. Raise `version` in `extension/manifest.json` (for example `1.0.0` to `1.0.1`). The store refuses a version it has seen before.
2. Commit and merge the change, then build:

   ```bash
   npm run package
   ```

3. In the dashboard, open the item, go to **Package**, click **Upload new package**, then **Submit for review**. Updates are usually reviewed within a day.
4. Chrome installs the update on every Mac within a few hours. To get it right away, open `chrome://extensions`, turn on Developer mode and click **Update**.

A new permission in the manifest makes Chrome turn the extension off on each Mac until you accept it, so add permissions only when needed.
