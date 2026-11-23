#!/bin/sh
# Sends the code in this folder to the computer that hosts Pearl OS and switches it over there.
#   npm run push dereck@192.168.1.50
# Your data on the host is not touched. If the new version does not build, the host keeps running the previous one.
set -e
cd "$(dirname "$0")/.."
HOST="$1"
DIR="${2:-PearlOS}"
case "$HOST" in *@*) ;; *) echo "Say where to send it, as user@address. For example: npm run push dereck@192.168.1.50"; exit 1 ;; esac
case "$DIR" in *[!A-Za-z0-9._/-]*) echo "The folder name can only use letters, digits, dots, dashes and slashes."; exit 1 ;; esac
echo "Sending the code to $HOST (you may be asked for that computer's password)..."
COPYFILE_DISABLE=1 tar czf - \
  --exclude ./node_modules --exclude ./.next --exclude ./.local --exclude ./.update --exclude ./backups \
  --exclude ./.move --exclude ./.env --exclude ./.git --exclude './*.tgz' --exclude './*.tar.gz' . \
  | ssh "$HOST" "mkdir -p '$DIR' && cd '$DIR' && tar xzf - && sh scripts/server.sh update"
