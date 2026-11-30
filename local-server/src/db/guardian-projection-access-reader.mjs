// CHS-SOFTWARE-001 candidate adapter for the existing local guardian access schema.
// Read only; not exposed as an HTTP endpoint. No production activation or cloud writes.
// approved_at is the existing approval-version marker; a future production
// migration should introduce a dedicated monotonic revision for every access change.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const deny=()=>{throw Error('Guardian access unavailable')};
const int=x=>typeof x==='string'&&/^[0-9]{1,16}$/.test(x)&&Number.isSafeInteger(Number(x))?Number(x):null;
export function createGuardianProjectionAccessReader(pool){
 if(typeof pool?.query!=='function')deny();
 return async function readAccess(guardianId,learnerId){
  if(typeof guardianId!=='string'||!UUID.test(guardianId)||typeof learnerId!=='string'||!UUID.test(learnerId))deny();
  const result=await pool.query(`
   SELECT a.guardian_account_id::text AS "guardianId", a.learner_id::text AS "learnerId",
          floor(extract(epoch FROM a.approved_at)*1000000)::bigint::text AS revision,
          floor(extract(epoch FROM statement_timestamp())*1000)::bigint::text AS "verifiedAt"
     FROM cornhill_auth.guardian_learner_access a
     JOIN cornhill_auth.guardian_accounts g ON g.id=a.guardian_account_id
     JOIN cornhill_school.learners l ON l.id=a.learner_id
    WHERE a.guardian_account_id=$1::uuid AND a.learner_id=$2::uuid
      AND a.access_status='approved' AND a.approved_at IS NOT NULL
      AND a.approved_at<=statement_timestamp() AND a.revoked_at IS NULL
      AND g.account_status='active' AND l.status<>'Archived'
      AND EXISTS(SELECT 1 FROM cornhill_school.guardian_contacts c
       WHERE c.learner_id=a.learner_id AND c.phone_e164=g.phone_e164 AND c.is_active=true)
  `,[guardianId,learnerId]);
  if(!Array.isArray(result?.rows)||result.rows.length!==1)return null;
  const row=result.rows[0],revision=int(row.revision),verifiedAt=int(row.verifiedAt);
  if(row.guardianId!==guardianId.toLowerCase()||row.learnerId!==learnerId.toLowerCase()||revision===null||revision<1||verifiedAt===null||Math.floor(revision/1000)>verifiedAt)return null;
  return Object.freeze({approved:true,guardianId:row.guardianId,learnerId:row.learnerId,revision,verifiedAt});
 };
}
