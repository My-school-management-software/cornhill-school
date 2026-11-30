// CHS-SOFTWARE-001 synthetic main-side reconciliation cycle.
// No school record writes. The injected journal reader must supply confirmed,
// authorized transactions. The receipt store preserves exact encrypted retries.
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {reconcileMainMessage} from './consolidated-sync-review.mjs';
import {openMailboxMessage} from './outbound-mailbox-envelope.mjs';
import {authoritativeReceiptBytes} from './authoritative-receipt.mjs';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const hex=/^[a-f0-9]{64}$/;
const deny=()=>{throw Error('Synthetic main reconciliation denied')};
const hash=b=>createHash('sha256').update(b).digest('hex');
export function createPilotReceiptStore({filename,capacity=1000,syntheticOnly=false}={}){
 if(syntheticOnly!==true||typeof filename!=='string'||!filename||!Number.isInteger(capacity)||capacity<1||capacity>10000)deny();
 const db=new DatabaseSync(filename);
 try{db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; CREATE TABLE IF NOT EXISTS receipt_retry(mailbox TEXT NOT NULL, operation_id TEXT NOT NULL, input_digest TEXT NOT NULL, receipt_digest TEXT NOT NULL, envelope TEXT NOT NULL, PRIMARY KEY(mailbox,operation_id));")}catch(e){db.close();throw e}
 return Object.freeze({
  retain({mailbox,operationId,inputDigest,receiptDigest,envelope}){
   const serialized=JSON.stringify(envelope);
   if(!uuid.test(mailbox)||!uuid.test(operationId)||!hex.test(inputDigest)||!hex.test(receiptDigest)||typeof serialized!=='string'||Buffer.byteLength(serialized)>90000||envelope?.header?.mailbox!==mailbox||envelope.header.direction!=='to-device')deny();
   db.exec('BEGIN IMMEDIATE');
   try{
    const prior=db.prepare('SELECT * FROM receipt_retry WHERE mailbox=? AND operation_id=?').get(mailbox,operationId);
    let retained=serialized;
    if(prior){if(prior.input_digest!==inputDigest||prior.receipt_digest!==receiptDigest)deny();retained=prior.envelope;}
    else{
     if(db.prepare('SELECT count(*) AS n FROM receipt_retry').get().n>=capacity)deny();
     db.prepare('INSERT INTO receipt_retry VALUES(?,?,?,?,?)').run(mailbox,operationId,inputDigest,receiptDigest,serialized);
    }
    const result=JSON.parse(retained);db.exec('COMMIT');return result;
   }catch(e){db.exec('ROLLBACK');throw e}
  },
  close(){db.close()}
 });
}
function receiptFingerprint(envelope,mailbox,downKey,now){
 const opened=openMailboxMessage(envelope,{mailbox,key:downKey,direction:'to-device',now});
 try{return hash(authoritativeReceiptBytes(JSON.parse(opened.payload.toString('utf8')).receipt))}finally{opened.payload.fill(0)}
}
export function createPilotMainCycle({client,receiptStore,mailbox,upKey,downKey,mainSigningKey,authorizeMailbox,readConfirmedJournal,clock=Date.now,syntheticOnly=false}={}){
 if(syntheticOnly!==true||!uuid.test(mailbox??'')||!Buffer.isBuffer(upKey)||upKey.length!==32||!Buffer.isBuffer(downKey)||downKey.length!==32||upKey.equals(downKey)||typeof receiptStore?.retain!=='function'||typeof client?.poll!=='function'||typeof client?.receive!=='function'||typeof client?.upload!=='function'||typeof client?.acknowledge!=='function'||typeof authorizeMailbox!=='function'||typeof readConfirmedJournal!=='function'||typeof clock!=='function')deny();
 let active=false;
 return Object.freeze({async run(limit=8){
  if(!Number.isInteger(limit)||limit<1||limit>32)deny();
  if(active)return {state:'BUSY',productionSyncEnabled:false};
  active=true;
  const result={state:'COMPLETE',waitingForJournal:0,receiptsQueued:0,acknowledged:0,failed:0,productionSyncEnabled:false};
  try{
   let messages;
   try{messages=await client.poll(limit);if(!Array.isArray(messages)||messages.length>limit)deny();}catch{result.state='RETRY_REQUIRED';result.failed++;return Object.freeze(result)}
   for(const item of messages){
    try{
     const received=await client.receive(item);
     const envelope=received.envelope;
     if(envelope?.header?.messageId!==item.messageId||!hex.test(item.envelopeDigest??''))deny();
     const now=clock();
     const reconciled=await reconcileMainMessage({envelope,mailbox,upKey,downKey,mainSigningKey,authorizeMailbox,readConfirmedJournal,now});
     if(reconciled.state==='AWAITING_AUTHORITATIVE_COMMIT'){result.waitingForJournal++;continue;}
     if(reconciled.state!=='JOURNAL_CONFIRMED'||!reconciled.response)deny();
     const receiptDigest=receiptFingerprint(reconciled.response,mailbox,downKey,now);
     const retained=receiptStore.retain({mailbox,operationId:item.messageId,inputDigest:item.envelopeDigest,receiptDigest,envelope:reconciled.response});
     // Revalidate expiry, authenticated encryption and canonical receipt identity.
     if(receiptFingerprint(retained,mailbox,downKey,clock())!==receiptDigest)deny();
     const upload=await client.upload(retained);
     if(upload?.messageId!==retained.header.messageId||upload.transportStored!==true||upload.authoritativeCommitConfirmed!==false)deny();
     result.receiptsQueued++;
     const ack=await client.acknowledge(item,{durablyProcessed:true});
     if(ack?.transportAcknowledged!==true||ack.authoritativeCommitConfirmed!==false)deny();
     result.acknowledged++;
    }catch{result.failed++}
   }
   if(result.failed)result.state='RETRY_REQUIRED';
   else if(result.waitingForJournal)result.state='AWAITING_AUTHORITATIVE_COMMIT';
   return Object.freeze(result);
  }finally{active=false}
 }});
}
