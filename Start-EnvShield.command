#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
export ENVSHIELD_HOME="${ENVSHIELD_HOME:-$HOME/.envshield-v2}"
if [[ ! -e "$ENVSHIELD_HOME/state.db" ]]; then
  node bin/envshield.mjs init --project local
fi
exec node bin/envshield.mjs dashboard --port "${ENVSHIELD_PORT:-4318}"
