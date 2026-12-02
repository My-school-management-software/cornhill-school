// CORNHILL V34 isolated development candidate; NOT enabled in running school.
// A commit request must contain one unique batch UUID, and all marks must match V33 baselines.
import { createHash } from 'node:crypto';
import { parseOfflinePreviewRequest, previewOfflineMarkChanges } from './v33-offline-mark-preview.mjs';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export class OfflineSyncInputError extends Error { constructor(){super('Invalid offline academic synchronization request.');this.code='V34_INPUT_INVALID';} }
export class OfflineSyncConflict extends Error { constructor(reason='STALE_BASELINE_REVIEW_REQUIRED'){super('An offline mark changed or is not available.');this.code='V34_CONFLICT';this.reason=reason;} }
export function parseOfflineCommitRequest(body){
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(x=>!['batchId','assessmentId','classId','proposals'].includes(x))||(typeof body.batchId!=='string'||!UUID.test(body.batchId)))throw new OfflineSyncInputError();
  let parsed;try{parsed=parseOfflinePreviewRequest({assessmentId:body.assessmentId,classId:body.classId,proposals:body.proposals});}catch{throw new OfflineSyncInputError();}
  for(const row of parsed.proposals){
    // A decimal representable with max two places (same precision as numeric(7,2)).
    if(row.score===null||!Number.isInteger(Math.round(row.score*100))||Math.abs(row.score*100-Math.round(row.score*100))>1e-8)throw new OfflineSyncInputError();
  }
  return Object.freeze({...parsed,batchId:body.batchId.toLowerCase()});
}
export function offlineCommitDigest(request,staffId){
  if(typeof staffId!=='string'||!UUID.test(staffId))throw new OfflineSyncInputError();
  const bytes=JSON.stringify(['CORNHILL-V34-COMMIT-V1',staffId.toLowerCase(),request.batchId,request.assessmentId,request.classId,
    request.proposals.map(p=>[p.operationId,p.learnerId,p.subjectId,p.score,p.comment,p.baselineFingerprint])]);
  return createHash('sha256').update(bytes).digest('hex');
}
export function checkOfflineCommitPlan({details,request,authorizedSubjects=null}){
  const preview=previewOfflineMarkChanges({details,request,authorizedSubjects});
  if(preview.reason!=='BACKEND_COMMIT_NOT_INTEGRATED')return {status:'CONFLICT',reasons:[preview.reason],results:preview.results};
  const errors=preview.results.filter(x=>x.state!=='BASELINE_MATCH_PREVIEW_ONLY');
  if(errors.length)return {status:'CONFLICT',reasons:[...new Set(errors.map(x=>x.state))],results:preview.results};
  return {status:'READY',count:request.proposals.length};
}
