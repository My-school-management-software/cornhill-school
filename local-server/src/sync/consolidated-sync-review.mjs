// Consolidated review: connect the existing relay client, encrypted queue and journal confirmation.
// The main bridge is reconciliation-only; a reviewed transactional writer is still required.
import {openMailboxMessage,sealMailboxMessage} from './outbound-mailbox-envelope.mjs';
import {operationDigest,authoritativeReceiptBytes} from './authoritative-receipt.mjs';
import {sign} from 'node:crypto';
const deny=()=>{throw new Error('Synchronization review rejected')};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export async function uploadPending({queue,client}){
 let stored=0,expired=0;
 for(const item of queue.pending()){
  if(item.expired){expired++;continue}
  if(item.state==='stored')continue;
  const ack=await client.upload(item.envelope);
  queue.recordTransport(item.operationId,ack);stored++;
 }
 return {stored,expired,productionSyncEnabled:false};
}
// Durable transport cycle. Network failure does not mark an item committed,
// and every attempted item stays retained for the next bounded retry.
export async function retryDueOutbound({queue,client,limit=8,retryMs=60000}={}){
 if(typeof queue?.claimDue!=='function'||typeof client?.upload!=='function')deny();
 let stored=0,failed=0;
 for(const item of queue.claimDue(limit,retryMs)){
  try{
   const ack=await client.upload(item.envelope);
   queue.recordTransport(item.operationId,ack);stored++;
  }catch{failed++}
 }
 return Object.freeze({stored,failed,productionSyncEnabled:false});
}
export async function reconcileMainMessage({envelope,mailbox,upKey,downKey,mainSigningKey,authorizeMailbox,readConfirmedJournal,now=Date.now()}){
 if(typeof authorizeMailbox!=='function'||typeof readConfirmedJournal!=='function'||mainSigningKey?.type!=='private'||mainSigningKey.asymmetricKeyType!=='ec'||mainSigningKey.asymmetricKeyDetails?.namedCurve!=='prime256v1')deny();
 const opened=openMailboxMessage(envelope,{mailbox,key:upKey,direction:'to-main',now});
 try{
  const actor=await authorizeMailbox(mailbox);
  if(!actor||actor.active!==true||actor.deviceApproved!==true||actor.scope!=='academic-marks'||!uuid.test(actor.staffId))deny();
  let body;try{body=JSON.parse(opened.payload.toString('utf8'))}catch{deny()}
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).sort().join(',')!=='assessmentId,batchId,classId,proposals'||body.batchId!==opened.header.messageId||!uuid.test(body.assessmentId)||!uuid.test(body.classId)||!Array.isArray(body.proposals)||!body.proposals.length||body.proposals.length>500)deny();
  // The adapter must authenticate CURRENT staff permissions and verify the exact committed body in the authoritative journal.
  // A transport upload never causes a commit. The reviewed existing journal repository is the source of truth.
  const digest=operationDigest(opened.payload);
  const journal=await readConfirmedJournal({staffId:actor.staffId,body,operationId:opened.header.messageId,operationDigest:digest});
  if(journal?.confirmed!==true)return {state:'AWAITING_AUTHORITATIVE_COMMIT',response:null,productionSyncEnabled:false};
  if(journal.operationId!==body.batchId||journal.operationDigest!==digest||!uuid.test(journal.journalId)||!Number.isSafeInteger(journal.committedAt)||journal.committedAt<opened.header.createdAt||journal.committedAt>now+60000)deny();
  const receipt={product:'CHS-SOFTWARE-001',mailbox,operationId:body.batchId,operationDigest:digest,journalId:journal.journalId,committedAt:journal.committedAt,outcome:'committed'};
  const proof={receipt,signature:sign('sha256',authoritativeReceiptBytes(receipt),{key:mainSigningKey,dsaEncoding:'ieee-p1363'}).toString('base64url')};
  return {state:'JOURNAL_CONFIRMED',response:sealMailboxMessage({mailbox,direction:'to-device',payload:Buffer.from(JSON.stringify(proof)),key:downKey,now}),productionSyncEnabled:false};
 }finally{opened.payload.fill(0)}
}
export function acceptDeviceResponse({queue,envelope,mailbox,downKey,now=Date.now()}){
 const opened=openMailboxMessage(envelope,{mailbox,key:downKey,direction:'to-device',now});
 try{return queue.confirm(JSON.parse(opened.payload.toString('utf8')))}finally{opened.payload.fill(0)}
}
