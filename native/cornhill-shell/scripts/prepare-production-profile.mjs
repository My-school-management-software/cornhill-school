import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function createProductionProfile(base,origin) {
  const url=URL.parse(origin??"");
  const host=url?.hostname??"";
  if(url?.protocol!=="https:"||origin!==url.origin||url.port||
    !/^[a-z0-9][a-z0-9.-]+\.[a-z]{2,}$/.test(host)||
    /^(?:localhost|chs-validation\.)|\.(?:vercel\.app|supabase\.co|workers\.dev)$/i.test(host)||
    base.identifier!=="ug.co.cornhill.school"||base.app?.security?.capabilities?.length!==0||
    base.app?.windows?.length!==1)throw Error("An approved production authority is required.");
  return {build:{frontendDist:origin+"/app"},app:{security:{capabilities:[]},
    windows:[{...base.app.windows[0],create:false,url:origin+"/app"}]}};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const root=new URL("../src-tauri/",import.meta.url);
  const base=JSON.parse(await readFile(new URL("tauri.conf.json",root),"utf8"));
  const origin=process.env.CORNHILL_ANDROID_PRODUCTION_ORIGIN;
  createProductionProfile(base,origin);
  const response=await fetch(origin+"/api/v1/health",{redirect:"error",credentials:"omit",
    cache:"no-store",signal:AbortSignal.timeout(8000)});
  if(!response.ok)throw Error("The approved production authority did not return HTTPS readiness.");
  const reader=response.body?.getReader();
  if(!reader)throw Error("Missing production readiness response.");
  let size=0;
  const chunks=[];
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if(done)break;
      if((size+=value.length)>16384)throw Error("Production readiness response too large.");
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
  const state=JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if(!response.ok||state.service!=="cornhill-local-api"||state.status!=="ok"||
    state.testInstallationMode!==false||state.productionSyncEnabled!==true||state.validationRunId)
    throw Error("The approved origin has no verified production synchronization authority.");
  // Keep distribution closed pending the production-device contract.
  throw Error("Production Android release is gated pending the approved production device and offline contract.");
}
