#!/usr/bin/env bash
# Copies the app's database (structure, data, sign-in accounts, storage settings,
# sign-up triggers, realtime, scheduled jobs) from the old project to the new one.
# The OLD database is only read. The NEW database must be empty (public schema).
source "$(dirname "$0")/common.sh"
OLD_REF="${OLD_REF:-hdoefblcoavpzvfiiglm}"
NEW_REF="${NEW_REF:?NEW_REF missing}"
EXCL=$(exclude_sql)
LOG="$OUT/restore.log"; : > "$LOG"

say "# Copy to the new database"
say ""
say "Left behind: $(exclude_list | paste -sd, - | sed 's/,/, /g')"
say ""

n=$(new -c "SELECT count(*) FROM pg_tables WHERE schemaname='public'")
if [ "$n" != "0" ] && [ "${FORCE:-no}" != "yes" ]; then
  say "**Stopped:** the new database already has $n tables in public. Nothing was changed. If that is from an earlier test copy, tell Claude before going further."
  exit 1
fi

# ---------------------------------------------------------------- 1 extensions
say "## 1. Extensions"
for e in $(old -c "SELECT extname FROM pg_extension WHERE extname NOT IN ('plpgsql') ORDER BY 1"); do
  if new -c "SELECT 1 FROM pg_extension WHERE extname='$e'" | grep -q 1; then continue; fi
  if new -c "CREATE EXTENSION IF NOT EXISTS \"$e\" WITH SCHEMA extensions" >/dev/null 2>>"$LOG" \
     || new -c "CREATE EXTENSION IF NOT EXISTS \"$e\"" >/dev/null 2>>"$LOG"; then say "- enabled $e"; else say "- **could not enable $e** — enable it in Dashboard → Database → Extensions, then re-run"; fi
done

# ------------------------------------------------------------- 2 structure
say "## 2. Tables, functions, policies"
EXARGS=(); for t in $(exclude_list); do EXARGS+=(--exclude-table="public.$t"); done
pg_dump "$OLD_DB_URL" --schema=public --schema-only --no-owner "${EXARGS[@]}" -f "$OUT/schema.sql"
# Supabase grants anon/authenticated on every new table by default; switch that off
# while restoring so tables end up with exactly the permissions they have today.
new -c "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated, service_role;
        ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated, service_role;
        ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated, service_role;"
# pg_dump switches off function-body checks, so functions that refer to later objects load fine.
psql "$NEW_DB_URL" -X -q -v ON_ERROR_STOP=0 -f "$OUT/schema.sql" > /dev/null 2> "$OUT/schema.err" || true
real=$(grep 'ERROR' "$OUT/schema.err" | grep -vc 'already exists' || true)
say "- structure restored ($real problems)"
if [ "$real" != "0" ]; then say ""; say '```'; grep 'ERROR' "$OUT/schema.err" | grep -v 'already exists' | sed 's/^psql:[^ ]* //' | sort | uniq -c | head -40 | tee -a "$SUMMARY"; say '```'; fi
new -c "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
        ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
        ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;"

