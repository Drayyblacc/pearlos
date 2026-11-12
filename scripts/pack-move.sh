#!/bin/sh
# Run on the computer Pearl OS lives on today, while Pearl OS is running.
# Makes one file with the code, all your data and the secret that unlocks your saved keys,
# ready to carry to the computer that will host it.
#   npm run move
set -e
cd "$(dirname "$0")/.."
node scripts/export-data.mjs
OUT="$HOME/PearlOSmove.tgz"
rm -f "$OUT"
( umask 077
  COPYFILE_DISABLE=1 tar czf "$OUT" \
    --exclude ./node_modules --exclude ./.next --exclude ./.local --exclude ./.update \
    --exclude ./backups --exclude ./.env --exclude './*.tgz' --exclude './*.tar.gz' . )
rm -rf .move
SIZE=$(du -h "$OUT" | cut -f1)
echo
echo "Made $OUT ($SIZE)."
echo "It holds everything, including the secret, so treat it like a password: send it straight to the"
echo "other computer (AirDrop is fine) and delete it from both once Pearl OS is running there."
echo
echo "On the other computer, with the file in Downloads, paste this into Terminal:"
echo '  mkdir -p ~/PearlOS && tar xzf ~/Downloads/PearlOSmove.tgz -C ~/PearlOS && cd ~/PearlOS && sh scripts/install-mac.sh'
[ "$(uname)" = Darwin ] && open -R "$OUT" 2>/dev/null || true
