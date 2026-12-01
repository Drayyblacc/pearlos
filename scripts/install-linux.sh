#!/bin/sh
# Sets a Linux computer (Debian or Ubuntu) up to host Pearl OS: fetches Node if it is missing, loads your data
# if a move file came with it, builds, and makes Pearl OS start by itself when the computer boots.
# Run it as your normal user, not root. Safe to run again.
#   sh scripts/install-linux.sh
set -e
cd "$(dirname "$0")/.."
APP="$(pwd)"
PORT="${PORT:-4600}"
UNIT="$HOME/.config/systemd/user/pearlos.service"
say() { printf '\n%s\n' "$*"; }
die() { printf '\n%s\n\n' "$*" >&2; exit 1; }

[ "$(uname)" = Linux ] || die "This installer is for Linux. On a Mac use: sh scripts/install-mac.sh"
[ "$(id -u)" != 0 ] || die "Run this as your normal user, not as root. The database refuses to run as root."
case "$(uname -m)" in x86_64) ARCH=x64 ;; aarch64|arm64) ARCH=arm64 ;; *) die "This kind of processor ($(uname -m)) is not supported." ;; esac
fetch() { if command -v curl >/dev/null 2>&1; then curl -fsSL "$1" -o "$2"; elif command -v wget >/dev/null 2>&1; then wget -q "$1" -O "$2"; else die "Neither curl nor wget is installed. Install one (sudo apt install curl) and run this again."; fi; }

# Node: use the one on this computer if it is new enough, otherwise keep a private copy in the home folder
NODEHOME="$HOME/.pearl/node"
[ -x "$NODEHOME/bin/node" ] && PATH="$NODEHOME/bin:$PATH"
fresh() { command -v node >/dev/null 2>&1 && [ "$(node -p 'Number(process.versions.node.split(".")[0]) >= 20' 2>/dev/null)" = true ]; }
if ! fresh; then
  say "Fetching Node (this computer has $(node -v 2>/dev/null || echo none), Pearl OS needs 20 or newer)..."
  BASE="${PEARL_NODE_BASE:-https://nodejs.org/dist/latest-v22.x}"
  TMP="$(mktemp -d)"
  fetch "$BASE/SHASUMS256.txt" "$TMP/sums"
  FILE="$(awk -v a="linux-$ARCH.tar.gz" 'index($2, a) { print $2; exit }' "$TMP/sums")"
  [ -n "$FILE" ] || die "Could not find a Node download for this computer. Install Node 22 by hand and run this again."
  fetch "$BASE/$FILE" "$TMP/$FILE"
  WANT="$(awk -v f="$FILE" '$2 == f { print $1 }' "$TMP/sums")"
  GOT="$(sha256sum "$TMP/$FILE" | cut -d' ' -f1)"
  [ "$WANT" = "$GOT" ] || die "The Node download arrived damaged. Run this again."
  rm -rf "$NODEHOME"; mkdir -p "$NODEHOME"
  tar xzf "$TMP/$FILE" -C "$NODEHOME" --strip-components=1
  rm -rf "$TMP"
  PATH="$NODEHOME/bin:$PATH"
  fresh || die "Node was fetched but does not run on this computer. Send this over: $(node -v 2>&1 | head -1)"
fi
NODE="$(node -p 'process.execPath')"
export PATH
# so node and npm are found in every later Terminal window on this computer
if [ -x "$NODEHOME/bin/node" ]; then
  for RC in "$HOME/.profile" "$HOME/.bashrc"; do
    grep -q '.pearl/node/bin' "$RC" 2>/dev/null || printf '\n# Pearl OS keeps its own copy of Node here\nexport PATH="$HOME/.pearl/node/bin:$PATH"\n' >> "$RC"
  done
fi

HAVE_SYSTEMD=0
if command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then HAVE_SYSTEMD=1; fi
if [ $HAVE_SYSTEMD = 1 ] && systemctl --user is-active --quiet pearlos 2>/dev/null; then
  say "Stopping the running copy..."
  systemctl --user stop pearlos || true
  sleep 3
