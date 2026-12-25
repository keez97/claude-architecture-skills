#!/usr/bin/env bash
# Loads sample categories, products and stock into a local database.
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL must be set}"

case "$DATABASE_URL" in
  *localhost*|*127.0.0.1*|*@postgres:*) ;;
  *)
    echo "Refusing to seed a database that is not local: $DATABASE_URL" >&2
    exit 1
    ;;
esac

cd "$(dirname "$0")/.."
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q --single-transaction -f db/seed.sql
echo "Seed data loaded"
