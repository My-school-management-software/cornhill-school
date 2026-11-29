-- REVIEW CANDIDATE ONLY: never applied by the existing migration runner.
-- This schema is for isolated PostgreSQL rehearsal. No runtime grants.
BEGIN;
CREATE SCHEMA chs_device_review;
REVOKE ALL ON SCHEMA chs_device_review FROM PUBLIC;
CREATE TABLE chs_device_review.devices (
 device_id uuid PRIMARY KEY,
 account_id uuid NOT NULL REFERENCES cornhill_auth.staff_accounts(id) ON DELETE RESTRICT,
 platform text NOT NULL CHECK (platform IN ('windows','android')),
 public_key_der bytea NOT NULL CHECK (octet_length(public_key_der)=91 AND substring(public_key_der FROM 1 FOR 27)=decode('3059301306072a8648ce3d020106082a8648ce3d03010703420004','hex')),
 fingerprint bytea GENERATED ALWAYS AS (sha256(public_key_der)) STORED UNIQUE,
 state text NOT NULL DEFAULT 'pending_approval' CHECK (state IN ('pending_approval','approved','revoked')),
 proof_verified_at timestamptz NOT NULL,
 decision_actor uuid REFERENCES cornhill_auth.staff_accounts(id) ON DELETE RESTRICT,
 decision_at timestamptz,
 CHECK ((state='pending_approval' AND decision_actor IS NULL AND decision_at IS NULL)
 OR (state IN ('approved','revoked') AND decision_actor IS NOT NULL AND decision_at IS NOT NULL AND decision_actor<>account_id AND decision_at>=proof_verified_at))
);
CREATE INDEX device_account_idx ON chs_device_review.devices(account_id);
CREATE TABLE chs_device_review.decisions (
 event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 device_id uuid NOT NULL REFERENCES chs_device_review.devices(device_id) ON DELETE RESTRICT,
 actor_id uuid NOT NULL REFERENCES cornhill_auth.staff_accounts(id) ON DELETE RESTRICT,
 old_state text NOT NULL,
 new_state text NOT NULL,
 occurred_at timestamptz NOT NULL
);
CREATE FUNCTION chs_device_review.guard_transition() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.state<>'pending_approval' OR NOT EXISTS (
    SELECT 1 FROM cornhill_auth.staff_accounts a WHERE a.id=NEW.account_id AND a.account_status='active'
  ) THEN RAISE EXCEPTION 'Device enrollment denied' USING ERRCODE='42501'; END IF;
  RETURN NEW;
 END IF;
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Device deletion denied' USING ERRCODE='42501'; END IF;
 IF ROW(NEW.device_id,NEW.account_id,NEW.platform,NEW.public_key_der,NEW.proof_verified_at)
    IS DISTINCT FROM ROW(OLD.device_id,OLD.account_id,OLD.platform,OLD.public_key_der,OLD.proof_verified_at)
 OR NOT ((OLD.state='pending_approval' AND NEW.state IN ('approved','revoked')) OR (OLD.state='approved' AND NEW.state='revoked'))
 OR NEW.decision_actor IS NULL OR NEW.decision_actor=NEW.account_id
 OR NEW.decision_at IS NULL OR NEW.decision_at<COALESCE(OLD.decision_at,OLD.proof_verified_at)
 THEN RAISE EXCEPTION 'Device transition denied' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS (
  SELECT 1 FROM cornhill_auth.staff_accounts a
  JOIN cornhill_auth.staff_role_assignments ra ON ra.staff_account_id=a.id
  JOIN cornhill_auth.staff_role_permissions rp ON rp.role_code=ra.role_code
  WHERE a.id=NEW.decision_actor AND a.account_status='active'
  AND ra.role_code='director' AND rp.permission_code='staff.accounts_manage'
 ) THEN RAISE EXCEPTION 'Director authorization denied' USING ERRCODE='42501'; END IF;
 IF NEW.state='approved' AND NOT EXISTS (
  SELECT 1 FROM cornhill_auth.staff_accounts a WHERE a.id=NEW.account_id AND a.account_status='active'
 ) THEN RAISE EXCEPTION 'Inactive device owner' USING ERRCODE='42501'; END IF;
 INSERT INTO chs_device_review.decisions(device_id,actor_id,old_state,new_state,occurred_at)
 VALUES(OLD.device_id,NEW.decision_actor,OLD.state,NEW.state,NEW.decision_at);
 RETURN NEW;
END $$;
CREATE TRIGGER device_state_guard BEFORE INSERT OR UPDATE OR DELETE ON chs_device_review.devices
FOR EACH ROW EXECUTE FUNCTION chs_device_review.guard_transition();
CREATE FUNCTION chs_device_review.deny_audit_change() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'Device audit mutation denied' USING ERRCODE='42501'; END $$;
CREATE TRIGGER decisions_immutable BEFORE UPDATE OR DELETE ON chs_device_review.decisions
FOR EACH ROW EXECUTE FUNCTION chs_device_review.deny_audit_change();
REVOKE ALL ON ALL TABLES IN SCHEMA chs_device_review FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA chs_device_review FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA chs_device_review FROM PUBLIC;
COMMIT;
