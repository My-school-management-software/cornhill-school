import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { createServer, request } from "node:https";
import { mkdtemp, readFile, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOutboundRelayClient } from "./relay-client.mjs";

test("outbound relay requires the approved HTTPS origin, trust and host identity", {timeout:12000}, async()=>{
  const root=await mkdtemp(join(tmpdir(),"chs-relay-tls-"));
  const keyPath=join(root,"key.pem"),certPath=join(root,"certificate.pem");
  let server,received=0;
  try{
    const openssl=process.platform==="win32"?"C:/Program Files/Git/usr/bin/openssl.exe":"openssl";
    execFileSync(openssl,["req","-newkey","rsa:2048","-x509","-nodes","-days","1","-subj","/CN=localhost",
      "-addext","subjectAltName=DNS:localhost","-keyout",keyPath,"-out",certPath],{windowsHide:true,stdio:"ignore"});
    const ca=await readFile(certPath);
    server=createServer({key:await readFile(keyPath),cert:ca},async(req,res)=>{
      received++;
      assert.equal(req.socket.encrypted,true);
      assert.equal(req.method,"POST");
      assert.equal(req.url,"/relay/v1/command");
      for await(const _ of req) {/* Synthetic signed transport command only. */}
      res.writeHead(200,{"Content-Type":"application/json"});
      res.end('{"state":"PENDING","messages":[],"authoritativeCommit":false}');
    });
    await new Promise((resolve,reject)=>server.once("error",reject).listen(0,"127.0.0.1",resolve));
    const port=server.address().port, origin="https://localhost:"+port, actor=randomUUID();
    const {privateKey}=generateKeyPairSync("ed25519");
    function client(target,trust,approvedOrigin=target){
      return createOutboundRelayClient({url:target+"/relay/v1/command",approvedOrigin,actor,privateKey,
        fetchImpl:async(url,options)=>new Promise((resolve,reject)=>{
          const req=request(url,{family:4,agent:false,method:options.method,headers:options.headers,
            signal:options.signal,ca:trust,rejectUnauthorized:true},res=>{
            const chunks=[];
            res.on("data",chunk=>chunks.push(chunk));
            res.on("error",reject);
            res.on("end",()=>resolve(new Response(Buffer.concat(chunks),{status:res.statusCode,headers:res.headers})));
          });
          req.on("error",reject);
          req.end(options.body);
        })
      });
    }
    assert.throws(()=>client(origin,ca,"https://localhost:1"),{code:"ORIGIN_NOT_APPROVED"});
    const payload={mailbox:randomUUID(),limit:1};
    await assert.rejects(client(origin,undefined).command("poll",payload),{code:"OUTCOME_UNKNOWN"});
    await assert.rejects(client("https://127.0.0.1:"+port,ca).command("poll",payload),{code:"OUTCOME_UNKNOWN"});
    assert.equal(received,0);
    assert.deepEqual(await client(origin,ca).command("poll",payload),{state:"PENDING",authoritativeCommit:false,messages:[]});
    assert.equal(received,1);
  }finally{
    if(server?.listening)await new Promise(resolve=>server.close(resolve));
    await rm(keyPath,{force:true});
    await rm(certPath,{force:true});
    await rmdir(root);
  }
});
