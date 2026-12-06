import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";

const digest=/^[a-f0-9]{64}$/;
const exactVersion=/^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,9})$/;
const fail=()=>{throw Object.assign(new Error("INSTALLER_CATALOGUE_ACTIVATION_BLOCKED"),{code:"INSTALLER_CATALOGUE_ACTIVATION_BLOCKED"});};

export async function activateInstallerCatalogue({cataloguePath,packagePath,platform,version,publisherCertificateSha256,approvalId}={}){
  if(!isAbsolute(cataloguePath??"")||resolve(cataloguePath)!==cataloguePath||
     !isAbsolute(packagePath??"")||resolve(packagePath)!==packagePath||
     !["windows","android"].includes(platform)||!exactVersion.test(version??"")||
     !digest.test(publisherCertificateSha256??"")||typeof approvalId!=="string"||
     approvalId.length<8||approvalId.length>128)fail();
  const catEntry=await lstat(cataloguePath).catch(()=>null);
  const pkgEntry=await lstat(packagePath).catch(()=>null);
  if(!catEntry?.isFile()||catEntry.isSymbolicLink()||catEntry.nlink!==1||
     !pkgEntry?.isFile()||pkgEntry.isSymbolicLink()||pkgEntry.nlink!==1)fail();
  if(await realpath(cataloguePath)!==cataloguePath||await realpath(packagePath)!==packagePath)fail();
  const catalogue=JSON.parse(await readFile(cataloguePath,"utf8"));
  const packageBytes=await readFile(packagePath);
  if(catalogue.schemaVersion!==1||catalogue.channel!=="public"||
     !Array.isArray(catalogue.platforms))fail();
  const item=catalogue.platforms.find(candidate=>candidate.id===platform);
  if(!item||item.status!=="pending"||item.downloadUrl!==null||
     item.sha256!==null||item.version!==null)fail();
  item.status="approved";
  item.version=version;
  item.sha256=createHash("sha256").update(packageBytes).digest("hex");
  item.publisherCertificateSha256=publisherCertificateSha256;
  item.downloadUrl=`/downloads/${platform}/${version}/${packagePath.split(/[\\\\/]/).at(-1)}`;
  catalogue.status="awaiting-release-approval";
  await writeFile(cataloguePath,JSON.stringify(catalogue,null,2)+"\n","utf8");
  return {sha256:item.sha256,version,platform,approvalId};
}
