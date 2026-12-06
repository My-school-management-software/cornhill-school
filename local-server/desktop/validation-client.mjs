import { createHash } from "node:crypto";
import { parseOfflineCommitRequest, offlineCommitDigest } from "../src/security/v34-offline-mark-commit.mjs";
import { createOutboundRelayClient } from "../src/sync/chs-v142-transport/relay-client.mjs";
import { createIsolatedDeviceConnection } from "../src/sync/chs-v142-operational/device-connection.mjs";

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const teacherRoles=new Set(["teacher","class_teacher","upper_primary_teacher","lower_primary_teacher","nursery_head"]);
const lifecycle={request:"prepare",activate:"activateApproved",verify:"connect"};
const prefix="/api/v1/connectivity/device-enrollment/";
const held=()=>Object.assign(new Error("Sign in to the isolated validation application and verify device approval."),{status:403});
const proofRequired=()=>Object.assign(new Error("A current device proof is required."),{code:"QUEUE_PROOF_REQUIRED"});
const teachers=p=>p?.principalType==="staff"&&p.roles?.some(r=>teacherRoles.has(r))&&!p.roles.includes("director");
const digest=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
const day=86400000;

export function createValidationClient({identity,request,keys,vault,relayOrigin,relayFetch,queueRepository,requireApprovedStaffDevice=false,clock=Date.now}={}){
  if(!uuid.test(identity??"")||typeof request!=="function"||!keys||!vault)throw held();
  let operation=Promise.resolve(),session=null;
  function run(work){
    const next=operation.then(work);
    operation=next.catch(()=>{});
    return next;
  }
  const key=(staff,name)=>identity+"-"+staff+"-"+name;
  const read=async(staff,name,missing)=>JSON.parse(await vault.load(key(staff,name))??JSON.stringify(missing));
  const save=(staff,name,value)=>vault.save(key(staff,name),JSON.stringify(value));
  async function current(){
    const p=(await request("/api/v1/auth/session")).principal;
    if(!uuid.test(p?.id??"")||p.principalType!=="staff"||!Array.isArray(p.roles))throw held();
    return p;
  }
  function device(staff, relay = relayOrigin){
    return createIsolatedDeviceConnection({platform:"windows",staffId:staff,keys,relayOrigin:relay,isolatedTestVerified:true,
      state:{load:()=>read(staff,"registration",null),save:(_id,value)=>save(staff,"registration",value)},
      async request(action,body,options){
        const response=await request(prefix+action,body,options);
        if(response.productionSyncEnabled!==false)throw held();
        return response.result;
      }});
  }
  function sanitize(x){
    if(!x||!uuid.test(x.deviceId??"")||!Number.isSafeInteger(x.revision))throw held();
    return {deviceId:x.deviceId,state:x.state,revision:x.revision,platform:x.platform,
      ...(requireApprovedStaffDevice&&x.state==="pending_approval"&&/^[a-f0-9]{64}$/.test(x.fingerprint??"")?{fingerprint:x.fingerprint}:{})};
  }
  async function pending(staff,activeDeviceId){
    const all=await read(staff,"queue",[]);
    if(!Array.isArray(all)||all.length>256||!uuid.test(activeDeviceId??""))throw held();
    return all;
  }
  async function checkRelay(device, record){
    if(!relayOrigin) return false;
    const credential=record.relayCredential;
    const now=clock();
    if(credential?.origin!==relayOrigin||credential.deviceId!==record.deviceId||
        !Number.isSafeInteger(credential.expiresAt)||credential.expiresAt<=now||credential.expiresAt>now+45000||
        typeof credential.token!=="string"||credential.token.length>4096)throw held();
    const client=createOutboundRelayClient({url:relayOrigin+"/relay/v1/command", approvedOrigin:relayOrigin,
      actor:record.deviceId,fetchImpl:relayFetch,readGatewayToken:()=>credential.token,
      signCommand:(bytes,options)=>device.signRelay(bytes,record.deviceId,options)});
    const result=await client.command("poll",{mailbox:record.deviceId,limit:1});
    if(result.state!=="PENDING"||result.authoritativeCommit!==false)throw held();
    return true;
  }
  async function approved(p){
    if(!teachers(p))throw held();
    const d=device(p.id),record=await d.connect({relay:false});
    rememberProof(p,record,session?.staff===p.id&&session?.device===record.deviceId&&session.relayConnected);
    return d;
  }
  function rememberProof(p,record,relayConnected=false){
    const now=clock();
    if(!Number.isSafeInteger(record.proofExpiresAt)||record.proofExpiresAt<=now)throw held();
    session={staff:p.id,device:record.deviceId,expiresAt:record.proofExpiresAt,observed:now,relayConnected};
  }

  async function drain(){
    if(!session)return {state:"SIGN_IN",pending:null};
    if(relayOrigin){
      const entries=await pending(session.staff,session.device);
      if(!entries.some(item=>item.state==="queued"))return {state:"CONNECTED",pending:0,
        review:entries.filter(item=>["held","conflict"].includes(item.state)).length,
        confirmed:entries.filter(item=>item.state==="confirmed").length,relayConnected:session.relayConnected};
    }
    const p=await current();
    if(p.id!==session.staff||!teachers(p)){session=null;throw held();}
    const d=await approved(p);
    const items=await pending(p.id,session.device);
    let processed=0;
    for(const item of items){
      const now=clock();
      if(item.state==="confirmed"||item.state==="conflict"||item.state==="held")continue;
      if(item.device!==session.device||now<item.createdAt||now>=item.createdAt+day){
        item.state="held";
        queueRepository?.markReview?.(item.body.batchId,"review");
        await save(p.id,"queue",items);continue;
      }
      const proof=await d.commitHeaders(offlineCommitDigest(item.body,p.id));
      const receiptPath="/api/v1/academics/offline/reconcile";
      const confirm=r=>r.state==="JOURNAL_CONFIRMED"&&r.batchId===item.body.batchId&&
        r.bodyDigest===offlineCommitDigest(item.body,p.id)&&r.appliedCount===item.body.proposals.length;
      let receipt=await request(receiptPath,item.body,{headers:proof});
      if(!confirm(receipt)){
        if(receipt.state!=="JOURNAL_NOT_CONFIRMED"||receipt.batchId!==item.body.batchId)throw held();
        try{
          await request("/api/v1/academics/offline/commit",item.body,{headers:proof});
        }catch(error){
          if(error.status===409){
            item.state="conflict";
            queueRepository?.markReview?.(item.body.batchId,"conflict");
            await save(p.id,"queue",items);continue;
          }
          throw error;
        }
        receipt=await request(receiptPath,item.body,{headers:await d.commitHeaders(offlineCommitDigest(item.body,p.id))});
      }
      if(!confirm(receipt))throw held();
      item.state="confirmed";
      item.acceptedDigest=digest(item.body);
      queueRepository?.markConfirmed?.(item.body.batchId);
      item.body={batchId:item.body.batchId};
      await save(p.id,"queue",items);
      if(++processed>=2)break;
    }
    const repository=queueRepository?.status?.();
    return {state:items.some(x=>x.state==="queued")?"PENDING":"CONNECTED",
      ...(relayOrigin ? { relayConnected: session.relayConnected } : {}),
      pending:repository?.pending ?? items.filter(x=>x.state==="queued").length,
      review:repository?.needsReview ?? items.filter(x=>["held","conflict"].includes(x.state)).length,
      confirmed:items.filter(x=>x.state==="confirmed").length};
  }

  return Object.freeze({
    refresh(){
      return run(async()=>{
        const p=await current();
        if(!teachers(p)){session=null;return {state:"SIGNED_IN",canSync:false};}
        await approved(p);
        return {state:"APPROVED",canSync:true};
      }).catch(error=>{session=null;throw error;});
    },
    action(name,input){
      return run(async()=>{
        if(name==="sign-out"){session=null;return {state:"SIGNED_OUT"};}
        if(name==="queue"){
          const canonical=parseOfflineCommitRequest(input);
          let now=clock();
          if(!session||now>=session.expiresAt||now<session.observed){
            // Renew against the authority using the registered key. When fully
            // offline, only an unexpired proof already held in memory is usable.
            const prior=session;
            try{
              const p=await current();
              if(prior&&p.id!==prior.staff){session=null;throw held();}
              await approved(p);
            }catch(error){
              if([401,403].includes(error.status)||error.code==="CHS_DEVICE_HELD"||error.retryAt)throw error;
              throw proofRequired();
            }
            now=clock();
            if(now>=session.expiresAt||now<session.observed)throw proofRequired();
          }
          const {staff,device}=session;
          const items=await pending(staff,device);
          const prior=items.find(x=>x.body.batchId===canonical.batchId);
          if(prior){
            if((prior.acceptedDigest ?? digest(prior.body))!==digest(canonical))throw Object.assign(new Error('Draft identity already used.'),{status:409});
            return {state:prior.state};
          }
          if(items.length>=256 || items.filter(item=>item.state!=="confirmed").length>=12)throw new Error("Review the validation queue before adding more drafts.");
          items.push({body:canonical,device,createdAt:now,state:"queued"});
          queueRepository?.enqueue?.(canonical.batchId,canonical,digest(canonical));
          await save(staff,"queue",items);
          return {state:"queued"};
        }
        if(name==="sync")return drain();
        const p=await current();
        if(name==="devices"||name==="decide"||name==="revoke"){
          if(!p.roles.includes("director"))throw held();
          let data={};
          if(name!=="devices"){
            if(!uuid.test(input?.deviceId??""))throw held();
            data={deviceId:input.deviceId};
            if(name==="decide"){
              if(!Number.isSafeInteger(input.revision)||input.revision<1||typeof input.approve!=="boolean")throw held();
              Object.assign(data,{revision:input.revision,approve:input.approve});
            }
          }
          const response=await request(prefix+(name==="devices"?"list":name),data);
          if(response.productionSyncEnabled!==false)throw held();
          return name==="devices"?response.result.map(sanitize):sanitize(response.result);
        }
        if((!teachers(p)&&!requireApprovedStaffDevice)||!Object.hasOwn(lifecycle,name))throw held();
        const canSync=teachers(p);
        const d=device(p.id,canSync?relayOrigin:null);
        const record=await d[lifecycle[name]]({relay:false});
        if(name==="activate"||name==="verify"){
          if(name==="activate")await d.finishRetirement();
          if(!canSync)return sanitize(record);
          rememberProof(p,record);
          // Relay availability is separate from ownership and the signed
          // request to the authoritative academic journal.
          const relayConnected=relayOrigin ? await d.connect().then(relayRecord=>checkRelay(d,relayRecord)).catch(()=>false) : false;
          if(session)session.relayConnected=relayConnected;
          if(relayOrigin)return {...sanitize(record),relayConnected};
        }
        return sanitize(record);
      }).catch(error=>{
        if(error.status===401||error.status===403||error.code==="CHS_DEVICE_HELD")session=null;
        throw error;
      });
    }
  });
}
