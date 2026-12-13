#!/bin/zsh -f
set -eu
project="${0:A:h}"

has_apple_demo() {
  [[ -f "$1/package.json" && -f "$1/scripts/apple-demo.mjs" &&
     -f "$1/src/apple-check.mjs" && -f "$1/examples/AppleDemo.swift" ]]
}

# A Finder copy loses its link to the checkout. Never search other folders
# for code to run. Accept an explicit folder or a symlink to this launcher.
if ! has_apple_demo "$project"; then
  print -u2 "This copy of Verify-Apple.command is outside the complete EnvShield project."
  if [[ -t 0 ]]; then
    print -u2 "Drag your trusted EnvShield folder into Terminal and press Return, or press Return to cancel."
    IFS= read -r folder || exit 1
    folder="${folder% }"
    project="${(Q)folder}"
    [[ -n "$project" ]] || exit 1
  fi
  if [[ "$project" != /* ]] || ! has_apple_demo "$project"; then
    print -u2 "Open Verify-Apple.command inside the EnvShield folder containing scripts/apple-demo.mjs."
    exit 1
  fi
fi

cd -- "$project"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
echo "EnvShield will use Apple Foundation Models with a disposable demo store."
echo "This check requires two real model-selected tool calls. No API keys are needed."
echo "The local dashboard will show the result under Integrations."
exec node "$PWD/scripts/apple-demo.mjs" --record
