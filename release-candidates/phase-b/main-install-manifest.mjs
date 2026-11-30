// Review exact migration compatibility before considering a main-PC update.
// Read-only; no database connection, source writes, credentials or installer execution.
import {readdir,lstat,readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash,verify} from 'node:crypto';
const sha=/^[a-f0-9]{64}$/,name=/^([0-9]{3,6})_[a-zA-Z0-9_-]+\.sql$/;
const deny=()=>{throw Error('Main-PC migration compatibility review denied')};
const hash=b=>createHash('sha256').update(b).digest('hex');
export async function inspectMigrationInventory(directory){
 if(typeof directory!=='string'||resolve(directory)!==directory)deny();
 const root=await lstat(directory);if(!root.isDirectory()||root.isSymbolicLink())deny();
 const entries=await readdir(directory,{withFileTypes:true}),out=[];
 for(const e of entries){
  if(!e.name.toLowerCase().endsWith('.sql'))continue;
  const m=name.exec(e.name);if(!m||!e.isFile()||e.isSymbolicLink())deny();
  const path=join(directory,e.name),s=await lstat(path);
  if(!s.isFile()||s.isSymbolicLink()||s.size>8*1024*1024||s.size===0)deny();
  out.push({number:Number(m[1]),name:e.name,sha256:hash(await readFile(path))});
 }
 out.sort((a,b)=>a.number-b.number);
 if(out.length>10000||out.some((x,i)=>x.number!==i+1))deny();
 return out;
}
function entries(v){
 if(!Array.isArray(v)||v.length<142||v.length>10000||v.some((x,i)=>!x||Object.keys(x).join(',')!=='number,name,sha256'||x.number!==i+1||Number(name.exec(x.name)?.[1])!==x.number||!sha.test(x.sha256)))deny();
 return v;
}
export async function reviewMainInstallManifest({manifestBytes,signature,trustedPublicKey,installedMigrationDirectory,candidateMigrationDirectory,installedSequence,now=Date.now()}={}){
 if(!Buffer.isBuffer(manifestBytes)||manifestBytes.length>2*1024*1024||!Buffer.isBuffer(signature)||signature.length!==64||trustedPublicKey?.type!=='public'||trustedPublicKey.asymmetricKeyType!=='ed25519'||!verify(null,manifestBytes,trustedPublicKey,signature)||!Number.isSafeInteger(installedSequence)||installedSequence<1||!Number.isSafeInteger(now))deny();
 const m=JSON.parse(manifestBytes.toString('utf8'));
 if(!m||Object.keys(m).join(',')!=='product,platform,sequence,issuedAt,expiresAt,migrations'||!manifestBytes.equals(Buffer.from(JSON.stringify(m)))||m.product!=='CHS-SOFTWARE-001'||m.platform!=='main-windows-x64'||!Number.isSafeInteger(m.sequence)||m.sequence<=installedSequence||!Number.isSafeInteger(m.issuedAt)||!Number.isSafeInteger(m.expiresAt)||m.issuedAt>now||m.expiresAt<=now||m.expiresAt-m.issuedAt>2592000000)deny();
 const declared=entries(m.migrations),installed=entries(await inspectMigrationInventory(installedMigrationDirectory)),candidate=entries(await inspectMigrationInventory(candidateMigrationDirectory));
 if(JSON.stringify(candidate)!==JSON.stringify(declared)||candidate.length<installed.length||JSON.stringify(candidate.slice(0,installed.length))!==JSON.stringify(installed))deny();
 return Object.freeze({product:m.product,platform:m.platform,sequence:m.sequence,installedMigrationCount:installed.length,candidateMigrationCount:candidate.length,addedMigrations:candidate.length-installed.length,exactInstalledPrefixVerified:true,requiresVerifiedBackup:true,requiresIsolatedUpgrade:true,installAllowed:false,productionReleaseEnabled:false});
}
