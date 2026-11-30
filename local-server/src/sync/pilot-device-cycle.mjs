// CHS-SOFTWARE-001: bounded device-side synthetic synchronization cycle.
// No production writer or background timer. The caller owns the queue lifetime.
import {retryDueOutbound,acceptDeviceResponse} from './consolidated-sync-review.mjs';
export function createPilotDeviceCycle({queue,client,mailbox,downKey,clock=Date.now,syntheticOnly=false}={}){
 if(syntheticOnly!==true||typeof queue?.claimDue!=='function'||typeof queue?.confirm!=='function'||typeof queue?.recordTransport!=='function'||typeof client?.upload!=='function'||typeof client?.poll!=='function'||typeof client?.receive!=='function'||typeof client?.acknowledge!=='function'||typeof mailbox!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(mailbox)||!Buffer.isBuffer(downKey)||downKey.length!==32||typeof clock!=='function')throw Error('Pilot cycle configuration rejected');
 let active=false;
 return Object.freeze({async run({limit=8,retryMs=60000}={}){
  if(!Number.isInteger(limit)||limit<1||limit>32||!Number.isSafeInteger(retryMs)||retryMs<1000||retryMs>86400000)throw Error('Pilot cycle limits rejected');
  if(active)return Object.freeze({state:'BUSY',productionSyncEnabled:false});
  active=true;
  try{
   const outbound=await retryDueOutbound({queue,client,limit,retryMs});
   const report={state:'COMPLETE',stored:outbound.stored,uploadFailed:outbound.failed,confirmedReceipts:0,acknowledged:0,receiptFailed:0,ackFailed:0,pollFailed:false,productionSyncEnabled:false};
   let messages;
   try{messages=await client.poll(limit);if(!Array.isArray(messages)||messages.length>limit)throw Error('Invalid poll');}catch{report.pollFailed=true;report.state='RETRY_REQUIRED';return Object.freeze(report)}
   for(const item of messages){
    try{
     const received=await client.receive(item);
     const result=acceptDeviceResponse({queue,envelope:received.envelope,mailbox,downKey,now:clock()});
     if(result?.authoritativeCommitConfirmed!==true)throw Error('Confirmation not persisted');
     report.confirmedReceipts++;
    }catch{report.receiptFailed++;continue}
    // Local SQLite transaction has committed before this network call. A lost
    // acknowledgement leaves the same signed receipt safe to process again.
    try{const ack=await client.acknowledge(item,{durablyProcessed:true});if(ack?.transportAcknowledged!==true||ack.authoritativeCommitConfirmed!==false)throw Error('Invalid transport acknowledgement');report.acknowledged++}catch{report.ackFailed++}
   }
   if(report.uploadFailed||report.receiptFailed||report.ackFailed)report.state='RETRY_REQUIRED';
   return Object.freeze(report);
  }finally{active=false}
 }});
}
