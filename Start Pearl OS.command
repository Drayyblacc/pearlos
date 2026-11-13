#!/bin/zsh
# Double click this file to start Pearl OS on this computer. Close the window, or press Ctrl+C, to stop it.
cd "$(dirname "$0")"
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"
export PATH="$PATH:/usr/local/bin:/opt/homebrew/bin"
if ! command -v npm >/dev/null 2>&1; then
  echo "Node was not found. Install the LTS version from https://nodejs.org and try again."
  read -r "?Press Return to close."
  exit 1
fi
(sleep 8; while ! curl -s -o /dev/null http://localhost:4600/login; do sleep 3; done; open http://localhost:4600) &
npm run local
