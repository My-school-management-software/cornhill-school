// Review-only signed evidence aggregation. Never publishes or installs.
import {verify} from 'node:crypto';
const PRODUCT='CHS-SOFTWARE-001';
const sha=/^[a-f0-9]{64}$/,commit=/^[a-f0-9]{40}$/;
const roles=['build-review','operations-review'];
const requirements=Object.freeze({
 'build-review':Object.freeze(['native-windows-signature','native-android-signature','main-package-signature','reproducible-build','dependency-review']),
 'operations-review':Object.freeze(['phase-a-operational-acceptance','exact-v142-lineage','isolated-restore-and-rollback','physical-device-acceptance','installer-delivery-acceptance','five-formal-gates'])
});
const platforms=['main-windows-x64','windows-x64','android-arm64'];
const deny=()=>{throw Error('Release evidence not accepted')};
function keys(o,k){return o&&Object.getPrototypeOf(o)===Object.prototype&&Object.keys(o).join(',')===k.join(',')}
function parse(b){
 if(!Buffer.isBuffer(b)||!b.length||b.length>16384)deny();
 const v=JSON.parse(b.toString('utf8'));if(!b.equals(Buffer.from(JSON.stringify(v))))deny();return v;
}
export function reviewReleaseEvidence({manifestBytes,attestations,trustedReviewKeys,expectedCommit,installedSequence,now=Date.now(),syntheticOnly=false}={}){
 if(syntheticOnly!==true||!commit.test(expectedCommit??'')||!Number.isSafeInteger(installedSequence)||installedSequence<1||!Number.isSafeInteger(now)||!keys(trustedReviewKeys,roles)||!Array.isArray(attestations)||attestations.length!==2)deny();
 const m=parse(manifestBytes);
 if(!keys(m,['product','channel','commit','sequence','issuedAt','expiresAt','artifacts'])||m.product!==PRODUCT||m.channel!=='production'||m.commit!==expectedCommit||!Number.isSafeInteger(m.sequence)||m.sequence<=installedSequence||!Number.isSafeInteger(m.issuedAt)||!Number.isSafeInteger(m.expiresAt)||m.issuedAt>now||m.expiresAt<=now||m.expiresAt-m.issuedAt>86400000||!Array.isArray(m.artifacts)||m.artifacts.length!==3)deny();
 if(m.artifacts.some((a,i)=>!keys(a,['platform','sha256','signerCertificateSha256','bytes'])||a.platform!==platforms[i]||!sha.test(a.sha256??'')||!sha.test(a.signerCertificateSha256??'')||!Number.isSafeInteger(a.bytes)||a.bytes<1||a.bytes>500*1024*1024))deny();
 const reviewKeys=roles.map(role=>trustedReviewKeys[role]);
 if(reviewKeys.some(k=>k?.type!=='public'||k.asymmetricKeyType!=='ed25519')||reviewKeys[0].export({type:'spki',format:'der'}).equals(reviewKeys[1].export({type:'spki',format:'der'})))deny();
 const seen=new Set();
 for(const a of attestations){
  if(!keys(a,['role','statementBytes','signature'])||!roles.includes(a.role)||seen.has(a.role)||!Buffer.isBuffer(a.signature)||a.signature.length!==64||!Buffer.isBuffer(a.statementBytes)||!verify(null,a.statementBytes,trustedReviewKeys[a.role],a.signature))deny();
  const s=parse(a.statementBytes);
  if(!keys(s,['role','manifest','checks'])||s.role!==a.role||typeof s.manifest!=='string'||s.manifest!==manifestBytes.toString('base64url')||!keys(s.checks,requirements[a.role])||Object.values(s.checks).some(x=>!sha.test(x??'')))deny();
  seen.add(a.role);
 }
 return Object.freeze({product:PRODUCT,commit:m.commit,sequence:m.sequence,reviewState:'EVIDENCE_STRUCTURALLY_VERIFIED',reviewerCount:seen.size,artifactCount:3,productionReleaseEnabled:false,installAllowed:false,automaticUpdatesEnabled:false,requiresIndependentEvidenceInspection:true});
}
export {requirements as releaseEvidenceRequirements};
