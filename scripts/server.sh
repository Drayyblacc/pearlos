#!/bin/sh
# Looks after Pearl OS on the Mac that hosts it.
#   npm run server status        is it running, and where
#   npm run server restart       stop and start again
#   npm run server stop | start
#   npm run server logs          the last lines it wrote
#   npm run server update        after new code arrives: build it, then switch over (falls back if the build fails)
#   npm run server restore FILE  replace everything with a backup file from the backups folder
set -e
cd "$(dirname "$0")/.."
LABEL=os.pearl.app
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
DOMAIN="gui/$(id -u)"
[ "$(uname)" = Darwin ] || { echo "This helper is for the Mac that hosts Pearl OS."; exit 1; }
[ -f "$PLIST" ] || { echo "Pearl OS is not set up as a service on this Mac yet. Run: sh scripts/install-mac.sh"; exit 1; }
PORT="$(/usr/libexec/PlistBuddy -c 'Print :EnvironmentVariables:PORT' "$PLIST" 2>/dev/null || echo 4600)"
up() { launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; }
answers() { [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "http://localhost:$PORT/login" || true)" = 200 ]; }
stop() { if up; then launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true; i=0; while up && [ $i -lt 30 ]; do i=$((i + 1)); sleep 1; done; sleep 2; fi; }
start() {
  up || launchctl bootstrap "$DOMAIN" "$PLIST"
  i=0; while ! answers && [ $i -lt 40 ]; do i=$((i + 1)); sleep 3; done
  if answers; then echo "Pearl OS is running at $(/usr/libexec/PlistBuddy -c 'Print :EnvironmentVariables:APP_URL' "$PLIST")"; else tail -25 .local/server.log; echo; echo "It did not answer within two minutes. Send the lines above over."; exit 1; fi
}

case "${1:-status}" in
  status)
    if up && answers; then echo "Running. Address: $(/usr/libexec/PlistBuddy -c 'Print :EnvironmentVariables:APP_URL' "$PLIST")"
    elif up; then echo "Starting, or stuck: the service is loaded but the page does not answer. Try: npm run server logs"
    else echo "Stopped. Start it with: npm run server start"; fi
    ls -t backups/pearl_*.ndjson.gz 2>/dev/null | head -1 | sed 's/^/Latest backup: /' ;;
  stop) stop; echo "Stopped." ;;
  start) start ;;
  restart) stop; start ;;
  logs) tail -60 .local/server.log ;;
  update)
    stop
    rm -rf .next.prev; [ -d .next ] && cp -R .next .next.prev
    npm install --no-audit --no-fund
    if node scripts/local.mjs --prepare --build; then rm -rf .next.prev; echo "New version built."
    else
      echo; echo "The new version did not build. Putting the previous one back so Pearl OS keeps running."
      rm -rf .next; [ -d .next.prev ] && mv .next.prev .next
      start; echo "Still on the previous version. Send the red text above over."; exit 1
    fi
    start ;;
  restore)
    FILE="$2"; [ -f "$FILE" ] || { echo "Give the backup file, for example: npm run server restore backups/pearl_20261112_0315.ndjson.gz"; exit 1; }
    echo "This throws away everything in Pearl OS now and loads $FILE instead."
    printf "Type yes to go ahead: "; read ANSWER; [ "$ANSWER" = yes ] || { echo "Nothing was changed."; exit 0; }
    stop
    if node scripts/local.mjs --import "$FILE" --replace; then echo "Backup loaded."; else echo "The backup was not loaded and nothing was changed."; fi
    start ;;
  *) sed -n '2,9p' "$0" ;;
esac
