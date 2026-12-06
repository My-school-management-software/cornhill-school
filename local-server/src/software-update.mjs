import { createHash, createPublicKey, sign, verify } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, mkdtemp, open, readFile, readdir, rename, rmdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { MAX_VALIDATION_PACKAGE_BYTES, NSIS_VALIDATION_FORMAT, requireNativeX64,
  requireOfflineNsisLauncher, verifyWindowsPublisher } from "./windows-validation-package.mjs";

export const CHS_VALIDATION_APP_ID="ug.org.cornhill.school.validation";
export const CHS_PRODUCTION_APP_ID="ug.org.cornhill.school";
export const productionUpdateOrigin="https://cornhill-install-center.vercel.app";
export const productionUpdatePolicy=Object.freeze({keys:Object.freeze([]),revokedKeyIds:Object.freeze([]),
  publisherCertificateSha256s:Object.freeze([]),packageOrigins:Object.freeze([])});
const exactVersion=/^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$/;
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

export function verifyUpdateManifest(manifest,keyring,currentVersion,{now=Date.now(),production=false}={}){
  const {manifestSignature,...claims}=manifest??{};
  const names=["applicationId","applicationName","arch","compatibleFrom","expiresAt","keyId","os","packageSize","previousVersion","sha256","version"];
  const installer=claims.packageFormat===NSIS_VALIDATION_FORMAT;
  if(installer)names.push("packageFormat","launcherArch","payloadSha256","publisherCertificateSha256");
  if(Object.keys(claims).sort().join(",")!==names.sort().join(",")||
     claims.applicationId!==(production?CHS_PRODUCTION_APP_ID:CHS_VALIDATION_APP_ID)||claims.applicationName!=="CHS-SOFTWARE-001"||
     (production&&(!installer||!Array.isArray(keyring?.publisherCertificateSha256s)||
       !keyring.publisherCertificateSha256s.includes(claims.publisherCertificateSha256)))||
     claims.os!=="win32"||claims.arch!=="x64"||!Number.isSafeInteger(claims.packageSize)||claims.packageSize<64||
     claims.packageSize>MAX_VALIDATION_PACKAGE_BYTES||!/^[a-f0-9]{64}$/.test(claims.sha256??"")||
     (installer&&(claims.launcherArch!=="ia32"||
       !/^[a-f0-9]{64}$/.test(claims.payloadSha256??"")||
       !/^[a-f0-9]{64}$/.test(claims.publisherCertificateSha256??"")))||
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

// Stream the package to a unique partial directory. Only the manifest is
// collected in memory before the package transfer begins.
async function downloadPackage(url, filename, claims, fetchImpl, signal) {
  const response = await fetchImpl(url, { redirect:"error", credentials:"omit", cache:"no-store", signal });
  if (response.status !== 200 || response.redirected || (response.url && response.url !== url) || !response.body) {
    await response.body?.cancel(); throw denied();
  }
  const reader = response.body.getReader();
  const hash = createHash("sha256");
  let file, length = 0;
  try {
    file = await open(filename, "wx", 0o600);
    while (true) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > claims.packageSize) throw denied();
      hash.update(value);
      await file.writeFile(value);
    }
    signal.throwIfAborted();
    if (length !== claims.packageSize || hash.digest("hex") !== claims.sha256) throw denied();
    await file.sync();
  } catch (error) {
    await reader.cancel().catch(() => {}); throw error;
  } finally { await file?.close(); reader.releaseLock(); }
}

async function packageDigest(filename, max) {
  const hash = createHash("sha256");
  let length = 0;
  for await (const chunk of createReadStream(filename)) {
    length += chunk.length;
    if (length > max) throw denied();
    hash.update(chunk);
  }
  return { length, sha256: hash.digest("hex") };
}

