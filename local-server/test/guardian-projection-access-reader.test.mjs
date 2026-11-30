import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,generateKeyPairSync} from 'node:crypto';
import {createGuardianProjectionAccessReader} from '../src/db/guardian-projection-access-reader.mjs';
import {createGuardianSnapshot,verifyGuardianSnapshot} from '../src/security/guardian-signed-projection.mjs';
const guardianId=randomUUID(),learnerId=randomUUID(),now=Date.now(),pupilCode='SYNTH-123';
const row={guardianId,learnerId,revision:String((now-1000)*1000),verifiedAt:String(now)};
test('scope query checks current approval, active account, learner, and registered contact without returning credentials',async()=>{
 const read=createGuardianProjectionAccessReader({query:async(sql,args)=>{
  assert.deepEqual(args,[guardianId,learnerId]);
  for(const part of ["a.guardian_account_id=$1::uuid","a.learner_id=$2::uuid","a.access_status='approved'","a.revoked_at IS NULL","g.account_status='active'","l.status<>'Archived'","c.phone_e164=g.phone_e164","c.is_active=true"])assert.ok(sql.includes(part));
  assert.doesNotMatch(sql,/pin_hash|password_hash/);
  return {rows:[row]};
 }});
 assert.deepEqual(await read(guardianId,learnerId),{approved:true,guardianId,learnerId,revision:Number(row.revision),verifiedAt:now});
 await assert.rejects(read('bad',learnerId));
});
test('missing, ambiguous or mismatched approval is denied',async()=>{
 for(const rows of [[],[row,row],[{...row,guardianId:randomUUID()}],[{...row,revision:'0'}],[{...row,verifiedAt:'1'}]]){
  const read=createGuardianProjectionAccessReader({query:async()=>({rows})});assert.equal(await read(guardianId,learnerId),null);
 }
});
test('signed learner view fails after approval changes or is removed',async()=>{
 const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 let rows=[row];
 const readAccess=createGuardianProjectionAccessReader({query:async()=>({rows})});
 const repository={listApprovedLearners:async()=>[{learnerId,pupilCode,firstName:'Synthetic',lastName:'Learner',className:'P4',status:'Active'}]};
 const envelope=await createGuardianSnapshot({guardianId,pupilCode,repository,readAccess,signingKey:pair.privateKey,now});
 const principal={id:guardianId,principalType:'guardian',accountStatus:'active',session:{expiresAt:new Date(now+60000).toISOString(),revokedAt:null}};
 const opts={envelope,principal,pupilCode,readAccess,trustedMainKey:pair.publicKey,now};
 assert.equal((await verifyGuardianSnapshot(opts)).className,'P4');
 rows=[{...row,revision:String((now-500)*1000)}];await assert.rejects(verifyGuardianSnapshot(opts));
 rows=[];await assert.rejects(verifyGuardianSnapshot(opts));
});
