#!/usr/bin/env bash
# Applies platform migrations 0001-0011 + the AI migration to a THROWAWAY database and checks isolation.
# Usage: PGHOST=127.0.0.1 PGPORT=54329 PGUSER=postgres ./tests/migration-check.sh
# Refuses to run against anything that is not localhost.
set -u
case "${PGHOST:-}" in 127.0.0.1|localhost) ;; *) echo "refusing: PGHOST must be localhost"; exit 2;; esac
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; DB="aicheck_$$"; pass=0; fail=0
q()  { psql -X -q -tA -v ON_ERROR_STOP=1 -d "$DB" "$@" 2>&1; }
ok() { local n="$1"; shift; if out=$(q -c "$*"); then pass=$((pass+1)); echo "ok   - $n"; else fail=$((fail+1)); echo "FAIL - $n: $out"; fi; }
no() { local n="$1" pat="$2"; shift 2; if out=$(q -c "$*"); then fail=$((fail+1)); echo "FAIL - $n (expected an error)"; elif echo "$out" | grep -qiE "$pat"; then pass=$((pass+1)); echo "ok   - $n"; else fail=$((fail+1)); echo "FAIL - $n: unexpected error: $out"; fi; }
eq() { local n="$1" want="$2"; shift 2; got=$(q -c "$*"); if [ "$got" = "$want" ]; then pass=$((pass+1)); echo "ok   - $n"; else fail=$((fail+1)); echo "FAIL - $n: want '$want' got '$got'"; fi; }

psql -X -q -d postgres -c "create database $DB" || exit 2
trap 'psql -X -q -d postgres -c "drop database if exists $DB" >/dev/null 2>&1' EXIT
for f in "$ROOT"/migrations/00*.sql; do q -f "$f" >/dev/null || { echo "platform migration failed: $f"; exit 2; }; done
AI="$ROOT/insti-ai-service/migrations/0001_ai_schema.sql"
q -f "$AI" >/dev/null && echo "ok   - migration applies" && pass=$((pass+1)) || { echo "FAIL - migration applies"; fail=$((fail+1)); }
q -f "$AI" >/dev/null && echo "ok   - migration is idempotent" && pass=$((pass+1)) || { echo "FAIL - idempotent"; fail=$((fail+1)); }
grep -vE '^\s*--' "$AI" | grep -qiE "password\s+'" && { echo "FAIL - password literal in file"; fail=$((fail+1)); } || { echo "ok   - no password literal"; pass=$((pass+1)); }

A=11111111-1111-4111-8111-111111111111; B=22222222-2222-4222-8222-222222222222; X=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa; Y=bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb
as_ai() { echo "set role ai_service; set ai.user_id = '$1'; set ai.institution_id = '$2'; ${3}" ; }

no "ai_service cannot read public.profiles"       "permission denied" "set role ai_service; select * from public.profiles limit 1"
no "ai_service cannot read public.results"        "permission denied" "set role ai_service; select * from public.results limit 1"
no "ai_service cannot write public.announcements" "permission denied" "set role ai_service; insert into public.announcements(author_id,body,institution_id,title) values ('$A','b','$X','t')"
no "ai_service cannot read auth schema functions as data" "permission denied" "set role ai_service; select * from public.user_sessions limit 1"
eq "ai_service is NOBYPASSRLS, not superuser" "f|f" "select rolsuper, rolbypassrls from pg_roles where rolname='ai_service'"

ok "A inserts own conversation"  "$(as_ai $A $X "insert into ai.conversations(id,institution_id,user_id,agent) values ('$A','$X','$A','admin');")"
eq "A sees own conversation"     "1" "$(as_ai $A $X "select count(*) from ai.conversations;")"
no "B cannot insert as A"        "row-level security" "$(as_ai $B $X "insert into ai.conversations(institution_id,user_id,agent) values ('$X','$A','admin');")"
no "B cannot insert in other institution" "row-level security" "$(as_ai $B $X "insert into ai.conversations(institution_id,user_id,agent) values ('$Y','$B','admin');")"
eq "B sees nothing of A"         "0" "$(as_ai $B $X "select count(*) from ai.conversations;")"
eq "A in other institution sees nothing" "0" "$(as_ai $A $Y "select count(*) from ai.conversations;")"
eq "no context => no rows"       "0" "set role ai_service; select count(*) from ai.conversations;"

ok "audit insert works"          "$(as_ai $A $X "insert into ai.audit_log(institution_id,user_id,role,event,status) values ('$X','$A','teacher','chat_started','ok');")"
no "audit insert for someone else blocked" "row-level security" "$(as_ai $B $X "insert into ai.audit_log(institution_id,user_id,role,event,status) values ('$X','$A','teacher','x','ok');")"
no "audit cannot be read by service"   "permission denied" "$(as_ai $A $X "select * from ai.audit_log;")"
no "audit cannot be updated by service" "permission denied" "$(as_ai $A $X "update ai.audit_log set status='error';")"
no "audit cannot be deleted by service" "permission denied" "$(as_ai $A $X "delete from ai.audit_log;")"
no "audit update blocked even for owner/superuser" "append-only" "update ai.audit_log set status='error'"
no "audit delete blocked even for owner/superuser" "append-only" "delete from ai.audit_log"
no "audit truncate blocked"            "append-only" "truncate ai.audit_log"

