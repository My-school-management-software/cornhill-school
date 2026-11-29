// Review only: durable encrypted device outbox; no production database or posting.
import {DatabaseSync} from 'node:sqlite';
import {openMailboxMessage} from './outbound-mailbox-envelope.mjs';
import {operationDigest,verifyAuthoritativeReceipt,authoritativeReceiptBytes} from './authoritative-receipt.mjs';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const deny=()=>{throw new Error('Outbox operation denied')};
export function createDurableOutbox({filename,mailbox,key,trustedMainKey,clock=Date.now,capacity=1000}={}){
 if(typeof filename!=='string'||!filename||!uuid.test(mailbox)||!Buffer.isBuffer(key)||key.length!==32||trustedMainKey?.type!=='public'||trustedMainKey.asymmetricKeyType!=='ec'||trustedMainKey.asymmetricKeyDetails?.namedCurve!=='prime256v1'||!Number.isSafeInteger(capacity)||capacity<1||capacity>10000)deny();
 const db=new DatabaseSync(filename);
 try{
 db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF;");
 db.exec("CREATE TABLE IF NOT EXISTS identity(id INTEGER PRIMARY KEY CHECK(id=1), mailbox TEXT NOT NULL); CREATE TABLE IF NOT EXISTS queue(id TEXT PRIMARY KEY, envelope TEXT NOT NULL, digest TEXT NOT NULL, submitted INTEGER NOT NULL, expires INTEGER NOT NULL, state TEXT NOT NULL CHECK(state IN ('pending','stored','confirmed')), receipt TEXT);");
 db.exec("CREATE TABLE IF NOT EXISTS transport_attempt(id TEXT PRIMARY KEY, attempted_at INTEGER NOT NULL);");
 db.prepare('INSERT OR IGNORE INTO identity VALUES(1,?)').run(mailbox);
 if(db.prepare('SELECT mailbox FROM identity WHERE id=1').get().mailbox!==mailbox)deny();
 }catch(e){db.close();throw e}
 const row=id=>db.prepare('SELECT * FROM queue WHERE id=?').get(id);
 const view=r=>Object.freeze({operationId:r.id,state:r.state,operationDigest:r.digest,authoritativeCommitConfirmed:r.state==='confirmed',retainLocalEnvelope:true});
 const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}};
 return Object.freeze({
  enqueue(envelope){
   const now=clock(),serialized=JSON.stringify(envelope);
   if(typeof serialized!=='string'||Buffer.byteLength(serialized)>90000)deny();
   const h=envelope?.header;
   if(!h||!uuid.test(h.messageId))deny();
   return tx(()=>{
    const prior=row(h.messageId);
    if(prior){if(prior.envelope!==serialized)deny();return view(prior)}
    if(db.prepare('SELECT count(*) AS n FROM queue').get().n>=capacity)deny();
    const opened=openMailboxMessage(envelope,{key,mailbox,direction:'to-main',now});
    const digest=operationDigest(opened.payload);opened.payload.fill(0);
    db.prepare("INSERT INTO queue(id,envelope,digest,submitted,expires,state) VALUES(?,?,?,?,?,'pending')").run(h.messageId,serialized,digest,h.createdAt,h.expiresAt);
    return view(row(h.messageId));
   });
  },
  pending(limit=32){
   if(!Number.isInteger(limit)||limit<1||limit>100)deny();
   const now=clock();
   return db.prepare("SELECT * FROM queue WHERE state<>'confirmed' ORDER BY submitted,id LIMIT ?").all(limit).map(r=>Object.freeze({...view(r),expired:r.expires<=now,envelope:JSON.parse(r.envelope)}));
  },
  // Claim due work before network I/O. Exact stored envelopes are retried, not re-encrypted.
  // Expired items remain visible in pending() but never consume active retry slots.
  claimDue(limit=8,retryMs=60000){
   if(!Number.isInteger(limit)||limit<1||limit>32||!Number.isSafeInteger(retryMs)||retryMs<1000||retryMs>86400000)deny();
   const now=clock();if(!Number.isSafeInteger(now)||now<0)deny();
   return tx(()=>{
    const due=db.prepare("SELECT q.* FROM queue q LEFT JOIN transport_attempt a ON a.id=q.id WHERE q.state<>'confirmed' AND q.expires>? AND (a.id IS NULL OR a.attempted_at<=?) ORDER BY q.submitted,q.id LIMIT ?").all(now,now-retryMs,limit);
    const claim=db.prepare("INSERT INTO transport_attempt(id,attempted_at) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET attempted_at=excluded.attempted_at");
    for(const r of due)claim.run(r.id,now);
    return due.map(r=>Object.freeze({...view(r),envelope:JSON.parse(r.envelope)}));
   });
  },
  recordTransport(id,result){
   if(!uuid.test(id)||result?.messageId!==id||result.transportStored!==true||result.authoritativeCommitConfirmed!==false||result.retainPendingLocalMessage!==true)deny();
   return tx(()=>{const r=row(id);if(!r)deny();if(r.state==='pending')db.prepare("UPDATE queue SET state='stored' WHERE id=?").run(id);return view(row(id))});
  },
  confirm(envelope){
   return tx(()=>{
    const r=row(envelope?.receipt?.operationId);if(!r)deny();
    verifyAuthoritativeReceipt(envelope,{trustedMainKey,mailbox,operationId:r.id,operationDigest:r.digest,submittedAt:r.submitted,now:clock()});
    if(r.state==='confirmed'){
     // ECDSA can produce a different valid signature over the same immutable receipt.
     // Preserve the first signed audit record; conflicting journal claims still fail closed.
     const first=JSON.parse(r.receipt);
     if(!authoritativeReceiptBytes(first.receipt).equals(authoritativeReceiptBytes(envelope.receipt)))deny();
     return view(r);
    }
    db.prepare("UPDATE queue SET state='confirmed',receipt=? WHERE id=?").run(JSON.stringify(envelope),r.id);
    return view(row(r.id));
   });
  },
  close(){db.close()}
 });
}