async function checkPackageBytes(filename, claims, installer) {
  const info = await lstat(filename);
  if (!info.isFile() || info.nlink!==1 || info.size !== claims.packageSize) throw denied();
  // The existing PE/NSIS parser needs one bounded, complete image. Do not
  // retain the network chunks or a second copy during publisher verification.
  const bytes = await readFile(filename);
  if (bytes.length !== claims.packageSize || digest(bytes) !== claims.sha256) throw denied();
  if (installer) requireOfflineNsisLauncher(bytes); else requireNativeX64(bytes);
}

export async function stageValidationUpdate({origin,keyring,currentVersion,directory,fetchImpl=globalThis.fetch,clock=Date.now,
  signal,verifyPublisher=verifyWindowsPublisher,production=false,packageOrigin=origin}){
  const url=new URL(origin);
  if((production ? origin!==productionUpdateOrigin||!approvedPackageOrigin(packageOrigin,keyring) :
    url.protocol!=="https:"||url.origin!==origin||url.port||!/^chs-update\.[a-z0-9][a-z0-9.-]+\.[a-z]{2,}$/.test(url.hostname)||
    url.hostname.endsWith(".vercel.app")||url.hostname.endsWith(".supabase.co")||packageOrigin!==origin)||
     process.env.NODE_TLS_REJECT_UNAUTHORIZED==="0"||typeof fetchImpl!=="function")throw denied();
  const channel=production?"windows":"validation";
  const verifyManifest=manifest=>verifyUpdateManifest(manifest,keyring,currentVersion,{now:clock(),production});
  const callerSignal=signal;
  const manifestDeadline=AbortSignal.timeout(30_000);
  const manifestSignal=callerSignal?AbortSignal.any([callerSignal,manifestDeadline]):manifestDeadline;
  const manifestBytes=await contents(origin+"/"+channel+"/manifest.json",{fetchImpl,max:16384,signal:manifestSignal});
  const manifest=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(manifestBytes));
  const claims=verifyManifest(manifest);
  // A 112 MB installer can take several minutes on a slower connection.
  const packageDeadline=AbortSignal.timeout(10*60_000);
  signal=callerSignal?AbortSignal.any([callerSignal,packageDeadline]):packageDeadline;
  const installer=claims.packageFormat===NSIS_VALIDATION_FORMAT;
  const created=await mkdir(directory,{recursive:true,mode:0o700});
  let staged, committed=false, packageValidated=false;
  try {
    if(!(await lstat(directory)).isDirectory())throw denied();
    const final=join(directory,claims.version+"-"+claims.sha256);
    try{
      await lstat(final);
      if(!production)throw denied();
      const cached=await verifyStagedValidationUpdate({directory:final,keyring,currentVersion,clock,verifyPublisher,production});
      return {version:cached.version,sha256:cached.sha256,staged:true};
    }catch(error){if(error.code!=="ENOENT")throw error;}
    // Avoid duplicating the version and 64-character digest in the temporary path.
    // Partial directories cannot be selected as committed updates.
    staged=await mkdtemp(join(directory,".partial-"));
    const packagePath=join(staged,"validation.exe");
    const packagePathUrl=production?"/windows/"+claims.version+"/package.exe":"/validation/package.exe";
    await downloadPackage(packageOrigin+packagePathUrl,packagePath,claims,fetchImpl,signal);
    verifyManifest(manifest);
    await checkPackageBytes(packagePath,claims,installer);
    packageValidated=true;
    const file=await open(join(staged,"manifest.json"),"wx",0o600);
    try{await file.writeFile(manifestBytes);await file.sync();}finally{await file.close();}
    if(installer)await verifyPublisher(packagePath,claims.publisherCertificateSha256,claims.sha256);
    signal.throwIfAborted();
    verifyManifest(manifest);
    const current=await packageDigest(packagePath,claims.packageSize);
    if(current.length!==claims.packageSize||current.sha256!==claims.sha256)throw denied();
    if(!(await lstat(packagePath)).isFile()||!(await lstat(join(staged,"manifest.json"))).isFile()||
       !(await readFile(join(staged,"manifest.json"))).equals(manifestBytes))throw denied();
    signal.throwIfAborted();
    verifyManifest(manifest);
    await rename(staged,final);
    committed=true;
    return {version:claims.version,sha256:claims.sha256,staged:true};
  }finally{
    if(!committed){
      if(staged){
        for(const name of ["validation.exe","manifest.json"])await unlink(join(staged,name)).catch(()=>{});
        await rmdir(staged).catch(()=>{});
      }
      if(created&&!packageValidated)await rmdir(directory).catch(()=>{});
    }
  }
}

