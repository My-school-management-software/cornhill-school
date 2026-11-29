-- SYNTHETIC CI ONLY. This is not in the production migration path.
-- Run only in a new, isolated database. A dedicated NOLOGIN owner owns relay objects.
BEGIN;
CREATE ROLE chs_relay_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE SCHEMA chs_sync_relay AUTHORIZATION chs_relay_owner;
REVOKE ALL ON SCHEMA chs_sync_relay FROM PUBLIC;
CREATE SCHEMA chs_sync_rpc AUTHORIZATION chs_relay_owner;
REVOKE ALL ON SCHEMA chs_sync_rpc FROM PUBLIC;
SET LOCAL ROLE chs_relay_owner;
CREATE TABLE chs_sync_relay.keys (
 mailbox uuid NOT NULL, side text NOT NULL CHECK(side IN ('main','device')),
 digest bytea NOT NULL UNIQUE CHECK(octet_length(digest)=32),
 revoked boolean NOT NULL DEFAULT false, PRIMARY KEY(mailbox,side)
);
CREATE TABLE chs_sync_relay.messages (
 mailbox uuid NOT NULL, message_id uuid NOT NULL,
 direction text NOT NULL CHECK(direction IN ('to-main','to-device')),
 seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 expires_ms bigint NOT NULL, envelope jsonb NOT NULL,
 PRIMARY KEY(mailbox,message_id)
);
CREATE INDEX ON chs_sync_relay.messages(mailbox,direction,seq);
CREATE FUNCTION chs_sync_relay.authorize(box uuid, secret text) RETURNS text
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE result text;
BEGIN
 IF box IS NULL OR secret IS NULL OR secret !~ '^[A-Za-z0-9_-]{43}$' THEN
  RAISE EXCEPTION 'Relay access denied' USING ERRCODE='42501';
 END IF;
 SELECT side INTO result FROM chs_sync_relay.keys
 WHERE mailbox=box AND digest=sha256(convert_to(secret,'UTF8')) AND NOT revoked;
 IF result IS NULL THEN RAISE EXCEPTION 'Relay access denied' USING ERRCODE='42501'; END IF;
 RETURN result;
