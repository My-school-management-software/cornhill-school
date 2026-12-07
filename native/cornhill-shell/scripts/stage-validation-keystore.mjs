import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import validationOrigin from "../../../local-server/desktop/validation-origin.cjs";

// Generated Tauri debug builds default to allowing cleartext traffic.
// Preserve the generated WebKit dependency if present; do not downgrade it.
export function hardenReviewGradle(build){
  const setting=/manifestPlaceholders\["usesCleartextTraffic"\]\s*=\s*"(true|false)"/g;
  const matches=[...build.matchAll(setting)];
  if(matches.length!==2 || matches[0][1]!=="false" || !/getByName\("debug"\)\s*\{/.test(build))
    throw Error("Unexpected Android cleartext policy template.");
  let result=build.replace(setting,'manifestPlaceholders["usesCleartextTraffic"] = "false"');
  if(!/implementation\("androidx\.webkit:webkit:[^"]+"\)/.test(result)){
    if(!/^dependencies\s*\{/m.test(result))throw Error("Unexpected Android Gradle dependencies template.");
    result=result.replace(/^dependencies\s*\{/m,match=>match+'\n    implementation("androidx.webkit:webkit:1.14.0")');
  }
  return result;
}

export async function stageAndroidKeystore({nativeRoot,contracts,approval,relayOrigin}){
  if(approval!=="REVIEWED_SYNTHETIC_ONLY")throw Error("Android validation staging requires the synthetic-only profile.");
  const override=JSON.parse(await readFile(join(nativeRoot,"src-tauri","tauri.validation.conf.json"),"utf8"));
  if(override.identifier!=="ug.co.cornhill.school.validation"||override.app?.security?.capabilities?.length!==0)
    throw Error("Incorrect Android validation application identity.");
  const destination=new URL(override.app?.windows?.[0]?.url);
  if(destination.protocol!=="https:"||destination.username||destination.password||destination.port||
     !validationOrigin.isSyntheticExternalOrigin(destination.origin)||destination.pathname!=="/app"||destination.search||destination.hash)
    throw Error("Incorrect Android validation authority.");
  if(!validationOrigin.matchesSyntheticRelay(destination.origin, relayOrigin))
    throw Error("Incorrect Android validation relay.");
  const originArguments=JSON.stringify(destination.origin)+", "+(relayOrigin===undefined?"null":JSON.stringify(relayOrigin));
  const app=join(nativeRoot,"src-tauri","gen","android","app");
  const java=join(app,"src","main","java");
  const actors=[];
  async function find(folder){
    for(const entry of await readdir(folder,{withFileTypes:true})){
      const path=join(folder,entry.name);
      if(entry.isDirectory())await find(path);
      else if(entry.isFile()&&entry.name==="MainActivity.kt")actors.push(path);
    }
  }
  await find(java);
  if(actors.length!==1||!/^package ug\.co\.cornhill\.school\.validation\s*$/m.test(await readFile(actors[0],"utf8")))
    throw Error("Android native project was not initialized with its separate validation identity.");
  const target=join(java,"ug","org","cornhill","connectivity");
  await mkdir(target,{recursive:true});
  const names=["PhaseADeviceKeys.kt","PhaseARegistrationState.kt","PhaseARelaySigner.kt","PhaseACredentialVault.kt","PhaseAAndroidClient.kt","PhaseAAndroidBridge.kt"];
  for(const name of names)await copyFile(join(contracts,name),join(target,name));
  const mainActivity=actors[0];
  const source=await readFile(mainActivity,"utf8");
  if(!source.includes("private var phaseAValidationBridge")){
    const header=/class\s+MainActivity\s*:\s*TauriActivity\(\)\s*\{/;
    if(!header.test(source)||/override fun (?:onWebViewCreate|onDestroy)\(/.test(source))
      throw Error("Unexpected Tauri activity template. Review the validation bridge attachment.");
    const bridge=[
      "",
      "  private var phaseAValidationBridge: ug.org.cornhill.connectivity.PhaseAAndroidBridge? = null",
      "  override fun onWebViewCreate(webView: android.webkit.WebView) {",
      "    super.onWebViewCreate(webView)",
      "    phaseAValidationBridge?.close()",
      "    phaseAValidationBridge = ug.org.cornhill.connectivity.PhaseAAndroidBridge(this, "+originArguments+").also { it.attach(webView) }",
      "  }",
      "  override fun onDestroy() {",
      "    phaseAValidationBridge?.close()",
      "    super.onDestroy()",
      "  }",
      ""
    ].join("\n");
    await writeFile(mainActivity,source.replace(header,match=>match+bridge));
  } else if(!source.includes("PhaseAAndroidBridge(this, "+originArguments+")")) {
    throw Error("Android validation origin changed. Regenerate the isolated Android project.");
  }
  const gradle=join(app,"build.gradle.kts");
  const build=await readFile(gradle,"utf8");
  const secured=hardenReviewGradle(build);
  if(secured!==build)await writeFile(gradle,secured);
  return names.length;
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const dir=dirname(fileURLToPath(import.meta.url));
  stageAndroidKeystore({nativeRoot:resolve(dir,".."),contracts:resolve(dir,"../../../local-server/docs/phase-a"),
    approval:process.env.CORNHILL_SYNTHETIC_AUTHORITY,relayOrigin:process.env.CORNHILL_VALIDATION_RELAY_ORIGIN})
    .then(count=>console.log("Staged "+count+" Android Keystore contract files for the synthetic build."))
    .catch(error=>{
      const known=typeof error?.message==="string" && /^(Android validation staging requires|Incorrect Android validation|Android native project was not initialized|Unexpected Android|Unexpected Tauri|Android validation origin changed)/.test(error.message);
      const reason=known?error.message:(error?.code==="ENOENT"?"Required Android staging input is missing.":error?.code==="EACCES"?"Android staging input cannot be accessed.":"Unexpected staging error.");
      console.error("Android validation source staging stopped: "+reason);
      process.exitCode=1;
    });
}
