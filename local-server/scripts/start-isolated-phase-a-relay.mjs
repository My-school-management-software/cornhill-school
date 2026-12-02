import {readFile,lstat,realpath} from "node:fs/promises";
import {dirname,isAbsolute,resolve} from "node:path";
import {X509Certificate,createPrivateKey,createPublicKey} from "node:crypto";
import {createSecureContext} from "node:tls";
import {fileURLToPath} from "node:url";
import {listenIsolatedRelay} from "../src/sync/chs-v142-transport/relay-loopback.mjs";
import {createRelayGatewayAuthorization} from "../src/sync/chs-v142-transport/relay-gateway-token.mjs";
import {publicIdentity} from "../src/sync/chs-v142-transport/relay-cloud-core.mjs";

const absolute=path=>typeof path==="string"&&isAbsolute(path)&&resolve(path)===path;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const deny=()=>new Error("Isolated relay configuration rejected.");
async function privateFile(path){
  const stat=await lstat(path);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||await realpath(path)!==path||
     (process.platform!=="win32"&&(stat.mode&0o077)!==0))throw deny();
}
function validatePublic(value){
  const key=createPublicKey({key:Buffer.from(value,"base64url"),type:"spki",format:"der"});
  if(publicIdentity(key)!==value)throw deny();
}

export async function prepareIsolatedRelay(configPath,mode,env=process.env){
  if(env.CORNHILL_ISOLATED_RELAY!=="REVIEWED_SYNTHETIC_ONLY"||env.NODE_TLS_REJECT_UNAUTHORIZED==="0"||
     !absolute(configPath)||!["--check","--initialize","--reopen"].includes(mode))throw deny();
  await privateFile(configPath);
  const config=JSON.parse(await readFile(configPath,"utf8"));
  const {port,filename,adminId,adminPublic,mainId,mainPublic,certificatePath,keyPath,gatewayAuth,externalOrigin}=config;
  const names=["port","filename","adminId","adminPublic","mainId","mainPublic","certificatePath","keyPath","gatewayAuth",
    ...(externalOrigin===undefined?[]:["externalOrigin"])];
  if(Object.keys(config).length!==names.length||!names.every(name=>Object.hasOwn(config,name))||
     [filename,certificatePath,keyPath].some(path=>!absolute(path))||
     new Set([configPath,filename,certificatePath,keyPath]).size!==4||
     !Number.isInteger(port)||port<49152||port>65535||!uuid.test(adminId)||!uuid.test(mainId)||adminId===mainId||
     adminPublic===mainPublic||await realpath(dirname(filename))!==dirname(filename))throw deny();
  validatePublic(adminPublic);
  validatePublic(mainPublic);
  if(!gatewayAuth||Object.keys(gatewayAuth).sort().join(",")!=="audience,issuer,publicKey")throw deny();
  createRelayGatewayAuthorization(gatewayAuth);
  const origin=externalOrigin??"https://localhost:"+port;
  const url=new URL(origin);
  if(externalOrigin!==undefined&&(env.CORNHILL_ISOLATED_RELAY_EXTERNAL_ORIGIN!==origin||
     url.origin!==origin||url.protocol!=="https:"||url.port||
     !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(url.hostname)||
     url.hostname.endsWith(".localhost")))throw deny();
  await privateFile(keyPath);
  if(mode==="--reopen")await privateFile(filename);
  const tls={cert:await readFile(certificatePath),key:await readFile(keyPath)};
  const certificate=new X509Certificate(tls.cert);
  const now=Date.now();
  if(certificate.checkHost(url.hostname,{subject:"never",wildcards:false})!==url.hostname||
     !(Date.parse(certificate.validFrom)<=now&&now<Date.parse(certificate.validTo))||
     !certificate.checkPrivateKey(createPrivateKey(tls.key)))throw deny();
  createSecureContext({...tls,minVersion:"TLSv1.2"});
  return {port,filename,adminId,adminPublic,mainId,mainPublic,gatewayAuth,approvedExternalOrigin:externalOrigin,tls};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [path,mode,...rest]=process.argv.slice(2);
  try{
    if(rest.length)throw deny();
    const settings=await prepareIsolatedRelay(path,mode);
    if(mode==="--check"){
      console.log(JSON.stringify({configurationVerified:true,listenerStarted:false,syntheticOnly:true}));
    }else{
      const listener=await listenIsolatedRelay({...settings,initialize:mode==="--initialize",isolatedTestVerified:true});
      console.log(JSON.stringify({ready:true,origin:listener.origin,syntheticOnly:true,productionSyncEnabled:false}));
      const close=()=>listener.close().catch(()=>{process.exitCode=1;});
      for(const signal of ["SIGINT","SIGTERM"])process.once(signal,close);
    }
  }catch{
    console.error("Isolated relay startup failed. Check the approved hostname, credentials, private paths and listener port.");
    process.exitCode=1;
  }
}
