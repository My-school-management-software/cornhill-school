import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {generateKeyPairSync,randomUUID} from "node:crypto";
import {mkdtemp,writeFile,realpath,readdir,rm,rmdir} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {prepareIsolatedRelay} from "../scripts/start-isolated-phase-a-relay.mjs";

test("isolated external relay preflight verifies opt-in and TLS without creating a listener or store",async()=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),"chs-external-preflight-")));
  try{
    const key=join(root,"tls-key.pem"),certificate=join(root,"tls-cert.pem"),file=join(root,"relay.json");
    const hostname="chs-relay.example.test";
    const openssl=process.platform==="win32"?"C:/Program Files/Git/usr/bin/openssl.exe":"openssl";
    execFileSync(openssl,["req","-newkey","rsa:2048","-x509","-nodes","-days","1","-subj","/CN="+hostname,
      "-addext","subjectAltName=DNS:"+hostname,"-keyout",key,"-out",certificate],{stdio:"ignore",windowsHide:true});
    const publicKey=(type,options)=>generateKeyPairSync(type,options).publicKey.export({type:"spki",format:"der"}).toString("base64url");
    const config={port:54942,filename:join(root,"not-created.sqlite"),adminId:randomUUID(),mainId:randomUUID(),
      adminPublic:publicKey("ed25519"),mainPublic:publicKey("ed25519"),certificatePath:certificate,keyPath:key,
      externalOrigin:"https://"+hostname,gatewayAuth:{issuer:"https://chs-issuer.example.test/",audience:"chs-phase-a-relay",
      publicKey:publicKey("ec",{namedCurve:"prime256v1"})}};
    const env={CORNHILL_ISOLATED_RELAY:"REVIEWED_SYNTHETIC_ONLY",CORNHILL_ISOLATED_RELAY_EXTERNAL_ORIGIN:config.externalOrigin};
    await writeFile(file,JSON.stringify(config),{mode:0o600});
    assert.equal((await prepareIsolatedRelay(file,"--check",env)).approvedExternalOrigin,config.externalOrigin);
    await assert.rejects(prepareIsolatedRelay(file,"--check",{}));
    await assert.rejects(prepareIsolatedRelay(file,"--check",{...env,NODE_TLS_REJECT_UNAUTHORIZED:"0"}));
    await assert.rejects(prepareIsolatedRelay(file,"--reopen",env));
    config.externalOrigin="https://wrong.example.test";
    await writeFile(file,JSON.stringify(config));
    await assert.rejects(prepareIsolatedRelay(file,"--check",{...env,CORNHILL_ISOLATED_RELAY_EXTERNAL_ORIGIN:config.externalOrigin}));
    assert.deepEqual((await readdir(root)).sort(),["relay.json","tls-cert.pem","tls-key.pem"]);
  }finally{
    for(const name of await readdir(root))await rm(join(root,name),{force:true});
    await rmdir(root);
  }
});