export function stageProductionUpdate(options){
  return stageValidationUpdate({...options,origin:productionUpdateOrigin,production:true});
}

// Apply is intentionally a separate administrator action. Recheck the
// current trust policy and the exact staged bytes after any restart.
export async function verifyStagedValidationUpdate({ directory, keyring, currentVersion,
  clock = Date.now, verifyPublisher = verifyWindowsPublisher, production=false }) {
  const folder = await lstat(directory);
  const manifestPath = join(directory, "manifest.json");
  const packagePath = join(directory, "validation.exe");
  const manifestFile = await lstat(manifestPath);
  const packageFile = await lstat(packagePath);
  if (!folder.isDirectory() || !manifestFile.isFile() || !packageFile.isFile() || manifestFile.nlink!==1 || packageFile.nlink!==1 ||
      manifestFile.size > 16384 || packageFile.size > MAX_VALIDATION_PACKAGE_BYTES) throw denied();
  const manifestBytes = await readFile(manifestPath);
  if (manifestBytes.length > 16384) throw denied();
  const manifest = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(manifestBytes));
  const claims = verifyUpdateManifest(manifest, keyring, currentVersion, { now: clock(),production });
  if (claims.packageFormat !== NSIS_VALIDATION_FORMAT) throw denied();
  await checkPackageBytes(packagePath, claims, true);
  await verifyPublisher(packagePath, claims.publisherCertificateSha256, claims.sha256);
  verifyUpdateManifest(manifest, keyring, currentVersion, { now: clock(),production });
  const current = await packageDigest(packagePath, claims.packageSize);
  if (!(await lstat(directory)).isDirectory() || !(await lstat(packagePath)).isFile() ||
      !(await lstat(manifestPath)).isFile() ||
      !(await readFile(manifestPath)).equals(manifestBytes) ||
      current.length !== claims.packageSize || current.sha256 !== claims.sha256) throw denied();
  verifyUpdateManifest(manifest, keyring, currentVersion, { now: clock(),production });
  return { version: claims.version, sha256: claims.sha256, verified: true,
    ...(production?{packagePath,payloadSha256:claims.payloadSha256,publisherCertificateSha256:claims.publisherCertificateSha256}:{}) };
}

function approvedPackageOrigin(origin,keyring){
  const url=URL.parse(origin??"");
  return url?.protocol==="https:"&&url.origin===origin&&!url.port&&
    Array.isArray(keyring?.packageOrigins)&&keyring.packageOrigins.includes(origin);
}

// Only completed, content-addressed staging folders for this validation run.
// Never launch an installer from a user-writable staging directory.
export async function verifyAvailableStagedValidationUpdate({ directory, ...options }) {
  if (!(await lstat(directory)).isDirectory()) throw denied();
  const entries = await readdir(directory, { withFileTypes: true });
  const candidates = entries.filter(entry => entry.isDirectory() &&
    /^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})-[a-f0-9]{64}$/.test(entry.name));
  // Fail closed rather than silently choosing between multiple staged releases.
  if (candidates.length !== 1) throw denied();
  const selected = candidates[0].name;
  const result = await verifyStagedValidationUpdate({ ...options, directory: join(directory, selected) });
  if (selected !== result.version + "-" + result.sha256) throw denied();
  return result;
}
