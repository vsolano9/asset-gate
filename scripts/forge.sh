#!/usr/bin/env bash
# Runs the Forge CLI with the portable Node 24 (Forge rejects Node 26) and the
# credentials kept outside the repo in ~/.config/forge-codegeist/{email,token}.
set -euo pipefail
export PATH="/d/Work/_tools/node24/node-v24.23.0-win-x64:$PATH"
export FORGE_EMAIL="$(cat ~/.config/forge-codegeist/email)"
export FORGE_API_TOKEN="$(cat ~/.config/forge-codegeist/token)"
exec forge "$@"
