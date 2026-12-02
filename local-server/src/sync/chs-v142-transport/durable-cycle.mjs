// Synthetic-only V142 transport integration. No production credentials, timer, writer or listener.
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {open,UUID} from '../chs-v142-pilot/envelope.mjs';
import {verifySyntheticResponse} from '../chs-v142-pilot/reconciliation.mjs';
import {envelopeDigest} from './relay-cloud-core.mjs';
const fail=()=>{throw Error('Synthetic V142 transport rejected')};
const hash=b=>createHash('sha256').update(b).digest('hex');
const hex=/^[a-f0-9]{64}$/;
const uid=x=>typeof x==='string'&&UUID.test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===[...keys].sort().join(',');
export function createSyntheticTransportStore({filename,mailbox,side,syntheticOnly=false}={}){
 if(syntheticOnly!==true||!uid(mailbox)||!['main','device'].includes(side)||typeof filename!=='string'||!filename)fail();
 const db=new DatabaseSync(filename);try{db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF;
 CREATE TABLE IF NOT EXISTS identity(id INTEGER PRIMARY KEY CHECK(id=1),mailbox TEXT NOT NULL,side TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS pending(id TEXT PRIMARY KEY,digest TEXT NOT NULL,submitted INTEGER NOT NULL,expires INTEGER NOT NULL,envelope TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN('pending','stored','confirmed')),receipt TEXT);
 CREATE TABLE IF NOT EXISTS replies(id TEXT PRIMARY KEY,input_digest TEXT NOT NULL,receipt_digest TEXT NOT NULL,envelope TEXT NOT NULL);
 `);db.prepare('INSERT OR IGNORE INTO identity VALUES(1,?,?)').run(mailbox,side);const id=db.prepare('SELECT * FROM identity').get();if(id.mailbox!==mailbox||id.side!==side)fail();}catch(e){db.close();throw e}
 const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}};
 const row=id=>db.prepare('SELECT * FROM pending WHERE id=?').get(id);
 return Object.freeze({
  enqueue(p,{upKey,now=Date.now()}={}){if(side!=='device'||p?.productionSyncEnabled!==false||!uid(p.operationId)||!hex.test(p.operationDigest)||!Number.isSafeInteger(p.submittedAt)||p.envelope?.header?.messageId!==p.operationId||p.envelope.header.createdAt!==p.submittedAt)fail();const o=open(p.envelope,{mailbox,direction:'to-main',key:upKey,now});try{if(hash(o.payload)!==p.operationDigest)fail()}finally{o.payload.fill(0)}const s=JSON.stringify(p.envelope);if(Buffer.byteLength(s)>90000)fail();return tx(()=>{const old=row(p.operationId);if(old){if(old.envelope!==s||old.digest!==p.operationDigest)fail();return old.state}if(db.prepare('SELECT count(*) n FROM pending').get().n>=1000)fail();db.prepare("INSERT INTO pending VALUES(?,?,?,?,?,'pending',NULL)").run(p.operationId,p.operationDigest,p.submittedAt,p.envelope.header.expiresAt,s);return 'pending'})},
  pending(now,limit){if(side!=='device'||!Number.isSafeInteger(now)||!Number.isInteger(limit)||limit<1||limit>32)fail();return db.prepare("SELECT * FROM pending WHERE state<>'confirmed' AND expires>? ORDER BY submitted,id LIMIT ?").all(now,limit).map(r=>({...r,envelope:JSON.parse(r.envelope)}))},
  markStored(id){if(side!=='device')fail();return tx(()=>{if(!row(id))fail();db.prepare("UPDATE pending SET state='stored' WHERE id=? AND state='pending'").run(id)})},
  confirm(response,{downKey,mainPublicKey,now=Date.now()}={}){if(side!=='device')fail();const o=open(response,{mailbox,direction:'to-device',key:downKey,now});let proof;try{proof=JSON.parse(o.payload.toString('utf8'))}finally{o.payload.fill(0)}return tx(()=>{const r=row(proof?.receipt?.operationId);if(!r)fail();const p={operationId:r.id,operationDigest:r.digest,submittedAt:r.submitted};const result=verifySyntheticResponse({response,mailbox,downKey,mainPublicKey,pending:p,now,syntheticOnly:true});if(result.authoritativeCommitConfirmed!==true)fail();if(r.state==='confirmed'){if(JSON.stringify(JSON.parse(r.receipt).receipt)!==JSON.stringify(proof.receipt))fail()}else db.prepare("UPDATE pending SET state='confirmed',receipt=? WHERE id=?").run(JSON.stringify(proof),r.id);return result})},
  retain(id,inputDigest,response,{downKey,now=Date.now()}={}){if(side!=='main'||!uid(id)||!hex.test(inputDigest))fail();const o=open(response,{mailbox,direction:'to-device',key:downKey,now});let proof;try{proof=JSON.parse(o.payload.toString('utf8'))}finally{o.payload.fill(0)}if(proof?.receipt?.operationId!==id)fail();const d=hash(JSON.stringify(proof.receipt)),s=JSON.stringify(response);return tx(()=>{const old=db.prepare('SELECT * FROM replies WHERE id=?').get(id);if(old){if(old.input_digest!==inputDigest||old.receipt_digest!==d)fail();const retained=JSON.parse(old.envelope);const opened=open(retained,{mailbox,direction:'to-device',key:downKey,now});try{if(hash(JSON.stringify(JSON.parse(opened.payload.toString('utf8')).receipt))!==d)fail()}finally{opened.payload.fill(0)}return retained}if(db.prepare('SELECT count(*) n FROM replies').get().n>=1000)fail();db.prepare('INSERT INTO replies VALUES(?,?,?,?)').run(id,inputDigest,d,s);return response})},
  counts(){return {pending:db.prepare("SELECT count(*) n FROM pending WHERE state<>'confirmed'").get().n,confirmed:db.prepare("SELECT count(*) n FROM pending WHERE state='confirmed'").get().n,replies:db.prepare('SELECT count(*) n FROM replies').get().n}},close(){db.close()}
 });
}
// Only the explicit synthetic client is permitted. Caller must inject an isolated
// endpoint, and the transport implementation never receives a school writer.
export function createSyntheticV142Cycle({mailbox,side,client,store,reconcile,downKey,mainPublicKey,clock=Date.now,syntheticOnly=false}={}){
 if(syntheticOnly!==true||!uid(mailbox)||!['main','device'].includes(side)||typeof client?.command!=='function'||typeof store?.counts!=='function'||typeof clock!=='function'||!Buffer.isBuffer(downKey)||downKey.length!==32||(side==='main'&&typeof reconcile!=='function'))fail();let busy=false;
 return Object.freeze({async run(limit=8,{signal}={}){
 if(!Number.isInteger(limit)||limit<1||limit>32)fail();
 signal?.throwIfAborted();
 if(busy)return {state:'BUSY',productionSyncEnabled:false};
 busy=true;
 const report={state:'COMPLETE',uploaded:0,waiting:0,confirmed:0,acked:0,failed:0,productionSyncEnabled:false};
 const unsafe=()=>{throw Object.assign(new Error('Forbidden synchronization result'),{code:'CHS_UNSAFE_SYNC_RESULT'})};
 const cmd=async(action,p,opt)=>{
  signal?.throwIfAborted();
  const r=await client.command(action,{mailbox,...p},{...opt,signal});
  if(r?.productionSyncEnabled===true||r?.authoritativeCommit===true)unsafe();
  signal?.throwIfAborted();
  return r
 };
 const send=async e=>{const r=await cmd('send',{envelope:e});if(!['QUEUED','ALREADY_QUEUED'].includes(r.state)||r.messageId!==e.header.messageId||r.authoritativeCommit!==false)fail()};
 const failure=error=>{if(error?.code==='CHS_UNSAFE_SYNC_RESULT')throw error;signal?.throwIfAborted();report.failed++};
 try{
 if(side==='device')for(const p of store.pending(clock(),limit)){try{await send(p.envelope);store.markStored(p.id);report.uploaded++}catch(error){failure(error)}}
 let items;try{const r=await cmd('poll',{limit});if(r.state!=='PENDING'||r.authoritativeCommit!==false||!Array.isArray(r.messages)||r.messages.length>limit||new Set(r.messages.map(x=>x.messageId)).size!==r.messages.length||r.messages.some(x=>!exact(x,['messageId','envelopeDigest'])||!uid(x.messageId)||!hex.test(x.envelopeDigest)))fail();items=r.messages}catch(error){failure(error);report.state='RETRY_REQUIRED';return report}
 for(const item of items){try{const r=await cmd('receive',{messageId:item.messageId},{expectedDigest:item.envelopeDigest});const e=r.envelope;if(r.state!=='AVAILABLE'||r.authoritativeCommit!==false||e?.header?.messageId!==item.messageId||envelopeDigest(e)!==item.envelopeDigest)fail();if(side==='main'){const out=await reconcile(e,{signal});if(out?.productionSyncEnabled!==false)unsafe();signal?.throwIfAborted();if(out.state==='AWAITING_AUTHORITATIVE_COMMIT'){report.waiting++;continue}if(out.state!=='JOURNAL_CONFIRMED')fail();const retained=store.retain(item.messageId,item.envelopeDigest,out.response,{downKey,now:clock()});await send(retained);report.uploaded++}else{store.confirm(e,{downKey,mainPublicKey,now:clock()});report.confirmed++}const ack=await cmd('ack',item);if(ack.state!=='TRANSPORT_ACKNOWLEDGED'||ack.authoritativeCommit!==false)fail();report.acked++}catch(error){failure(error)}}
 if(report.failed)report.state='RETRY_REQUIRED';else if(report.waiting)report.state='AWAITING_AUTHORITATIVE_COMMIT';return Object.freeze(report)
 }finally{busy=false}}});
}
