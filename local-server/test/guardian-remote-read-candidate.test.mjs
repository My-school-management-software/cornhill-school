import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,generateKeyPairSync} from 'node:crypto';
import {createGuardianSnapshot} from '../src/security/guardian-signed-projection.mjs';
import {createGuardianRemoteReadCandidate} from '../src/security/guardian-remote-read-candidate.mjs';
test('remote candidate authenticates first and returns only signed, currently approved learner view',async()=>{
 const guardianId=randomUUID(),learnerId=randomUUID(),pupilCode='SYNTH-123',now=Date.now(),pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'}),sessionToken=randomBytes(32).toString('base64url');
 let active=true,reads=0,kind='guardian';
 const principal={id:guardianId,accountStatus:'active',principalType:'guardian',session:{expiresAt:new Date(now+60000).toISOString(),revokedAt:null}};
 const readAccess=async()=>active?{approved:true,guardianId,learnerId,revision:1,verifiedAt:now}:null;
 const envelope=await createGuardianSnapshot({guardianId,pupilCode,repository:{listApprovedLearners:async()=>[{learnerId,pupilCode,firstName:'Synthetic',lastName:'Learner',className:'P1',status:'Active'}]},readAccess,signingKey:pair.privateKey,now});
 const read=createGuardianRemoteReadCandidate({syntheticOnly:true,authenticate:async args=>{assert.equal(args.sessionToken,sessionToken);return {...principal,principalType:kind}},loadSnapshot:async(id,code)=>{reads++;assert.equal(id,guardianId);assert.equal(code,pupilCode);return envelope},readAccess,trustedMainKey:pair.publicKey,clock:()=>now});
 assert.equal((await read({sessionToken,pupilCode})).readOnly,true);
 kind='staff';await assert.rejects(read({sessionToken,pupilCode}));assert.equal(reads,1);
 kind='guardian';active=false;await assert.rejects(read({sessionToken,pupilCode}));
});
