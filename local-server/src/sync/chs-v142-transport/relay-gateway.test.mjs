import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {generateKeyPairSync,randomBytes,randomUUID,sign} from "node:crypto";
import {mkdtemp,readFile,readdir,rm,rmdir,realpath} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {syntheticRelayToken} from "../../../scripts/synthetic-relay-token.mjs";
import {seal} from "../chs-v142-pilot/envelope.mjs";
import {createOutboundRelayClient} from "./relay-client.mjs";
import {enrollmentProof,envelopeDigest,publicIdentity,signedCommand} from "./relay-cloud-core.mjs";
import {createIsolatedRelayFetch,listenIsolatedRelay} from "./relay-loopback.mjs";

test("isolated HTTPS relay enforces fresh grants, native signatures, replay, rollback and durable fences", {timeout:30000},async()=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),"chs-live-relay-")));
  const keyPath=join(root,"tls-key.pem"),certPath=join(root,"tls-cert.pem");
  const admin=generateKeyPairSync("ed25519"),main=generateKeyPairSync("ed25519");
  const deviceKey=generateKeyPairSync("ec",{namedCurve:"prime256v1"});
  const adminId=randomUUID(),mainId=randomUUID(),deviceId=randomUUID();
  const issuerKey=generateKeyPairSync("ec",{namedCurve:"prime256v1"});
  const issuer="https://localhost/phase-a-synthetic",audience="chs-phase-a-relay";
  const token=(actor,options={})=>syntheticRelayToken({actor,key:issuerKey.privateKey,issuer,audience,now:Date.now()+offset,...options});
  let offset=0,first,second;
  try{
    const openssl=process.platform==="win32"?"C:/Program Files/Git/usr/bin/openssl.exe":"openssl";
    execFileSync(openssl,["req","-newkey","rsa:2048","-x509","-nodes","-days","1","-subj","/CN=localhost",
      "-addext","subjectAltName=DNS:localhost","-keyout",keyPath,"-out",certPath],{windowsHide:true,stdio:"ignore"});
    const ca=await readFile(certPath);
    const configuration={isolatedTestVerified:true,tls:{cert:ca,key:await readFile(keyPath)},
      filename:join(root,"mailboxes.sqlite"),adminId,adminPublic:publicIdentity(admin.publicKey),mainId,
      mainPublic:publicIdentity(main.publicKey),gatewayAuth:{issuer,audience,publicKey:publicIdentity(issuerKey.publicKey)},clock:()=>Date.now()+offset};
    first=await listenIsolatedRelay({...configuration,initialize:true});
    const agents=({origin})=>{
      const fetchImpl=createIsolatedRelayFetch(origin,ca),url=origin+"/relay/v1/command";
      const options={url,approvedOrigin:origin,fetchImpl};
      return {fetchImpl,url,admin:createOutboundRelayClient({...options,actor:adminId,privateKey:admin.privateKey,readGatewayToken:()=>token(adminId)}),
        main:createOutboundRelayClient({...options,actor:mainId,privateKey:main.privateKey,readGatewayToken:()=>token(mainId)}),
        device:createOutboundRelayClient({...options,actor:deviceId,readGatewayToken:()=>token(deviceId),
          signCommand:async bytes=>{
            assert.ok(bytes.length<=256);
            return sign("sha256",bytes,{key:deviceKey.privateKey,dsaEncoding:"ieee-p1363"}).toString("base64url");
          }})};
    };
    const old=agents(first);
    const devicePublic=publicIdentity(deviceKey.publicKey);
    const proof=enrollmentProof({deviceId,devicePublic,adminId,devicePrivate:deviceKey.privateKey});
    await old.admin.command("register",{deviceId,devicePublic,proof});
    const mailbox=deviceId,poll={mailbox,limit:5};
    await assert.rejects(old.device.command("poll",poll),{code:"CHS_DEVICE_HELD"});
    const grant={mailbox,revision:1,expiresAt:Date.now()+45000,epoch:await old.main.readEpoch()};
    await assert.rejects(old.device.command("renewGrant",grant),{code:"CHS_DEVICE_HELD"});
    await old.main.command("renewGrant",grant);
    await assert.rejects(old.device.command("poll",{...poll,mailbox:randomUUID()}),{code:"CHS_DEVICE_HELD"});
    const envelope=seal({mailbox,direction:"to-main",payload:Buffer.alloc(60000,1),key:randomBytes(32)});
    const send={mailbox,envelope};
    const result=await old.device.command("send",send);
    assert.equal(result.state,"QUEUED");
    assert.equal(result.authoritativeCommit,false);
    assert.equal((await old.device.command("send",send)).state,"ALREADY_QUEUED");
    const messageId=envelope.header.messageId;
    assert.deepEqual((await old.main.command("poll",poll)).messages,[{messageId,envelopeDigest:envelopeDigest(envelope)}]);
    const encoded=JSON.stringify(signedCommand({actor:mainId,privateKey:main.privateKey,action:"poll",payload:poll}));
    const request=value=>old.fetchImpl(old.url,{method:"POST",headers:{
      "content-type":"application/json",...(value?{authorization:"Bearer "+value}:{})},body:encoded});
    assert.equal((await request()).status,401);
    assert.equal((await request(token(mainId,{audience:"foreign-relay"}))).status,401);
    assert.equal((await request(token(mainId,{now:Date.now()-121000}))).status,401);
    assert.equal((await request(token(mainId,{key:deviceKey.privateKey}))).status,401);
    assert.equal((await request(token(deviceId))).status,403);
    assert.equal((await request(token(mainId))).status,200);
    assert.equal((await request(token(mainId))).status,403);
    offset=46000;
    await assert.rejects(old.device.command("poll",poll),{code:"CHS_DEVICE_HELD"});
    offset=0;
    await assert.rejects(old.main.command("poll",poll),{code:"CHS_DEVICE_HELD"});
    offset=46001;
    await old.main.command("renewGrant",{...grant,revision:2,expiresAt:Date.now()+offset+45000});
    second=await listenIsolatedRelay(configuration);
    const current=agents(second);
    const epoch=await current.main.readEpoch();
    assert.notEqual(epoch,grant.epoch);
    await assert.rejects(old.main.command("poll",poll),{code:"CHS_DEVICE_HELD"});
    await assert.rejects(current.device.command("poll",poll),{code:"CHS_DEVICE_HELD"});
    await assert.rejects(current.main.command("renewGrant",{...grant,revision:3,expiresAt:Date.now()+offset+45000}),{code:"CHS_DEVICE_HELD"});
    await current.main.command("renewGrant",{...grant,epoch,revision:3,expiresAt:Date.now()+offset+45000});
    const digest=envelopeDigest(envelope);
    assert.deepEqual((await current.main.command("receive",{mailbox,messageId},{expectedDigest:digest})).envelope,envelope);
    await current.main.command("ack",{mailbox,messageId,envelopeDigest:digest});
    await current.admin.command("revoke",{deviceId});
    await current.admin.command("revoke",{deviceId});
    await assert.rejects(current.device.command("send",send),{code:"CHS_DEVICE_HELD"});
    await assert.rejects(current.main.command("renewGrant",{...grant,epoch,revision:4,expiresAt:Date.now()+offset+45000}),{code:"CHS_DEVICE_HELD"});
  }finally{
    await second?.close();
    await first?.close();
    for(const file of await readdir(root))await rm(join(root,file),{force:true});
    await rmdir(root);
  }
});
