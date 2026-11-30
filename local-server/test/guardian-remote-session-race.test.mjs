import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,generateKeyPairSync} from 'node:crypto';
import {createGuardianSnapshot} from '../src/security/guardian-signed-projection.mjs';
import {createGuardianRemoteReadCandidate} from '../src/security/guardian-remote-read-candidate.mjs';
test('guardian sign-out or account replacement during remote read fails closed',async()=>{
 const guardianId=randomUUID(),learnerId=randomUUID(),pupilCode='SYNTH-321',now=Date.now(),pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'}),sessionToken=randomBytes(32).toString('base64url');
 const principal={id:guardianId,accountStatus:'active',principalType:'guardian',session:{expiresAt:new Date(now+60000).toISOString(),revokedAt:null}};
 const readAccess=async()=>({approved:true,guardianId,learnerId,revision:1,verifiedAt:now});
 const envelope=await createGuardianSnapshot({guardianId,pupilCode,repository:{listApprovedLearners:async()=>[{learnerId,pupilCode,firstName:'Synthetic',lastName:'Learner',className:'P1',status:'Active'}]},readAccess,signingKey:pair.privateKey,now});
 for(const breakAt of [2,3]){
  let count=0;
  const read=createGuardianRemoteReadCandidate({syntheticOnly:true,authenticate:async()=>++count===breakAt?{...principal,session:{...principal.session,revokedAt:new Date(now).toISOString()}}:principal,loadSnapshot:async()=>envelope,readAccess,trustedMainKey:pair.publicKey,clock:()=>now});
  await assert.rejects(read({sessionToken,pupilCode}));assert.equal(count,breakAt);
 }
 let count=0;
 const read=createGuardianRemoteReadCandidate({syntheticOnly:true,authenticate:async()=>++count===2?{...principal,id:randomUUID()}:principal,loadSnapshot:async()=>envelope,readAccess,trustedMainKey:pair.publicKey,clock:()=>now});
 await assert.rejects(read({sessionToken,pupilCode}));
});
