DO $$
DECLARE
 owner_id uuid:='00000000-0000-4000-8000-000000000001';
 director_id uuid:='00000000-0000-4000-8000-000000000002';
 other_id uuid:='00000000-0000-4000-8000-000000000003';
 inactive_id uuid:='00000000-0000-4000-8000-000000000004';
 d uuid:='00000000-0000-4000-8000-000000000011';
 d2 uuid:='00000000-0000-4000-8000-000000000012';
 -- Synthetic DER-shaped bytes only. Production cryptographic point validation is in Node.
 k bytea:=decode('3059301306072a8648ce3d020106082a8648ce3d03010703420004'||repeat('01',64),'hex');
 k2 bytea:=decode('3059301306072a8648ce3d020106082a8648ce3d03010703420004'||repeat('02',64),'hex');
BEGIN
 INSERT INTO chs_device_review.devices(device_id,account_id,platform,public_key_der,proof_verified_at) VALUES(d,owner_id,'android',k,now());
 IF (SELECT state FROM chs_device_review.devices WHERE device_id=d)<>'pending_approval' THEN RAISE EXCEPTION 'enrollment'; END IF;
 BEGIN
 INSERT INTO chs_device_review.devices(device_id,account_id,platform,public_key_der,proof_verified_at) VALUES(d2,owner_id,'windows',k,now());
 RAISE EXCEPTION 'duplicate accepted'; EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN
 INSERT INTO chs_device_review.devices(device_id,account_id,platform,public_key_der,proof_verified_at) VALUES(d2,inactive_id,'windows',k2,now());
 RAISE EXCEPTION 'inactive accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
 UPDATE chs_device_review.devices SET state='approved',decision_actor=other_id,decision_at=now() WHERE device_id=d;
 RAISE EXCEPTION 'teacher approval accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
 UPDATE chs_device_review.devices SET state='approved',decision_actor=owner_id,decision_at=now() WHERE device_id=d;
 RAISE EXCEPTION 'self approval accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 UPDATE chs_device_review.devices SET state='approved',decision_actor=director_id,decision_at=now() WHERE device_id=d;
 IF (SELECT count(*) FROM chs_device_review.decisions WHERE device_id=d)<>1 THEN RAISE EXCEPTION 'missing approval audit'; END IF;
 BEGIN
 UPDATE chs_device_review.devices SET account_id=other_id,state='revoked',decision_actor=director_id,decision_at=now() WHERE device_id=d;
 RAISE EXCEPTION 'identity changed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 UPDATE chs_device_review.devices SET state='revoked',decision_actor=director_id,decision_at=now() WHERE device_id=d;
 BEGIN
 UPDATE chs_device_review.devices SET state='approved',decision_actor=director_id,decision_at=now() WHERE device_id=d;
 RAISE EXCEPTION 'revoked device reapproved'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
 DELETE FROM chs_device_review.decisions WHERE device_id=d;
 RAISE EXCEPTION 'audit deleted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF (SELECT count(*) FROM chs_device_review.decisions WHERE device_id=d)<>2 THEN RAISE EXCEPTION 'audit count'; END IF;
 IF has_schema_privilege('chs_review_untrusted','chs_device_review','USAGE') OR has_table_privilege('chs_review_untrusted','chs_device_review.devices','SELECT,INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'unexpected runtime access'; END IF;
 RAISE NOTICE 'DEVICE_STORAGE_SYNTHETIC_CONSTRAINT_CHECKS_PASS';
END $$;
