// Signed update staging for administrator review; never runs an installer.
// Production needs a school-provisioned trust key, native signature validation,
// private staging directory and durable version state from installed software.
import {createPublicKey,verify,createHash,randomUUID} from 'node:crypto';
import {open,rename,mkdir,lstat,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
const FIELDS=['product','channel','sequence','platform','issuedAt','expiresAt','bytes','sha256'];
const names=Object.freeze({'windows-x64':'setup.exe','android-arm64':'school.apk'});
const deny=()=>{throw new Error('Update is not trusted or compatible')};
function checkManifest({manifestBytes,signature,trustedPublicKey,installedSequence,platform,now}){
 if(!Buffer.isBuffer(manifestBytes)||manifestBytes.length<1||manifestBytes.length>4096||!Buffer.isBuffer(signature)||signature.length!==64||!Number.isSafeInteger(installedSequence)||installedSequence<0||!Object.hasOwn(names,platform)||!Number.isSafeInteger(now))deny();
 const key=trustedPublicKey?.type==='public'?trustedPublicKey:createPublicKey(trustedPublicKey);
 if(key.asymmetricKeyType!=='ed25519'||!verify(null,manifestBytes,key,signature))deny();
 let m;try{m=JSON.parse(manifestBytes.toString('utf8'))}catch{deny()}
 if(!m||Object.getPrototypeOf(m)!==Object.prototype||Object.keys(m).length!==FIELDS.length||FIELDS.some(k=>!Object.hasOwn(m,k))||!manifestBytes.equals(Buffer.from(JSON.stringify(Object.fromEntries(FIELDS.map(k=>[k,m[k]]))))))deny();
 if(m.product!=='CHS-SOFTWARE-001'||m.channel!=='production'||m.platform!==platform||!Number.isSafeInteger(m.sequence)||m.sequence<=installedSequence||!Number.isSafeInteger(m.issuedAt)||!Number.isSafeInteger(m.expiresAt)||m.issuedAt>now||m.expiresAt<=now||m.expiresAt-m.issuedAt>2592000000||!Number.isSafeInteger(m.bytes)||m.bytes<1||m.bytes>500*1024*1024||typeof m.sha256!=='string'||!/^[a-f0-9]{64}$/.test(m.sha256))deny();
 return m;
}
export async function stageSignedUpdate({manifestBytes,signature,trustedPublicKey,installedSequence,platform,origin,downloadUrl,stagingRoot,fetchImpl=globalThis.fetch,now=Date.now(),timeoutMs=120000}={}){
 const m=checkManifest({manifestBytes,signature,trustedPublicKey,installedSequence,platform,now});
 let rootUrl,url;try{rootUrl=new URL(origin);url=new URL(downloadUrl)}catch{deny()}
 if(rootUrl.protocol!=='https:'||rootUrl.origin!==origin||rootUrl.username||rootUrl.password||url.origin!==origin||url.username||url.password||url.hash||url.search||url.pathname!=='/releases/'+m.sequence+'/'+names[platform]||typeof fetchImpl!=='function'||typeof stagingRoot!=='string'||resolve(stagingRoot)!==stagingRoot||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>300000)deny();
 const stat=await lstat(stagingRoot);if(!stat.isDirectory()||stat.isSymbolicLink())deny();
 const folder=join(stagingRoot,'review-'+m.sequence+'-'+randomUUID());
 await mkdir(folder,{mode:0o700});
 const partial=join(folder,'artifact.partial'),final=join(folder,names[platform]);
 const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),timeoutMs);
 let file,reader;
 try{
  const r=await fetchImpl(url.href,{redirect:'error',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',signal:ctl.signal});
  if(r.status!==200||r.redirected||r.url!==url.href||!r.body)deny();
  const declared=r.headers.get('content-length');
  if(declared!==null&&declared!==String(m.bytes))deny();
  file=await open(partial,'wx',0o600);
  reader=r.body.getReader();const hash=createHash('sha256');let size=0;
  for(;;){
   if(ctl.signal.aborted)deny();
   const next=await reader.read();if(next.done)break;
   const b=Buffer.from(next.value);size+=b.length;if(size>m.bytes)deny();
   hash.update(b);await file.writeFile(b);
  }
  if(size!==m.bytes||hash.digest('hex')!==m.sha256||ctl.signal.aborted)deny();
  await file.sync();await file.close();file=null;
  await rename(partial,final);
  // Keep signed metadata alongside exact artifact for independent verification.
  const meta=await open(join(folder,'manifest.json'),'wx',0o600);try{await meta.writeFile(manifestBytes);await meta.sync()}finally{await meta.close()}
  const sig=await open(join(folder,'manifest.sig'),'wx',0o600);try{await sig.writeFile(signature);await sig.sync()}finally{await sig.close()}
  return Object.freeze({state:'STAGED_FOR_ADMIN_REVIEW',sequence:m.sequence,platform,artifactPath:final,installAllowed:false,requiresNativeSignature:true,requiresBackupAndUpgradeReview:true});
 }catch(e){if(file)await file.close().catch(()=>{});if(reader)await reader.cancel().catch(()=>{});await rm(folder,{recursive:true,force:true});throw e}
 finally{clearTimeout(timer);ctl.abort();if(reader)reader.releaseLock()}
}
