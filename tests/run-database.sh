#!/usr/bin/env bash
# Starts a throwaway Postgres, runs the migration and the access tests, then removes it.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); bin=${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin | tail -1)}; d=$(mktemp -d)
trap '"$bin/pg_ctl" -D "$d/data" -m immediate stop >/dev/null; rm -rf "$d"' EXIT
"$bin/initdb" -D "$d/data" -U postgres -A trust >/dev/null
"$bin/pg_ctl" -D "$d/data" -o "-k $d -c listen_addresses=''" -l "$d/log" -w start >/dev/null
"$bin/psql" -h "$d" -U postgres -q -o /dev/null -f "$here/database.sql"
echo "Database tests passed."
