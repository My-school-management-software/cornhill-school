import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,randomUUID} from 'node:crypto';
import {createDeviceApprovalCandidate,deviceChallengeBytes} from '../src/security/batch-b-device-approval.mjs';
function fixture(){
 let time=Date.now();
 const f=()=>({id:randomUUID(),principalType:'staff',accountStatus:'active',roles:['teacher'],session:{expiresAt:time+600000,revokedAt:null}});
 const staff=f(),other=f(),director={...f(),roles:['director'],rolePermissions:{director:['staff.accounts_manage']}};
 const candidate=createDeviceApprovalCandidate({clock:()=>time});
 const kp=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 const publicKey=kp.publicKey.export({type:'spki',format:'der'}).toString('base64url');
 const proof=(c,key=kp.privateKey)=>({challengeId:c.id,signature:sign('sha256',deviceChallengeBytes(c),{key,dsaEncoding:'ieee-p1363'}).toString('base64url')});
 const begin=()=>candidate.beginEnrollment(staff,{publicKey,platform:'android'});
 const pending=()=>candidate.completeEnrollment(staff,proof(begin()));
 const approved=()=>candidate.decide(director,{deviceId:pending().deviceId,approve:true});
 return {candidate,staff,other,director,publicKey,proof,begin,pending,approved,advance:n=>time+=n};
}
test('enrollment requires key proof and separate Director approval',()=>{const f=fixture(),d=f.pending();assert.equal(d.state,'pending_approval');assert.throws(()=>f.candidate.beginVerification(f.staff,d));const a=f.candidate.decide(f.director,{deviceId:d.deviceId,approve:true});assert.equal(a.state,'approved');const c=f.candidate.beginVerification(f.staff,a),r=f.candidate.verifyDevice(f.staff,f.proof(c));assert.equal(r.deviceProofVerified,true);assert.equal(r.loginAuthorized,false);assert.equal(r.productionSyncEnabled,false)});
test('wrong account and guardian cannot enroll or verify another device',()=>{const f=fixture(),c=f.begin();assert.throws(()=>f.candidate.completeEnrollment(f.other,f.proof(c)));assert.throws(()=>f.candidate.beginEnrollment({...f.staff,principalType:'guardian'},{publicKey:f.publicKey,platform:'windows'}));const d=f.candidate.completeEnrollment(f.staff,f.proof(c));const a=f.candidate.decide(f.director,{deviceId:d.deviceId,approve:true});assert.throws(()=>f.candidate.beginVerification(f.other,a))});
test('wrong key, altered nonce and replay refused',()=>{const f=fixture(),c=f.begin(),k=generateKeyPairSync('ec',{namedCurve:'prime256v1'});assert.throws(()=>f.candidate.completeEnrollment(f.staff,f.proof(c,k.privateKey)));assert.throws(()=>f.candidate.completeEnrollment(f.staff,f.proof(c)));const g=fixture(),x=g.begin();assert.throws(()=>g.candidate.completeEnrollment(g.staff,g.proof({...x,nonce:'modified'})))});
test('expired and revoked sessions denied',()=>{const f=fixture();assert.throws(()=>f.candidate.beginEnrollment({...f.staff,session:{...f.staff.session,revokedAt:1}},{publicKey:f.publicKey,platform:'windows'}));const c=f.begin();f.advance(120001);assert.throws(()=>f.candidate.completeEnrollment(f.staff,f.proof(c)));f.advance(600000);assert.throws(f.begin)});
test('only Director with account-management permission can approve; self approval denied',()=>{const f=fixture(),d=f.pending();for(const p of [f.staff,{...f.director,rolePermissions:{}},{...f.director,id:f.staff.id}])assert.throws(()=>f.candidate.decide(p,{deviceId:d.deviceId,approve:true}))});
test('revocation invalidates pending verification and prevents new challenges',()=>{const f=fixture(),d=f.approved(),c=f.candidate.beginVerification(f.staff,d);assert.equal(f.candidate.revoke(f.director,d).state,'revoked');assert.throws(()=>f.candidate.verifyDevice(f.staff,f.proof(c)));assert.throws(()=>f.candidate.beginVerification(f.staff,d))});
test('declined registration stays unavailable and duplicated key denied',()=>{const f=fixture(),d=f.pending();assert.equal(f.candidate.decide(f.director,{deviceId:d.deviceId,approve:false}).state,'revoked');assert.throws(f.begin);assert.throws(()=>f.candidate.beginVerification(f.staff,d))});
test('unknown platform, malformed key and non-P256 keys rejected',()=>{const f=fixture();for(const publicKey of ['invalid',generateKeyPairSync('ec',{namedCurve:'secp384r1'}).publicKey.export({type:'spki',format:'der'}).toString('base64url')])assert.throws(()=>f.candidate.beginEnrollment(f.staff,{publicKey,platform:'windows'}));assert.throws(()=>f.candidate.beginEnrollment(f.staff,{publicKey:f.publicKey,platform:'browser'}))});
test('verification proof is single-use and superseded challenge cannot be used',()=>{const f=fixture(),d=f.approved(),a=f.candidate.beginVerification(f.staff,d),b=f.candidate.beginVerification(f.staff,d);assert.throws(()=>f.candidate.verifyDevice(f.staff,f.proof(a)));assert.equal(f.candidate.verifyDevice(f.staff,f.proof(b)).deviceProofVerified,true);assert.throws(()=>f.candidate.verifyDevice(f.staff,f.proof(b)))});
