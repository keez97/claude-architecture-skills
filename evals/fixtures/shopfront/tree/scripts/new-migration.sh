#!/usr/bin/env bash
# Creates the next numbered migration file: scripts/new-migration.sh add_gift_notes
set -euo pipefail

if [ $# -ne 1 ]; then
  echo "usage: $0 <name_in_snake_case>" >&2
  exit 1
fi

cd "$(dirname "$0")/../db/migrations"

last="$(ls [0-9][0-9][0-9]_*.sql 2>/dev/null | tail -n 1 | cut -c1-3)"
next="$(printf '%03d' $((10#${last:-0} + 1)))"
file="${next}_$1.sql"

printf -- '-- %s\n\n' "$1" > "$file"
echo "Created db/migrations/$file"
