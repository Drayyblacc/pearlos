#!/bin/sh
# Looks after Pearl OS on the computer that hosts it (Mac or Linux).
#   npm run server status        is it running, and where
#   npm run server restart       stop and start again
#   npm run server stop | start
#   npm run server logs          the last lines it wrote
#   npm run server update        fetch the newest version from GitHub if connected, build it, then switch over
#                                (falls back to the running version if the build fails)
#   npm run server restore FILE  replace everything with a backup file from the backups folder
#   npm run server address URL   set the address people use (it goes into emailed links; https also protects the sign in)
# On Linux, if npm is not found, use the same words after: sh scripts/server.sh
set -e
cd "$(dirname "$0")/.."
if [ "$(uname)" = Darwin ]; then
  LABEL=os.pearl.app
  PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
  DOMAIN="gui/$(id -u)"
  [ -f "$PLIST" ] || { echo "Pearl OS is not set up as a service on this Mac yet. Run: sh scripts/install-mac.sh"; exit 1; }
  setting() { /usr/libexec/PlistBuddy -c "Print :EnvironmentVariables:$1" "$PLIST" 2>/dev/null; }
  up() { launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; }
  svc_stop() { launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true; }
  svc_start() { launchctl bootstrap "$DOMAIN" "$PLIST"; }
else
  UNIT="$HOME/.config/systemd/user/pearlos.service"
  [ -f "$UNIT" ] || { echo "Pearl OS is not set up as a service on this computer yet. Run: sh scripts/install-linux.sh"; exit 1; }
  [ -x "$HOME/.pearl/node/bin/node" ] && PATH="$HOME/.pearl/node/bin:$PATH" && export PATH
  setting() { sed -n "s/^Environment=$1=//p" "$UNIT" | head -1; }
  up() { systemctl --user is-active --quiet pearlos 2>/dev/null || [ "$(systemctl --user is-active pearlos 2>/dev/null)" = activating ]; }
  svc_stop() { systemctl --user stop pearlos 2>/dev/null || true; }
  svc_start() { systemctl --user start pearlos; }
fi
PORT="$(setting PORT)"; PORT="${PORT:-4600}"
answers() { [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "http://localhost:$PORT/login" 2>/dev/null || true)" = 200 ] || wget -q -T 3 -O /dev/null "http://localhost:$PORT/login" 2>/dev/null; }
stop() { if up; then svc_stop; i=0; while up && [ $i -lt 45 ]; do i=$((i + 1)); sleep 1; done; sleep 2; fi; }
start() {
  up || svc_start
  i=0; while ! answers && [ $i -lt 60 ]; do i=$((i + 1)); sleep 3; done
  if answers; then echo "Pearl OS is running at $(setting APP_URL)"; else tail -25 .local/server.log; echo; echo "It did not answer within three minutes. Send the lines above over."; exit 1; fi
}

case "${1:-status}" in
  status)
    if up && answers; then echo "Running. Address: $(setting APP_URL)"
    elif up; then echo "Starting, or stuck: the service is loaded but the page does not answer. Try: npm run server logs"
    else echo "Stopped. Start it with: npm run server start"; fi
    ls -t backups/pearl_*.ndjson.gz 2>/dev/null | head -1 | sed 's/^/Latest backup: /' ;;
  stop) stop; echo "Stopped." ;;
  start) start ;;
  restart) stop; start ;;
  logs) tail -60 .local/server.log ;;
  update)
    # a copy connected to GitHub (scripts/connect-github.sh) fetches the newest version first
    if git rev-parse --is-inside-work-tree >/dev/null 2>&1 && git remote get-url origin >/dev/null 2>&1; then
      echo "Fetching the latest version from GitHub..."
      BR="$(git rev-parse --abbrev-ref HEAD 2>/dev/null)"; [ -n "$BR" ] && [ "$BR" != HEAD ] || BR=main
      WAS="$(git rev-parse HEAD 2>/dev/null || echo none)"
      git fetch --quiet origin "$BR" || { echo "Could not reach GitHub. Nothing was changed."; exit 1; }
      # "built-commit" records which version the running build was made from, so fetched but unbuilt code is never mistaken for up to date
      if [ "$WAS" = "$(git rev-parse "origin/$BR")" ] && [ -f .next/BUILD_ID ] && [ "$(cat .local/built-commit 2>/dev/null)" = "$WAS" ] && [ "${2:-}" != force ]; then
        echo "Already on the latest version: $(git log -1 --format='%h %s' | cut -c1-90)"; exit 0
      fi
      git reset --quiet --hard "origin/$BR"
      echo "Now at: $(git log -1 --format='%h %s' | cut -c1-90)"
    fi
    stop
    rm -rf .next.prev; [ -d .next ] && cp -R .next .next.prev
    npm install --no-audit --no-fund
    if node scripts/local.mjs --prepare --build; then rm -rf .next.prev; git rev-parse HEAD > .local/built-commit 2>/dev/null || true; echo "New version built."
    else
      echo; echo "The new version did not build. Putting the previous one back so Pearl OS keeps running."
      rm -rf .next; [ -d .next.prev ] && mv .next.prev .next
      start; echo "Still on the previous version. Send the red text above over."; exit 1
    fi
    start ;;
  address)
    NEW="${2%/}"
    case "$NEW" in http://?*|https://?*) ;; *) echo "Give the full address people use to open Pearl OS, for example: sh scripts/server.sh address https://pearl.example.ts.net"; exit 1 ;; esac
    case "$NEW" in *[!A-Za-z0-9.:/_-]*) echo "That address has characters that do not belong in one."; exit 1 ;; esac
    if [ "$(uname)" = Darwin ]; then /usr/libexec/PlistBuddy -c "Set :EnvironmentVariables:APP_URL $NEW" "$PLIST"
    else sed -i "s|^Environment=APP_URL=.*|Environment=APP_URL=$NEW|" "$UNIT"; systemctl --user daemon-reload; fi
    echo "Address set to $NEW. Restarting so it takes effect..."
    stop; start
    case "$NEW" in https://*) echo "Sign in now only works through that https address. Older http addresses will show the sign in page but not let anyone in." ;; esac ;;
  restore)
    FILE="$2"; [ -f "$FILE" ] || { echo "Give the backup file, for example: npm run server restore backups/pearl_20261112_0315.ndjson.gz"; exit 1; }
    echo "This throws away everything in Pearl OS now and loads $FILE instead."
    printf "Type yes to go ahead: "; read ANSWER; [ "$ANSWER" = yes ] || { echo "Nothing was changed."; exit 0; }
    stop
    if node scripts/local.mjs --import "$FILE" --replace; then echo "Backup loaded."; else echo "The backup was not loaded and nothing was changed."; fi
    start ;;
  *) sed -n '2,12p' "$0" ;;
esac
