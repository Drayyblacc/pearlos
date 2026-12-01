#!/bin/sh
# One time, on the computer that hosts Pearl OS: connects this folder to its private GitHub repository,
# read only, so "npm run server update" can fetch new versions by itself.
#   sh scripts/connect-github.sh OWNER/REPOSITORY
# Your data, backups and saved keys are never sent to GitHub and are not touched by this.
set -e
cd "$(dirname "$0")/.."
REPO="$1"
case "$REPO" in */*) ;; *) echo "Say which repository, as owner/name. For example: sh scripts/connect-github.sh Drayyblacc/pearlos"; exit 1 ;; esac
case "$REPO" in *[!A-Za-z0-9._/-]*) echo "That does not look like a repository name."; exit 1 ;; esac
command -v git >/dev/null 2>&1 || { echo "git is not installed. Install it (sudo apt install git) and run this again."; exit 1; }
KEY="$HOME/.ssh/pearl_github"
mkdir -p "$HOME/.ssh"; chmod 700 "$HOME/.ssh"
[ -f "$KEY" ] || ssh-keygen -q -t ed25519 -N "" -C "pearl os on $(hostname)" -f "$KEY"
if ! grep -q "^Host github-pearl$" "$HOME/.ssh/config" 2>/dev/null; then
  printf '\nHost github-pearl\n  HostName github.com\n  HostKeyAlias github.com\n  User git\n  IdentityFile %s\n  IdentitiesOnly yes\n  StrictHostKeyChecking accept-new\n' "$KEY" >> "$HOME/.ssh/config"
  chmod 600 "$HOME/.ssh/config"
fi
URL="${PEARL_GIT_URL:-git@github-pearl:$REPO.git}"
[ -d .git ] || git init -q
git remote remove origin 2>/dev/null || true
git remote add origin "$URL"
if ! git ls-remote --heads origin >/dev/null 2>&1; then
  echo
  echo "GitHub does not know this computer yet. Add its key to the repository, once:"
  echo "  1. Open https://github.com/$REPO/settings/keys in your browser"
  echo "  2. Press 'Add deploy key'. Title: Pearl OS server"
  echo "  3. Paste this whole line into the Key box:"
  echo
  cat "$KEY.pub"
  echo
  echo "  4. Leave 'Allow write access' unticked and press 'Add key'"
  echo "  5. Run this command again"
  exit 1
fi
BR="$(git ls-remote --symref origin HEAD 2>/dev/null | awk '/^ref:/{sub("refs/heads/","",$2); print $2; exit}')"; BR="${BR:-main}"
git fetch --quiet origin "$BR"
git checkout -q -f -B "$BR" "origin/$BR"
git branch -q --set-upstream-to="origin/$BR" "$BR" 2>/dev/null || true
echo "Connected to $REPO. This folder now matches: $(git log -1 --format='%h %s' | cut -c1-90)"
echo "Now build and switch to it:   sh scripts/server.sh update"
echo "Use that same command whenever you want to upgrade."
