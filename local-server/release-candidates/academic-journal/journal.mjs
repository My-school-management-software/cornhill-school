// CHS-SOFTWARE-001: isolated rehearsal of a supervised authoritative mark batch.
// Never part of production migrations. No finance operations or remote posting.
import {randomUUID} from 'node:crypto';
import {operationDigest} from '../../src/sync/authoritative-receipt.mjs';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===[...k].sort().join(',');
const deny=()=>{throw Error('Reviewed academic batch denied')};
const score=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<=10000&&Math.abs(x*100-Math.round(x*100))<0.000001;
const comment=x=>x===null||(typeof x==='string'&&x.length<=300&&!/[\x00-\x1f\x7f]/.test(x));
function decode(bytes){
 const digest=operationDigest(bytes);
 const body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 if(!exact(body,['batchId','assessmentId','classId','proposals'])||![body.batchId,body.assessmentId,body.classId].every(x=>typeof x==='string'&&uuid.test(x))||!Array.isArray(body.proposals)||!body.proposals.length||body.proposals.length>500)deny();
 const seen=new Set();
 for(const x of body.proposals){
  if(!exact(x,['learnerId','subjectId','score','comment','expectedScore','expectedComment'])||!uuid.test(x.learnerId??'')||!uuid.test(x.subjectId??'')||!score(x.score)||!comment(x.comment)||!(x.expectedScore===null||score(x.expectedScore))||!comment(x.expectedComment)||(x.expectedScore===null&&x.expectedComment!==null))deny();
  const k=x.learnerId+':'+x.subjectId;if(seen.has(k))deny();seen.add(k);
 }
 return {body,digest};
}
export function createIsolatedAcademicJournal({pool,expectedTarget,syntheticOnly=false}={}){
 if(syntheticOnly!==true||typeof pool?.connect!=='function'||!/^cornhill_isolated_test_[a-f0-9]{32}$/.test(expectedTarget?.database??'')||!/^\d{10,20}$/.test(expectedTarget?.systemIdentifier??'')||typeof expectedTarget?.dataDirectory!=='string'||!Number.isInteger(expectedTarget?.serverPort))deny();
 async function checked(client){
  const r=await client.query("SELECT current_database() AS db, current_setting('server_version_num')::int AS version, current_setting('port')::int AS port, current_setting('data_directory') AS dir, (SELECT system_identifier::text FROM pg_control_system()) AS system");
  if(r.rows[0]?.db!==expectedTarget.database||Math.floor(r.rows[0]?.version/10000)!==17||r.rows[0]?.port!==expectedTarget.serverPort||r.rows[0]?.dir!==expectedTarget.dataDirectory||r.rows[0]?.system!==expectedTarget.systemIdentifier)deny();
 }
 async function permitted(c,staffId,classId){
  const r=await c.query(`SELECT EXISTS(SELECT 1 FROM cornhill_auth.staff_accounts s
  JOIN cornhill_auth.staff_role_assignments r ON r.staff_account_id=s.id
  JOIN cornhill_auth.staff_role_permissions p ON p.role_code=r.role_code
  JOIN cornhill_auth.staff_class_assignments a ON a.staff_account_id=s.id
  WHERE s.id=$1 AND s.account_status='active' AND r.role_code<>'director'
  AND p.permission_code='academics.marks_enter' AND a.class_id=$2 AND a.is_active=true
  AND NOT EXISTS(SELECT 1 FROM cornhill_auth.staff_role_assignments d WHERE d.staff_account_id=s.id AND d.role_code='director')) AS allowed`,[staffId,classId]);
  if(r.rows[0]?.allowed!==true)deny();
 }
 const view=r=>Object.freeze({confirmed:true,operationId:r.operation_id,operationDigest:r.digest,journalId:r.journal_id,committedAt:Number(r.committed_ms)});
 return Object.freeze({
  async applyReviewed({staffId,bytes,reviewed=false}={}){
   if(reviewed!==true||!uuid.test(staffId??''))deny();
   const {body,digest}=decode(bytes);
   const c=await pool.connect();
   try{
    await checked(c);await c.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
    await permitted(c,staffId,body.classId);
    // One assessment lock serializes mark submissions through the existing API.
    const a=(await c.query("SELECT class_id::text AS class_id,status,max_score::text AS maximum FROM cornhill_school.assessments WHERE id=$1 FOR UPDATE",[body.assessmentId])).rows[0];
    if(!a||a.class_id!==body.classId)deny();
    const prior=(await c.query('SELECT * FROM chs_academic_review.journal WHERE operation_id=$1',[body.batchId])).rows[0];
    if(prior){if(prior.staff_id!==staffId||prior.class_id!==body.classId||prior.assessment_id!==body.assessmentId||prior.digest!==digest)deny();await c.query('COMMIT');return view(prior);}
    if(a.status!=='Open')deny();
    for(const mark of body.proposals){
     if(mark.score>Number(a.maximum))deny();
     const row=(await c.query('SELECT score::text AS score,teacher_comment AS comment FROM cornhill_school.learner_marks WHERE assessment_id=$1 AND learner_id=$2 AND subject_id=$3 FOR UPDATE',[body.assessmentId,mark.learnerId,mark.subjectId])).rows[0];
     if((row?Number(row.score):null)!==mark.expectedScore||(row?row.comment:null)!==mark.expectedComment)deny();
     await c.query(`INSERT INTO cornhill_school.learner_marks(assessment_id,learner_id,class_id,subject_id,score,max_score,teacher_comment,entered_by_staff_id,updated_by_staff_id)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8)
     ON CONFLICT(assessment_id,learner_id,subject_id) DO UPDATE SET score=EXCLUDED.score,max_score=EXCLUDED.max_score,teacher_comment=EXCLUDED.teacher_comment,updated_by_staff_id=EXCLUDED.updated_by_staff_id,updated_at=now()`,
     [body.assessmentId,mark.learnerId,body.classId,mark.subjectId,mark.score,Number(a.maximum),mark.comment,staffId]);
    }
    const r=(await c.query(`INSERT INTO chs_academic_review.journal(operation_id,journal_id,staff_id,class_id,assessment_id,digest,committed_ms)
    VALUES($1,$2,$3,$4,$5,$6,floor(extract(epoch FROM clock_timestamp())*1000)::bigint) RETURNING *`,[body.batchId,randomUUID(),staffId,body.classId,body.assessmentId,digest])).rows[0];
    await c.query('COMMIT');return view(r);
   }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e}finally{c.release()}
  },
  async readConfirmedJournal({staffId,body,operationId,operationDigest:hash}={}){
   if(!uuid.test(staffId??'')||!uuid.test(operationId??'')||body?.batchId!==operationId||!uuid.test(body.classId??'')||!uuid.test(body.assessmentId??'')||!/^[a-f0-9]{64}$/.test(hash??''))deny();
   const c=await pool.connect();
   try{await checked(c);await permitted(c,staffId,body.classId);
    const r=(await c.query('SELECT * FROM chs_academic_review.journal WHERE operation_id=$1 AND staff_id=$2 AND class_id=$3 AND assessment_id=$4 AND digest=$5',[operationId,staffId,body.classId,body.assessmentId,hash])).rows[0];
    return r?view(r):Object.freeze({confirmed:false});
   }finally{c.release()}
  }
 });
}
