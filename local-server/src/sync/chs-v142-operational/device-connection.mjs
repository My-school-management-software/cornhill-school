import { createHash } from "node:crypto";
import { deviceCommitProofBytes, enrollmentProofBytes } from "./device-proof.mjs";
import { relayEnrollmentBytes } from "../chs-v142-transport/relay-cloud-core.mjs";

const held=()=>Object.assign(new Error("Device identity requires current authorization."),{code:"CHS_DEVICE_HELD"});
const keyId=/^[a-f0-9]{32}$/;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const hash=/^[a-f0-9]{64}$/;
const publicKey=/^[A-Za-z0-9_-]{122}$/;
const fingerprint=publicValue=>createHash("sha256").update(Buffer.from(publicValue,"base64url")).digest("hex");

export function createIsolatedDeviceConnection({platform,staffId,keys,state,request,clock=Date.now,isolatedTestVerified=false}={}) {
  if(isolatedTestVerified!==true||!["windows","android"].includes(platform)||!uuid.test(staffId??"")||
     ["create","describe","sign","retire"].some(method=>typeof keys?.[method]!=="function")||
     typeof state?.load!=="function"||typeof state?.save!=="function"||typeof request!=="function")throw held();
  let busy=false;
  async function once(task){
    if(busy)throw held();
    busy=true;
    try{return await task();}finally{busy=false;}
  }
  async function identity(alias){
    if(!keyId.test(alias??""))throw held();
    const key=await keys.describe(alias);
    if(key?.id!==alias||!publicKey.test(key.publicKey??""))throw held();
    return key;
  }
  async function current(slot,{signal}={}){
    if(!uuid.test(slot?.deviceId??""))throw held();
    const key=await identity(slot.alias);
    const remote=await request("status",{deviceId:slot.deviceId},{signal});
    if(remote?.deviceId!==slot.deviceId||remote.staffId!==staffId||remote.fingerprint!==fingerprint(key.publicKey)||
       remote.productionSyncEnabled!==false||!uuid.test(remote.authorityEpoch??"")||
       !Number.isSafeInteger(remote.revision)||remote.revision<1)throw held();
    return {remote,key};
  }
  async function authorize(slot,{signal}={}){
    const {remote}=await current(slot,{signal});
    if(remote.state!=="approved")throw held();
    const challenge=await request("challenge",{deviceId:slot.deviceId},{signal});
    if(challenge?.deviceId!==remote.deviceId||challenge.staffId!==staffId||
       challenge.fingerprint!==remote.fingerprint||challenge.operation!=="verify"||
       !Number.isSafeInteger(challenge.expiresAt)||challenge.expiresAt<=clock())throw held();
    const signature=await keys.sign(slot.alias,enrollmentProofBytes(challenge));
    signal?.throwIfAborted();
    const verified=await request("complete",{challengeId:challenge.challengeId,signature},{signal});
    if(verified?.ownershipVerified!==true||verified.productionSyncEnabled!==false||
       verified.deviceId!==remote.deviceId||verified.staffId!==staffId||verified.authorityEpoch!==remote.authorityEpoch||
       verified.revision!==remote.revision||verified.state!=="approved")throw held();
    return verified;
  }
  return Object.freeze({
    relayIdentity(adminId,{signal}={}){
      return once(async()=>{
        if(!uuid.test(adminId??""))throw held();
        const saved=await state.load(staffId)??{};
        const slot=saved.pending??saved.active;
        const {remote,key}=await current(slot,{signal});
        if(remote.state!=="approved")throw held();
        const input={deviceId:remote.deviceId,devicePublic:key.publicKey};
        const proof=await keys.sign(slot.alias,relayEnrollmentBytes({...input,adminId}));
        signal?.throwIfAborted();
        return {...input,proof};
      });
    },
    signRelay(bytes,deviceId,{signal}={}){
      return once(async()=>{
        if(!Buffer.isBuffer(bytes)||bytes.length>256||!uuid.test(deviceId??""))throw held();
        const proof=JSON.parse(bytes.toString("utf8"));
        if(!Array.isArray(proof)||proof.length!==3||proof[0]!=="CHS-SOFTWARE-001:RELAY-REFERENCE-V1"||
           proof[1]!=="p256-command"||!hash.test(proof[2]??"")||JSON.stringify(proof)!==bytes.toString("utf8"))throw held();
        const saved=await state.load(staffId)??{};
        if(saved.active?.deviceId!==deviceId)throw held();
        const {remote}=await current(saved.active,{signal});
        if(remote.state!=="approved")throw held();
        signal?.throwIfAborted();
        return keys.sign(saved.active.alias,bytes);
      });
    },
    prepare({signal}={}){
      return once(async()=>{
        const saved=await state.load(staffId)??{};
        if(saved.retiring)throw held();
        let pending=saved.pending;
        if(!pending){
          const check=await keys.create();
          if(!keyId.test(check?.id??""))throw held();
          pending={alias:check.id};
          try{await state.save(staffId,{...saved,pending});}
          catch(error){await keys.retire(check.id);throw error;}
        }
        if(pending.deviceId){
          const {remote}=await current(pending,{signal});
          if(remote.state!=="awaiting_proof")return remote;
        }
        const key=await identity(pending.alias);
        const response=await request("request",{platform,publicKey:key.publicKey},{signal});
        if(!uuid.test(response?.deviceId??"")||response.staffId!==staffId||response.fingerprint!==fingerprint(key.publicKey))throw held();
        await state.save(staffId,{...saved,pending:{...pending,deviceId:response.deviceId}});
        if(response.operation!=="enroll")return response;
        if(!Number.isSafeInteger(response.expiresAt)||response.expiresAt<=clock())throw held();
        const signature=await keys.sign(pending.alias,enrollmentProofBytes(response));
        signal?.throwIfAborted();
        return request("complete",{challengeId:response.challengeId,signature},{signal});
      });
    },
    connect({signal}={}){
      return once(async()=>{
        const saved=await state.load(staffId)??{};
        return authorize(saved.active,{signal});
      });
    },
    activateApproved({signal}={}){
      return once(async()=>{
        const saved=await state.load(staffId)??{};
        if(saved.active){
          const {remote}=await current(saved.active,{signal});
          if(!["revoked","rejected"].includes(remote.state))throw held();
        }
        const authorization=await authorize(saved.pending,{signal});
        await state.save(staffId,{active:saved.pending,retiring:saved.active});
        return authorization;
      });
    },
    finishRetirement(){
      return once(async()=>{
        const saved=await state.load(staffId)??{};
        if(!saved.retiring)return false;
        if(saved.retiring.alias===saved.active?.alias)throw held();
        const remote=await request("status",{deviceId:saved.retiring.deviceId},{});
        if(remote?.deviceId!==saved.retiring.deviceId||remote.staffId!==staffId||
           remote.productionSyncEnabled!==false||!["revoked","rejected"].includes(remote.state))throw held();
        await keys.retire(saved.retiring.alias);
        await state.save(staffId,{...saved,retiring:undefined});
        return true;
      });
    },
    retireRevoked({signal}={}){
      return once(async()=>{
        const saved=await state.load(staffId)??{};
        if(!saved.active)return false;
        if(saved.retiring)throw held();
        const remote=await request("status",{deviceId:saved.active.deviceId},{signal});
        if(remote?.deviceId!==saved.active.deviceId||remote.staffId!==staffId||
           remote.productionSyncEnabled!==false||!["revoked","rejected"].includes(remote.state))throw held();
        await state.save(staffId,{...saved,active:undefined,retiring:saved.active});
        return true;
      });
    },
    commitHeaders(digest,{signal}={}){
      return once(async()=>{
        if(!hash.test(digest??""))throw held();
        const saved=await state.load(staffId)??{};
        const verified=await authorize(saved.active,{signal});
        const {deviceId,revision,authorityEpoch}=verified;
        const expiresAt=clock()+30000;
        const signature=await keys.sign(saved.active.alias,deviceCommitProofBytes({
          epoch:authorityEpoch,deviceId,revision,staffId,digest,expiresAt
        }));
        signal?.throwIfAborted();
        return {"x-cornhill-device-id":deviceId,"x-cornhill-device-revision":String(revision),
          "x-cornhill-device-expiry":String(expiresAt),"x-cornhill-device-signature":signature};
      });
    }
  });
}
