-- Insti AI Memory Engine storage. STATUS: FOR REVIEW. Not applied anywhere. Requires 0001_ai_schema.sql.
-- One table, three levels. Isolation is enforced by FORCED row level security keyed on the context the service sets
-- after verifying the platform token:  SET ai.user_id / ai.institution_id / ai.role  (transaction-local).
--   general        : institution_id NULL, readable by everyone, NOT writable by ai_service (seeded by the owner role)
--   institutional  : readable by roles listed in visible_to, writable by institution_admin only
--   conversational : readable and writable by its owner only
-- No foreign keys to public.*; ai_service still has no access to public (guard in 0001 / re-checked below).
BEGIN;

CREATE OR REPLACE FUNCTION ai.ctx_role() RETURNS text LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('ai.role', true), '') $$;

CREATE TABLE IF NOT EXISTS ai.memory (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  level          text NOT NULL CHECK (level IN ('general', 'institutional', 'conversational')),
  institution_id uuid,
  owner_user_id  uuid,
  key            text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_.-]{1,63}$'),
  value          text NOT NULL CHECK (length(btrim(value)) > 0 AND length(value) <= 2000),
  visible_to     text[] NOT NULL DEFAULT ARRAY['institution_admin','teacher'],
  version        integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  CHECK (expires_at > created_at),
  CHECK (visible_to <@ ARRAY['institution_admin','teacher','student']),
  CHECK ((level = 'general')        = (institution_id IS NULL)),
  CHECK ((level = 'conversational') = (owner_user_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS memory_inst_key_uq ON ai.memory (institution_id, key) WHERE level = 'institutional';
CREATE UNIQUE INDEX IF NOT EXISTS memory_conv_key_uq ON ai.memory (institution_id, owner_user_id, key) WHERE level = 'conversational';
CREATE INDEX IF NOT EXISTS memory_expiry_idx ON ai.memory (expires_at);

ALTER TABLE ai.memory ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai.memory FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS memory_read ON ai.memory;
CREATE POLICY memory_read ON ai.memory FOR SELECT TO ai_service USING (
  expires_at > now() AND (
    level = 'general'
    OR (institution_id = ai.ctx_institution() AND (
         (level = 'institutional'   AND ai.ctx_role() = ANY (visible_to))
      OR (level = 'conversational'  AND owner_user_id = ai.ctx_user())))
  )
);

DROP POLICY IF EXISTS memory_insert ON ai.memory;
CREATE POLICY memory_insert ON ai.memory FOR INSERT TO ai_service WITH CHECK (
  institution_id = ai.ctx_institution() AND (
       (level = 'institutional'  AND ai.ctx_role() = 'institution_admin')
    OR (level = 'conversational' AND owner_user_id = ai.ctx_user()))
);

DROP POLICY IF EXISTS memory_update ON ai.memory;
CREATE POLICY memory_update ON ai.memory FOR UPDATE TO ai_service
  USING (institution_id = ai.ctx_institution() AND (
       (level = 'institutional'  AND ai.ctx_role() = 'institution_admin')
    OR (level = 'conversational' AND owner_user_id = ai.ctx_user())))
  WITH CHECK (institution_id = ai.ctx_institution() AND (
       (level = 'institutional'  AND ai.ctx_role() = 'institution_admin')
    OR (level = 'conversational' AND owner_user_id = ai.ctx_user())));

DROP POLICY IF EXISTS memory_delete ON ai.memory;
CREATE POLICY memory_delete ON ai.memory FOR DELETE TO ai_service USING (
  institution_id = ai.ctx_institution() AND (
       (level = 'institutional'  AND ai.ctx_role() = 'institution_admin')
    OR (level = 'conversational' AND owner_user_id = ai.ctx_user()))
);

REVOKE ALL ON ai.memory FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ai.ctx_role() TO ai_service;
GRANT SELECT, INSERT, DELETE ON ai.memory TO ai_service;
GRANT UPDATE (value, version, updated_at) ON ai.memory TO ai_service;  -- level/owner/institution/expiry are immutable for the service

DO $$
DECLARE bad text;
BEGIN
  SELECT string_agg(c.relname, ', ') INTO bad FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r','v','m','p','f') AND has_table_privilege('ai_service', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER');
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'ai_service must not access public tables, but can reach: %', bad; END IF;
END $$;

COMMIT;
