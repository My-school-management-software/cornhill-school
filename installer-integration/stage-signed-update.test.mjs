import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {mkdtemp,rm,readFile,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {stageSignedUpdate} from './stage-signed-update.mjs';
const pair=generateKeyPairSync('ed25519'),now=Date.now(),data=Buffer.from('synthetic validation bytes, not an executable'),origin='https://updates.school.example',url=origin+'/releases/5/setup.exe';
const m={product:'CHS-SOFTWARE-001',channel:'production',sequence:5,platform:'windows-x64',issuedAt:now-1000,expiresAt:now+60000,bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')};
function response(body=data,where=url){const r=new Response(body,{headers:{'Content-Length':String(body.length)}});Object.defineProperty(r,'url',{value:where});return r}
test('verified signed update staged without execution; failed or incompatible updates leave no artifact',async t=>{
 const root=await mkdtemp(join(tmpdir(),'chs-update-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const input=(changes={},opts={})=>{const manifestBytes=Buffer.from(JSON.stringify({...m,...changes}));return {manifestBytes,signature:sign(null,manifestBytes,pair.privateKey),trustedPublicKey:pair.publicKey,installedSequence:4,platform:'windows-x64',origin,downloadUrl:url,stagingRoot:root,now,fetchImpl:async()=>response(),...opts}};
 await t.test('valid artifact, signature and manifest stored for manual review',async()=>{
  const result=await stageSignedUpdate(input());assert.equal(result.installAllowed,false);assert.deepEqual(await readFile(result.artifactPath),data);
  const folder=join(result.artifactPath,'..');assert.deepEqual((await readdir(folder)).sort(),['manifest.json','manifest.sig','setup.exe']);
 });
 await t.test('wrong signer, old sequence, wrong platform, unapproved origin or URL never downloads',async()=>{
  let calls=0;const f=async()=>{calls++;return response()};
  for(const [changes,opts] of [[{}, {trustedPublicKey:generateKeyPairSync('ed25519').publicKey}],[{sequence:4},{}],[{platform:'android-arm64'},{}],[{expiresAt:now},{}],[{}, {downloadUrl:'https://other.example/releases/5/setup.exe'}],[{}, {downloadUrl:url+'?x=1'}]])await assert.rejects(stageSignedUpdate(input(changes,{...opts,fetchImpl:f})));
  assert.equal(calls,0);
 });
 await t.test('redirected response, changed bytes and oversized data leave no partial package',async()=>{
  const before=await readdir(root);
  for(const f of [async()=>response(data,'https://other.example/download'),async()=>response(Buffer.alloc(data.length)),async()=>response(Buffer.alloc(data.length+1))])await assert.rejects(stageSignedUpdate(input({}, {fetchImpl:f})));
  assert.deepEqual(await readdir(root),before);
 });
});
