#!/bin/sh
set -eu
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
    echo 'Node.js 22.9+ is required.' >&2
    echo 'Install with brew install node on macOS or use nvm on Linux.' >&2
    exit 1
fi
node scripts/setup.js
exec node scripts/serve.js --open