# --------------------------------------------------------- 3 sign-in accounts
# Copied column by column (only columns both sides have and the new side can write),
# so a newer auth version on the new project doesn't break the copy. Passwords are kept.
copy_common() {  # schema.table
  local tbl=$1 s=${1%%.*} t=${1##*.} cols
  cols=$(new -c "SELECT string_agg(quote_ident(n.column_name), ',' ORDER BY n.ordinal_position)
                 FROM information_schema.columns n
                 WHERE n.table_schema='$s' AND n.table_name='$t' AND n.is_generated='NEVER' AND n.identity_generation IS NULL
                   AND n.column_name IN (SELECT column_name FROM information_schema.columns WHERE table_schema='$s' AND table_name='$t')")
  local oldcols; oldcols=$(old -c "SELECT string_agg(column_name, ',') FROM information_schema.columns WHERE table_schema='$s' AND table_name='$t'")
  cols=$(echo "$cols" | tr ',' '\n' | while read -r c; do echo ",$oldcols," | grep -q ",${c//\"/}," && echo "$c"; done | paste -sd, -)
  [ -z "$cols" ] && { say "- skipped $tbl (no matching columns)"; return; }
  psql "$OLD_DB_URL" -X -q -c "\copy (SELECT $cols FROM $tbl) TO '$OUT/$tbl.csv' WITH CSV"
  psql "$NEW_DB_URL" -X -q -v ON_ERROR_STOP=1 -c "SET session_replication_role = replica" -c "\copy $tbl($cols) FROM '$OUT/$tbl.csv' WITH CSV"
  say "- $tbl: $(wc -l < "$OUT/$tbl.csv") rows"
}
say "## 3. Sign-in accounts"
copy_common auth.users
copy_common auth.identities

# --------------------------------------------------------------------- 4 data
say "## 4. Data"
pg_dump "$OLD_DB_URL" --schema=public --data-only --no-owner "${EXARGS[@]}" -f "$OUT/data.sql"
{ echo "SET session_replication_role = replica;"; cat "$OUT/data.sql"; } > "$OUT/data-replica.sql"
psql "$NEW_DB_URL" -X -q -v ON_ERROR_STOP=0 -f "$OUT/data-replica.sql" > /dev/null 2> "$OUT/data.err" || true
derr=$(grep -c 'ERROR' "$OUT/data.err" || true)
say "- data copied ($derr problems)"
[ "$derr" != "0" ] && { say '```'; grep 'ERROR' "$OUT/data.err" | sort | uniq -c | head -20 | tee -a "$SUMMARY"; say '```'; }

# ------------------------------------------------- 5 links to the old project
say "## 5. Links to the old project inside the data"
new -c "DO \$\$ DECLARE r record; n bigint; total bigint := 0; BEGIN
  FOR r IN SELECT c.table_name, c.column_name, c.data_type FROM information_schema.columns c
           JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
           WHERE c.table_schema = 'public' AND c.data_type IN ('text','character varying','jsonb','ARRAY') AND c.is_generated = 'NEVER' LOOP
    IF r.data_type = 'jsonb' THEN
      EXECUTE format('UPDATE public.%I SET %I = replace(%I::text, %L, %L)::jsonb WHERE %I::text LIKE %L', r.table_name, r.column_name, r.column_name, '$OLD_REF', '$NEW_REF', r.column_name, '%$OLD_REF%');
    ELSIF r.data_type = 'ARRAY' THEN
      BEGIN
        EXECUTE format('UPDATE public.%I SET %I = replace(%I::text, %L, %L)::text[] WHERE %I::text LIKE %L', r.table_name, r.column_name, r.column_name, '$OLD_REF', '$NEW_REF', r.column_name, '%$OLD_REF%');
      EXCEPTION WHEN others THEN NULL; END;
    ELSE
      EXECUTE format('UPDATE public.%I SET %I = replace(%I, %L, %L) WHERE %I LIKE %L', r.table_name, r.column_name, r.column_name, '$OLD_REF', '$NEW_REF', r.column_name, '%$OLD_REF%');
    END IF;
    GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
  END LOOP;
  RAISE NOTICE 'rewritten %', total;
END \$\$;" 2>&1 | grep -o 'rewritten [0-9]*' | sed 's/^/- image and file links /' | tee -a "$SUMMARY" || true

# ------------------------------------ 6 storage buckets, policies, triggers, realtime, cron
say "## 6. Storage settings, sign-up triggers, realtime, scheduled jobs"
copy_common storage.buckets || true
old -c "SELECT format('DROP POLICY IF EXISTS %I ON storage.objects; CREATE POLICY %I ON storage.objects AS %s FOR %s TO %s%s%s;',
          policyname, policyname, permissive, cmd, array_to_string(roles, ', '),
          coalesce(' USING (' || qual || ')', ''), coalesce(' WITH CHECK (' || with_check || ')', ''))
        FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'" > "$OUT/storage-policies.sql"
psql "$NEW_DB_URL" -X -q -v ON_ERROR_STOP=0 -f "$OUT/storage-policies.sql" > /dev/null 2>>"$LOG" || true
say "- $(wc -l < "$OUT/storage-policies.sql") file-access rules"
old -c "SELECT pg_get_triggerdef(oid) || ';' FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN ('auth.users'::regclass, 'storage.objects'::regclass)" \
  | grep -v 'storage\.\(protect\|update_updated_at\|objects_\)' > "$OUT/triggers.sql" || true
psql "$NEW_DB_URL" -X -q -v ON_ERROR_STOP=0 -f "$OUT/triggers.sql" > /dev/null 2>>"$LOG" || true
say "- $(wc -l < "$OUT/triggers.sql") sign-up/storage triggers"
old -c "SELECT format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I;', tablename) FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND NOT (tablename = ANY($EXCL))" > "$OUT/realtime.sql"
psql "$NEW_DB_URL" -X -q -v ON_ERROR_STOP=0 -f "$OUT/realtime.sql" > /dev/null 2>>"$LOG" || true
say "- $(wc -l < "$OUT/realtime.sql") realtime tables"
if old -c "SELECT 1 FROM pg_extension WHERE extname='pg_cron'" | grep -q 1; then
  old -c "SELECT format('SELECT cron.schedule(%L, %L, %L);', jobname, schedule, replace(command, '$OLD_REF', '$NEW_REF')) FROM cron.job WHERE active" > "$OUT/cron.sql"
  psql "$NEW_DB_URL" -X -q -v ON_ERROR_STOP=0 -f "$OUT/cron.sql" > /dev/null 2>>"$LOG" || true
  say "- $(wc -l < "$OUT/cron.sql") scheduled jobs (if a job calls a function with a key in it, replace the key with the new project's — see the guide)"
fi

say ""
say "Next: run the **storage** step to copy the files, then **verify**."
