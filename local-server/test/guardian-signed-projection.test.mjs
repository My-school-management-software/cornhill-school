import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomUUID} from 'node:crypto';
import {createGuardianSnapshot,verifyGuardianSnapshot} from '../src/security/guardian-signed-projection.mjs';
const guardianId=randomUUID(),learnerId=randomUUID(),now=Date.now(),pupilCode='SYNTH-001',pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const row={learnerId,pupilCode,firstName:'Synthetic',lastName:'Learner',className:'P4',status:'Active',lin:'private',phone:'private',finance:'private'};
const repository={async listApprovedLearners(id,code){assert.equal(id,guardianId);assert.equal(code,pupilCode);return [row]}};
const access={approved:true,guardianId,learnerId,revision:1,verifiedAt:now};
const readAccess=async()=>access;
const principal={principalType:'guardian',accountStatus:'active',id:guardianId,session:{expiresAt:new Date(now+600000).toISOString(),revokedAt:null}};
const create={guardianId,pupilCode,repository,readAccess,signingKey:pair.privateKey,now};
const envelope=await createGuardianSnapshot(create);
const opts={envelope,principal,pupilCode,readAccess,trustedMainKey:pair.publicKey,now};
test('signed main-school projection allows exact current guardian only and omits private fields',async()=>{
 const r=await verifyGuardianSnapshot(opts);assert.equal(r.firstName,'Synthetic');assert.equal(r.readOnly,true);
 for(const x of ['lin','phone','finance','guardianId','learnerId'])assert.equal(x in r,false);
 assert.ok(!JSON.stringify(envelope).includes('private'));
});
test('wrong guardian, code, staff principal and expired or revoked session refused',async()=>{
 for(const patch of [{pupilCode:'OTHER'},{principal:{...principal,id:randomUUID()}},{principal:{...principal,principalType:'staff'}},{principal:{...principal,session:{...principal.session,revokedAt:now}}},{principal:{...principal,session:{expiresAt:new Date(now).toISOString()}}},{now:now+300000}])await assert.rejects(verifyGuardianSnapshot({...opts,...patch}));
});
test('changed, stale or revoked access fails closed',async()=>{
 for(const patch of [{approved:false},{revision:2},{verifiedAt:now-300001},{learnerId:randomUUID()}])await assert.rejects(verifyGuardianSnapshot({...opts,readAccess:async()=>({...access,...patch})}));
 await assert.rejects(verifyGuardianSnapshot({...opts,readAccess:async()=>null}));
});
test('modified profile and wrong signing key denied',async()=>{
 await assert.rejects(verifyGuardianSnapshot({...opts,envelope:{...envelope,projection:{...envelope.projection,profile:{...envelope.projection.profile,firstName:'Other'}}}}));
 await assert.rejects(verifyGuardianSnapshot({...opts,trustedMainKey:generateKeyPairSync('ec',{namedCurve:'prime256v1'}).publicKey}));
});
test('main cannot sign unapproved relation or wrong learner code',async()=>{
 await assert.rejects(createGuardianSnapshot({...create,readAccess:async()=>({...access,approved:false})}));
 await assert.rejects(createGuardianSnapshot({...create,repository:{listApprovedLearners:async()=>[]}}));
 await assert.rejects(createGuardianSnapshot({...create,repository:{listApprovedLearners:async()=>[{...row,pupilCode:'OTHER'}]}}));
});

test('live clock rechecks database freshness and expires the session during lookup',async()=>{
 let calls=0;
 const clock=()=>now+(calls++===0?0:10);
 assert.equal((await verifyGuardianSnapshot({...opts,now:undefined,clock,readAccess:async()=>({...access,verifiedAt:now+5})})).firstName,'Synthetic');
 calls=0;
 await assert.rejects(verifyGuardianSnapshot({...opts,now:undefined,clock,principal:{...principal,session:{revokedAt:null,expiresAt:new Date(now+5).toISOString()}},readAccess:async()=>({...access,verifiedAt:now+5})}));
});
