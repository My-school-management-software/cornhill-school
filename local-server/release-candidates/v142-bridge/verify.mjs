// Run after the isolated academic-journal verification. All rows are synthetic.
import assert from 'node:assert/strict';
import {randomUUID,createHash,randomBytes,generateKeyPairSync} from 'node:crypto';
import {readFileSync} from 'node:fs';
import pg from 'pg';
import {readLocalDatabaseConfig,readIsolatedTestDatabaseTarget} from '../../src/db/config.mjs';
import {createV142CompatibilityReader} from './reader.mjs';
import {sealMailboxMessage,openMailboxMessage} from '../../src/sync/outbound-mailbox-envelope.mjs';
import {reconcileMainMessage} from '../../src/sync/consolidated-sync-review.mjs';
import {operationDigest,verifyAuthoritativeReceipt} from '../../src/sync/authoritative-receipt.mjs';
const target=readIsolatedTestDatabaseTarget();if(!target||process.env.CI!=='true')throw Error('Isolated CI only');
const pool=new pg.Pool(readLocalDatabaseConfig());
const hash=x=>createHash('sha256').update(x).digest('hex');
// Synthetic canonicalizer matching the observed V34 field order for this fixture.
// This is NOT the actual installed parser and must never replace it.
const parse=b=>({assessmentId:b.assessmentId,classId:b.classId,proposals:b.proposals.map(p=>({operationId:p.operationId,learnerId:p.learnerId,subjectId:p.subjectId,score:p.score,comment:p.comment,baselineFingerprint:p.baselineFingerprint})),batchId:b.batchId});
const digest=(b,s)=>hash(JSON.stringify(['CORNHILL-V34-COMMIT-V1',s,b.batchId,b.assessmentId,b.classId,b.proposals.map(p=>[p.operationId,p.learnerId,p.subjectId,p.score,p.comment,p.baselineFingerprint])]));
try{
 const i=(await pool.query("SELECT current_database() AS db,current_setting('port')::int AS port,current_setting('data_directory') AS dir,(SELECT system_identifier::text FROM pg_control_system()) AS system,to_regclass('cornhill_school.offline_mark_sync_batches') IS NULL AS clean")).rows[0];
 assert.deepEqual(i,{db:target.database,port:target.serverPort,dir:target.dataDirectory,system:target.systemIdentifier,clean:true});
 await pool.query(readFileSync(new URL('./fixture.sql',import.meta.url),'utf8'));
 const staffId=(await pool.query("SELECT id FROM cornhill_auth.staff_accounts WHERE username='ci-sync-teacher'")).rows[0].id;
 await pool.query("UPDATE cornhill_auth.staff_accounts SET account_status='active' WHERE id=$1",[staffId]);
 const a=(await pool.query("SELECT id,class_id FROM cornhill_school.assessments WHERE assessment_name='CI Sync'")).rows[0];
 const m=(await pool.query('SELECT learner_id,subject_id FROM cornhill_school.learner_marks WHERE assessment_id=$1',[a.id])).rows[0];
 const body=parse({batchId:randomUUID(),assessmentId:a.id,classId:a.class_id,proposals:[{operationId:randomUUID(),learnerId:m.learner_id,subjectId:m.subject_id,score:89,comment:null,baselineFingerprint:'a'.repeat(64)}]});
 const bytes=Buffer.from(JSON.stringify(body)),rawDigest=operationDigest(bytes),storedDigest=digest(body,staffId),mailbox=randomUUID(),upKey=randomBytes(32),downKey=randomBytes(32),signer=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 assert.notEqual(rawDigest,storedDigest);
 const envelope=sealMailboxMessage({mailbox,direction:'to-main',payload:bytes,key:upKey,messageId:body.batchId});
 const scopedPool={async query(sql,args){const c=await pool.connect();try{await c.query('BEGIN');await c.query('SET LOCAL ROLE cornhill_auth_runtime');const r=await c.query(sql,args);await c.query('ROLLBACK');return r}catch(e){await c.query('ROLLBACK').catch(()=>{});throw e}finally{c.release()}}};
 const read=createV142CompatibilityReader({pool:scopedPool,parseOfflineCommitRequest:parse,offlineCommitDigest:digest,syntheticOnly:true});
 const input={staffId,body,operationId:body.batchId,operationDigest:rawDigest};
 assert.deepEqual(await read(input),{confirmed:false});
 let active=true;
 const check=()=>reconcileMainMessage({envelope,mailbox,upKey,downKey,mainSigningKey:signer.privateKey,authorizeMailbox:async()=>active?{active:true,deviceApproved:true,scope:'academic-marks',staffId}:null,readConfirmedJournal:read});
 assert.equal((await check()).state,'AWAITING_AUTHORITATIVE_COMMIT');
 // Simulate a reviewed V35 transaction using the exact journal shape. This
 // deliberately does not execute the actual newer V35 repository.
 const c=await pool.connect();try{await c.query('BEGIN');
 await c.query('UPDATE cornhill_school.learner_marks SET score=89 WHERE assessment_id=$1 AND learner_id=$2 AND subject_id=$3',[a.id,m.learner_id,m.subject_id]);
 await c.query('INSERT INTO cornhill_school.offline_mark_sync_batches(batch_id,staff_id,assessment_id,class_id,payload_sha256,applied_count) VALUES($1,$2,$3,$4,$5,1)',[body.batchId,staffId,a.id,a.class_id,storedDigest]);
 await c.query('INSERT INTO cornhill_school.offline_mark_sync_operations VALUES($1,$2,$3,$4)',[body.proposals[0].operationId,body.batchId,m.learner_id,m.subject_id]);
 await c.query('COMMIT')}catch(e){await c.query('ROLLBACK').catch(()=>{});throw e}finally{c.release()}
 const result=await check();assert.equal(result.state,'JOURNAL_CONFIRMED');
 const opened=openMailboxMessage(result.response,{mailbox,direction:'to-device',key:downKey});
 try{const proof=JSON.parse(opened.payload.toString('utf8'));assert.equal(proof.receipt.journalId,body.batchId);assert.equal(proof.receipt.operationDigest,rawDigest);
 verifyAuthoritativeReceipt(proof,{trustedMainKey:signer.publicKey,mailbox,operationId:body.batchId,operationDigest:rawDigest,submittedAt:envelope.header.createdAt,now:Date.now()})}finally{opened.payload.fill(0)}
 const wrong=parse({...body,proposals:[{...body.proposals[0],operationId:randomUUID()}]});
 assert.deepEqual(await read({...input,body:wrong,operationDigest:operationDigest(Buffer.from(JSON.stringify(wrong)))}),{confirmed:false});
 await assert.rejects(scopedPool.query('UPDATE cornhill_school.offline_mark_sync_batches SET applied_count=2',[]),{code:'42501'});
 await pool.query("UPDATE cornhill_auth.staff_class_assignments SET is_active=false,ended_at=now() WHERE staff_account_id=$1 AND class_id=$2",[staffId,a.class_id]);
 assert.deepEqual(await read(input),{confirmed:false});
 await pool.query("UPDATE cornhill_auth.staff_class_assignments SET is_active=true,ended_at=NULL WHERE staff_account_id=$1 AND class_id=$2",[staffId,a.class_id]);
 await pool.query("UPDATE cornhill_auth.staff_accounts SET account_status='disabled' WHERE id=$1",[staffId]);
 assert.deepEqual(await read(input),{confirmed:false});active=false;await assert.rejects(check());
 console.log('CHS_V142_COMPATIBILITY_POSTGRES_PASS: exact journal schema and digest separation, runtime-role receipt, assignment revocation; synthetic scope and parser');
}finally{await pool.end()}
