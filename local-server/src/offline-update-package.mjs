import { lstat, mkdir, open, rename, unlink } from "node:fs/promises";
import { createHash } from "node:crypto";
import { basename, join, resolve } from "node:path";

const digest=/^[a-f0-9]{64}$/;
const exactVersion=/^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$/;
const denied=()=>Object.assign(new Error("OFFLINE_UPDATE_PACKAGE_UNTRUSTED"),{code:"OFFLINE_UPDATE_PACKAGE_UNTRUSTED"});

export async function stageOfflineUpdatePackage({packagePath,manifestPath,destination,currentVersion,keyring,
  verifyManifest,verifyPublisher,readFileImpl,copyFileImpl}){
  if(typeof packagePath!=="string"||typeof manifestPath!=="string"||typeof destination!=="string"||
     !exactVersion.test(currentVersion??"")||typeof verifyManifest!=="function"||
     typeof verifyPublisher!=="function")throw denied();
  const source=resolve(packagePath),manifest=resolve(manifestPath),root=resolve(destination);
  const fsRead=readFileImpl??(async path=>{
    const {readFile}=await import("node:fs/promises");return readFile(path);
  });
  const fsCopy=copyFileImpl??(async(from,to)=>{
    const {copyFile}=await import("node:fs/promises");return copyFile(from,to);
  });
  const sourceEntry=await lstat(source).catch(error=>{if(error.code==="ENOENT")throw denied();throw error;});
  const manifestEntry=await lstat(manifest).catch(error=>{if(error.code==="ENOENT")throw denied();throw error;});
  if(!sourceEntry.isFile()||sourceEntry.isSymbolicLink()||sourceEntry.nlink!==1||
     !manifestEntry.isFile()||manifestEntry.isSymbolicLink()||manifestEntry.nlink!==1||
     manifestEntry.size>16384)throw denied();
  const manifestBytes=await fsRead(manifest);
  let claims;
  try{
    const record=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(manifestBytes));
    claims=verifyManifest(record,keyring,currentVersion);
  }catch(error){throw denied();}
  if(!claims?.packageFormat||!exactVersion.test(claims.version??"")||!digest.test(claims.sha256??"")||
     !Number.isSafeInteger(claims.packageSize)||sourceEntry.size!==claims.packageSize)throw denied();
  const packageBytes=await fsRead(source);
  if(createHash("sha256").update(packageBytes).digest("hex")!==claims.sha256)throw denied();
  await mkdir(root,{recursive:true,mode:0o700});
  const folder=join(root,claims.version+"-"+claims.sha256);
  await mkdir(folder,{mode:0o700});
  const packageOut=join(folder,"package.exe"),manifestOut=join(folder,"manifest.json");
  const temporaryPackage=join(folder,"."+basename(packageOut)+".partial");
  const temporaryManifest=join(folder,"."+basename(manifestOut)+".partial");
  try{
    await fsCopy(source,temporaryPackage);
    const mf=await open(temporaryManifest,"wx",0o600);
    try{await mf.writeFile(manifestBytes);await mf.sync();}finally{await mf.close();}
    await rename(temporaryPackage,packageOut);
    await rename(temporaryManifest,manifestOut);
    await verifyPublisher(packageOut,claims.publisherCertificateSha256,claims.sha256);
  }catch(error){await unlink(temporaryPackage).catch(()=>{});await unlink(temporaryManifest).catch(()=>{});throw error;}
  return Object.freeze({folder,packagePath:packageOut,manifestPath:manifestOut,version:claims.version,sha256:claims.sha256});
}
