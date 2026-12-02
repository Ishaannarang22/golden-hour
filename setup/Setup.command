#!/bin/bash
# Sets up Golden Hour on a Mac that stays on: the bridge, a public address for your Dot, the Chrome extension and the status page.
# Safe to run again. Nothing needs an administrator password. Your data stays in ~/.golden-hour.
set -euo pipefail

SRC="$(cd "$(dirname "$0")" && pwd)"
APP="$HOME/GoldenHour"
CONF="$HOME/.golden-hour/config.json"
PORT="${GOLDEN_HOUR_PORT:-7788}"
LOCAL="http://127.0.0.1:$PORT"

step() { printf '\n\033[1m%s\033[0m\n' "$*"; }
stop() { printf '\nStopped: %s\n' "$*" >&2; exit 1; }
pause() { printf '%s ' "$1"; read -r _ < "${GH_TTY:-/dev/tty}"; }
code() { curl -s -m 8 -o /dev/null -w '%{http_code}' "$@" || true; }
# The token goes to curl on stdin, not as an argument other programs can see.
code_auth() { printf 'header = "Authorization: Bearer %s"\n' "$TOKEN" | curl -s -m 8 -o /dev/null -w '%{http_code}' -K - "$1" || true; }

[ "$(uname)" = Darwin ] || stop "this is for a Mac."
[ -f "$SRC/app/bridge/server.mjs" ] || stop "the app folder is missing. Unzip the whole file and run Setup.command from inside it."

step "1. Node"
NODE=""
for n in "$(command -v node || true)" /opt/homebrew/bin/node /usr/local/bin/node "$APP/node/bin/node"; do
  if [ -n "$n" ] && [ -x "$n" ] && [ "$("$n" -p 'parseInt(process.versions.node)' 2>/dev/null || echo 0)" -ge 18 ]; then NODE="$n"; break; fi
done
if [ -z "$NODE" ]; then
  [ "$(uname -m)" = arm64 ] && ARCH=arm64 || ARCH=x64
  BASE="https://nodejs.org/dist/latest-v22.x"
  TMP="$(mktemp -d)"
  trap 'rm -rf "$TMP"' EXIT
  echo "Downloading Node from nodejs.org into $APP/node"
  curl -fsSL "$BASE/SHASUMS256.txt" -o "$TMP/sums"
  FILE="$(awk '{print $2}' "$TMP/sums" | grep -E "^node-v[0-9.]+-darwin-$ARCH\.tar\.gz$" | head -1)"
  [ -n "$FILE" ] || stop "could not find a Node download for this Mac."
  curl -fL --progress-bar "$BASE/$FILE" -o "$TMP/$FILE"
  (cd "$TMP" && grep " $FILE\$" sums | shasum -a 256 -c - >/dev/null) || stop "the Node download did not match its checksum."
  mkdir -p "$APP/node"
  tar -xzf "$TMP/$FILE" -C "$APP/node" --strip-components 1
  NODE="$APP/node/bin/node"
fi
echo "Using $NODE ($("$NODE" -v))"

step "2. Bridge"
if ! launchctl print "gui/$(id -u)/com.goldenhour.bridge" >/dev/null 2>&1 && [ "$(code "$LOCAL/api/health")" != 000 ]; then
  stop "something else is already using port $PORT. Quit it and run this again."
fi
mkdir -p "$APP"
for d in bridge extension; do ditto "$SRC/app/$d" "$APP/$d"; done
cp "$SRC/app/package.json" "$APP/package.json"
"$NODE" "$APP/bridge/server.mjs" --install --public
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do [ "$(code "$LOCAL/api/health")" = 401 ] && break; sleep 1; done
TOKEN="$("$NODE" -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).token' "$CONF")"
[ "$(code "$LOCAL/api/status")" = 401 ] || stop "the bridge is not refusing requests without its token, so it will not be made public. See ~/.golden-hour/bridge.log"
[ "$(code_auth "$LOCAL/api/status")" = 200 ] || stop "the bridge did not accept its token. See ~/.golden-hour/bridge.log"
echo "Running, and refusing requests without the token."

