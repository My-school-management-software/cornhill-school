import { request as httpsRequest } from "node:https";
import { lstat, mkdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { createWindowsDeviceKeyStore } from "../src/sync/chs-v142-operational/windows-device-key.mjs";
import { createPhaseAServiceLoop } from "../src/sync/chs-v142-phase-a/service-loop.mjs";
import { createWindowsValidationVault } from "./validation-vault.mjs";
import { createPilotSyncTimer } from "./pilot-sync-timer.mjs";
import { createValidationClient } from "./validation-client.mjs";
import { createProductionSyncQueue } from "../src/production-sync-queue.mjs";
import { createProductionWriteFreeze } from "../src/production-write-freeze.mjs";

const csrfName="__Host-cornhill_csrf";
const sessionName="__Host-cornhill_session";
const deviceName="__Host-cornhill_device";
const token=/^[A-Za-z0-9_-]{43}$/;
export function validationRequest(profile,cookies,request=httpsRequest){
  return async (path,body,{headers={},signal}={})=>{
    const url=new URL(path,profile.origin);
    if(url.origin!==profile.origin)throw new Error("Validation destination denied.");
    const values=await cookies.get({url:profile.origin+"/"});
    const session=values.find(x=>x.name===sessionName&&x.secure&&x.httpOnly&&x.path==="/");
    const device=values.find(x=>x.name===deviceName&&x.secure&&x.httpOnly&&x.path==="/");
    const csrf=values.find(x=>x.name===csrfName&&x.secure&&x.path==="/");
    if(!token.test(session?.value??"")||!token.test(csrf?.value??"")){
      throw Object.assign(new Error("Sign in again to continue validation."),{status:401});
    }
    const wire=body===undefined?null:Buffer.from(JSON.stringify(body));
    if(wire?.byteLength>100000)throw new Error("Validation request too large.");
    return new Promise((resolve,reject)=>{
      const req=request(url,{
        method:wire?"POST":"GET",family:profile.external?undefined:4,agent:false,rejectUnauthorized:true,ca:profile.certificate,
        signal:signal??AbortSignal.timeout(9000),headers:{
          accept:"application/json",cookie:sessionName+"="+session.value+"; "+csrfName+"="+csrf.value+
            (token.test(device?.value??"")?"; "+deviceName+"="+device.value:""),
          ...headers,...(wire?{origin:profile.origin,"x-cornhill-csrf":csrf.value,
            "content-type":"application/json","content-length":wire.length}:{})
        }
      },response=>{
        const chunks=[];
        let count=0;
        response.on("data",chunk=>{
          count+=chunk.length;
          if(count>300000)response.destroy(new Error("Validation response too large."));
          else chunks.push(chunk);
        });
        response.on("error",reject);
        response.on("end",async()=>{
          if(response.statusCode<200||response.statusCode>=300){
            const seconds=Number(response.headers["retry-after"]);
            reject(Object.assign(new Error("The validation service refused this operation."),{status:response.statusCode,
              ...(response.statusCode===429&&Number.isInteger(seconds)&&seconds>0&&seconds<=86400?{retryAt:Date.now()+seconds*1000}:{})}));return;
          }
          try{
            if(!response.headers["content-type"]?.startsWith("application/json"))throw Error();
            const result=JSON.parse(Buffer.concat(chunks).toString("utf8"));
            if(path==="/api/v1/connectivity/device-enrollment/complete"){
              const setCookie=response.headers["set-cookie"]?.find(value=>value.startsWith(deviceName+"="));
              if(setCookie){
                const match=/^__Host-cornhill_device=([A-Za-z0-9_-]{43}); Path=\/; Max-Age=(\d{1,5}); HttpOnly; Secure; SameSite=Strict$/.exec(setCookie);
                if(!match||Number(match[2])<1||Number(match[2])>28800) throw Error("Invalid device cookie.");
                const sameSession=(await cookies.get({url:profile.origin+"/",name:sessionName})).some(value=>value.value===session.value);
                if(!sameSession) throw Error("Staff session changed.");
                await cookies.set({url:profile.origin+"/",name:deviceName,value:match[1],path:"/",secure:true,httpOnly:true,
                  sameSite:"strict",expirationDate:Date.now()/1000+Number(match[2])});
              }
            }
            resolve(result);
          }catch{reject(new Error("Invalid validation service response."));}
        });
      });
      req.on("error",reject);
      req.end(wire);
    });
  };
}

export async function installValidationHost({ ipcMain,safeStorage,window,profile,root,smoke=false }){
  if(process.platform!=="win32")throw new Error("Windows validation storage is unavailable.");
  await mkdir(root,{recursive:true,mode:0o700});
  const realRoot=await realpath(root);
  const store=join(realRoot,"validation-vault");
  await mkdir(store,{mode:0o700,recursive:true});
  const stat=await lstat(store);
  if(!stat.isDirectory()||stat.isSymbolicLink()||await realpath(store)!==store)throw new Error("Invalid validation vault.");
  const cookies=window.webContents.session.cookies;
  const vault=createWindowsValidationVault(store,safeStorage);
  if(smoke){
    await vault.save("startup-storage-check",profile.runId);
    try{if(await vault.load("startup-storage-check")!==profile.runId)throw new Error("Validation DPAPI check failed.");}
    finally{await vault.remove("startup-storage-check");}
  }
  const queue=await createProductionSyncQueue(store,{isolatedTestVerified:true});
  let writeFrozen=false;
  const writeFreeze=createProductionWriteFreeze({
    directory:join(store,"maintenance"),
    queueStatus:()=>({...queue.status(),newWritesBlocked:writeFrozen}),
    freezeWrites:async()=>{writeFrozen=true},
    releaseWrites:async()=>{writeFrozen=false}
  });
  const client=createValidationClient({identity:profile.runId,relayOrigin:profile.relayOrigin,queueRepository:queue,requireApprovedStaffDevice:profile.requireApprovedStaffDevice===true,
    request:validationRequest(profile,cookies),
    keys:createWindowsDeviceKeyStore(),vault});
  const accepts=event=>{
    if(event.sender!==window.webContents||!event.senderFrame||event.senderFrame!==window.webContents.mainFrame)return false;
    const from=new URL(event.senderFrame.url);
    return from.origin===profile.origin&&["/","/app","/app.html","/academics","/academics.html"].includes(from.pathname);
  };
  let state={state:"SIGN_IN"},closed=false;
  const pilot=profile.relayOrigin ? createPilotSyncTimer({run:()=>client.action("sync"),report:result=>{state=result;}}) : null;
  const worker=pilot ? null : createPhaseAServiceLoop({isolatedTestVerified:true,intervalMs:15000,maxBackoffMs:120000,
    async cycle(){
      try{
        state=await client.action("sync");
        return {state:"COMPLETE",productionSyncEnabled:false};
      }catch(error){
        state={state:([401,403].includes(error.status)||error.code==="CHS_DEVICE_HELD")?"SIGN_IN_OR_VERIFY":"PENDING"};
        return {state:"RETRY_REQUIRED",productionSyncEnabled:false};
      }
    }});
  const actions=["request","activate","verify","devices","decide","revoke","queue","sync","sign-out","status"];
  for(const action of actions){
    ipcMain.handle("chs-validation:"+action,async(event,input)=>{
      try{
        if(closed||!accepts(event))return {ok:false,state:"DENIED"};
        if(action==="status")return {ok:true,result:{...state,...queue.status(),writeFrozen}};
        if(action==="sync"&&pilot){
          await pilot.runNow();
          return {ok:true,result:state};
        }
        const result=await client.action(action,input);
        if(action==="activate"||action==="verify"){
          worker?.start();
          pilot?.reset({resume:true});
          state={state:"APPROVED"};
        }
        if(action==="queue")pilot?.wake();
        if(action==="sync")state=result;
        if(action==="sign-out"){pilot?.reset();state={state:"SIGN_IN"};}
        return {ok:true,result};
      }catch(error){
        const result=error.code==="QUEUE_PROOF_REQUIRED"?"QUEUE_PROOF_REQUIRED":
          error.code==="V34_INPUT_INVALID"?"INVALID_DRAFT":error.status===409?"DRAFT_CONFLICT":
          error.retryAt?"OFFLINE_BUDGET":([401,403].includes(error.status)||error.code==="CHS_DEVICE_HELD")?
            "SIGN_IN_OR_VERIFY":"UNAVAILABLE";
        state={state:result};
        return {ok:false,state:state.state};
      }
    });
  }
  const sessionChanged=(_event,cookie)=>{
    if(cookie.name===sessionName) {
      pilot?.reset();
      state={state:"SIGN_IN"};
      void client.action("sign-out").catch(()=>{});
    }
  };
  cookies.on("changed",sessionChanged);
  return async()=>{
    if(closed)return;
    closed=true;
    cookies.off("changed",sessionChanged);
    for(const action of actions)ipcMain.removeHandler("chs-validation:"+action);
    await pilot?.close();
    await worker?.stop();
    await writeFreeze.release();
    await client.action("sign-out");
    queue.close();
  };
}
