-- Insti AI: dedicated schema `ai` + least-privilege role `ai_service`.
-- STATUS: FOR REVIEW. Not applied anywhere. Lives OUTSIDE /migrations (the sole Neon track 0001-0011).
-- Design rules:
--   * No foreign keys to public.* and no access of ai_service to public.* (a guard at the end enforces it).
--   * RLS enabled AND forced on every table; rows are visible only for the (user, institution) that the
--     service sets for the current transaction after verifying the platform token:
--         SELECT set_config('ai.user_id', '<uuid>', true), set_config('ai.institution_id', '<uuid>', true);
--   * audit_log is append-only (no UPDATE/DELETE grant + trigger that blocks them for everyone).
--   * No password in this file. After review, set it from the secret vault:
--         ALTER ROLE ai_service WITH PASSWORD '<from vault>';
BEGIN;

CREATE SCHEMA IF NOT EXISTS ai;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_service') THEN
    CREATE ROLE ai_service WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  ELSE
    ALTER ROLE ai_service WITH NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION ai.ctx_user() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('ai.user_id', true), '')::uuid $$;
CREATE OR REPLACE FUNCTION ai.ctx_institution() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('ai.institution_id', true), '')::uuid $$;

CREATE TABLE IF NOT EXISTS ai.conversations (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id uuid NOT NULL,
  user_id        uuid NOT NULL,
  agent          text NOT NULL CHECK (agent IN ('admin', 'teacher', 'learning')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS conversations_owner_idx ON ai.conversations (institution_id, user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS ai.messages (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES ai.conversations (id) ON DELETE CASCADE,
  institution_id  uuid NOT NULL,
  user_id         uuid NOT NULL,
  role            text NOT NULL CHECK (role IN ('user', 'assistant')),
  content         text NOT NULL CHECK (length(content) <= 20000),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_conv_idx ON ai.messages (conversation_id, created_at);

CREATE TABLE IF NOT EXISTS ai.pending_actions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id uuid NOT NULL,
  owner_user_id  uuid NOT NULL,
  action         text NOT NULL,
  summary        text NOT NULL,
  payload        jsonb NOT NULL DEFAULT '{}'::jsonb,
  status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'consumed', 'cancelled')),
  expires_at     timestamptz NOT NULL,
  consumed_at    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'consumed') = (consumed_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS pending_owner_idx ON ai.pending_actions (institution_id, owner_user_id, status);

CREATE TABLE IF NOT EXISTS ai.audit_log (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at             timestamptz NOT NULL DEFAULT now(),
  institution_id uuid NOT NULL,
  user_id        uuid NOT NULL,
  role           text NOT NULL,
  event          text NOT NULL,
  tool           text,
  status         text NOT NULL CHECK (status IN ('ok', 'denied', 'error')),
  detail         jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- Append-only: blocks UPDATE / DELETE / TRUNCATE for every role, owner included.
CREATE OR REPLACE FUNCTION ai.audit_log_immutable() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN RAISE EXCEPTION 'ai.audit_log is append-only'; END $$;
DROP TRIGGER IF EXISTS audit_log_no_change ON ai.audit_log;
CREATE TRIGGER audit_log_no_change BEFORE UPDATE OR DELETE ON ai.audit_log
  FOR EACH ROW EXECUTE FUNCTION ai.audit_log_immutable();
DROP TRIGGER IF EXISTS audit_log_no_truncate ON ai.audit_log;
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON ai.audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION ai.audit_log_immutable();

-- Row level security (forced: applies to table owners too)
ALTER TABLE ai.conversations   ENABLE ROW LEVEL SECURITY; ALTER TABLE ai.conversations   FORCE ROW LEVEL SECURITY;
ALTER TABLE ai.messages        ENABLE ROW LEVEL SECURITY; ALTER TABLE ai.messages        FORCE ROW LEVEL SECURITY;
ALTER TABLE ai.pending_actions ENABLE ROW LEVEL SECURITY; ALTER TABLE ai.pending_actions FORCE ROW LEVEL SECURITY;
ALTER TABLE ai.audit_log       ENABLE ROW LEVEL SECURITY; ALTER TABLE ai.audit_log       FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS conversations_own ON ai.conversations;
CREATE POLICY conversations_own ON ai.conversations FOR ALL TO ai_service
  USING (user_id = ai.ctx_user() AND institution_id = ai.ctx_institution())
  WITH CHECK (user_id = ai.ctx_user() AND institution_id = ai.ctx_institution());

DROP POLICY IF EXISTS messages_own ON ai.messages;
CREATE POLICY messages_own ON ai.messages FOR ALL TO ai_service
  USING (user_id = ai.ctx_user() AND institution_id = ai.ctx_institution())
  WITH CHECK (user_id = ai.ctx_user() AND institution_id = ai.ctx_institution());

DROP POLICY IF EXISTS pending_own ON ai.pending_actions;
CREATE POLICY pending_own ON ai.pending_actions FOR ALL TO ai_service
  USING (owner_user_id = ai.ctx_user() AND institution_id = ai.ctx_institution())
  WITH CHECK (owner_user_id = ai.ctx_user() AND institution_id = ai.ctx_institution());

DROP POLICY IF EXISTS audit_insert_own ON ai.audit_log;
CREATE POLICY audit_insert_own ON ai.audit_log FOR INSERT TO ai_service
  WITH CHECK (user_id = ai.ctx_user() AND institution_id = ai.ctx_institution());

-- Explicit, minimal privileges
REVOKE ALL ON SCHEMA ai FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA ai FROM PUBLIC;
GRANT USAGE ON SCHEMA ai TO ai_service;
GRANT EXECUTE ON FUNCTION ai.ctx_user(), ai.ctx_institution() TO ai_service;
GRANT SELECT, INSERT ON ai.conversations, ai.messages TO ai_service;
GRANT UPDATE (updated_at) ON ai.conversations TO ai_service;
GRANT SELECT, INSERT ON ai.pending_actions TO ai_service;
GRANT UPDATE (status, consumed_at) ON ai.pending_actions TO ai_service;
GRANT INSERT ON ai.audit_log TO ai_service;       -- no SELECT / UPDATE / DELETE
-- (identity sequence of audit_log is used through the table owner of the IDENTITY column; no extra grant needed)

-- Guard: fail (and roll back everything) if ai_service can reach anything in public, directly or via PUBLIC/roles.
DO $$
DECLARE bad text;
BEGIN
  SELECT string_agg(c.relname, ', ') INTO bad
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v', 'm', 'p', 'f')
    AND has_table_privilege('ai_service', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'ai_service must not access public tables, but can reach: %', bad;
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_constraint k JOIN pg_namespace n ON n.oid = k.connamespace
    WHERE n.nspname = 'ai' AND k.contype = 'f'
      AND (SELECT nspname FROM pg_namespace WHERE oid = (SELECT relnamespace FROM pg_class WHERE oid = k.confrelid)) <> 'ai'
  ) THEN
    RAISE EXCEPTION 'ai schema must not have foreign keys to other schemas';
  END IF;
END $$;

COMMIT;
