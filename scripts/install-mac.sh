#!/bin/sh
# Sets this Mac up to host Pearl OS: installs what it needs, loads your data if a move file came with it,
# then makes Pearl OS start by itself and keeps the Mac awake. Safe to run again.
#   sh scripts/install-mac.sh
set -e
cd "$(dirname "$0")/.."
APP="$(pwd)"
LABEL=os.pearl.app
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
PORT="${PORT:-4600}"
MAC=0; [ "$(uname)" = Darwin ] && MAC=1
say() { printf '\n%s\n' "$*"; }
die() { printf '\n%s\n\n' "$*" >&2; exit 1; }

case "$APP/" in
  "$HOME/Desktop/"*|"$HOME/Documents/"*|"$HOME/Downloads/"*)
    die "Move this folder out of Desktop, Documents or Downloads first, for example to $HOME/PearlOS. macOS does not let background services read those folders." ;;
esac

command -v node >/dev/null 2>&1 || die "Node is not installed. Download the LTS installer from https://nodejs.org, install it, open a new Terminal window and run this again."
NODE="$(node -p 'process.execPath')"
[ "$(node -p 'Number(process.versions.node.split(".")[0]) >= 20')" = true ] || die "Node $(node -v) is too old. Install the current LTS from https://nodejs.org and run this again."

# a copy already running as a service has to let go of the database first
if [ $MAC = 1 ] && launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1; then
  say "Stopping the running copy..."
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
  sleep 3
fi

say "Installing the parts Pearl OS is built from (a few minutes the first time)..."
npm install --no-audit --no-fund || {
  say "That stopped part way. Clearing the half finished install and trying once more..."
  rm -rf node_modules
  npm install --no-audit --no-fund
}

mkdir -p .local
if [ -f .move/data.ndjson.gz ]; then
  if [ -f .local/pgdata/PG_VERSION ] && [ -f .local/secret ] && [ -f .move/secret ] && ! cmp -s .local/secret .move/secret; then
    die "This folder already holds a Pearl OS database with a different secret. Nothing was changed. Use an empty folder for the move, or remove the .move folder to keep what is here."
  fi
  if [ -f .move/secret ]; then cp .move/secret .local/secret; chmod 600 .local/secret; fi
  say "Setting up the database and loading your data..."
  node scripts/local.mjs --import .move/data.ndjson.gz
  rm -rf .move
fi
say "Building the app (a few minutes)..."
node scripts/local.mjs --prepare

if [ $MAC = 0 ]; then
  say "Pearl OS is ready. This is not a Mac, so it was not set up to start by itself. Start it with: npm run local"
  exit 0
fi

NAME="$(scutil --get LocalHostName 2>/dev/null || hostname -s)"
URL="http://$NAME.local:$PORT"
mkdir -p "$HOME/Library/LaunchAgents"
cat > "$PLIST" <<PLIST_END
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>$NODE</string><string>scripts/local.mjs</string></array>
  <key>WorkingDirectory</key><string>$APP</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>APP_URL</key><string>$URL</string>
    <key>PORT</key><string>$PORT</string>
    <key>PEARL_NO_BUILD</key><string>1</string>
    <key>PEARL_STAY_AWAKE</key><string>1</string>
    <key>PATH</key><string>$(dirname "$NODE"):/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>20</integer>
  <key>ExitTimeOut</key><integer>40</integer>
  <key>StandardOutPath</key><string>$APP/.local/server.log</string>
  <key>StandardErrorPath</key><string>$APP/.local/server.log</string>
</dict>
</plist>
PLIST_END
plutil -lint "$PLIST" >/dev/null || die "The start up file did not come out right. Send this message over: $(plutil -lint "$PLIST" 2>&1)"

say "Starting Pearl OS..."
launchctl bootstrap "gui/$(id -u)" "$PLIST" || die "macOS would not load the start up file. Restart this Mac once and run this again."
i=0
while [ $i -lt 40 ]; do
  [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "http://localhost:$PORT/login" || true)" = 200 ] && break
  i=$((i + 1)); sleep 3
done
if [ $i -ge 40 ]; then
  echo; tail -25 .local/server.log 2>/dev/null || true
  die "Pearl OS did not answer within two minutes. Copy the lines above and send them over."
fi

IP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true)"
say "Pearl OS is running and will start by itself whenever you log in to this Mac."
echo "  On this Mac:            http://localhost:$PORT"
echo "  From your other devices: $URL"
[ -n "$IP" ] && echo "  If that name does not open: http://$IP:$PORT"
echo
echo "Sign in with the same email and password as before."
echo "Useful later:  npm run server status   |  npm run server restart  |  npm run server logs"
echo
echo "Two settings only you can change, in System Settings on this Mac:"
echo "  1. Energy: turn on 'Start up automatically after a power failure'."
echo "  2. Users and Groups: set 'Automatically log in as' to your user, so Pearl OS comes back after a restart"
echo "     without anyone at the keyboard. This needs FileVault off. If you prefer FileVault on, Pearl OS"
echo "     starts only after you log in following a restart."
