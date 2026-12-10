#!/usr/bin/env bash
# Every WireHub table's row count, one "<schema>.<table> <count>" per line in
# name order: written beside each dump (pg-dump.sh) and compared after a
# restore (pg-restore.sh, pg-restore-check.sh). $1: a connection URL.
# $2 (optional): a snapshot id from pg_export_snapshot() — the counts are then
# taken in that snapshot, i.e. of exactly what pg_dump --snapshot wrote.
set -euo pipefail
url="$1"
snapshot="${2:-}"
query="$(psql -d "$url" -XAt -v ON_ERROR_STOP=1 -c "
  SELECT string_agg(format('SELECT %L || '' '' || count(*) FROM %I.%I', schemaname || '.' || tablename, schemaname, tablename), ' UNION ALL ' ORDER BY schemaname, tablename)
    FROM pg_tables WHERE schemaname IN ('studio', 'auth', 'wirehub_migrations')")"
{
  if [ -n "$snapshot" ]; then
    echo "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;"
    echo "SET TRANSACTION SNAPSHOT '$snapshot';"
  fi
  echo "$query;"
  if [ -n "$snapshot" ]; then echo "COMMIT;"; fi
} | psql -d "$url" -XAtq -v ON_ERROR_STOP=1 \
  | sort
