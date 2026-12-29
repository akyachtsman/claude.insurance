#!/usr/bin/env bash
# Runs the database checks in supabase/proposed/tests/ against a throwaway copy of the schema.
#   supabase/proposed/tests/local/run.sh [name ...]     all of them, or only those named (step_emails)
# Uses the server PGHOST names; with none set, starts a scratch one and removes it afterwards.
# NEVER point it at the live database: it drops and creates databases. It refuses a host that isn't this machine.
set -uo pipefail
unset PGHOSTADDR PGSERVICE PGSERVICEFILE   # each would override PGHOST, and with it the refusal below
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd); root=$(cd "$here/../../.." && pwd)
export PGUSER=${PGUSER:-postgres} PGOPTIONS='-c client_min_messages=warning'
work=$(mktemp -d); chmod 755 "$work"; scratch=
cleanup() { [ -n "$scratch" ] && $scratch "$bin/pg_ctl" -D "$work/data" -m immediate stop >/dev/null 2>&1; rm -rf "$work"; }
trap cleanup EXIT

if [ -z "${PGHOST:-}" ]; then
  bin=$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)
  [ -x "$bin/initdb" ] || { echo "No Postgres here: install it, or set PGHOST"; exit 2; }
  scratch=env; [ "$(id -u)" = 0 ] && { chown postgres "$work"; scratch="runuser -u postgres --"; }
  export PGHOST=127.0.0.1 PGPORT=${PGPORT:-5599} PGUSER=postgres
  $scratch "$bin/initdb" -D "$work/data" -U postgres -A trust >/dev/null &&
    $scratch "$bin/pg_ctl" -w -D "$work/data" -l "$work/data/log" \
      -o "-p $PGPORT -c listen_addresses=127.0.0.1 -k $work" start >/dev/null || { echo "The scratch server did not start"; exit 2; }
fi
case "$PGHOST" in *,*) echo "Name one host"; exit 2;; 127.0.0.1|localhost|/*) ;; *) echo "Refusing $PGHOST: these checks write and drop databases"; exit 2;; esac

old=$([ "$(psql -d postgres -Atqc 'show server_version_num')" -lt 170000 ] && echo yes)
# The MAINTAIN privilege is new in Postgres 17, which live runs.
sql() { if [ "$old" = yes ]; then sed -E 's/,[[:space:]]*maintain\b//Ig' "$1"; else cat "$1"; fi; }
apply() { sql "$2" | psql -X -q -v ON_ERROR_STOP=1 -d "$1" >/dev/null || { echo "::error::$(basename "$2") does not apply"; exit 1; }; }
fresh() { psql -X -q -d postgres -c "drop database if exists $1" -c "create database $1 ${2:+template $2}" || exit 2; }

covered=$(sed -n 's/^-- after: \([0-9]*\)$/\1/p' "$here/live-grants.sql")
[ -n "$covered" ] || { echo "live-grants.sql does not say which migration it follows"; exit 2; }
fresh keep_tpl; apply keep_tpl "$here/base.sql"; granted=
for f in "$root"/migrations/*.sql; do
  v=$(basename "$f"); v=${v%%_*}
  if [ -z "$granted" ] && [ "$v" -gt "$covered" ]; then apply keep_tpl "$here/live-grants.sql"; granted=yes; fi
  apply keep_tpl "$f"
done
[ -n "$granted" ] || apply keep_tpl "$here/live-grants.sql"

for name in "$@"; do [ -e "$root/proposed/tests/$name.sql" ] || { echo "No check is called $name"; exit 2; }; done
bad=0 total=0 ran=0
for t in "$root"/proposed/tests/*.sql; do
  name=$(basename "$t" .sql)
  [ $# -eq 0 ] || [[ " $* " == *" $name "* ]] || continue
  ran=$((ran + 1)); fresh keep_run keep_tpl
  # A check whose migration is written and not applied yet: that file goes on first, and before it
  # any other it says it needs ("Needs migrations/<version>_<name>.sql") that is still a proposal too.
  for p in "$root"/proposed/*_"$name".sql; do
    [ -e "$p" ] || continue
    for need in $(grep -oE 'Needs migrations/[0-9]+_[a-z0-9_]+\.sql' "$p" | sed -E 's#.*/[0-9]+_(.*)\.sql#\1#'); do
      ls "$root"/migrations/*_"$need".sql >/dev/null 2>&1 && continue
      for q in "$root"/proposed/*_"$need".sql; do apply keep_run "$q"; done
    done
    apply keep_run "$p"
  done
  # A null result, or FAIL in a notice, fails too: a step that is no check sends its row to /dev/null.
  PGOPTIONS= psql -X -q -P null='FAIL: null' -d keep_run -f "$t" >"$work/out" 2>&1; code=$?
  ok=$(grep -cE '^ ?ok ' "$work/out"); total=$((total + ok))
  [ -z "${SHOW:-}" ] || grep -vE '^ ?ok |^ *$' "$work/out"
  if [ $code -ne 0 ] || [ "$ok" -eq 0 ] || grep -qE 'FAIL|ERROR:|FATAL:' "$work/out"; then
    bad=$((bad + 1)); echo "::error::$name failed"; grep -E 'FAIL|ERROR:|FATAL:' "$work/out"; [ "$ok" -eq 0 ] && echo "  it checked nothing"
  else echo "ok    $name ($ok)"; fi
done
[ $ran -gt 0 ] || { echo "No check has that name"; exit 2; }
echo "$total checks passed in $ran files, $bad files failed"
[ $bad -eq 0 ]
