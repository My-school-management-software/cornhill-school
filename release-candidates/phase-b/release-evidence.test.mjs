import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {reviewReleaseEvidence,releaseEvidenceRequirements} from './release-evidence.mjs';
test('independent signed review evidence binds all artifacts, commit, sequence and required gates; no release authority',()=>{
 const build=generateKeyPairSync('ed25519'),ops=generateKeyPairSync('ed25519'),now=Date.now(),expectedCommit='a'.repeat(40);
 const manifest={product:'CHS-SOFTWARE-001',channel:'production',commit:expectedCommit,sequence:5,issuedAt:now-1000,expiresAt:now+10000,artifacts:['main-windows-x64','windows-x64','android-arm64'].map(platform=>({platform,sha256:'b'.repeat(64),signerCertificateSha256:'c'.repeat(64),bytes:100}))};
 const m=Buffer.from(JSON.stringify(manifest));
 const attest=(role,key,manifestBytes=m,checks=Object.fromEntries(releaseEvidenceRequirements[role].map(x=>[x,'d'.repeat(64)])))=>{const statementBytes=Buffer.from(JSON.stringify({role,manifest:manifestBytes.toString('base64url'),checks}));return {role,statementBytes,signature:sign(null,statementBytes,key)}};
 const a=attest('build-review',build.privateKey),b=attest('operations-review',ops.privateKey);
 const opts={manifestBytes:m,attestations:[a,b],trustedReviewKeys:{'build-review':build.publicKey,'operations-review':ops.publicKey},expectedCommit,installedSequence:4,now,syntheticOnly:true};
 const r=reviewReleaseEvidence(opts);assert.equal(r.reviewerCount,2);assert.equal(r.productionReleaseEnabled,false);assert.equal(r.installAllowed,false);
 for(const change of [{syntheticOnly:false},{installedSequence:5},{now:now+10000},{expectedCommit:'f'.repeat(40)},{attestations:[a,a]},{attestations:[a,{...b,signature:Buffer.alloc(64)}]},{attestations:[a,attest('operations-review',ops.privateKey,m,{})]},{trustedReviewKeys:{'build-review':build.publicKey,'operations-review':build.publicKey}},{manifestBytes:Buffer.from(JSON.stringify({...manifest,sequence:6}))}]){
  assert.throws(()=>reviewReleaseEvidence({...opts,...change}));
 }
});
