// CORNHILL V33: authenticated academic offline-mark conflict PREVIEW.
// No database writes, finance operations, or auto replay. Requires calling handler
// to have authenticated staff, checked class/subject assignment and CSRF.
import { createHash } from 'node:crypto';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = value => typeof value === "string" && UUID.test(value);
const FINGERPRINT=/^[0-9a-f]{64}$/;
const MAX_PROPOSALS=100;
const MAX_COMMENT=600;

function plain(x){return x!==null && typeof x==='object' && !Array.isArray(x) && (Object.getPrototypeOf(x)===Object.prototype || Object.getPrototypeOf(x)===null)}
function fail(message){throw Object.assign(new Error(message),{code:'V33_INPUT_INVALID'});}
function normalizedScore(score){
  if(score==null) return null;
  if(typeof score!=='number' || !Number.isFinite(score) || score<0 || score>10000) fail('Invalid score');
  return score;
}
function normComment(s){
  if(s==null || s==='')return null;
  if(typeof s!=='string'||s.length>MAX_COMMENT)fail('Invalid comment');
  return s.trim()||null;
}
export function markBaselineFingerprint({assessmentId,classId,learnerId,subjectId,score,comment,maxScore,status}){
  for(const [k,v] of Object.entries({assessmentId,classId,learnerId,subjectId})){if(typeof v!=='string'||!UUID.test(v))fail('Invalid '+k);}
  const bytes=JSON.stringify(['CORNHILL-V33-ACADEMIC-MARK-V1',assessmentId.toLowerCase(),classId.toLowerCase(),learnerId.toLowerCase(),subjectId.toLowerCase(),normalizedScore(score),normComment(comment),normalizedScore(maxScore),status]);
  return createHash('sha256').update(bytes).digest('hex');
}
export function parseOfflinePreviewRequest(body){
 if(!plain(body)||Object.keys(body).some(k=>!['assessmentId','classId','proposals'].includes(k)))fail('Unexpected fields');
 if(!isUuid(body.assessmentId) || !isUuid(body.classId))fail('Invalid assessment/class');
 if(!Array.isArray(body.proposals)||body.proposals.length<1||body.proposals.length>MAX_PROPOSALS)fail('Invalid batch size');
 const pairSet=new Set(),opSet=new Set();
 const proposals=body.proposals.map((raw)=>{
   if(!plain(raw)||Object.keys(raw).some(k=>!['operationId','learnerId','subjectId','score','comment','baselineFingerprint'].includes(k)))fail('Unexpected proposal fields');
   for(const k of ['operationId','learnerId','subjectId'])if(!isUuid(raw[k]))fail('Invalid proposal identifier');
   if(typeof raw.baselineFingerprint!=='string'||!FINGERPRINT.test(raw.baselineFingerprint))fail('Baseline required');
   const pair=raw.learnerId.toLowerCase()+':'+raw.subjectId.toLowerCase(),op=raw.operationId.toLowerCase();
   if(pairSet.has(pair)||opSet.has(op))fail('Duplicate mark or operation');
   pairSet.add(pair);opSet.add(op);
   return {operationId:op,learnerId:raw.learnerId.toLowerCase(),subjectId:raw.subjectId.toLowerCase(),score:normalizedScore(raw.score),comment:normComment(raw.comment),baselineFingerprint:raw.baselineFingerprint};
 });
 return {assessmentId:body.assessmentId.toLowerCase(),classId:body.classId.toLowerCase(),proposals};
}
// Build immutable current-baseline responses from only the subjects the authenticated
// caller has already been permitted to see. No learner names, codes or comments leave.
export function getAuthorizedBaselines(details,subjectIds=null){
 if(!plain(details)||!plain(details.assessment)||!UUID.test(details.assessment.id??'') || !UUID.test(details.assessment.classId??''))fail('Unavailable assessment');
 const a=details.assessment;
 if(a.status!=='Open')return {assessmentId:a.id,classId:a.classId,assessmentStatus:a.status,baselines:[],canPreview:false};
 if(!Array.isArray(details.subjects)||!Array.isArray(details.learners))fail('Invalid record data');
 const allowedSubjects=new Set(details.subjects.map(x=>x.id.toLowerCase()));
 if(subjectIds)for(const k of [...allowedSubjects])if(!subjectIds.has(k))allowedSubjects.delete(k);
 const baselines=[];
 for(const l of details.learners){
   if(!UUID.test(l.id??'')||!Array.isArray(l.marks))fail('Invalid learner mark scope');
   for(const mark of l.marks){
     const subjectId=mark.subjectId?.toLowerCase();
     if(!subjectId||!allowedSubjects.has(subjectId))continue;
     baselines.push({learnerId:l.id,subjectId,
       baselineFingerprint:markBaselineFingerprint({assessmentId:a.id,classId:a.classId,learnerId:l.id,subjectId,score:mark.score,comment:mark.comment,maxScore:a.maxScore,status:a.status})});
   }
 }
 return {assessmentId:a.id,classId:a.classId,assessmentStatus:a.status,baselines,canPreview:true};
}
export function previewOfflineMarkChanges({details,request,authorizedSubjects}){
 const a=details?.assessment;
 if(!a || a.id.toLowerCase()!==request.assessmentId || a.classId.toLowerCase()!==request.classId)fail('Assessment mismatch');
 if(a.status!=='Open') return {operation:'PREVIEW_ONLY',assessmentId:a.id,canSubmit:false,reason:'ASSESSMENT_NOT_OPEN',results:[]};
 const baseline=getAuthorizedBaselines(details,authorizedSubjects);
 const lookup=new Map(baseline.baselines.map(x=>[x.learnerId.toLowerCase()+':'+x.subjectId.toLowerCase(),x.baselineFingerprint]));
 if(baseline.baselines.length>5000)fail('Too many marks in assessment');
 return {operation:'PREVIEW_ONLY',assessmentId:a.id,canSubmit:false,reason:'BACKEND_COMMIT_NOT_INTEGRATED',results:request.proposals.map(p=>{
   const current=lookup.get(p.learnerId+':'+p.subjectId);
   if(!current)return {operationId:p.operationId,state:'NOT_AUTHORIZED_OR_NOT_ENROLLED'};
   if(p.score===null || p.score>a.maxScore || Math.abs(p.score*100-Math.round(p.score*100))>1e-8)return {operationId:p.operationId,state:'INVALID_SCORE'};
   return {operationId:p.operationId,state:current===p.baselineFingerprint?'BASELINE_MATCH_PREVIEW_ONLY':'STALE_BASELINE_REVIEW_REQUIRED'};
 })};
}
