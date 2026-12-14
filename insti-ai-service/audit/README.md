# RLS audit for Neon (read-only)

**Status: NOT run on Neon.** This session has no Neon connection (no `DATABASE_URL` or credentials exist here, and none were provided). Everything below about Neon is therefore *unverified*; the local results are real.

## Files
- `neon-rls-audit.sql`: one SELECT in a `READ ONLY` transaction; 30 checks (roles, RLS/FORCE, ownership, SECURITY DEFINER owners and `search_path`, owner privileges, recursion risk, `sdz_app_user` grants for the AI tools, parity markers). Output has names only, no data or secrets.
- `neon-rls-probe.sql`: behavioural probe, read-only blocks run as `sdz_app_user` (needs `SET ROLE`); run on a Neon **branch**.
- `local-baseline-as-migrated.txt`: output of the audit on a local PostgreSQL 16 built from migrations 0001-0011 unchanged (sdz_schema_owner NOBYPASSRLS).

## Local result (migrations 0001-0011 as written)
| Check | Result |
|---|---|
| sdz_app_user | LOGIN, not superuser, NOBYPASSRLS, not a member of a privileged role: PASS |
| RLS enabled | 45/45 public tables; 70 policies; every tenant table covered: PASS |
| FORCE ROW LEVEL SECURITY | 0/45 (migrations never set it) |
| SECURITY DEFINER helpers | all 12 exist, `search_path` pinned, no PUBLIC execute: PASS |
| Owners | `has_role`, `is_platform_admin`, `current_institution`, `is_institution_admin`, `manages_institution`, `institution_access_valid`, `can_access_assessment`, `manages_assessment` -> `sdz_schema_owner` (NOBYPASSRLS, owns none of the tables it reads). `is_group_member`, `teaches_group`, `teaches_module`, `student_has_module` were NOT transferred by 0008 -> owned by the migration runner (table owner) |
| Recursion (X1) | **FAIL**: RLS re-applies inside the 8 helpers above and the policies of the tables they read call those same helpers |
| Probe as sdz_app_user | `stack depth limit exceeded` on enrollments, profiles, modules, groups, attendance_records (results returned 0 only because the local tables are empty) |

PostgreSQL semantics demonstrated locally: a table **owner** without BYPASSRLS still sees every row when the table is not FORCEd (2 of 2 rows under a deny-all policy; 0 after FORCE), and the gateway's guard (`rolsuper or rolbypassrls`) does not flag such a role.

## How to read the Neon output
| Neon shows | Meaning | Effect on Insti AI |
|---|---|---|
| X1 FAIL + probe `stack depth` | production = local "as migrated"; every RLS read as sdz_app_user fails | tools return errors; the platform itself is affected too |
| X1 PASS, R2 bypassrls=true | production = the local test configuration | tools work; sdz_schema_owner is a BYPASSRLS role (review that choice) |
| R1 FAIL or role missing / `sdz_schema_owner` missing | migration 0008 was never applied; the app likely connects as an owner role | RLS is not enforced for the app; AI tools rely only on their explicit filters |
| T4 shows the app role owns tables | owner bypasses RLS (no FORCE) | same as above |
| M2 WARN | AI schema/role already exists | P6 was applied by someone |
