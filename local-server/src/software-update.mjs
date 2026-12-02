import { createHash, createPublicKey, sign, verify } from "node:crypto";
import { lstat, mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";

export const CHS_VALIDATION_APP_ID="ug.org.cornhill.school.validation";
const exactVersion=/^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$/;
const maxBytes=256*1024*1024;
const denied=()=>new Error("The validation update could not be verified.");
const digest=bytes=>createHash("sha256").update(bytes).digest("hex");
function canonical(record){
  return JSON.stringify(Object.fromEntries(Object.keys(record).sort().map(key=>[key,record[key]])));
}
function compare(a,b){
  if(!exactVersion.test(a??"")||!exactVersion.test(b??""))throw denied();
  const left=a.split(".").map(Number),right=b.split(".").map(Number);
  for(let index=0;index<3;index++)if(left[index]!==right[index])return left[index]-right[index];
  return 0;
}

/** Phase B manifest format, kept separate from production update identities. */
export function signValidationManifest(fields,privateKey){
  return {...fields,manifestSignature:sign("RSA-SHA256",Buffer.from(canonical(fields)),privateKey).toString("base64")};
}

export function verifyUpdateManifest(manifest,keyring,currentVersion,{now=Date.now()}={}){
  const {manifestSignature,...claims}=manifest??{};
  const names=["applicationId","applicationName","arch","compatibleFrom","expiresAt","keyId","os","packageSize","previousVersion","sha256","version"];
  if(Object.keys(claims).sort().join(",")!==names.join(",")||
     claims.applicationId!==CHS_VALIDATION_APP_ID||claims.applicationName!=="CHS-SOFTWARE-001"||
     claims.os!=="win32"||claims.arch!=="x64"||!Number.isSafeInteger(claims.packageSize)||claims.packageSize<64||
     claims.packageSize>maxBytes||!/^[a-f0-9]{64}$/.test(claims.sha256??"")||
     compare(claims.version,currentVersion)<=0||claims.previousVersion!==currentVersion||
     compare(currentVersion,claims.compatibleFrom)<0||typeof claims.expiresAt!=="string")throw denied();
  formatExpiry(claims.expiresAt,now);
  if(!Array.isArray(keyring?.keys)||!Array.isArray(keyring.revokedKeyIds)||keyring.revokedKeyIds.includes(claims.keyId))throw denied();
  const matches=keyring.keys.filter(key=>key.id===claims.keyId);
  const key=matches[0];
  if(matches.length!==1||key?.state!=="active"||!Number.isSafeInteger(key.validFrom)||key.validFrom>now||
     !Number.isSafeInteger(key.validUntil)||key.validUntil<=now)throw denied();
  const publicKey=createPublicKey(key.publicKey);
  if(publicKey.asymmetricKeyType!=="rsa"||publicKey.asymmetricKeyDetails?.modulusLength<2048||
     typeof manifestSignature!=="string"||manifestSignature.length>1024||
     !/^[A-Za-z0-9+/]+={0,2}$/.test(manifestSignature))throw denied();
  const signature=Buffer.from(manifestSignature,"base64");
  if(signature.toString("base64")!==manifestSignature||
     !verify("RSA-SHA256",Buffer.from(canonical(claims)),publicKey,signature))throw denied();
  return Object.freeze(claims);
}

function formatExpiry(value,now){
  const time=Date.parse(value);
  if(!Number.isSafeInteger(time)||time<=now||time-now>7*86400000||new Date(time).toISOString()!==value)throw denied();
}
async function contents(url,{fetchImpl,max,signal}){
  const response=await fetchImpl(url,{redirect:"error",credentials:"omit",cache:"no-store",signal});
  if(response.status!==200||response.redirected||(response.url&&response.url!==url)||!response.body){
    await response.body?.cancel();throw denied();
  }
  const reader=response.body.getReader(),chunks=[];
  let offset=0;
  try{
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      offset+=value.byteLength;
      if(offset>max)throw denied();
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  }catch(error){await reader.cancel().catch(()=>{});throw error;}
}

export async function stageValidationUpdate({origin,keyring,currentVersion,directory,fetchImpl=globalThis.fetch,clock=Date.now,signal}){
  const url=new URL(origin);
  if(url.protocol!=="https:"||url.origin!==origin||url.port||!/^chs-update\.[a-z0-9][a-z0-9.-]+\.[a-z]{2,}$/.test(url.hostname)||
     url.hostname.endsWith(".vercel.app")||url.hostname.endsWith(".supabase.co")||
     process.env.NODE_TLS_REJECT_UNAUTHORIZED==="0"||typeof fetchImpl!=="function")throw denied();
  const deadline=AbortSignal.timeout(60000);
  signal=signal?AbortSignal.any([signal,deadline]):deadline;
  const manifestBytes=await contents(origin+"/validation/manifest.json",{fetchImpl,max:16384,signal});
  const manifest=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(manifestBytes));
  const claims=verifyUpdateManifest(manifest,keyring,currentVersion,{now:clock()});
  const bytes=await contents(origin+"/validation/package.exe",{fetchImpl,max:claims.packageSize,signal});
  verifyUpdateManifest(manifest,keyring,currentVersion,{now:clock()});
  const header=bytes.byteLength>=64?bytes.readUInt32LE(60):0;
  if(bytes.byteLength!==claims.packageSize||digest(bytes)!==claims.sha256||
     bytes.toString("ascii",0,2)!=="MZ"||header<64||header+6>bytes.byteLength||
     bytes.readUInt32LE(header)!==0x4550||bytes.readUInt16LE(header+4)!==0x8664)throw denied();
  await mkdir(directory,{recursive:true,mode:0o700});
  const final=join(directory,claims.version+"-"+claims.sha256);
  try{await lstat(final);throw denied();}catch(error){if(error.code!=="ENOENT")throw error;}
  const staged=final+".partial";
  await mkdir(staged,{mode:0o700});
  let committed=false;
  try{
    for(const [filename,data] of [["validation.exe",bytes],["manifest.json",manifestBytes]]){
      const file=await open(join(staged,filename),"wx",0o600);
      try{await file.writeFile(data);await file.sync();}finally{await file.close();}
    }
    signal.throwIfAborted();
    verifyUpdateManifest(manifest,keyring,currentVersion,{now:clock()});
    if(digest(await readFile(join(staged,"validation.exe")))!==claims.sha256)throw denied();
    await rename(staged,final);
    committed=true;
    return {version:claims.version,sha256:claims.sha256,staged:true};
  }finally{
    if(!committed){
      for(const name of ["validation.exe","manifest.json"])await unlink(join(staged,name)).catch(()=>{});
      const {rmdir}=await import("node:fs/promises");
      await rmdir(staged).catch(()=>{});
    }
  }
}
