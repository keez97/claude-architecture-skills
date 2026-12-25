#!/usr/bin/env bash
# Applies any SQL files in db/migrations that have not been applied yet.
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL must be set}"

cd "$(dirname "$0")/.."

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q <<'SQL'
CREATE TABLE IF NOT EXISTS schema_migrations (
  filename   text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);
SQL

for file in db/migrations/*.sql; do
  name="$(basename "$file")"
  applied="$(psql "$DATABASE_URL" -tA -c "SELECT 1 FROM schema_migrations WHERE filename = '$name'")"
  if [ "$applied" = "1" ]; then
    continue
  fi
  echo "Applying $name"
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q --single-transaction -f "$file"
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -c "INSERT INTO schema_migrations (filename) VALUES ('$name')"
done

echo "Migrations up to date"
