-- Insti DZ: READ-ONLY audit of the Row Level Security layer.  Run on Neon (prefer a throw-away Neon BRANCH of production).
-- Safety: a single SELECT, wrapped in a READ ONLY transaction. No INSERT/UPDATE/DELETE/ALTER/CREATE/DROP/GRANT.
-- Output: one row per check: id | area | verdict (PASS/FAIL/WARN/INFO) | detail. Contains role/table/function NAMES only:
-- no data rows, no connection strings, no secrets. Safe to paste back.
BEGIN READ ONLY;

WITH
rls_tables AS (
  SELECT c.oid, c.relname, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced, pg_get_userbyid(c.relowner) AS owner,
         EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'institution_id' AND NOT a.attisdropped) AS tenant_col
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind = 'r'
),
funcs AS (
  SELECT p.oid, p.proname, p.prosecdef, pg_get_userbyid(p.proowner) AS owner, p.proowner, p.proconfig, p.prosrc
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname IN ('has_role','is_platform_admin','current_institution','is_institution_admin','manages_institution',
         'is_group_member','teaches_group','teaches_module','student_has_module','can_access_assessment','manages_assessment','institution_access_valid')
),
-- where RLS re-applies INSIDE a security-definer function: the function owner is not the table owner, not superuser, no BYPASSRLS
inner_rls2 AS (
  SELECT f.proname, t.relname AS tbl, f.owner AS fn_owner, t.owner AS tbl_owner,
         EXISTS (SELECT 1 FROM pg_policy pl WHERE pl.polrelid = t.oid AND (pg_get_expr(pl.polqual, pl.polrelid) ~ '(current_institution|is_platform_admin|manages_institution|has_role|is_institution_admin)\(' )) AS policy_calls_helper
    FROM funcs f
    JOIN rls_tables t ON t.rls AND f.prosrc ~* ('\m' || t.relname || '\M')
    JOIN pg_roles fo ON fo.oid = f.proowner
   WHERE f.prosecdef AND f.owner <> t.owner AND NOT fo.rolsuper AND NOT fo.rolbypassrls
),
checks(ord, id, area, verdict, detail) AS (
  -- ---------------------------------------------------------------- roles
  SELECT 10, 'R1', 'roles', CASE WHEN r.rolname IS NULL THEN 'FAIL' WHEN r.rolcanlogin AND NOT r.rolsuper AND NOT r.rolbypassrls THEN 'PASS' ELSE 'FAIL' END,
         CASE WHEN r.rolname IS NULL THEN 'role sdz_app_user does not exist' ELSE format('sdz_app_user: login=%s superuser=%s bypassrls=%s createrole=%s createdb=%s', r.rolcanlogin, r.rolsuper, r.rolbypassrls, r.rolcreaterole, r.rolcreatedb) END
    FROM (SELECT 1) x LEFT JOIN pg_roles r ON r.rolname = 'sdz_app_user'
  UNION ALL
  SELECT 11, 'R2', 'roles', CASE WHEN r.rolname IS NULL THEN 'WARN' WHEN r.rolbypassrls OR r.rolsuper THEN 'INFO' ELSE 'INFO' END,
         CASE WHEN r.rolname IS NULL THEN 'role sdz_schema_owner does not exist (migration 0008 not applied?)' ELSE format('sdz_schema_owner: login=%s superuser=%s bypassrls=%s', r.rolcanlogin, r.rolsuper, r.rolbypassrls) END
    FROM (SELECT 1) x LEFT JOIN pg_roles r ON r.rolname = 'sdz_schema_owner'
  UNION ALL
  SELECT 12, 'R3', 'roles', 'INFO', format('this audit runs as %s (superuser=%s bypassrls=%s). The app must NOT connect as such a role.', current_user, r.rolsuper, r.rolbypassrls)
    FROM pg_roles r WHERE r.rolname = current_user
  UNION ALL
  SELECT 13, 'R4', 'roles', 'INFO', 'roles that bypass RLS or are superuser: ' || coalesce(string_agg(rolname, ', ' ORDER BY rolname), '(none)')
    FROM pg_roles WHERE (rolsuper OR rolbypassrls) AND rolname !~ '^pg_'
  UNION ALL
  SELECT 14, 'R5', 'roles', CASE WHEN count(*) = 0 THEN 'PASS' ELSE 'FAIL' END,
         CASE WHEN count(*) = 0 THEN 'sdz_app_user is not a member of any superuser/bypassrls/table-owner role' ELSE 'sdz_app_user inherits from: ' || string_agg(g.rolname, ', ') END
    FROM pg_auth_members m JOIN pg_roles u ON u.oid = m.member AND u.rolname = 'sdz_app_user' JOIN pg_roles g ON g.oid = m.roleid
   WHERE g.rolsuper OR g.rolbypassrls OR g.rolname IN (SELECT owner FROM rls_tables)
  -- ---------------------------------------------------------------- tables: RLS / FORCE / ownership
  UNION ALL
  SELECT 20, 'T1', 'rls', CASE WHEN count(*) FILTER (WHERE NOT rls) = 0 THEN 'PASS' ELSE 'FAIL' END,
         format('%s public tables, RLS enabled on %s', count(*), count(*) FILTER (WHERE rls))
    FROM rls_tables
  UNION ALL
  SELECT 21, 'T2', 'rls', CASE WHEN count(*) = 0 THEN 'PASS' ELSE 'FAIL' END, CASE WHEN count(*) = 0 THEN 'every table with institution_id has RLS' ELSE 'tenant tables WITHOUT RLS: ' || string_agg(relname, ', ') END
    FROM rls_tables WHERE tenant_col AND NOT rls
  UNION ALL
  SELECT 22, 'T3', 'rls', 'INFO', format('FORCE ROW LEVEL SECURITY on %s of %s tables (migrations never set it, so a table OWNER bypasses RLS)', count(*) FILTER (WHERE forced), count(*))
    FROM rls_tables
  UNION ALL
  SELECT 23, 'T4', 'ownership', CASE WHEN count(*) FILTER (WHERE owner = 'sdz_app_user') = 0 THEN 'PASS' ELSE 'FAIL' END,
         'table owners: ' || (SELECT string_agg(owner || '=' || n, ', ' ORDER BY owner) FROM (SELECT owner, count(*) AS n FROM rls_tables GROUP BY owner) s)
    FROM rls_tables
  UNION ALL
  SELECT 24, 'T5', 'rls', CASE WHEN count(*) = 0 THEN 'PASS' ELSE 'WARN' END,
         CASE WHEN count(*) = 0 THEN 'no table has RLS enabled with zero policies' ELSE 'RLS enabled but no policy (deny-all for non-owners): ' || string_agg(relname, ', ') END
    FROM rls_tables t WHERE rls AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = t.oid)
  UNION ALL
  SELECT 25, 'T6', 'rls', 'INFO', format('policies: %s total on %s tables; %s apply to PUBLIC (all roles)', count(*), count(DISTINCT polrelid), count(*) FILTER (WHERE polroles = '{0}'))
    FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
  -- ---------------------------------------------------------------- security definer functions
  UNION ALL
  SELECT 30 + row_number() OVER (ORDER BY f.proname), 'F:' || f.proname, 'security-definer',
         CASE WHEN NOT f.prosecdef THEN 'WARN'
              WHEN NOT coalesce(f.proconfig::text ~ 'search_path', false) THEN 'FAIL'
              ELSE 'PASS' END,
         format('owner=%s (super=%s bypassrls=%s) secdef=%s search_path_pinned=%s app_user_execute=%s public_execute=%s',
                f.owner, fo.rolsuper, fo.rolbypassrls, f.prosecdef, coalesce(f.proconfig::text ~ 'search_path', false),
                CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sdz_app_user') THEN has_function_privilege('sdz_app_user', f.oid, 'EXECUTE')::text ELSE 'n/a' END,
                has_function_privilege('public', f.oid, 'EXECUTE'))
    FROM funcs f JOIN pg_roles fo ON fo.oid = f.proowner
  UNION ALL
  SELECT 60, 'F0', 'security-definer', CASE WHEN count(*) = 0 THEN 'FAIL' ELSE 'INFO' END, format('%s of 12 expected helper functions exist', count(*)) FROM funcs
  -- ---------------------------------------------------------------- function-owner privileges on the tables they read
  UNION ALL
  SELECT 70, 'P1', 'owner-privileges', CASE WHEN bool_and(ok) THEN 'PASS' ELSE 'FAIL' END,
         string_agg(o || '.' || t || '=' || ok, ', ' ORDER BY o, t)
    FROM (SELECT DISTINCT f.owner AS o, t.relname AS t, has_table_privilege(f.owner, t.oid, 'SELECT') AS ok
            FROM funcs f JOIN rls_tables t ON t.relname IN ('user_roles','profiles','group_memberships','groups','modules','assessments')) s
  -- ---------------------------------------------------------------- recursion
  UNION ALL
  SELECT 80, 'X1', 'recursion', CASE WHEN count(*) FILTER (WHERE policy_calls_helper) = 0 THEN 'PASS' ELSE 'FAIL' END,
         CASE WHEN count(*) = 0 THEN 'no security-definer helper is subject to RLS inside its own body'
              ELSE 'RLS re-applies inside helper (owner is not table owner / bypass): ' || string_agg(proname || '->' || tbl || CASE WHEN policy_calls_helper THEN ' [policy calls a helper: RECURSION]' ELSE '' END, '; ' ORDER BY proname, tbl) END
    FROM inner_rls2
  -- ---------------------------------------------------------------- what the Insti AI gateway needs from sdz_app_user
  UNION ALL
  SELECT 90, 'A1', 'ai-gateway', CASE WHEN NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sdz_app_user') THEN 'FAIL' WHEN bool_and(has_table_privilege('sdz_app_user', c.oid, 'SELECT')) THEN 'PASS' ELSE 'FAIL' END,
         'SELECT on tool tables: ' || coalesce(string_agg(c.relname || '=' || CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sdz_app_user') THEN has_table_privilege('sdz_app_user', c.oid, 'SELECT')::text ELSE 'n/a' END, ', ' ORDER BY c.relname), '')
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
   WHERE c.relname IN ('user_roles','enrollments','group_memberships','groups','classes','academic_levels','modules','subjects','schedules','attendance_records','assessments','results','announcements','rooms','institutions','user_sessions')
  UNION ALL
  SELECT 91, 'A2', 'ai-gateway', CASE WHEN has_column_privilege('sdz_app_user', 'public.profiles', 'first_name', 'SELECT') AND has_column_privilege('sdz_app_user', 'public.profiles', 'email', 'SELECT')
                                      AND NOT has_column_privilege('sdz_app_user', 'public.profiles', 'password_hash', 'SELECT') AND NOT has_column_privilege('sdz_app_user', 'public.profiles', 'totp_secret', 'SELECT') THEN 'PASS' ELSE 'FAIL' END,
         format('profiles columns for sdz_app_user: first_name=%s email=%s | password_hash=%s totp_secret=%s (must be false)',
                has_column_privilege('sdz_app_user', 'public.profiles', 'first_name', 'SELECT'), has_column_privilege('sdz_app_user', 'public.profiles', 'email', 'SELECT'),
                has_column_privilege('sdz_app_user', 'public.profiles', 'password_hash', 'SELECT'), has_column_privilege('sdz_app_user', 'public.profiles', 'totp_secret', 'SELECT'))
    WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sdz_app_user') AND to_regclass('public.profiles') IS NOT NULL
  UNION ALL
  SELECT 92, 'A3', 'ai-gateway', 'INFO', 'auth.uid() reads app.current_user_id: ' || coalesce((SELECT (p.prosrc ~ 'app\.current_user_id')::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'auth' WHERE p.proname = 'uid' LIMIT 1), 'auth.uid() missing')
  -- ---------------------------------------------------------------- parity markers (compare with the local test database)
  UNION ALL
  SELECT 100, 'M1', 'parity', 'INFO', format('server_version=%s; public tables=%s; policies=%s; public functions=%s', current_setting('server_version'), (SELECT count(*) FROM rls_tables),
         (SELECT count(*) FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'),
         (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'))
  UNION ALL
  SELECT 101, 'M2', 'parity', CASE WHEN EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'ai') OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_service') THEN 'WARN' ELSE 'INFO' END,
         format('AI migration present? schema ai=%s role ai_service=%s (expected false/false: migrations 0001/0002 of the AI service were never applied)', EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'ai'), EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_service'))
)
SELECT id, area, verdict, detail FROM checks ORDER BY ord;

ROLLBACK;
