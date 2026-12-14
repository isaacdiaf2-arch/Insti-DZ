-- Insti DZ: behavioural RLS probe (READ ONLY). Run on a Neon BRANCH of production, connected as an admin role that may SET ROLE sdz_app_user.
-- Run EACH numbered block as its own statement batch: an error aborts only that block. Nothing is written (READ ONLY + ROLLBACK).
-- Interpretation: a result (even 0 rows) = the policy ran. "stack depth limit exceeded" = infinite recursion in the policies/helpers.

-- 1) tenant table read through a helper-based policy
BEGIN READ ONLY; SET LOCAL ROLE sdz_app_user;
SELECT set_config('app.current_user_id', '00000000-0000-4000-8000-000000000001', true);
SELECT count(*) AS enrollments_visible FROM public.enrollments;
ROLLBACK;

-- 2) the role/identity tables the helpers read
BEGIN READ ONLY; SET LOCAL ROLE sdz_app_user;
SELECT set_config('app.current_user_id', '00000000-0000-4000-8000-000000000001', true);
SELECT count(*) AS profiles_visible FROM public.profiles;
ROLLBACK;

-- 3) a helper called directly
BEGIN READ ONLY; SET LOCAL ROLE sdz_app_user;
SELECT set_config('app.current_user_id', '00000000-0000-4000-8000-000000000001', true);
SELECT public.is_platform_admin() AS is_platform_admin, public.current_institution() AS current_institution;
ROLLBACK;

-- 4) the other AI-gateway tables (one each so a failure names the table)
BEGIN READ ONLY; SET LOCAL ROLE sdz_app_user; SELECT set_config('app.current_user_id', '00000000-0000-4000-8000-000000000001', true); SELECT count(*) FROM public.modules; ROLLBACK;
BEGIN READ ONLY; SET LOCAL ROLE sdz_app_user; SELECT set_config('app.current_user_id', '00000000-0000-4000-8000-000000000001', true); SELECT count(*) FROM public.groups; ROLLBACK;
BEGIN READ ONLY; SET LOCAL ROLE sdz_app_user; SELECT set_config('app.current_user_id', '00000000-0000-4000-8000-000000000001', true); SELECT count(*) FROM public.attendance_records; ROLLBACK;
BEGIN READ ONLY; SET LOCAL ROLE sdz_app_user; SELECT set_config('app.current_user_id', '00000000-0000-4000-8000-000000000001', true); SELECT count(*) FROM public.results; ROLLBACK;
