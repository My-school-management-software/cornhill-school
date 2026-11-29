-- Isolated rehearsal only. No production migration or school data.
BEGIN;
CREATE SCHEMA chs_relay_review;
REVOKE ALL ON SCHEMA chs_relay_review FROM PUBLIC;
CREATE TABLE chs_relay_review.access_keys (
 mailbox uuid NOT NULL,
 side text NOT NULL CHECK(side IN ('main','device')),
 token_digest bytea NOT NULL UNIQUE CHECK(octet_length(token_digest)=32),
 revoked boolean NOT NULL DEFAULT false,
 PRIMARY KEY(mailbox,side)
);
CREATE TABLE chs_relay_review.messages (
 mailbox uuid NOT NULL,
 message_id uuid NOT NULL,
 direction text NOT NULL CHECK(direction IN ('to-main','to-device')),
 cursor bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 expires_ms bigint NOT NULL,
 envelope jsonb NOT NULL CHECK(jsonb_typeof(envelope)='object'),
 PRIMARY KEY(mailbox,message_id)
);
CREATE INDEX mailbox_pull_idx ON chs_relay_review.messages(mailbox,direction,cursor);
REVOKE ALL ON ALL TABLES IN SCHEMA chs_relay_review FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA chs_relay_review FROM PUBLIC;
COMMIT;
