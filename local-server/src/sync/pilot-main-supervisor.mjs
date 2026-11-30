// A bounded, caller-driven synthetic multi-device cycle; no automatic production timer.
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export function createPilotMainSupervisor({listMailboxes,cycleForMailbox,syntheticOnly=false}={}){
 if(syntheticOnly!==true||typeof listMailboxes!=='function'||typeof cycleForMailbox!=='function')throw Error('Pilot supervisor unavailable');
 let active=false,cursor=0;
 return Object.freeze({async run({maxDevices=8,limit=4}={}){
  if(!Number.isInteger(maxDevices)||maxDevices<1||maxDevices>64||!Number.isInteger(limit)||limit<1||limit>32)throw Error('Invalid pilot bounds');
  if(active)return Object.freeze({state:'BUSY',productionSyncEnabled:false});
  active=true;
  try{
   const ids=await listMailboxes();
   if(!Array.isArray(ids)||ids.length>64||ids.some(x=>typeof x!=='string'||!uuid.test(x))||new Set(ids).size!==ids.length)throw Error('Invalid pilot mailbox list');
   const ordered=[...ids].sort(),count=Math.min(ordered.length,maxDevices);
   const report={state:'COMPLETE',registered:ordered.length,visited:0,failed:0,waiting:0,productionSyncEnabled:false};
   for(let i=0;i<count;i++){
    const id=ordered[(cursor+i)%ordered.length];report.visited++;
    try{const cycle=await cycleForMailbox(id);const r=await cycle.run(limit);
     if(r?.productionSyncEnabled!==false||!['COMPLETE','AWAITING_AUTHORITATIVE_COMMIT'].includes(r.state))report.failed++;
     else if(r.state==='AWAITING_AUTHORITATIVE_COMMIT')report.waiting++;
    }catch{report.failed++}
   }
   cursor=ordered.length?(cursor+count)%ordered.length:0;
   if(report.failed)report.state='RETRY_REQUIRED';else if(report.waiting)report.state='AWAITING_AUTHORITATIVE_COMMIT';
   return Object.freeze(report);
  }finally{active=false}
 }});
}
