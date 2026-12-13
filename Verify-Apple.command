#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
echo "EnvShield will use Apple Foundation Models with a disposable demo store."
echo "This check requires two real model-selected tool calls. No API keys are needed."
echo "The local dashboard will show the result under Integrations."
exec node scripts/apple-demo.mjs --record