step "3. Public address for your Dot"
URL=""
TS="$(command -v tailscale || true)"
[ -n "$TS" ] || TS="/Applications/Tailscale.app/Contents/MacOS/Tailscale"
if [ ! -x "$TS" ]; then
  echo "Tailscale is not installed. Install it from https://tailscale.com/download, sign in, then run this file again."
elif ! "$TS" status >/dev/null 2>&1; then
  echo "Tailscale is not signed in. Open it, sign in, then run this file again."
else
  SERVING="$("$TS" funnel status 2>/dev/null || true)"
  if printf '%s' "$SERVING" | grep -q 'proxy' && ! printf '%s' "$SERVING" | grep -q "127.0.0.1:$PORT"; then
    echo "Tailscale is already serving something else on this Mac, so it was left alone:"
    echo "$SERVING"
  else
    printf 'Put the bridge on a public address, protected by its token? [y/N] '
    read -r YES < "${GH_TTY:-/dev/tty}"
    if [ "$YES" = y ] || [ "$YES" = Y ]; then
      echo "If Tailscale shows a link, open it to allow Funnel."
      if "$TS" funnel --bg "$PORT"; then
        NAME="$("$TS" status --json | "$NODE" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).Self.DNSName.replace(/\.$/,"")))')"
        URL="https://$NAME"
        echo "Checking $URL (the first time can take a minute)"
        GOT=000
        for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do GOT="$(code "$URL/api/status")"; [ "$GOT" = 401 ] && break; sleep "${GH_WAIT:-5}"; done
        if [ "$GOT" = 200 ]; then
          "$TS" funnel --https=443 off || true
          stop "the public address answered without the token, so it was turned off."
        elif [ "$GOT" = 401 ] && [ "$(code_auth "$URL/api/status")" = 200 ]; then
          echo "Public, and refusing requests without the token."
        else
          echo "It is not answering yet (got $GOT). The status page will show when it does."
        fi
      else
        echo "Tailscale could not turn on the public address. Fix what it says above, then run this file again."
      fi
    fi
  fi
fi

step "4. Chrome extension"
IMPORT="$APP/golden-hour-settings.json"
(umask 077; "$NODE" -e '
  const [token, file, port] = [require("fs").readFileSync(0, "utf8").trim(), ...process.argv.slice(1)];
  require("fs").writeFileSync(file, JSON.stringify({ settings: { bridge: { enabled: true, url: `http://localhost:${port}`, token }, show: { transit: true, agenda: true }, below: { mode: "top" } } }));
' "$IMPORT" "$PORT" <<< "$TOKEN")
cat <<TXT
In Chrome:
  a. Go to chrome://extensions and turn on Developer mode (top right).
  b. Choose Load unpacked and pick: $APP/extension
     If Golden Hour is already there from another folder, remove or turn off that copy first.
  c. Open a new tab, enter your name, then open Settings > Data > Import from a backup and pick:
     $IMPORT
     This connects the bridge and turns on the bus times, the calendar panel and the top three.
TXT
open -a "Google Chrome" "chrome://extensions" 2>/dev/null || echo "Chrome was not found. Install it from https://www.google.com/chrome, then follow the steps above."
open "$APP" || true
pause "Press Return when that is done (the settings file is then deleted, because it holds the token)."
rm -f "$IMPORT"

step "5. Your Dot"
if [ -n "$URL" ]; then
  "$NODE" "$APP/bridge/server.mjs" --dot "$URL" | pbcopy
  pause "The prompt is on your clipboard. Paste it into your Dot only (it holds a key), then press Return."
else
  echo "Skipped until there is a public address. Run this file again after setting that up."
fi

step "6. Status page"
echo "$LOCAL/status"
open "$LOCAL/status#$TOKEN"
cat <<TXT

Done. Keep this Mac awake: System Settings > Energy > Prevent automatic sleeping when the display is off.
Dashboard without the extension: $LOCAL (paste the token in Settings > Connections).
To undo: "$NODE" "$APP/bridge/server.mjs" --uninstall
         "$TS" funnel --https=443 off
TXT
