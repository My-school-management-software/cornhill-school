import { createPhaseAServiceLoop } from "./service-loop.mjs";
import { createSyntheticV142Cycle } from "../chs-v142-transport/durable-cycle.mjs";

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const deny=()=>Object.assign(new Error("Synchronization is held for a current device approval."),{code:"CHS_DEVICE_HELD"});
const unsafe=()=>Object.assign(new Error("Forbidden synchronization result."),{code:"CHS_UNSAFE_SYNC_RESULT"});

export function createIsolatedRelayRunner({
  mailbox,staffId,deviceId,client,store,downKey,mainPublicKey,connect,renewSession,
  clock=Date.now,intervalMs,maxBackoffMs,wait,random,isolatedTestVerified=false
}={}){
  if(isolatedTestVerified!==true||!uuid.test(staffId??"")||!uuid.test(deviceId??"")||
     typeof connect!=="function"||typeof clock!=="function"||typeof client?.command!=="function"||
     (renewSession!==undefined&&typeof renewSession!=="function"))throw deny();
  let current, state="STOPPED", lastContact=null;
  function assertFresh(grant){
    if(grant?.productionSyncEnabled===true)throw unsafe();
    const now=clock();
    if(grant?.productionSyncEnabled!==false||grant.state!=="approved"||grant.ownershipVerified!==true||
       grant.staffId!==staffId||grant.deviceId!==deviceId||!uuid.test(grant.authorityEpoch??"")||
       !Number.isSafeInteger(grant.revision)||grant.revision<1||
       !Number.isSafeInteger(grant.proofExpiresAt)||grant.proofExpiresAt<=now||grant.proofExpiresAt>now+120000)throw deny();
  }
  async function fresh(signal,{renew=false}={}){
    signal.throwIfAborted();
    let grant;
    try{grant=await connect({signal});}
    catch(error){
      if(error?.code!=="CHS_SESSION_EXPIRED"||!renew||!renewSession)throw error;
      await renewSession({signal});
      grant=await connect({signal});
    }
    signal.throwIfAborted();
    assertFresh(grant);
    return grant;
  }
  const delivery=createSyntheticV142Cycle({
    mailbox,side:"device",store,downKey,mainPublicKey,clock,syntheticOnly:true,
    client:{
      async command(action,payload,options){
        assertFresh(current);
        if(action==="send"){
          const grant=await fresh(options.signal);
          if(grant.revision!==current.revision||grant.authorityEpoch!==current.authorityEpoch)throw deny();
        }
        const response=await client.command(action,payload,options);
        assertFresh(current);
        return response;
      }
    }
  });
  const supervisor=createPhaseAServiceLoop({
    intervalMs,maxBackoffMs,wait,random,retryJitter:0.25,isolatedTestVerified:true,
    async cycle({signal}){
      try{
        current=await fresh(signal,{renew:true});
        lastContact=clock();
        const result=await delivery.run(1,{signal});
        state=result.failed?"QUEUED":result.waiting?"AWAITING_JOURNAL":
          store.counts().pending?"AWAITING_JOURNAL":"CONNECTED";
        return result;
      }catch(error){
        if(error?.code==="CHS_UNSAFE_SYNC_RESULT"){state="SUSPENDED";throw error;}
        if(signal.aborted)throw error;
        state=["CHS_DEVICE_HELD","CHS_SESSION_EXPIRED"].includes(error?.code)?"AUTHORIZATION_REQUIRED":"QUEUED";
        return {state:"RETRY_REQUIRED",productionSyncEnabled:false};
      }finally{current=undefined;}
    }
  });
  return Object.freeze({
    start(){return supervisor.start();},
    async stop(){await supervisor.stop();if(state!=="SUSPENDED")state="STOPPED";},
    status(){return {state,lastContact,pending:store.counts().pending,productionSyncEnabled:false,supervisor:supervisor.status()};}
  });
}
