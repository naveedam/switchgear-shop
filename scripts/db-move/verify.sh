#!/usr/bin/env bash
# READ-ONLY on both sides. Compares the new database with the old one.
source "$(dirname "$0")/common.sh"
EXCL=$(exclude_sql)
say "# Check: old vs new"
say ""
q_counts="SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p') AND NOT (c.relname = ANY($EXCL)) ORDER BY 1"
bad=0; say "| Table | Rows old | Rows new | |"; say "|---|---:|---:|---|"
for t in $(old -c "$q_counts"); do
  o=$(old -c "SELECT count(*) FROM public.\"$t\"")
  n=$(new -c "SELECT count(*) FROM public.\"$t\"" 2>/dev/null || echo "missing")
  if [ "$o" = "$n" ]; then mark="OK"; else mark="**DIFFERENT**"; bad=$((bad+1)); fi
  [ "$mark" != "OK" ] || [ "${SHOW_ALL:-no}" = "yes" ] && say "| $t | $o | $n | $mark |"
done
say ""
say "- Tables with different row counts: **$bad** (only differences are listed above)"
cmp() { local label=$1 sql=$2; local o n; o=$(old -c "$sql"); n=$(new -c "$sql"); [ "$o" = "$n" ] && say "- $label: $n — OK" || say "- $label: old $o, new $n — **check**"; }
cmp "Sign-in accounts" "SELECT count(*) FROM auth.users"
cmp "Functions" "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prokind='f' AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid=p.oid AND d.deptype='e')"
cmp "Access rules (RLS policies)" "SELECT count(*) FROM pg_policies WHERE schemaname='public' AND NOT (tablename = ANY($EXCL))"
cmp "Triggers" "SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE NOT t.tgisinternal AND n.nspname='public' AND NOT (c.relname = ANY($EXCL))"
cmp "Storage buckets" "SELECT count(*) FROM storage.buckets"
cmp "Files" "SELECT count(*) FROM storage.objects"
# permission parity: what visitors (anon) and signed-in users can do on each table
perm="SELECT string_agg(c.relname || ':' || has_table_privilege('anon', c.oid, 'SELECT')::int || has_table_privilege('anon', c.oid, 'INSERT')::int
        || has_table_privilege('authenticated', c.oid, 'SELECT')::int || has_table_privilege('authenticated', c.oid, 'INSERT')::int
        || has_table_privilege('authenticated', c.oid, 'UPDATE')::int || has_table_privilege('authenticated', c.oid, 'DELETE')::int
        || c.relrowsecurity::int, ',' ORDER BY c.relname)
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p') AND NOT (c.relname = ANY($EXCL))"
diffp=$(diff <(old -c "$perm" | tr ',' '\n') <(new -c "$perm" | tr ',' '\n') | grep '^[<>]' | cut -c3- | cut -d: -f1 | sort -u | paste -sd, - || true)
[ -z "$diffp" ] && say "- Table permissions identical — OK" || say "- Table permissions differ on: **$diffp**"
say ""
[ "$bad" = "0" ] && [ -z "$diffp" ] && say "**Ready to switch.**" || say "Fix the items marked above before switching."