fi

say "Installing the parts Pearl OS is built from (several minutes the first time)..."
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
say "Building the app (allow ten minutes on an older computer)..."
node scripts/local.mjs --prepare

IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
URL="http://${IP:-localhost}:$PORT"

if [ $HAVE_SYSTEMD = 0 ]; then
  say "Pearl OS is built, but this session cannot reach systemd, so it was not set to start by itself."
  echo "Start it by hand with:  APP_URL=$URL PORT=$PORT PEARL_NO_BUILD=1 npm run local"
  echo "To make it start at boot, log in over SSH as this user (not through su) and run this installer again."
  exit 0
fi

mkdir -p "$(dirname "$UNIT")"
cat > "$UNIT" <<UNIT_END
[Unit]
Description=Pearl OS

[Service]
WorkingDirectory=$APP
Environment=APP_URL=$URL
Environment=PORT=$PORT
Environment=PEARL_NO_BUILD=1
Environment=PATH=$(dirname "$NODE"):/usr/local/bin:/usr/bin:/bin
ExecStart=$NODE scripts/local.mjs
Restart=always
RestartSec=15
TimeoutStopSec=45
KillMode=mixed
StandardOutput=append:$APP/.local/server.log
StandardError=append:$APP/.local/server.log

[Install]
WantedBy=default.target
UNIT_END

say "Starting Pearl OS..."
systemctl --user daemon-reload
systemctl --user enable --now pearlos >/dev/null 2>&1 || die "systemd would not start the service. Send this over: $(systemctl --user status pearlos 2>&1 | tail -5)"
i=0
while [ $i -lt 60 ]; do
  CODE="$( (curl -s -o /dev/null -w '%{http_code}' --max-time 3 "http://localhost:$PORT/login" 2>/dev/null) || (wget -q -T 3 -O /dev/null "http://localhost:$PORT/login" 2>/dev/null && echo 200) || true)"
  [ "$CODE" = 200 ] && break
  i=$((i + 1)); sleep 3
done
if [ $i -ge 60 ]; then
  echo; tail -25 .local/server.log 2>/dev/null || true
  die "Pearl OS did not answer within three minutes. Copy the lines above and send them over."
fi

# keep running after you log out, and start at boot with nobody logged in
LINGER=1
loginctl enable-linger "$(id -un)" >/dev/null 2>&1 || sudo -n loginctl enable-linger "$(id -un)" >/dev/null 2>&1 || LINGER=0

say "Pearl OS is running."
echo "  From any device on your network:  $URL"
echo "  Sign in with the same email and password as before."
echo "  Useful later:  sh scripts/server.sh status  |  restart  |  logs  |  update"
echo
N=1
if [ $LINGER = 0 ]; then
  echo "$N. So it keeps running after you log out and starts at boot, run this once (it asks for the admin password):"
  echo "     sudo loginctl enable-linger $(id -un)"
  N=$((N + 1))
fi
if (command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1) || (command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"); then
  echo "$N. A firewall is on. If other devices cannot open the address, allow port $PORT:"
  command -v firewall-cmd >/dev/null 2>&1 && echo "     sudo firewall-cmd --permanent --add-port=$PORT/tcp && sudo firewall-cmd --reload"
  command -v ufw >/dev/null 2>&1 && echo "     sudo ufw allow $PORT/tcp"
  N=$((N + 1))
fi
if [ -d /proc/acpi/button/lid ]; then
  echo "$N. This is a laptop. Closing the lid normally puts it to sleep, which stops Pearl OS. To keep it running with the lid shut:"
  echo "     sudo mkdir -p /etc/systemd/logind.conf.d"
  echo "     printf '[Login]\\nHandleLidSwitch=ignore\\nHandleLidSwitchExternalPower=ignore\\nHandleLidSwitchDocked=ignore\\n' | sudo tee /etc/systemd/logind.conf.d/pearl.conf"
  echo "     sudo systemctl restart systemd-logind"
  N=$((N + 1))
fi
echo "$N. The address above uses this computer's current network number. Reserve it in your router so it never changes."
