// Isolated compatibility bridge for the existing V142 journal.
// The installed V34 parser/digest must be supplied by the caller, not replaced.
// Reconciliation only: no commit function or production enable switch.
import {createHash} from 'node:crypto';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[a-f0-9]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const sha=/^[0-9a-f]{64}$/;
const hash=x=>createHash('sha256').update(x).digest('hex');
const deny=()=>{throw Error('V142 compatibility denied')};
const SQL=`SELECT b.batch_id::text AS "batchId", b.payload_sha256 AS "bodyDigest",
 b.applied_count::int AS "appliedCount", floor(extract(epoch FROM b.created_at)*1000)::bigint::text AS "journalTimeMs",
 floor(extract(epoch FROM statement_timestamp())*1000)::bigint::text AS "observedTimeMs"
 FROM cornhill_school.offline_mark_sync_batches b
 JOIN cornhill_school.assessments a ON a.id=b.assessment_id AND a.class_id=b.class_id
 JOIN cornhill_auth.staff_accounts s ON s.id=b.staff_id AND s.account_status='active'
 CROSS JOIN LATERAL cornhill_auth.staff_marks_scope($2::uuid,$4::uuid) scope
 WHERE b.batch_id=$1::uuid AND b.staff_id=$2::uuid AND b.assessment_id=$3::uuid
 AND b.class_id=$4::uuid AND b.payload_sha256=$5 AND b.applied_count=$6
 AND EXISTS(SELECT 1 FROM cornhill_auth.staff_role_assignments r
  JOIN cornhill_auth.staff_role_permissions p ON p.role_code=r.role_code
  WHERE r.staff_account_id=s.id AND r.role_code IN ('teacher','class_teacher','upper_primary_teacher','lower_primary_teacher','nursery_head')
  AND p.permission_code='academics.marks_enter')
 AND NOT EXISTS(SELECT 1 FROM cornhill_auth.staff_role_assignments r WHERE r.staff_account_id=s.id AND r.role_code='director')
 AND (scope.class_teacher IS TRUE OR NOT EXISTS(
  SELECT 1 FROM unnest($7::uuid[]) x(subject_id) WHERE NOT EXISTS(
   SELECT 1 FROM unnest(scope.subjects) y(subject_id) WHERE y.subject_id::text=x.subject_id::text)))
 AND (to_jsonb(a)->>'subject_id' IS NULL OR NOT EXISTS(
  SELECT 1 FROM unnest($7::uuid[]) x(subject_id) WHERE x.subject_id::text<>to_jsonb(a)->>'subject_id'))
 AND (SELECT count(*) FROM cornhill_school.offline_mark_sync_operations o WHERE o.batch_id=b.batch_id)=$6
 AND NOT EXISTS(SELECT 1 FROM jsonb_to_recordset($8::jsonb) AS expected(operation_id uuid,learner_id uuid,subject_id uuid)
  WHERE NOT EXISTS(SELECT 1 FROM cornhill_school.offline_mark_sync_operations o WHERE o.batch_id=b.batch_id
   AND o.operation_id=expected.operation_id AND o.learner_id=expected.learner_id AND o.subject_id=expected.subject_id))`;
export function createV142CompatibilityReader({pool,parseOfflineCommitRequest,offlineCommitDigest,syntheticOnly=false}={}){
 if(syntheticOnly!==true||typeof pool?.query!=='function'||typeof parseOfflineCommitRequest!=='function'||typeof offlineCommitDigest!=='function')deny();
 return async({staffId,body,operationId,operationDigest}={})=>{
  if(!uuid.test(staffId??'')||!uuid.test(operationId??'')||!sha.test(operationDigest??''))deny();
  const request=parseOfflineCommitRequest(body);
  if(!request||request.batchId!==operationId||![request.classId,request.assessmentId].every(x=>uuid.test(x??''))||!Array.isArray(request.proposals)||request.proposals.length<1||request.proposals.length>100)deny();
  const canonical=Buffer.from(JSON.stringify(request));
  try{
   if(canonical.length>65536||hash(canonical)!==operationDigest||hash(JSON.stringify(body))!==operationDigest)deny();
   const digest=offlineCommitDigest(request,staffId);
   if(!sha.test(digest??''))deny();
   const ops=request.proposals.map(p=>({operation_id:p.operationId,learner_id:p.learnerId,subject_id:p.subjectId}));
   if(ops.some(op=>!Object.values(op).every(x=>uuid.test(x??'')))||new Set(ops.map(op=>op.operation_id)).size!==ops.length||new Set(ops.map(op=>op.learner_id+':'+op.subject_id)).size!==ops.length)deny();
   const r=await pool.query(SQL,[operationId,staffId,request.assessmentId,request.classId,digest,ops.length,[...new Set(ops.map(p=>p.subject_id))],JSON.stringify(ops)]);
   if(!Array.isArray(r?.rows)||r.rows.length>1)deny();
   if(!r.rows.length)return Object.freeze({confirmed:false});
   const row=r.rows[0],t=Number(row.journalTimeMs),observed=Number(row.observedTimeMs);
   if(row.batchId!==operationId||row.bodyDigest!==digest||row.appliedCount!==ops.length||!Number.isSafeInteger(t)||!Number.isSafeInteger(observed)||t<1||t>observed)deny();
   // The journal records transaction start, not precise commit time. Visibility
   // from an independent statement is the confirmation; never infer from upload.
   return Object.freeze({confirmed:true,operationId,operationDigest,journalId:operationId,committedAt:t});
  }finally{canonical.fill(0)}
 };
}
