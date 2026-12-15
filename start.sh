#!/bin/sh
# NeoView VR: macOS / Linux
cd "$(dirname "$0")"
command -v node >/dev/null 2>&1 || { echo "Node.js is not installed. Get it from https://nodejs.org"; exit 1; }
[ -d node_modules ] || npm install --no-audit --no-fund
[ -f .env ] || cp .env.example .env
exec node server.js