ok "A creates pending action"    "$(as_ai $A $X "insert into ai.pending_actions(id,institution_id,owner_user_id,action,summary,expires_at) values ('$A','$X','$A','delete_student','s', now()+interval '10 min');")"
eq "B cannot consume A's action" "0" "$(as_ai $B $X "with u as (update ai.pending_actions set status='consumed', consumed_at=now() where id='$A' and status='pending' and expires_at>now() returning 1) select count(*) from u;")"
eq "A consumes once"             "1" "$(as_ai $A $X "with u as (update ai.pending_actions set status='consumed', consumed_at=now() where id='$A' and status='pending' and expires_at>now() returning 1) select count(*) from u;")"
eq "second consume gets nothing" "0" "$(as_ai $A $X "with u as (update ai.pending_actions set status='consumed', consumed_at=now() where id='$A' and status='pending' and expires_at>now() returning 1) select count(*) from u;")"
no "service cannot rewrite payload"  "permission denied" "$(as_ai $A $X "update ai.pending_actions set action='other' where id='$A';")"

no "no FK from ai to public enforced (service cannot reference public)" "permission denied" "set role ai_service; create table ai.evil(x uuid references public.profiles(id))"
eq "ai schema has no FK into other schemas" "0" "select count(*) from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace join pg_class r on r.oid=k.confrelid join pg_namespace rn on rn.oid=r.relnamespace where k.contype='f' and n.nspname='ai' and rn.nspname<>'ai'"
eq "platform tables untouched: public table count unchanged" "45" "select count(*) from pg_tables where schemaname='public'"

# ---- 0002: memory engine storage ----
MEM="$ROOT/insti-ai-service/migrations/0002_ai_memory.sql"
q -f "$MEM" >/dev/null && echo "ok   - memory migration applies" && pass=$((pass+1)) || { echo "FAIL - memory migration applies"; fail=$((fail+1)); }
q -f "$MEM" >/dev/null && echo "ok   - memory migration is idempotent" && pass=$((pass+1)) || { echo "FAIL - memory idempotent"; fail=$((fail+1)); }
as_ai_r() { echo "set role ai_service; set ai.user_id = '$1'; set ai.institution_id = '$2'; set ai.role = '$3'; ${4}" ; }
ins() { echo "insert into ai.memory(level,institution_id,owner_user_id,key,value,expires_at) values ('$1',$2,$3,'$4','valeur ok', now()+interval '30 days');"; }
ok "admin A writes institutional memory"      "$(as_ai_r $A $X institution_admin "$(ins institutional "'$X'" null goals)")"
no "teacher cannot write institutional memory" "row-level security" "$(as_ai_r $B $X teacher "$(ins institutional "'$X'" null policy)")"
eq "teacher reads institutional memory"        "1" "$(as_ai_r $B $X teacher "select count(*) from ai.memory where level='institutional';")"
eq "student cannot read it (visible_to)"       "0" "$(as_ai_r $B $X student "select count(*) from ai.memory where level='institutional';")"
eq "other institution sees nothing"            "0" "$(as_ai_r $A $Y institution_admin "select count(*) from ai.memory;")"
no "cannot write into another institution"     "row-level security" "$(as_ai_r $A $X institution_admin "$(ins institutional "'$Y'" null leak)")"
ok "user writes own conversational memory"     "$(as_ai_r $B $X teacher "$(ins conversational "'$X'" "'$B'" task)")"
eq "same institution, other user: not visible" "0" "$(as_ai_r $A $X institution_admin "select count(*) from ai.memory where level='conversational';")"
no "cannot write conversational memory for someone else" "row-level security" "$(as_ai_r $B $X teacher "$(ins conversational "'$X'" "'$A'" task2)")"
no "duplicate institutional key refused"       "duplicate key" "$(as_ai_r $A $X institution_admin "$(ins institutional "'$X'" null goals)")"
no "service cannot change level/owner"         "permission denied" "$(as_ai_r $B $X teacher "update ai.memory set level='institutional' where level='conversational';")"
no "service cannot create general memory"      "row-level security" "$(as_ai_r $A $X institution_admin "$(ins general null null kb)")"
eq "teacher cannot delete institutional memory" "0" "$(as_ai_r $B $X teacher "with d as (delete from ai.memory where level='institutional' returning 1) select count(*) from d;")"
eq "owner deletes own conversational memory"    "1" "$(as_ai_r $B $X teacher "with d as (delete from ai.memory where level='conversational' returning 1) select count(*) from d;")"
q -c "insert into ai.memory(level,key,value,expires_at) values ('general','kb','connaissance', now()+interval '1 day')" >/dev/null
eq "general memory readable by all roles"       "1" "$(as_ai_r $B $X student "select count(*) from ai.memory where level='general';")"
q -c "insert into ai.memory(level,institution_id,key,value,created_at,expires_at) values ('institutional','$X','old','vieux', now()-interval '2 days', now()-interval '1 day')" >/dev/null
eq "expired memory is invisible"                "0" "$(as_ai_r $A $X institution_admin "select count(*) from ai.memory where key='old';")"

# guard: grant ai_service access to public, re-run migration, must fail and leave grants as they were
q -c "grant select on public.institutions to ai_service" >/dev/null
if q -f "$AI" >/dev/null; then echo "FAIL - guard did not fire"; fail=$((fail+1)); else echo "ok   - guard rejects any public access"; pass=$((pass+1)); fi
q -c "revoke select on public.institutions from ai_service" >/dev/null
echo "--- $pass passed, $fail failed"; [ "$fail" = 0 ]
