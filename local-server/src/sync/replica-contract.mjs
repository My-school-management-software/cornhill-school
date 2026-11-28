// CORNHILL V81 — source-only metadata replica contract. NOT wired to any cloud.
import { createHmac, timingSafeEqual } from "node:crypto";
export const REPLICA_SCHEMA_VERSION=1;
export const REPLICA_ORIGIN="cornhill-main-windows";
export const METADATA_FIELDS=Object.freeze(["activeLearnerCount","classCount","subjectCount","assessmentCount","migrationCount"]);
const MAX_AGE_MS=5*60_000;
function exactKeys(value,names,label){
  if(!value||typeof value!=="object"||Array.isArray(value))throw new TypeError(label+" must be an object");
  const keys=Object.keys(value);
  if(keys.length!==names.length||keys.some(key=>!names.includes(key)))throw new TypeError(label+" contains missing or unapproved fields");
}
function nonnegative(n){return Number.isSafeInteger(n)&&n>=0}
function timeOK(s){
  if(typeof s!=="string"||!/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(s))return false;
  const t=Date.parse(s);return Number.isFinite(t)&&new Date(t).toISOString()===(s.length===20?s.replace("Z",".000Z"):s);
}
export function validateMetadataSnapshot(s){
  exactKeys(s,["origin","schemaVersion","sequence","recordedAt","counts"],"metadata");
  if(s.origin!==REPLICA_ORIGIN||s.schemaVersion!==REPLICA_SCHEMA_VERSION||!nonnegative(s.sequence)||s.sequence<1||!timeOK(s.recordedAt))throw new TypeError("invalid metadata origin, version, sequence or date");
  exactKeys(s.counts,METADATA_FIELDS,"counts");
  for(const field of METADATA_FIELDS)if(!nonnegative(s.counts[field]))throw new TypeError("invalid count: "+field);
  return Object.freeze({origin:REPLICA_ORIGIN,schemaVersion:1,sequence:s.sequence,recordedAt:s.recordedAt,counts:Object.freeze(Object.fromEntries(METADATA_FIELDS.map(k=>[k,s.counts[k]])))});
}
function keyBytes(secret){
  if(!(Buffer.isBuffer(secret)||secret instanceof Uint8Array)||secret.byteLength<32)throw new TypeError("server-only HMAC key must contain at least 32 bytes");
  return Buffer.from(secret);
}
function signature(snapshot,secret){return createHmac("sha256",keyBytes(secret)).update(JSON.stringify(snapshot)).digest("hex")}
export function signMetadataSnapshot(snapshot,serverSecret){
  const canonical=validateMetadataSnapshot(snapshot);
  return Object.freeze({snapshot:canonical,signature:signature(canonical,serverSecret)});
}
export function verifyMetadataSnapshot(envelope,serverSecret,{now=Date.now(),lastAppliedSequence=0}={}){
  exactKeys(envelope,["snapshot","signature"],"signed envelope");
  if(typeof envelope.signature!=="string"||!/^[0-9a-f]{64}$/i.test(envelope.signature))throw new TypeError("invalid signature");
  if(!Number.isFinite(now)||!nonnegative(lastAppliedSequence))throw new TypeError("invalid verifier state");
  const snap=validateMetadataSnapshot(envelope.snapshot);
  const valid=timingSafeEqual(Buffer.from(signature(snap,serverSecret),"hex"),Buffer.from(envelope.signature,"hex"));
  if(!valid)return Object.freeze({accepted:false,reason:"invalid_signature"});
  const age=now-Date.parse(snap.recordedAt);
  if(age< -MAX_AGE_MS||age>MAX_AGE_MS)return Object.freeze({accepted:false,reason:"expired_or_future"});
  if(snap.sequence<=lastAppliedSequence)return Object.freeze({accepted:false,reason:"stale_sequence"});
  return Object.freeze({accepted:true,sequence:snap.sequence,counts:snap.counts});
}
export function getReplicaAccessMode({mainReachable=false,cloudReachable=false,mirrorVerified=false,hasValidSession=false}={}){
  if(hasValidSession!==true)return Object.freeze({mode:"denied",readAllowed:false,writeChannelAvailable:false,stale:false});
  if(mainReachable===true)return Object.freeze({mode:"main_authoritative",readAllowed:true,writeChannelAvailable:true,stale:false});
  if(cloudReachable===true&&mirrorVerified===true)return Object.freeze({mode:"mirror_read_only",readAllowed:true,writeChannelAvailable:false,stale:true});
  return Object.freeze({mode:"unavailable",readAllowed:false,writeChannelAvailable:false,stale:true});
}
export function getRemoteSyncAcceptance(evidence={}){
  const checks=[["mainApiAuthorized","main_api_authorization_unverified"],["deviceEnrollmentAccepted","device_enrollment_unverified"],["tlsGatewayAccepted","secure_gateway_unverified"],["isolatedBackupRestorePassed","backup_restore_unverified"],["readOnlyMirrorAccepted","read_only_mirror_unverified"]];
  const blockers=checks.filter(([key])=>evidence[key]!==true).map(([,code])=>code);
  return Object.freeze({metadataPilotAccepted:blockers.length===0,metadataPilotBlockers:Object.freeze(blockers),financeCloudWritesAllowed:false,automaticReplicationInstalled:false});
}
