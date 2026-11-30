-- Dedicated disposable CI database only, never installed on the school database.
CREATE SCHEMA chs_academic_review;
REVOKE ALL ON SCHEMA chs_academic_review FROM PUBLIC;
CREATE TABLE chs_academic_review.journal(
 operation_id uuid PRIMARY KEY,journal_id uuid UNIQUE NOT NULL,
 staff_id uuid NOT NULL,class_id uuid NOT NULL,assessment_id uuid NOT NULL,
 digest text NOT NULL CHECK(digest~'^[a-f0-9]{64}$'),
 committed_ms bigint NOT NULL CHECK(committed_ms>0)
);
CREATE FUNCTION chs_academic_review.deny_mutation() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$BEGIN RAISE EXCEPTION 'Journal immutable' USING ERRCODE='42501'; END$$;
CREATE TRIGGER journal_immutable BEFORE UPDATE OR DELETE ON chs_academic_review.journal FOR EACH ROW EXECUTE FUNCTION chs_academic_review.deny_mutation();
REVOKE ALL ON ALL TABLES IN SCHEMA chs_academic_review FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA chs_academic_review FROM PUBLIC;
