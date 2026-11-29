-- Isolated role and synthetic mailbox only.
CREATE ROLE chs_relay_test_caller NOLOGIN;
GRANT USAGE ON SCHEMA chs_sync_rpc TO chs_relay_test_caller;
GRANT EXECUTE ON FUNCTION chs_sync_rpc.push_message(uuid,text,jsonb),chs_sync_rpc.pull_messages(uuid,text,text) TO chs_relay_test_caller;
INSERT INTO chs_sync_relay.keys(mailbox,side,digest) VALUES
 ('00000000-0000-4000-8000-000000000001','main',sha256(convert_to(repeat('A',43),'UTF8'))),
 ('00000000-0000-4000-8000-000000000001','device',sha256(convert_to(repeat('B',43),'UTF8'))),
 ('00000000-0000-4000-8000-000000000002','device',sha256(convert_to(repeat('C',43),'UTF8')));
SET ROLE chs_relay_test_caller;
DO $$
DECLARE box uuid:='00000000-0000-4000-8000-000000000001'; mid uuid:='00000000-0000-4000-8000-000000000011';
 now_ms bigint:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
 e jsonb; r jsonb; cur text;
BEGIN
 e:=jsonb_build_object('header',jsonb_build_object('product','CHS-SOFTWARE-001','version',1,'mailbox',box,'messageId',mid,'direction','to-main','createdAt',now_ms,'expiresAt',now_ms+60000),'nonce',repeat('A',16),'tag',repeat('A',22),'ciphertext','YQ');
 r:=chs_sync_rpc.push_message(box,repeat('B',43),e);
 IF r IS DISTINCT FROM jsonb_build_object('messageId',mid::text,'stored',true) THEN RAISE EXCEPTION 'wrong receipt'; END IF;
 PERFORM chs_sync_rpc.push_message(box,repeat('B',43),e);
 r:=chs_sync_rpc.pull_messages(box,repeat('A',43),'0');
 IF jsonb_array_length(r->'messages')<>1 OR r->'messages'->0->'envelope'<>e THEN RAISE EXCEPTION 'wrong pull'; END IF;
 cur:=r->>'nextCursor';
 IF jsonb_array_length(chs_sync_rpc.pull_messages(box,repeat('A',43),cur)->'messages')<>0 THEN RAISE EXCEPTION 'cursor failed'; END IF;
 IF jsonb_array_length(chs_sync_rpc.pull_messages(box,repeat('B',43),'0')->'messages')<>0 THEN RAISE EXCEPTION 'direction leak'; END IF;
 BEGIN PERFORM chs_sync_rpc.pull_messages(box,repeat('C',43),'0'); RAISE EXCEPTION 'other mailbox token accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM chs_sync_rpc.push_message(box,repeat('A',43),e); RAISE EXCEPTION 'wrong direction accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM chs_sync_rpc.push_message(box,repeat('B',43),jsonb_set(e,'{ciphertext}','"Yg"')); RAISE EXCEPTION 'modified duplicate accepted'; EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN PERFORM chs_sync_rpc.push_message(box,repeat('B',43),e-'tag'); RAISE EXCEPTION 'malformed message accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM count(*) FROM chs_sync_relay.messages; RAISE EXCEPTION 'table exposed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RAISE NOTICE 'SYNTHETIC_RELAY_RPC_ACCEPTANCE_PASS';
END $$;
RESET ROLE;
BEGIN;
SELECT pg_advisory_xact_lock(hashtextextended('00000000-0000-4000-8000-000000000001',0));
UPDATE chs_sync_relay.keys SET revoked=true WHERE side='device' AND mailbox='00000000-0000-4000-8000-000000000001';
COMMIT;
SET ROLE chs_relay_test_caller;
DO $$ BEGIN
 BEGIN PERFORM chs_sync_rpc.pull_messages('00000000-0000-4000-8000-000000000001',repeat('B',43),'0'); RAISE EXCEPTION 'revoked token accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RAISE NOTICE 'SYNTHETIC_RELAY_REVOCATION_PASS';
END $$;
RESET ROLE;