END $$;
CREATE FUNCTION chs_sync_rpc.push_message(box uuid, secret text, envelope jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE side text; h jsonb; mid uuid; direction text; now_ms bigint; expires bigint; created bigint; prior jsonb;
BEGIN
 side:=chs_sync_relay.authorize(box,secret);
 PERFORM pg_advisory_xact_lock(hashtextextended(box::text,0));
 -- Recheck after taking lock; all provisioning/revocation must use same lock.
 side:=chs_sync_relay.authorize(box,secret);
 IF envelope IS NULL OR octet_length(envelope::text)>90000 OR jsonb_typeof(envelope)<>'object' THEN
  RAISE EXCEPTION 'Invalid relay message' USING ERRCODE='22023';
 END IF;
 h:=envelope->'header';
 IF (SELECT count(*) FROM jsonb_object_keys(envelope))<>4 OR NOT envelope ?& ARRAY['header','nonce','ciphertext','tag']
 OR jsonb_typeof(h) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(h))<>7
 OR NOT h ?& ARRAY['product','version','mailbox','messageId','direction','createdAt','expiresAt']
 OR h->>'product' IS DISTINCT FROM 'CHS-SOFTWARE-001' OR h->'version' IS DISTINCT FROM '1'::jsonb
 OR h->>'mailbox' IS DISTINCT FROM box::text
 OR coalesce(h->>'messageId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
 OR jsonb_typeof(h->'createdAt') IS DISTINCT FROM 'number' OR jsonb_typeof(h->'expiresAt') IS DISTINCT FROM 'number'
 OR coalesce(h->>'createdAt','') !~ '^[0-9]{1,16}$' OR coalesce(h->>'expiresAt','') !~ '^[0-9]{1,16}$'
 OR jsonb_typeof(envelope->'nonce') IS DISTINCT FROM 'string' OR coalesce(envelope->>'nonce','') !~ '^[A-Za-z0-9_-]{16}$'
 OR jsonb_typeof(envelope->'tag') IS DISTINCT FROM 'string' OR coalesce(envelope->>'tag','') !~ '^[A-Za-z0-9_-]{22}$'
 OR jsonb_typeof(envelope->'ciphertext') IS DISTINCT FROM 'string' OR coalesce(envelope->>'ciphertext','') !~ '^[A-Za-z0-9_-]+
 THEN RAISE EXCEPTION 'Invalid relay message' USING ERRCODE='22023'; END IF;
 direction:=CASE WHEN side='main' THEN 'to-device' ELSE 'to-main' END;
 IF h->>'direction' IS DISTINCT FROM direction THEN RAISE EXCEPTION 'Invalid relay direction' USING ERRCODE='22023'; END IF;
 mid:=(h->>'messageId')::uuid; created:=(h->>'createdAt')::bigint; expires:=(h->>'expiresAt')::bigint;
 now_ms:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
 IF created>now_ms+60000 OR expires<=now_ms OR expires<=created OR expires-created>604800000 THEN RAISE EXCEPTION 'Expired or invalid relay message' USING ERRCODE='22023'; END IF;
 SELECT m.envelope INTO prior FROM chs_sync_relay.messages m WHERE m.mailbox=box AND m.message_id=mid;
 IF FOUND THEN
  IF prior<>envelope THEN RAISE EXCEPTION 'Message identity conflict' USING ERRCODE='23505'; END IF;
 ELSE
  IF (SELECT count(*) FROM chs_sync_relay.messages m WHERE m.mailbox=box)>=128 THEN RAISE EXCEPTION 'Relay quota reached' USING ERRCODE='54000'; END IF;
  INSERT INTO chs_sync_relay.messages(mailbox,message_id,direction,expires_ms,envelope)
  VALUES(box,mid,direction,expires,envelope);
 END IF;
 RETURN jsonb_build_object('messageId',mid::text,'stored',true);
END $$;
CREATE FUNCTION chs_sync_rpc.pull_messages(box uuid, secret text, after_cursor text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE side text; wanted_direction text; after_seq bigint; now_ms bigint; result jsonb; last_seq bigint;
BEGIN
 side:=chs_sync_relay.authorize(box,secret);
 IF after_cursor IS NULL OR after_cursor !~ '^(0|[1-9][0-9]{0,18})$' OR after_cursor::numeric>9223372036854775807 THEN RAISE EXCEPTION 'Invalid cursor' USING ERRCODE='22023'; END IF;
 after_seq:=after_cursor::bigint;
 wanted_direction:=CASE WHEN side='main' THEN 'to-main' ELSE 'to-device' END;
 now_ms:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
 SELECT coalesce(jsonb_agg(jsonb_build_object('cursor',m.seq::text,'envelope',m.envelope) ORDER BY m.seq),'[]'::jsonb),coalesce(max(m.seq),after_seq)
 INTO result,last_seq FROM (SELECT seq,envelope FROM chs_sync_relay.messages WHERE mailbox=box AND messages.direction=wanted_direction AND seq>after_seq AND expires_ms>now_ms ORDER BY seq LIMIT 8) m;
 RETURN jsonb_build_object('messages',result,'nextCursor',last_seq::text);
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA chs_sync_relay FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA chs_sync_relay FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA chs_sync_relay FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA chs_sync_rpc FROM PUBLIC;
RESET ROLE;
-- No grants to Supabase anon/authenticated/service_role here. Production requires review.
COMMIT;
 OR length(coalesce(envelope->>'ciphertext','')) NOT BETWEEN 2 AND 87382
 THEN RAISE EXCEPTION 'Invalid relay message' USING ERRCODE='22023'; END IF;
 direction:=CASE WHEN side='main' THEN 'to-device' ELSE 'to-main' END;
 IF h->>'direction' IS DISTINCT FROM direction THEN RAISE EXCEPTION 'Invalid relay direction' USING ERRCODE='22023'; END IF;
 mid:=(h->>'messageId')::uuid; created:=(h->>'createdAt')::bigint; expires:=(h->>'expiresAt')::bigint;
 now_ms:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
 IF created>now_ms+60000 OR expires<=now_ms OR expires<=created OR expires-created>604800000 THEN RAISE EXCEPTION 'Expired or invalid relay message' USING ERRCODE='22023'; END IF;
 SELECT m.envelope INTO prior FROM chs_sync_relay.messages m WHERE m.mailbox=box AND m.message_id=mid;
 IF FOUND THEN
  IF prior<>envelope THEN RAISE EXCEPTION 'Message identity conflict' USING ERRCODE='23505'; END IF;
 ELSE
  IF (SELECT count(*) FROM chs_sync_relay.messages m WHERE m.mailbox=box)>=128 THEN RAISE EXCEPTION 'Relay quota reached' USING ERRCODE='54000'; END IF;
  INSERT INTO chs_sync_relay.messages(mailbox,message_id,direction,expires_ms,envelope)
  VALUES(box,mid,direction,expires,envelope);
 END IF;
 RETURN jsonb_build_object('messageId',mid::text,'stored',true);
END $$;
CREATE FUNCTION chs_sync_rpc.pull_messages(box uuid, secret text, after_cursor text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE side text; wanted_direction text; after_seq bigint; now_ms bigint; result jsonb; last_seq bigint;
BEGIN
 side:=chs_sync_relay.authorize(box,secret);
 IF after_cursor IS NULL OR after_cursor !~ '^(0|[1-9][0-9]{0,18})$' OR after_cursor::numeric>9223372036854775807 THEN RAISE EXCEPTION 'Invalid cursor' USING ERRCODE='22023'; END IF;
 after_seq:=after_cursor::bigint;
 wanted_direction:=CASE WHEN side='main' THEN 'to-main' ELSE 'to-device' END;
 now_ms:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
 SELECT coalesce(jsonb_agg(jsonb_build_object('cursor',m.seq::text,'envelope',m.envelope) ORDER BY m.seq),'[]'::jsonb),coalesce(max(m.seq),after_seq)
 INTO result,last_seq FROM (SELECT seq,envelope FROM chs_sync_relay.messages WHERE mailbox=box AND messages.direction=wanted_direction AND seq>after_seq AND expires_ms>now_ms ORDER BY seq LIMIT 8) m;
 RETURN jsonb_build_object('messages',result,'nextCursor',last_seq::text);
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA chs_sync_relay FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA chs_sync_relay FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA chs_sync_relay FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA chs_sync_rpc FROM PUBLIC;
RESET ROLE;
-- No grants to Supabase anon/authenticated/service_role here. Production requires review.
COMMIT;
