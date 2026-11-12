#!/bin/sh
# One time: lets this computer send its nightly backup to a second computer without a password.
#   sh scripts/backup-copy-setup.sh dereck@dereckserver.local
# You will be asked for that computer's password once. It is typed into this window only and is not kept.
set -e
WHO="$1"
case "$WHO" in *@*) ;; *) echo "Give the other computer as user@name, for example: sh scripts/backup-copy-setup.sh dereck@dereckserver.local"; exit 1;; esac
WHO="${WHO%%:*}"
KEY="$HOME/.ssh/pearl_backup"
FOLDER=pearlbackups
mkdir -p "$HOME/.ssh"; chmod 700 "$HOME/.ssh"
[ -f "$KEY" ] || ssh-keygen -q -t ed25519 -N "" -C "pearl os backup" -f "$KEY"
echo "Type the password for $WHO when asked."
ssh-copy-id -i "$KEY.pub" -o StrictHostKeyChecking=accept-new "$WHO"
ssh -i "$KEY" -o BatchMode=yes "$WHO" "mkdir -p $FOLDER && chmod 700 $FOLDER && df -h $FOLDER | tail -1"
echo
echo "Done. In Pearl OS open Settings, Backups and put this in the copy box, then press Back up now:"
echo "  $WHO:$FOLDER"
