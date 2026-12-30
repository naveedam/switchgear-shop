#!/usr/bin/env bash
# Shared helpers for the database move. Needs OLD_DB_URL and NEW_DB_URL.
set -euo pipefail
: "${OLD_DB_URL:?OLD_DB_URL secret is missing}"
: "${NEW_DB_URL:?NEW_DB_URL secret is missing}"
export PGCONNECT_TIMEOUT=20
OUT="${OUT:-out}"; mkdir -p "$OUT"
SUMMARY="${GITHUB_STEP_SUMMARY:-$OUT/summary.md}"
old() { psql "$OLD_DB_URL" -X -v ON_ERROR_STOP=1 -qAt "$@"; }
new() { psql "$NEW_DB_URL" -X -v ON_ERROR_STOP=1 -qAt "$@"; }
say() { echo "$*" | tee -a "$SUMMARY"; }
# Tables kept out of the move: input list plus anything in scripts/db-move/exclude.txt
exclude_list() {
  { echo "${EXCLUDE_TABLES:-}" | tr ',' '\n'; [ -f scripts/db-move/exclude.txt ] && grep -v '^\s*#' scripts/db-move/exclude.txt || true; } \
    | sed 's/^public\.//; s/[[:space:]]//g' | grep -v '^$' | sort -u
}
# SQL array literal of excluded table names, e.g. ARRAY['a','b']::text[]
exclude_sql() { local a; a=$(exclude_list | sed "s/.*/'&'/" | paste -sd, -); echo "ARRAY[${a}]::text[]"; }
