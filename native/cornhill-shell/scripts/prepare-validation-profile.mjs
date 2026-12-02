import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const publicHost=/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const publicValidationHost=host=>publicHost.test(host)&&host.startsWith("chs-validation.")&&
  !host.endsWith(".vercel.app")&&!host.endsWith(".supabase.co")&&!host.endsWith(".localhost");

export function createAndroidValidationProfile(base,origin,approval) {
  const url=new URL(origin);
  if(approval!=="REVIEWED_SYNTHETIC_ONLY"||url.origin!==origin||url.protocol!=="https:"||url.port||
     !publicValidationHost(url.hostname)||base.app?.windows?.length!==1||base.app.windows[0].label!=="main"||
     !Array.isArray(base.app?.security?.capabilities)||base.app.security.capabilities.length) {
    throw new Error("An approved separate CHS validation HTTPS authority is required.");
  }
  const destination=origin+"/app";
  return {
    productName:"CORNHILL Validation",
    identifier:"ug.co.cornhill.school.validation",
    build:{frontendDist:destination},
    app:{security:{capabilities:[]},windows:[{...base.app.windows[0],create:false,
      url:destination,title:"CORNHILL Validation"}]},
    bundle:{android:{minSdkVersion:24}}
  };
}

if (process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const src=new URL("../src-tauri/",import.meta.url);
  try{
    const base=JSON.parse(await readFile(new URL("tauri.conf.json",src),"utf8"));
    const profile=createAndroidValidationProfile(base,process.argv[2],process.env.CORNHILL_SYNTHETIC_AUTHORITY);
    await writeFile(new URL("tauri.validation.conf.json",src),JSON.stringify(profile,null,2)+"\n",{flag:"wx"});
    console.log("Android validation configuration prepared. Use the approved test-only build process.");
  }catch{
    console.error("Android validation configuration stopped. Check the approved synthetic origin and use a new configuration file.");
    process.exitCode=1;
  }
}
