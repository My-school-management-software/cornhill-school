// CHS-SOFTWARE-001 additive V142 reconciliation adapter. No write or network path.
// Candidate only: the production caller must authenticate the approved device,
// revalidate the staff principal, and use a least-privilege PostgreSQL connection.
import {createHash} from 'node:crypto';
import {parseOfflineCommitRequest,offlineCommitDigest} from '../../security/v34-offline-mark-commit.mjs';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const sha=/^[a-f0-9]{64}$/;
const deny=()=>{throw new Error('V142 reconciliation denied')};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
// Canonical bytes deliberately match the V34 normalized request. The transport
// hash and the staff-bound V34 journal hash are DISTINCT and both are checked.
export function encodeV142Batch(body){
 const parsed=parseOfflineCommitRequest(body);
 if(![parsed.batchId,parsed.classId,parsed.assessmentId,...parsed.proposals.flatMap(p=>[p.operationId,p.learnerId,p.subjectId])].every(x=>uuid.test(x)))deny();
 const bytes=Buffer.from(JSON.stringify(parsed),'utf8');
 if(bytes.length>65536)deny();
 return bytes;
}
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
export function createV142RelayJournalReader({pool,syntheticOnly=false}={}){
 if(syntheticOnly!==true||typeof pool?.query!=='function')deny();
 return async ({staffId,body,operationId,operationDigest}={})=>{
  if(!uuid.test(staffId??'')||!uuid.test(operationId??'')||!sha.test(operationDigest??''))deny();
  const canonical=encodeV142Batch(body);
  try{
   // Reject reordered/altered/noncanonical transport content instead of attesting
   // to bytes that the installed V34 parser would normalize to another object.
   if(hash(canonical)!==operationDigest||hash(Buffer.from(JSON.stringify(body)))!==operationDigest)deny();
   const request=JSON.parse(canonical.toString('utf8'));
   if(request.batchId!==operationId)deny();
   const digest=offlineCommitDigest(request,staffId);
   const ops=request.proposals.map(p=>({operation_id:p.operationId,learner_id:p.learnerId,subject_id:p.subjectId}));
   const result=await pool.query(SQL,[operationId,staffId,request.assessmentId,request.classId,digest,ops.length,[...new Set(ops.map(p=>p.subject_id))],JSON.stringify(ops)]);
   if(!Array.isArray(result?.rows)||result.rows.length>1)deny();
   if(!result.rows.length)return Object.freeze({confirmed:false});
   const row=result.rows[0];
   const time=Number(row.journalTimeMs),observed=Number(row.observedTimeMs);
   if(row.batchId!==operationId||row.bodyDigest!==digest||row.appliedCount!==ops.length||!/^\d+$/.test(row.journalTimeMs)||!/^\d+$/.test(row.observedTimeMs)||!Number.isSafeInteger(time)||!Number.isSafeInteger(observed)||time<1||time>observed)deny();
   // V142 created_at is transaction-start time, not an exact commit timestamp.
   // A row visible to this independent read proves the transaction committed.
   // The existing receipt verifier rejects timestamps before device submission.
   return Object.freeze({confirmed:true,operationId,operationDigest,journalId:operationId,committedAt:time});
  }finally{canonical.fill(0)}
 };
}
