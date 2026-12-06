import assert from "node:assert/strict";
import { auditFixtureParity } from "./hybrid-parity-audit.mjs";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { readIsolatedTestDatabaseTarget, readLocalDatabaseConfig } from "../src/db/config.mjs";
import { assertIsolatedPostgresServerIdentity, migrationChecksum, prepareTransactionalMigration, sortMigrationFiles } from "../src/db/migrations.mjs";
import { createSyntheticFullTransferPackage } from "./create-synthetic-full-transfer-package.mjs";
import { ensureIsolatedTransferTestRoles } from "./ensure-isolated-transfer-test-roles.mjs";
import { importLearnerTransferStage } from "./import-learner-transfer.mjs";
import { importSchoolConfigurationStage } from "./import-school-configuration.mjs";
import { importStaffStage } from "./import-staff-stage.mjs";
import { importAcademicHistoryStage } from "./import-academic-history-stage.mjs";
import { importFinanceStage } from "./import-finance-stage.mjs";
import { importHistoricalTransferStage } from "./import-historical-transfer-stage.mjs";
import { verifyRestoredSchoolWorkflows } from "./verify-restored-school-workflows.mjs";
import { verifySchoolServicesWorkflows } from "./verify-school-services-workflows.mjs";
import { verifyRestrictedSchoolExport } from "./verify-isolated-restricted-school-export.mjs";
import { verifyHostedRecoveryImport } from "./verify-isolated-hosted-recovery-import.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { Pool } = pg;
const quoteDatabase = name => {
  if (!/^cornhill_isolated_test_[a-f0-9]{32}$/.test(name)) throw new Error("Scratch database name failed the isolated naming rule.");
  return `"${name}"`;
};
let phase = "isolated PostgreSQL identity";

async function verifyLearnerTransferBatch(client, packageData) {
  const [first, second] = packageData.learners;
  const counts = async () => (await client.query(`SELECT
    (SELECT count(*)::int FROM cornhill_school.learners) AS learners,
    (SELECT count(*)::int FROM cornhill_school.guardian_contacts) AS guardians,
    (SELECT count(*)::int FROM cornhill_school.data_transfer_batches WHERE stage='learners_guardians') AS batches`)).rows[0];
  const before = await counts();
  await client.query("SELECT set_config('cornhill.rehearsal_learner_reject', $1, false)", [second.id]);
  await client.query(`CREATE FUNCTION pg_temp.reject_synthetic_transfer_learner() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.source_record_id::text = current_setting('cornhill.rehearsal_learner_reject') THEN
        RAISE EXCEPTION 'forced synthetic learner failure';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER test_reject_synthetic_transfer_learner BEFORE INSERT ON cornhill_school.learners
    FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_synthetic_transfer_learner()`);
  await client.query("BEGIN");
  await assert.rejects(importLearnerTransferStage(client, packageData), /forced synthetic learner failure/);
  await client.query("ROLLBACK");
  await client.query("DROP TRIGGER test_reject_synthetic_transfer_learner ON cornhill_school.learners");
  assert.deepEqual(await counts(), before, "a failed learner batch leaves no learners, guardians or batch");

  // Treat the first successful response as lost, then attempt the same package again.
  await client.query("BEGIN");
  await importLearnerTransferStage(client, packageData);
  await client.query("COMMIT");
  const committed = await counts();
  await client.query("BEGIN");
  await assert.rejects(importLearnerTransferStage(client, packageData), /Database reconciliation found conflicts/);
  await client.query("ROLLBACK");
  assert.deepEqual(await counts(), committed);

  const classes = new Map(packageData.classes.map(row => [row.id, row.local_class_code]));
  const sourceById = new Map(packageData.learners.map(row => [row.id, row]));
  const { rows } = await client.query(`SELECT learner.source_record_id::text AS source_id, learner.pupil_code,
    learner.first_name, learner.middle_name, learner.last_name, class.class_code
    FROM cornhill_school.learners learner LEFT JOIN cornhill_school.classes class ON class.id=learner.class_id
    WHERE learner.source_record_id=ANY($1::uuid[])`, [[...sourceById.keys()]]);
  assert.equal(rows.length, packageData.learners.length);
  for (const row of rows) {
    const source = sourceById.get(row.source_id);
    assert.deepEqual([row.pupil_code, row.first_name, row.middle_name, row.last_name, row.class_code],
      [source.admission_number, source.first_name, source.middle_name ?? null, source.last_name, classes.get(source.class_id) ?? null]);
  }
  const linkedGuardians = await client.query(`SELECT count(*)::int AS count
    FROM cornhill_school.guardian_contacts contact
    JOIN cornhill_school.learners learner ON learner.id=contact.learner_id
    WHERE learner.source_record_id=$1::uuid`, [first.id]);
  assert.ok(linkedGuardians.rows[0].count > 0);
  const audit = await client.query(`SELECT event.event_code FROM cornhill_school.data_transfer_batch_events event
    JOIN cornhill_school.data_transfer_batches batch ON batch.id=event.batch_id
    WHERE batch.stage='learners_guardians' AND batch.manifest_sha256=$1 AND batch.status='committed'
    ORDER BY event.event_code`, [packageData.digest]);
  assert.deepEqual(audit.rows.map(row => row.event_code), ["committed", "started"]);
  return { exactLearnerRows: rows.length, rollback: true, duplicateReplayBlocked: true, guardianAssociation: true, auditRecorded: true };
}

async function assertNativeSourceRows(client, data) {
  const groups = [
    { stage: data.attendancePayrollStage, collections: [
      ["attendanceEvents","legacy.staff_attendance_events","staff_attendance_transfer_history"],
      ["attendanceDays","legacy.staff_attendance_days","staff_attendance_transfer_history"],
      ["attendanceAdjustments","legacy.staff_attendance_adjustments","staff_attendance_transfer_history"],
      ["attendanceReviews","legacy.staff_attendance_reviews","staff_attendance_transfer_history"],
      ["leaveRequests","legacy.staff_leave_requests","staff_leave_transfer_history"],
      ["leaveBalanceEntries","legacy.staff_leave_balance_entries","staff_leave_transfer_history"],
      ["payrollPeriods","legacy.payroll_periods","payroll_transfer_history"],
      ["payrollRuns","legacy.payroll_runs","payroll_transfer_history"],
      ["payrollLines","legacy.payroll_lines","payroll_transfer_history"],
      ["payrollItems","legacy.payroll_line_items","payroll_transfer_history"],
      ["disbursements","legacy.payroll_disbursements","payroll_transfer_history"],
      ["prepSessions","legacy.staff_prep_sessions","staff_attendance_transfer_history"],
      ["prepAssignments","legacy.staff_prep_assignments","staff_attendance_transfer_history"],
      ["prepAttendance","legacy.staff_scheduled_session_attendance","staff_attendance_transfer_history"]
    ] },
    { stage: data.communicationStage, collections: [
      ["parentMessages","legacy.parent_messages","school_communications_transfer_history"],
      ["staffGroups","legacy.staff_groups","school_communications_transfer_history"],
      ["staffMessages","legacy.staff_messages","school_communications_transfer_history"],
      ["staffGroupMembers","legacy.staff_group_members","school_communications_transfer_history"],
      ["schoolApps","legacy.school_app_catalog","school_communications_transfer_history"],
      ["notificationPreferences","legacy.notification_preferences","school_communications_transfer_history"],
      ["consents","legacy.guardian_communication_consents","school_communications_transfer_history"],
      ["settings","legacy.school_settings","school_settings_transfer_history"]
    ] }
  ];
  let verified = 0;
  for (const group of groups) for (const [collection,entity,table] of group.collections) {
    for (const original of group.stage[collection]) {
      const sourceId=String(original.id??original.key);
      const result=await client.query(`SELECT id::text,source_payload_sha256,source_payload
        FROM cornhill_school.${table}
        WHERE source_system='supabase' AND source_project_ref=$1 AND source_entity=$2 AND source_record_id=$3`,
      [data.manifest.sourceProjectRef,entity,sourceId]);
      assert.equal(result.rowCount,1,`${table} must contain each source row once`);
      const hash=createHash("sha256").update(JSON.stringify(original),"utf8").digest("hex");
      assert.equal(result.rows[0].source_payload_sha256,hash);
      assert.deepEqual(result.rows[0].source_payload,original);
      const link=await client.query(`SELECT target_table,target_record_id::text,source_record_sha256
        FROM cornhill_school.data_transfer_record_links
        WHERE source_system='supabase' AND source_project_ref=$1 AND source_entity=$2 AND source_record_id=$3`,
      [data.manifest.sourceProjectRef,entity,sourceId]);
      assert.equal(link.rowCount,1);
      assert.equal(link.rows[0].target_table,table);
      assert.equal(link.rows[0].target_record_id,result.rows[0].id);
      assert.equal(link.rows[0].source_record_sha256,hash);
      verified++;
    }
  }
  return verified;
}

async function applyMigration(client, file, verifiedScratch, recordLedger = false) {
  let source = await readFile(resolve(ROOT, "migrations", file), "utf8");
  const publishedChecksum = recordLedger ? migrationChecksum(source) : null;
  const legacyDatabaseGrants = {
    "004_local_auth_runtime_role.sql":"f42c39ea84e57ab726a462b158b2ec879e62e331f52e25c911c3d190789a02e1",
    "010_local_finance_payment_posting.sql":"cf43a4d218ea910480527c93efa8b87f4cec0c2bd3c4ac24281edd18af6976fa"
  };
  if (verifiedScratch && Object.hasOwn(legacyDatabaseGrants,file) && /ON DATABASE cornhill_local\b/.test(source)) {
    assert.equal(createHash("sha256").update(source).digest("hex"),legacyDatabaseGrants[file]);
    assert.match(verifiedScratch,/^cornhill_isolated_test_[a-f0-9]{32}$/);
    source=source.replaceAll("ON DATABASE cornhill_local","ON DATABASE "+quoteDatabase(verifiedScratch));
  }
  await client.query("BEGIN");
  try {
    await client.query(prepareTransactionalMigration(source));
    if (recordLedger) await client.query('INSERT INTO cornhill_meta.schema_migrations(migration_name,checksum) VALUES($1,$2)',
      [basename(file,'.sql'),publishedChecksum]);
    await client.query("COMMIT");
  }
  catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
}

async function preparePilotSchema(client, files, scratch, { ledger = false } = {}) {
  if (ledger) await client.query(`CREATE SCHEMA cornhill_meta; REVOKE ALL ON SCHEMA cornhill_meta FROM PUBLIC;
    CREATE TABLE cornhill_meta.schema_migrations (migration_name text PRIMARY KEY,
      checksum varchar(64) NOT NULL CHECK (checksum ~ '^[0-9a-f]{64}$'), applied_at timestamptz NOT NULL DEFAULT now())`);
  for (const file of files) {
    if (file.startsWith("141_")) {
      for (const name of ["local_staff_activation.review.sql", "local_staff_access_correction.review.sql",
        "local_staff_security_016.review.sql", "local_staff_teaching_017.review.sql"]) {
        await client.query(await readFile(resolve(ROOT, "docs", "sql", name), "utf8"));
      }
    }
    phase = "disposable schema migration " + file.slice(0, 3);
    await applyMigration(client, file, scratch, ledger);
  }
}

async function verifySyntheticLearnerLifecycle(client, data) {
  const actorId=randomUUID();
  const targetLearner=await client.query("SELECT id::text FROM cornhill_school.learners WHERE source_record_id=$1::uuid",[data.learnerPackage.learners[0].id]);
  assert.equal(targetLearner.rowCount,1,"lifecycle fixture source identity must map to one local learner");
  const learnerId=targetLearner.rows[0].id;
  await client.query(`INSERT INTO cornhill_auth.staff_accounts
    (id,username,username_normalized,password_hash,account_status,must_change_password)
    VALUES($1::uuid,'ci-lifecycle-director','ci-lifecycle-director','$argon2id$synthetic-only','active',false)`,[actorId]);
  await client.query(`INSERT INTO cornhill_school.staff_profiles
    (staff_account_id,staff_number,legal_name,job_title,employment_status)
    VALUES($1::uuid,'CI-LIFECYCLE','Synthetic Lifecycle Reviewer','Director','Active')`,[actorId]);
  await client.query("INSERT INTO cornhill_auth.staff_role_assignments(staff_account_id,role_code) VALUES($1::uuid,'director')",[actorId]);
  await client.query(`INSERT INTO cornhill_auth.staff_role_permissions(role_code,permission_code,granted_by_staff_id)
    VALUES('director','learners.status_manage',$1::uuid)`,[actorId]);
  const execution=await client.query(`SELECT has_function_privilege('cornhill_auth_api',
      'cornhill_school.withdraw_local_learner(uuid,uuid,date,text)','EXECUTE') AS auth_withdraw,
      has_function_privilege('cornhill_auth_api',
      'cornhill_school.readmit_local_learner(uuid,uuid,uuid,date,text)','EXECUTE') AS auth_readmit,
      has_function_privilege('cornhill_finance_api',
      'cornhill_school.withdraw_local_learner(uuid,uuid,date,text)','EXECUTE') AS finance_withdraw`);
  assert.deepEqual(execution.rows[0],{auth_withdraw:true,auth_readmit:true,finance_withdraw:false});

  const active=await client.query(`SELECT learner.pupil_code,period.id AS period_id,period.admission_date::text AS admission_date,
      timezone('Africa/Kampala',now())::date::text AS today
    FROM cornhill_school.learners learner
    JOIN cornhill_school.enrolment_periods period ON period.learner_id=learner.id AND period.status='Active'
    WHERE learner.id=$1::uuid AND learner.status='Active'`,[learnerId]);
  assert.equal(active.rowCount,1,"lifecycle fixture must have one active synthetic enrolment");
  assert.ok(active.rows[0].admission_date<=active.rows[0].today,"synthetic admission must not be future dated");
  const permanentCode=active.rows[0].pupil_code, effectiveDate=active.rows[0].today;
  await client.query("SET ROLE cornhill_auth_api");
  const withdrawn=await client.query("SELECT cornhill_school.withdraw_local_learner($1::uuid,$2::uuid,$3::date,$4) AS result",
    [actorId,learnerId,effectiveDate,"Synthetic lifecycle withdrawal test"]);
  await client.query("RESET ROLE");
  assert.equal(withdrawn.rows[0].result.status,"Withdrawn");
  assert.equal(withdrawn.rows[0].result.pupilCode,permanentCode);
  const closed=await client.query(`SELECT status,exit_date::text AS exit_date FROM cornhill_school.enrolment_periods WHERE id=$1::uuid`,[active.rows[0].period_id]);
  assert.deepEqual(closed.rows[0],{status:"Withdrawn",exit_date:effectiveDate});
  await client.query("SET ROLE cornhill_auth_api");
  await client.query("BEGIN");
  await client.query("SAVEPOINT lifecycle_duplicate_withdraw");
  await assert.rejects(client.query("SELECT cornhill_school.withdraw_local_learner($1::uuid,$2::uuid,$3::date,$4)",[actorId,learnerId,effectiveDate,"Synthetic duplicate withdrawal"]),error=>error.code==="23514");
  await client.query("ROLLBACK TO SAVEPOINT lifecycle_duplicate_withdraw");
  await client.query("RELEASE SAVEPOINT lifecycle_duplicate_withdraw");
  await client.query("COMMIT");
  await client.query("RESET ROLE");

  const nextClass=await client.query("SELECT id::text FROM cornhill_school.classes WHERE class_code='P1' AND is_active=true");
  assert.equal(nextClass.rowCount,1,"synthetic P.1 class required for lifecycle class-change check");
  const nextClassId=nextClass.rows[0].id;
  await client.query("SET ROLE cornhill_auth_api");
  const readmitted=await client.query("SELECT cornhill_school.readmit_local_learner($1::uuid,$2::uuid,$3::uuid,$4::date,$5) AS result",
    [actorId,learnerId,nextClassId,effectiveDate,"Synthetic lifecycle readmission test"]);
  await client.query("RESET ROLE");
  assert.equal(readmitted.rows[0].result.status,"Active");
  assert.equal(readmitted.rows[0].result.pupilCode,permanentCode);
  const periods=await client.query(`SELECT id::text,status,class_id::text AS class_id,previous_period_id::text AS previous_period_id
    FROM cornhill_school.enrolment_periods WHERE learner_id=$1::uuid ORDER BY created_at,id`,[learnerId]);
  assert.equal(periods.rowCount,2);
  assert.equal(periods.rows[0].status,"Withdrawn");
  assert.equal(periods.rows[1].status,"Active");
  assert.equal(periods.rows[1].previous_period_id,periods.rows[0].id);
  assert.equal(periods.rows[1].class_id,nextClassId);
  const identity=await client.query("SELECT pupil_code,status,class_id::text AS class_id FROM cornhill_school.learners WHERE id=$1::uuid",[learnerId]);
  assert.deepEqual(identity.rows[0],{pupil_code:permanentCode,status:"Active",class_id:nextClassId});
  const eventCount=await client.query("SELECT count(*)::integer AS count FROM cornhill_school.admission_events WHERE learner_id=$1::uuid AND event_code IN ('status_changed','re_admitted')",[learnerId]);
  assert.equal(eventCount.rows[0].count,2);
  await client.query("SET ROLE cornhill_auth_api");
  await client.query("BEGIN");
  await client.query("SAVEPOINT lifecycle_duplicate_readmission");
  await assert.rejects(client.query("SELECT cornhill_school.readmit_local_learner($1::uuid,$2::uuid,$3::uuid,$4::date,$5)",[actorId,learnerId,nextClassId,effectiveDate,"Synthetic duplicate readmission"]),error=>error.code==="23514");
  await client.query("ROLLBACK TO SAVEPOINT lifecycle_duplicate_readmission");
  await client.query("RELEASE SAVEPOINT lifecycle_duplicate_readmission");
  await client.query("COMMIT");
  await client.query("RESET ROLE");

  const scopedActor=randomUUID();
  await client.query(`INSERT INTO cornhill_auth.staff_accounts
    (id,username,username_normalized,password_hash,account_status,must_change_password)
    VALUES($1::uuid,'ci-lifecycle-teacher','ci-lifecycle-teacher','$argon2id$synthetic-only','active',false)`,[scopedActor]);
  await client.query(`INSERT INTO cornhill_school.staff_profiles(staff_account_id,staff_number,legal_name,job_title,employment_status)
    VALUES($1::uuid,'CI-LIFECYCLE-T','Synthetic Lifecycle Teacher','Teacher','Active')`,[scopedActor]);
  await client.query("INSERT INTO cornhill_auth.staff_role_assignments(staff_account_id,role_code) VALUES($1::uuid,'class_teacher')",[scopedActor]);
  await client.query("SET ROLE cornhill_auth_api");
  await client.query("BEGIN");
  await client.query("SAVEPOINT lifecycle_permission_denial");
  await assert.rejects(client.query("SELECT cornhill_school.withdraw_local_learner($1::uuid,$2::uuid,$3::date,$4)",[scopedActor,learnerId,effectiveDate,"Synthetic missing-permission denial"]),error=>error.code==="42501");
  await client.query("ROLLBACK TO SAVEPOINT lifecycle_permission_denial");
  await client.query("RELEASE SAVEPOINT lifecycle_permission_denial");
  await client.query("COMMIT");
  await client.query("RESET ROLE");
  await client.query("INSERT INTO cornhill_auth.staff_role_permissions(role_code,permission_code,granted_by_staff_id) VALUES('class_teacher','learners.status_manage',$1::uuid)",[scopedActor]);
  await client.query("SET ROLE cornhill_auth_api");
  await client.query("BEGIN");
  await client.query("SAVEPOINT lifecycle_class_scope");
  await assert.rejects(client.query("SELECT cornhill_school.withdraw_local_learner($1::uuid,$2::uuid,$3::date,$4)",[scopedActor,learnerId,effectiveDate,"Synthetic unauthorized class scope"]),error=>error.code==="42501");
  await client.query("ROLLBACK TO SAVEPOINT lifecycle_class_scope");
  await client.query("RELEASE SAVEPOINT lifecycle_class_scope");
  await client.query("COMMIT");
  await client.query("RESET ROLE");

  await client.query("SET ROLE cornhill_auth_api");
  await client.query("BEGIN");
  await client.query("SELECT cornhill_school.withdraw_local_learner($1::uuid,$2::uuid,$3::date,$4)",[actorId,learnerId,effectiveDate,"Synthetic rollback verification"]);
  await client.query("ROLLBACK");
  await client.query("RESET ROLE");
  const afterRollback=await client.query("SELECT status,(SELECT count(*)::integer FROM cornhill_school.admission_events WHERE learner_id=$1::uuid AND event_code IN ('status_changed','re_admitted')) AS events FROM cornhill_school.learners WHERE id=$1::uuid",[learnerId]);
  assert.deepEqual(afterRollback.rows[0],{status:"Active",events:2});
  return {withdrawals:1,readmissions:1,duplicateWritesPrevented:2,permissionDenials:1,classScopeDenials:1,callerRollbackPreserved:true};
}

async function verifySyntheticAdmissionEnquiries(client,data) {
  const actorId=randomUUID(),deniedActorId=randomUUID(),requestKey=randomUUID(),failedRequestKey=randomUUID();
  const babyClass = data.learnerPackage.classes.find(row => row.local_class_code === "BABY");
  const applicant = data.learnerPackage.learners.find((row, index) =>
    index > 0 && row.status === "Active" && row.class_id === babyClass?.id);
  assert.ok(applicant, "The synthetic package requires an active Nursery admission candidate.");
  const syntheticLearner=await client.query(`SELECT learner.id::text,learner.pupil_code FROM cornhill_school.learners learner
    JOIN cornhill_school.classes class ON class.id=learner.class_id
    WHERE learner.source_record_id=$1::uuid AND learner.status='Active' AND class.class_code='BABY'`,[applicant.id]);
  assert.equal(syntheticLearner.rowCount,1,"admission conversion target must be a synthetic active learner");
  await client.query(`INSERT INTO cornhill_auth.staff_accounts
    (id,username,username_normalized,password_hash,account_status,must_change_password)
    VALUES($1::uuid,$2,$2,'$argon2id$synthetic-only','active',false)`,[actorId,"ci-admission-reviewer-"+actorId.slice(0,8)]);
  await client.query(`INSERT INTO cornhill_school.staff_profiles
    (staff_account_id,staff_number,legal_name,job_title,employment_status)
    VALUES($1::uuid,$2,'Synthetic Admissions Reviewer','Director','Active')`,[actorId,"CI-ADM-"+actorId.slice(0,12).toUpperCase()]);
  await client.query("INSERT INTO cornhill_auth.staff_role_assignments(staff_account_id,role_code) VALUES($1::uuid,'director')",[actorId]);
  await client.query(`INSERT INTO cornhill_auth.staff_role_permissions(role_code,permission_code,granted_by_staff_id)
    VALUES('director','admissions.enquiries_read',$1::uuid) ON CONFLICT (role_code,permission_code) DO NOTHING`,[actorId]);
  await client.query(`INSERT INTO cornhill_auth.staff_accounts
    (id,username,username_normalized,password_hash,account_status,must_change_password)
    VALUES($1::uuid,$2,$2,'$argon2id$synthetic-only','active',false)`,[deniedActorId,"ci-admission-no-permission-"+deniedActorId.slice(0,8)]);
  await client.query(`INSERT INTO cornhill_school.staff_profiles
    (staff_account_id,staff_number,legal_name,job_title,employment_status)
    VALUES($1::uuid,$2,'Synthetic Admissions Teacher','Teacher','Active')`,[deniedActorId,"CI-ADMT-"+deniedActorId.slice(0,12).toUpperCase()]);
  await client.query("INSERT INTO cornhill_auth.staff_role_assignments(staff_account_id,role_code) VALUES($1::uuid,'teacher')",[deniedActorId]);

  await client.query("SET ROLE cornhill_auth_api");
  const classes=await client.query("SELECT * FROM cornhill_school.admissions_list_enquiry_classes($1::uuid)",[actorId]);
  assert.equal(classes.rowCount,10,"the authorised admissions role sees the active school class list");
  const checkPrivilege=await client.query(`SELECT
    has_function_privilege('cornhill_auth_api','cornhill_school.admissions_list_enquiries(uuid,text,text)','EXECUTE') AS can_list,
    has_function_privilege('cornhill_auth_api','cornhill_school.admissions_create_enquiry(uuid,uuid,text,text,text,text,text,text,text)','EXECUTE') AS can_create,
    has_function_privilege('cornhill_finance_api','cornhill_school.admissions_list_enquiries(uuid,text,text)','EXECUTE') AS finance_can_list`);
  assert.deepEqual(checkPrivilege.rows[0],{can_list:true,can_create:true,finance_can_list:false});

  const input=[actorId,requestKey,"Synthetic Admissions Applicant","BABY","Synthetic Parent","+256700000001","parent@example.test","Phone","Synthetic first enquiry"];
  const createSql="SELECT cornhill_school.admissions_create_enquiry($1::uuid,$2::uuid,$3::text,$4::text,$5::text,$6::text,$7::text,$8::text,$9::text) AS id";
  const first=await client.query(createSql,input);
  const replay=await client.query(createSql,input);
  assert.equal(replay.rows[0].id,first.rows[0].id,"replaying an identical intake request returns the original enquiry");
  const conflictingInput = [...input];
  conflictingInput[8] = "Different payload";
  await assert.rejects(client.query(createSql,conflictingInput),error=>error.code==="23505");
  const pending=await client.query("SELECT * FROM cornhill_school.admissions_list_enquiries($1::uuid,NULL,NULL)",[actorId]);
  const recorded=pending.rows.find(row=>row.id===first.rows[0].id);
  assert.ok(recorded,"the new enquiry appears through the authorised list function");
  assert.equal(recorded.status,"Pending");assert.equal(recorded.class_applied,"Baby");assert.equal(recorded.history.length,1);

  const reviewSql="SELECT cornhill_school.admissions_review_enquiry($1::uuid,$2::uuid,$3::text,$4::text,$5::text) AS id";
  await client.query(reviewSql,[actorId,first.rows[0].id,"Contacted","Synthetic call completed",null]);
  await client.query(reviewSql,[actorId,first.rows[0].id,"Contacted","Synthetic call completed",null]);
  let followed=await client.query("SELECT * FROM cornhill_school.admissions_list_enquiries($1::uuid,NULL,NULL)",[actorId]);
  let current=followed.rows.find(row=>row.id===first.rows[0].id);
  assert.equal(current.status,"Contacted");assert.equal(current.history.length,2,"replaying the same review does not duplicate history");
  await assert.rejects(client.query(reviewSql,[actorId,first.rows[0].id,"Registered",null,syntheticLearner.rows[0].pupil_code]),error=>error.code==="23514");
  await client.query(reviewSql,[actorId,first.rows[0].id,"Approved for admission","Synthetic visit completed",null]);
  await client.query(reviewSql,[actorId,first.rows[0].id,"Registered","Synthetic learner registration matched",syntheticLearner.rows[0].pupil_code]);
  await client.query(reviewSql,[actorId,first.rows[0].id,"Registered","Synthetic learner registration matched",syntheticLearner.rows[0].pupil_code]);
  followed=await client.query("SELECT * FROM cornhill_school.admissions_list_enquiries($1::uuid,NULL,NULL)",[actorId]);
  current=followed.rows.find(row=>row.id===first.rows[0].id);
  assert.equal(current.status,"Registered");assert.equal(current.learner_id,syntheticLearner.rows[0].id);
  assert.equal(current.history.length,4,"create, contact, approval, and registration have one event each");
  assert.equal(current.history.at(-1).linkedLearnerId,syntheticLearner.rows[0].id);

  await assert.rejects(client.query("SELECT * FROM cornhill_school.admissions_list_enquiries($1::uuid,NULL,NULL)",[deniedActorId]),error=>error.code==="42501");
  await assert.rejects(client.query("SELECT count(*) FROM cornhill_school.admission_enquiries"),error=>error.code==="42501");
  await client.query("RESET ROLE");

  const event=await client.query("SELECT id::text FROM cornhill_school.admission_enquiry_events WHERE enquiry_id=$1::uuid ORDER BY occurred_at,id LIMIT 1",[first.rows[0].id]);
  assert.equal(event.rowCount,1);
  await assert.rejects(client.query("UPDATE cornhill_school.admission_enquiry_events SET review_note='tampered' WHERE id=$1::uuid",[event.rows[0].id]),error=>error.code==="23514");
  await assert.rejects(client.query("DELETE FROM cornhill_school.admission_enquiry_events WHERE id=$1::uuid",[event.rows[0].id]),error=>error.code==="23514");

  await client.query(`CREATE FUNCTION pg_temp.reject_synthetic_admission_event() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'forced synthetic admission audit failure'; END $$;
    CREATE TRIGGER test_reject_synthetic_admission_event BEFORE INSERT ON cornhill_school.admission_enquiry_events
    FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_synthetic_admission_event()`);
  await client.query("SET ROLE cornhill_auth_api");
  await client.query("BEGIN");
  await assert.rejects(client.query(createSql,[actorId,failedRequestKey,"Rollback Applicant","BABY","Rollback Parent","+256700000002",null,"Phone","Synthetic forced rollback"]));
  await client.query("ROLLBACK");
  await client.query("RESET ROLE");
  await client.query("DROP TRIGGER test_reject_synthetic_admission_event ON cornhill_school.admission_enquiry_events");
  const rollbackCheck=await client.query(`SELECT count(*)::integer AS count FROM cornhill_school.admission_enquiries WHERE intake_request_key=$1::uuid`,[failedRequestKey]);
  assert.equal(rollbackCheck.rows[0].count,0,"a failed audit insert rolls the enquiry back as one transaction");
  return{created:1,requestReplaySafe:true,statusHistoryEvents:current.history.length,registeredLearnerLinked:true,
    noPermissionDenied:true,directTableReadDenied:true,auditAppendOnly:true,forcedFailureRolledBack:true};
}

async function verify() {
  const target = readIsolatedTestDatabaseTarget();
  if (!target || process.env.CORNHILL_DB_TARGET !== "isolated-test") throw new Error("An explicit isolated-test PostgreSQL target is required.");
  const config = readLocalDatabaseConfig();
  const financeBrowserOnly = process.argv.includes("--finance-browser-only");
  const trashBrowserOnly = process.argv.includes("--trash-browser-only");
  if ((financeBrowserOnly || trashBrowserOnly) && (config.host !== "127.0.0.1" || config.port < 55801 || config.port > 55900)) {
    throw new Error("The Finance browser rehearsal requires the throwaway Windows PostgreSQL cluster.");
  }
  const admin = new Pool({ ...config, database: "postgres", max: 1 });
  const scratch = `cornhill_isolated_test_${randomUUID().replaceAll("-", "")}`;
  let created = false;
  let pool;
  try {
    const identity = await admin.query(`SELECT current_database() AS database,host(inet_server_addr()) AS server_address,
      current_setting('port')::integer AS port,current_setting('data_directory') AS data_directory,
      (SELECT system_identifier::text FROM pg_control_system()) AS system_identifier,
      current_setting('server_version_num')::integer/10000 AS major_version`);
    const server = { ...identity.rows[0], database: "postgres" };
    assertIsolatedPostgresServerIdentity(server, { ...target, database: "postgres" });
    assert.equal(Number(server.major_version), 17, "finance transfer tests require PostgreSQL 17");
    assert.equal((await admin.query("SELECT 1 FROM pg_database WHERE datname=$1", [scratch])).rowCount, 0);
    await admin.query(`CREATE DATABASE ${quoteDatabase(scratch)}`);
    created = true;
    pool = new Pool({ ...config, database: scratch, max: 1 });
    const client = await pool.connect();
    try {
      const dbIdentity = await client.query(`SELECT current_database() AS database,host(inet_server_addr()) AS server_address,
        current_setting('port')::integer AS port,current_setting('data_directory') AS data_directory,
        (SELECT system_identifier::text FROM pg_control_system()) AS system_identifier`);
      assertIsolatedPostgresServerIdentity(dbIdentity.rows[0], { ...target, database: scratch });
      if (process.argv.includes("--restricted-export-only")) {
        phase = "restricted export authorization and encrypted package";
        const summary = await verifyRestrictedSchoolExport(client, { ...config, database: scratch });
        console.log("PASS: isolated PostgreSQL 17 restricted export and encrypted package verification.");
        console.log(JSON.stringify(summary));
        return;
      }
      await ensureIsolatedTransferTestRoles(client);
      const main016 = process.argv.indexOf("--restore-main-016");
      if (main016 !== -1) {
        phase = "restore fresh MAIN archive and rehearse exact 0.1.6 update";
        const { rehearseMain016 } = await import("./update-main-016.mjs");
        const result = await rehearseMain016(client,{...config,database:scratch},process.argv[main016+1]);
        console.log("PASS: Fresh MAIN 0.1.6 backup restore, two overlays, two role assignments and rollback.");
        console.log(JSON.stringify(result));
        return;
      }
      const mainIntegration = process.argv.indexOf("--restore-main-integration");
      if (mainIntegration !== -1) {
        phase = "restore isolated MAIN backup and rehearse reviewed integration";
        const { restoreAndRehearseMain } = await import("./rehearse-main-integration.mjs");
        const result = await restoreAndRehearseMain(client, { ...config, database: scratch }, process.argv[mainIntegration + 1]);
        console.log("PASS: MAIN backup restored in a disposable cluster and the reviewed scope rolled back.");
        console.log(JSON.stringify(result));
        return;
      }
      const test140Backup = process.argv.indexOf("--restore-test-140-backup");
      if (test140Backup !== -1) {
        phase = "restore the verified installed TEST backup";
        const { verifyTest140BackupRestore } = await import("./backup-isolated-migration-140.mjs");
        const result = await verifyTest140BackupRestore(client, { ...config, database: scratch }, process.argv[test140Backup + 1]);
        console.log("PASS: the installed TEST backup restored into a separate disposable PostgreSQL 17 cluster.");
        console.log(JSON.stringify(result));
        return;
      }
      const testTrashBackup = process.argv.indexOf("--restore-test-trash-backup");
      if (testTrashBackup !== -1) {
        phase = "restore installed TEST Trash Bin backup and rehearse rollback";
        const { restoreTrashBackup } = await import("./activate-installed-test-trash.mjs");
        const result = await restoreTrashBackup(client, { ...config, database: scratch }, process.argv[testTrashBackup + 1]);
        console.log("PASS: restored the private TEST backup and rolled back the reviewed Trash Bin SQL.");
        console.log(JSON.stringify(result));
        return;
      }
      phase = "apply all migrations in disposable database";
      const migrationFiles = sortMigrationFiles(await readdir(resolve(ROOT, "migrations")));
      const enquirySource = await readFile(resolve(ROOT, "migrations/112_local_admission_enquiry_workflow.sql"));
      assert.equal(createHash("sha256").update(enquirySource).digest("hex"),
        "7ea33664bf032b3edfbf92251d62ad38fbdd4ab8324fc493c5d471ede887bcc3");
      if (process.argv.includes("--backup-only")) {
        const env = { ...process.env, CORNHILL_DB_NAME: scratch };
        await preparePilotSchema(client, migrationFiles, scratch, { ledger: true });
        phase = "synthetic PostgreSQL backup and restore";
        const dumpTools = process.platform === "win32" ? {
          CORNHILL_PG_DUMP_PATH: "C:\\Program Files\\PostgreSQL\\17\\bin\\pg_dump.exe",
          CORNHILL_PG_RESTORE_PATH: "C:\\Program Files\\PostgreSQL\\17\\bin\\pg_restore.exe"
        } : {};
        const result = spawnSync(process.execPath, [resolve(ROOT, "scripts", "verify-isolated-postgres-backup-restore.mjs")], {
          env: { ...env, ...dumpTools },
          encoding: "utf8", timeout: 360_000, windowsHide: true
        });
        if (result.error) throw result.error;
        if (result.status !== 0) {
          const syntheticStage = /Synthetic-only restore diagnostic: ([^\r\n]+)/.exec(result.stderr)?.[1];
          if (syntheticStage) console.error(syntheticStage);
          const diagnostic = /Isolated PostgreSQL backup\/restore verification failed at ([a-zA-Z ]+?)(?: \(diagnostic ([A-Z0-9_]{2,10})\))?\./.exec(result.stderr);
          const [, failedPhase, code] = diagnostic || [];
          if (failedPhase) phase += " at " + failedPhase;
          throw Object.assign(new Error("The disposable backup/restore verifier failed."), { code });
        }
        assert.match(result.stdout, /Source and restored security metadata, checksums and synthetic history match\./);
        if (env.CORNHILL_VERIFY_MAIN_ARCHIVE_PATH === "true") {
          assert.match(result.stdout, /MAIN archive rehearsal verified using a synthetic learner/);
        }
        console.log(`PASS: ${migrationFiles.length} disposable migrations, backup integrity and isolated restore of schema, security, audit history and records.`);
        return;
      }
      if (process.argv.includes("--phase-a-only")) {
        const externalOriginRehearsal = process.argv.includes('--phase-c-external-origin');
        await preparePilotSchema(client, migrationFiles, scratch, { ledger: externalOriginRehearsal });
        phase = "Phase A dedicated PostgreSQL login and TLS workflows";
        await client.query(await readFile(resolve(ROOT,"docs","sql","local_phase_a_device_commit.review.sql"),"utf8"));
        const { verifyPhaseA } = await import("./verify-chs-phase-a.mjs");
        const validationIndex=process.argv.indexOf('--phase-ab-desktop');
        const validationExecutable=validationIndex<0?undefined:process.argv[validationIndex+1];
        if (validationIndex>=0&&!validationExecutable) throw Error('Validation executable is required.');
        const result = await verifyPhaseA(client,{...config,database:scratch},target,{validationExecutable,validationDesktopSmoke:process.argv.includes('--phase-ab-desktop-smoke'),
          externalOriginRehearsal,portableOnly:process.argv.includes('--portable-sync-verification')});
        console.log(`PASS: ${migrationFiles.length} disposable numbered migrations and Phase A HTTPS acceptance.`);
        console.log(JSON.stringify(result));
        return;
      }
      await preparePilotSchema(client, migrationFiles, scratch);

      if (financeBrowserOnly || trashBrowserOnly) {
        phase = trashBrowserOnly ? "disposable Trash Bin Windows browser acceptance" : "disposable Finance Windows browser acceptance";
        const { verifyFinanceBrowser } = await import("./verify-disposable-finance-browser.mjs");
        const summary = await verifyFinanceBrowser(client, { ...config, database: scratch }, { trashOnly: trashBrowserOnly });
        console.log(`PASS: ${migrationFiles.length} disposable migrations and the Windows ${trashBrowserOnly ? "Trash Bin" : "Finance"} browser journey.`);
        console.log(JSON.stringify(summary));
        return;
      }

      if (process.argv.includes("--hosted-recovery-import-only")) {
        phase = "hosted recovery import, replay, rollback and isolation";
        const result = await verifyHostedRecoveryImport(client, { ...target, database: scratch });
        console.log(`PASS: ${migrationFiles.length} disposable migrations and the 484-learner hosted recovery rehearsal.`);
        console.log(JSON.stringify(result));
        return;
      }

      if (process.argv.includes("--services-only")) {
        phase = "synthetic School Services, Inventory and Guardian Finance";
        const workflows = await verifySchoolServicesWorkflows(client, scratch, {
          rehearseMaterialsRelease: process.argv.includes("--materials-release-rehearsal")
        });
        console.log(`PASS: ${migrationFiles.length} disposable migrations and the expanded school service workflows.`);
        console.log(JSON.stringify(workflows));
        return;
      }
      if (process.argv.includes("--restoration-only")) {
        phase = "restored Parent Admissions, Records Centre, Academics, Guardian and Staff Operations workflows";
        const workflows = await verifyRestoredSchoolWorkflows(client);
        console.log(`PASS: ${migrationFiles.length} disposable migrations and the restored school workflows.`);
        console.log(JSON.stringify(workflows));
        return;
      }

      phase = "native finance workflow acceptance";
      const previousDatabaseName = process.env.CORNHILL_DB_NAME;
      const previousFinanceRuntimePassword = process.env.CORNHILL_DB_FINANCE_RUNTIME_PASSWORD;
      process.env.CORNHILL_DB_NAME = scratch;
      process.env.CORNHILL_DB_FINANCE_RUNTIME_PASSWORD = "";
      try { await import("./verify-local-finance.mjs"); }
      finally {
        if (previousDatabaseName === undefined) delete process.env.CORNHILL_DB_NAME;
        else process.env.CORNHILL_DB_NAME = previousDatabaseName;
        if (previousFinanceRuntimePassword === undefined) delete process.env.CORNHILL_DB_FINANCE_RUNTIME_PASSWORD;
        else process.env.CORNHILL_DB_FINANCE_RUNTIME_PASSWORD = previousFinanceRuntimePassword;
      }

      const data = createSyntheticFullTransferPackage(489);
      phase = "import synthetic configuration and learners";
      await client.query("BEGIN"); await importSchoolConfigurationStage(client, data); await client.query("COMMIT");
      const learnerBatch = await verifyLearnerTransferBatch(client, data.learnerPackage);
      phase = "learner withdrawal and readmission history";
      const learnerLifecycle=await verifySyntheticLearnerLifecycle(client,data);
      phase = "import synthetic staff identities";
      await client.query("BEGIN"); const staff = await importStaffStage(client, data); await client.query("COMMIT");
      assert.equal(staff.profiles, 3);
      assert.equal(staff.accountsPendingActivation, 3);
      phase = "import synthetic academic history";
      await client.query("BEGIN"); const academic = await importAcademicHistoryStage(client,data); await client.query("COMMIT");
      assert.equal(academic.marks,1);

      const before = await client.query(`SELECT
        (SELECT count(*)::integer FROM cornhill_school.fee_schedules) schedules,
        (SELECT count(*)::integer FROM cornhill_school.fee_obligations) obligations,
        (SELECT count(*)::integer FROM cornhill_school.payment_records) payments,
        (SELECT count(*)::integer FROM cornhill_school.payment_receipts) receipts,
        (SELECT count(*)::integer FROM cornhill_school.bursary_awards) bursaries,
        (SELECT count(*)::integer FROM cornhill_school.data_transfer_batches WHERE stage='finance_bursaries') batches`);
      await client.query(`CREATE FUNCTION pg_temp.reject_synthetic_transfer_payment() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW.is_transfer_import THEN RAISE EXCEPTION 'forced synthetic finance failure'; END IF; RETURN NEW; END $$;
        CREATE TRIGGER test_reject_synthetic_transfer_payment BEFORE INSERT ON cornhill_school.payment_records
        FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_synthetic_transfer_payment()`);
      phase = "forced finance rollback";
      await client.query("BEGIN");
      await assert.rejects(importFinanceStage(client, data));
      await client.query("ROLLBACK");
      await client.query("DROP TRIGGER test_reject_synthetic_transfer_payment ON cornhill_school.payment_records");
      const after = await client.query(`SELECT
        (SELECT count(*)::integer FROM cornhill_school.fee_schedules) schedules,
        (SELECT count(*)::integer FROM cornhill_school.fee_obligations) obligations,
        (SELECT count(*)::integer FROM cornhill_school.payment_records) payments,
        (SELECT count(*)::integer FROM cornhill_school.payment_receipts) receipts,
        (SELECT count(*)::integer FROM cornhill_school.bursary_awards) bursaries,
        (SELECT count(*)::integer FROM cornhill_school.data_transfer_batches WHERE stage='finance_bursaries') batches`);
      assert.deepEqual(after.rows[0], before.rows[0], "failed finance import leaves no partial rows or batch");

      phase = "successful finance import";
      await client.query("BEGIN"); const imported = await importFinanceStage(client, data); await client.query("COMMIT");
      assert.equal(imported.payments, 2);
      phase = "safe replay";
      await client.query("BEGIN"); const replay = await importFinanceStage(client, data); await client.query("COMMIT");
      assert.equal(replay.alreadyCommitted, true);
      const conflictingSnapshot=structuredClone(data);
      conflictingSnapshot.manifest.snapshotAt="2026-11-19T08:00:00Z";
      const { digest:discardedDigest, ...conflictingPayload }=conflictingSnapshot;
      conflictingSnapshot.digest=createHash("sha256").update(JSON.stringify(conflictingPayload),"utf8").digest("hex");
      await client.query("BEGIN");
      await assert.rejects(importFinanceStage(client,conflictingSnapshot),/prior finance transfer exists/);
      await client.query("ROLLBACK");

      phase = "financial reconciliation";
      const result = await client.query(`SELECT
        (SELECT count(*)::integer FROM cornhill_school.learners) learners,
        (SELECT count(*)::integer FROM cornhill_school.fee_schedules) schedules,
        (SELECT count(*)::integer FROM cornhill_school.fee_obligations) obligations,
        (SELECT count(*)::integer FROM cornhill_school.payment_records) payments,
        (SELECT count(*)::integer FROM cornhill_school.payment_receipts) receipts,
        (SELECT count(*)::integer FROM cornhill_school.payment_unapplied_credits) retained_credits,
        (SELECT count(*)::integer FROM cornhill_school.bursary_awards) bursaries,
        (SELECT count(*)::integer FROM cornhill_school.finance_audit_events) audit_events,
        (SELECT COALESCE(sum(amount_ugx),0)::integer FROM cornhill_school.payment_unapplied_credits) credit_ugx,
        (SELECT count(*)::integer FROM cornhill_school.payment_notification_outbox) notifications`);
      assert.deepEqual(result.rows[0], { learners: 489, schedules: 1, obligations: 1, payments: 2,
        receipts: 2, retained_credits: 2, bursaries: 1, audit_events: 3, credit_ugx: 2000, notifications: 0 });
      const sourceReceipt = await client.query(`SELECT payment.source_receipt_number=receipt.receipt_number AS receipt_preserved,
        payment.source_receipt_snapshot=receipt.receipt_data_snapshot AS snapshot_preserved,
        payment.status,payment.id=receipt.payment_id AS receipt_payment_matches
        FROM cornhill_school.payment_records payment JOIN cornhill_school.payment_receipts receipt ON receipt.payment_id=payment.id
        WHERE payment.is_transfer_import ORDER BY payment.received_at`);
      assert.equal(sourceReceipt.rowCount, 2);
      assert.ok(sourceReceipt.rows.every(row => row.receipt_preserved && row.snapshot_preserved && row.receipt_payment_matches));
      assert.deepEqual(sourceReceipt.rows.map(row => row.status), ["Posted", "Reversed"]);
      const paymentReconciliation = await client.query(`SELECT payment.amount_ugx::integer AS amount_ugx,
        payment.unallocated_amount_ugx::integer AS retained_credit_ugx,
        (SELECT COALESCE(sum(allocation.amount_ugx),0)::integer FROM cornhill_school.payment_allocations allocation WHERE allocation.payment_id=payment.id) AS allocated_ugx,
        (SELECT COALESCE(sum(credit.amount_ugx),0)::integer FROM cornhill_school.payment_unapplied_credits credit WHERE credit.payment_id=payment.id) AS credit_ledger_ugx
        FROM cornhill_school.payment_records payment WHERE payment.is_transfer_import ORDER BY payment.received_at`);
      assert.equal(paymentReconciliation.rowCount, 2);
      assert.ok(paymentReconciliation.rows.every(row => row.amount_ugx === row.retained_credit_ugx + row.allocated_ugx &&
        row.credit_ledger_ugx === row.retained_credit_ugx), "transferred payment columns and retained-credit ledger must reconcile exactly");

      phase = "source-bound synthetic Finance and Academics parity";
      const parity = await auditFixtureParity(client, data, { isolatedRehearsal: true });
      assert.equal(parity.status, "FIXTURE_PARITY_PASS", "Synthetic fixture parity did not pass: " + JSON.stringify(parity.summary));
      console.log("CHS_HYBRID_FIXTURE_PARITY=" + JSON.stringify(parity));

      const historyBefore = await client.query(`SELECT
        (SELECT count(*)::integer FROM cornhill_school.data_transfer_historical_records) records,
        (SELECT count(*)::integer FROM cornhill_school.staff_attendance_transfer_history) attendance,
        (SELECT count(*)::integer FROM cornhill_school.staff_leave_transfer_history) leave_history,
        (SELECT count(*)::integer FROM cornhill_school.payroll_transfer_history) payroll_history,
        (SELECT count(*)::integer FROM cornhill_school.school_communications_transfer_history) communication_history,
        (SELECT count(*)::integer FROM cornhill_school.school_settings_transfer_history) setting_history,
        (SELECT count(*)::integer FROM cornhill_school.data_transfer_record_links WHERE target_table IN (
          'staff_attendance_transfer_history','staff_leave_transfer_history','payroll_transfer_history',
          'school_communications_transfer_history','school_settings_transfer_history')) links,
        (SELECT count(*)::integer FROM cornhill_school.data_transfer_batches WHERE stage IN ('attendance_payroll','communications_settings')) batches`);
      await client.query(`CREATE FUNCTION pg_temp.reject_synthetic_history() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW.record_kind='attendance_event' THEN RAISE EXCEPTION 'forced synthetic historical transfer failure'; END IF; RETURN NEW; END $$;
        CREATE TRIGGER test_reject_synthetic_history BEFORE INSERT ON cornhill_school.staff_attendance_transfer_history
        FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_synthetic_history()`);
      phase = "forced attendance/payroll rollback";
      await client.query("BEGIN");
      await assert.rejects(importHistoricalTransferStage(client,data,"attendance_payroll"));
      await client.query("ROLLBACK");
      await client.query("DROP TRIGGER test_reject_synthetic_history ON cornhill_school.staff_attendance_transfer_history");
      const historyAfterFail = await client.query(`SELECT
        (SELECT count(*)::integer FROM cornhill_school.data_transfer_historical_records) records,
        (SELECT count(*)::integer FROM cornhill_school.staff_attendance_transfer_history) attendance,
        (SELECT count(*)::integer FROM cornhill_school.staff_leave_transfer_history) leave_history,
        (SELECT count(*)::integer FROM cornhill_school.payroll_transfer_history) payroll_history,
        (SELECT count(*)::integer FROM cornhill_school.school_communications_transfer_history) communication_history,
        (SELECT count(*)::integer FROM cornhill_school.school_settings_transfer_history) setting_history,
        (SELECT count(*)::integer FROM cornhill_school.data_transfer_record_links WHERE target_table IN (
          'staff_attendance_transfer_history','staff_leave_transfer_history','payroll_transfer_history',
          'school_communications_transfer_history','school_settings_transfer_history')) links,
        (SELECT count(*)::integer FROM cornhill_school.data_transfer_batches WHERE stage IN ('attendance_payroll','communications_settings')) batches`);
      assert.deepEqual(historyAfterFail.rows[0],historyBefore.rows[0],"failed operations import leaves no records, links, or batch");
      phase = "import historical attendance and payroll evidence";
      await client.query("BEGIN"); const operations=await importHistoricalTransferStage(client,data,"attendance_payroll"); await client.query("COMMIT");
      assert.equal(operations.importedNativeRecords,16);
      phase = "import communications and settings history";
      await client.query(`CREATE FUNCTION pg_temp.reject_synthetic_communications() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW.record_kind='parent_message' THEN RAISE EXCEPTION 'forced synthetic communications failure'; END IF; RETURN NEW; END $$;
        CREATE TRIGGER test_reject_synthetic_communications BEFORE INSERT ON cornhill_school.school_communications_transfer_history
        FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_synthetic_communications()`);
      const operationsOnly=await client.query(`SELECT count(*)::integer AS count FROM cornhill_school.school_communications_transfer_history`);
      await client.query("BEGIN");
      await assert.rejects(importHistoricalTransferStage(client,data,"communications_settings"));
      await client.query("ROLLBACK");
      await client.query("DROP TRIGGER test_reject_synthetic_communications ON cornhill_school.school_communications_transfer_history");
      const afterCommunicationFail=await client.query("SELECT count(*)::integer AS count FROM cornhill_school.school_communications_transfer_history");
      assert.equal(afterCommunicationFail.rows[0].count,operationsOnly.rows[0].count,"failed communications import leaves no partial rows");
      await client.query("BEGIN"); const communications=await importHistoricalTransferStage(client,data,"communications_settings"); await client.query("COMMIT");
      assert.equal(communications.importedNativeRecords,9);
      const verifiedNativeSourceRows=await assertNativeSourceRows(client,data);
      assert.equal(verifiedNativeSourceRows,25);
      phase = "replay and seven-stage record reconciliation";
      await client.query("BEGIN");
      const operationsReplay=await importHistoricalTransferStage(client,data,"attendance_payroll");
      const communicationReplay=await importHistoricalTransferStage(client,data,"communications_settings");
      await client.query("COMMIT");
      assert.equal(operationsReplay.alreadyCommitted,true);
      assert.equal(communicationReplay.alreadyCommitted,true);
      const archived = await client.query(`SELECT stage,record_kind,count(*)::integer AS count
        FROM cornhill_school.data_transfer_historical_records GROUP BY stage,record_kind ORDER BY stage,record_kind`);
      assert.equal(archived.rows.reduce((total,row)=>total+row.count,0),25);
      const nativeHistory = await client.query(`SELECT
        (SELECT count(*)::integer FROM cornhill_school.staff_attendance_transfer_history) attendance_records,
        (SELECT count(*)::integer FROM cornhill_school.staff_leave_transfer_history) leave_records,
        (SELECT count(*)::integer FROM cornhill_school.payroll_transfer_history) payroll_records,
        (SELECT count(*)::integer FROM cornhill_school.school_communications_transfer_history) communication_records,
        (SELECT count(*)::integer FROM cornhill_school.school_settings_transfer_history) setting_records,
        (SELECT count(*)::integer FROM cornhill_school.data_transfer_record_links WHERE target_table IN (
          'staff_attendance_transfer_history','staff_leave_transfer_history','payroll_transfer_history',
          'school_communications_transfer_history','school_settings_transfer_history')) linked_records`);
      assert.deepEqual(nativeHistory.rows[0],{attendance_records:7,leave_records:3,payroll_records:6,
        communication_records:7,setting_records:2,linked_records:25});
      const original = data.communicationStage.parentMessages[0];
      const preserved = await client.query(`SELECT source_payload_sha256=$1 AS source_hash_matches,
        source_payload->>'body'='Synthetic parent message' AS source_body_preserved,
        resolved_relationships ? 'guardian_source_id' AS guardian_resolved,
        resolved_relationships ? 'learner_id' AS learner_resolved
        FROM cornhill_school.school_communications_transfer_history WHERE source_entity='legacy.parent_messages' AND source_record_id=$2`,
      [createHash("sha256").update(JSON.stringify(original),"utf8").digest("hex"),original.id]);
      assert.equal(preserved.rowCount,1);
      assert.deepEqual(preserved.rows[0],{source_hash_matches:true,source_body_preserved:true,guardian_resolved:true,learner_resolved:true});
      const staffMessage=data.communicationStage.staffMessages[0];
      const recipientLinks=await client.query(`SELECT link.source_record_id,profile.staff_account_id
        FROM cornhill_school.data_transfer_record_links link
        JOIN cornhill_school.staff_profiles profile ON profile.id=link.target_record_id
        WHERE link.source_system='supabase' AND link.source_project_ref=$1
          AND link.source_entity='public.school_staff_directory' AND link.source_record_id=ANY($2::text[])`,
      [data.manifest.sourceProjectRef,staffMessage.recipient_staff_ids]);
      const recipientMap=new Map(recipientLinks.rows.map(row=>[row.source_record_id,row.staff_account_id]));
      const nativeMessage=await client.query(`SELECT recipient_staff_account_ids FROM cornhill_school.school_communications_transfer_history
        WHERE source_entity='legacy.staff_messages' AND source_record_id=$1`,[staffMessage.id]);
      assert.equal(nativeMessage.rowCount,1);
      assert.deepEqual(nativeMessage.rows[0].recipient_staff_account_ids,staffMessage.recipient_staff_ids.map(id=>recipientMap.get(id)));
      const noOperationalSideEffects = await client.query(`SELECT
        (SELECT count(*)::integer FROM cornhill_school.payroll_lines) payroll_lines,
        (SELECT count(*)::integer FROM cornhill_school.payroll_disbursements) payroll_disbursements,
        (SELECT count(*)::integer FROM cornhill_school.payment_notification_outbox) notifications`);
      assert.deepEqual(noOperationalSideEffects.rows[0],{payroll_lines:0,payroll_disbursements:0,notifications:0},"historical import does not create live payroll or send messages");
      phase = "synthetic admissions enquiry workflow";
      const admissionWorkflow=await verifySyntheticAdmissionEnquiries(client,data);
      phase = "authorized projections of transferred staff records";
      const affectedStaff = staffMessage.recipient_staff_ids.map(id => recipientMap.get(id));
      const { rows: [outsideStaff] } = await client.query(
        "SELECT id FROM cornhill_auth.staff_accounts WHERE username LIKE 'ci-admission-reviewer-%'");
      await client.query("SET ROLE cornhill_auth_runtime");
      const readTransferred = async (staffId, section) => {
        const { rows } = await client.query("SELECT cornhill_school.staff_read_transfer_history($1,$2) AS result", [staffId,section]);
        return rows[0].result;
      };
      await assert.rejects(readTransferred(affectedStaff[0],"operations"), { code: "42501" });
      await client.query("RESET ROLE");
      // Imported staff stay pending in the real workflow. Activate only the two synthetic viewers for this test.
      await client.query("UPDATE cornhill_auth.staff_accounts SET account_status='active',must_change_password=false WHERE id=ANY($1::uuid[])", [affectedStaff]);
      await client.query(`INSERT INTO cornhill_auth.staff_role_assignments(staff_account_id,role_code)
        SELECT staff_id,'teacher' FROM unnest($1::uuid[]) staff_id ON CONFLICT DO NOTHING`, [affectedStaff]);
      await client.query("SET ROLE cornhill_auth_runtime");
      const employee = await readTransferred(affectedStaff[0],"operations");
      assert.equal(employee.attendance.length,1);
      assert.equal(employee.leave.length,1);
      assert.equal(employee.payroll[0]?.base_salary_ugx,"500000.00");
      assert.deepEqual(await readTransferred(affectedStaff[1],"operations"), {attendance:[],leave:[],payroll:[]});
      assert.equal((await readTransferred(affectedStaff[0],"messages")).messages[0].subject,staffMessage.subject);
      assert.equal((await readTransferred(affectedStaff[1],"messages")).messages[0].direction,"Received");
      assert.deepEqual((await readTransferred(outsideStaff.id,"messages")).messages,[]);
      await assert.rejects(client.query("SELECT count(*) FROM cornhill_school.data_transfer_historical_records"),error=>error.code==="42501");
      for (const table of ["staff_attendance_transfer_history","staff_leave_transfer_history","payroll_transfer_history","school_communications_transfer_history","school_settings_transfer_history"]) {
        await assert.rejects(client.query(`SELECT count(*) FROM cornhill_school.${table}`),error=>error.code==="42501");
      }
      await client.query("RESET ROLE");
      console.log(`PASS: ${migrationFiles.length} migrations, seven synthetic stages, 489 learners, admissions enquiry intake/review/conversion, learner withdrawal/readmission, finance reconciliation, native attendance/leave/payroll/communications/settings history, exact source hashes and crosswalks, replay, forced rollback, and operational-role read denial.`);
      console.log(JSON.stringify({ ...result.rows[0], learnerBatch, learnerLifecycle, admissionWorkflow, nativeHistory: nativeHistory.rows[0], verifiedNativeSourceRows, syntheticStaffProfiles:staff.profiles, academicMarks:academic.marks, scopedTransferHistory:true, payrollOperationsCreated:0, messagesSent:0 }));
    } finally { client.release(); await pool.end(); pool = null; }
  } finally {
    if (pool) await pool.end();
    if (created) {
      await admin.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()", [scratch]);
      await admin.query(`DROP DATABASE ${quoteDatabase(scratch)}`);
    }
    await admin.end();
  }
}

verify().catch(error => {
  const frame = error?.stack?.match(/verify-restored-school-workflows\.mjs:(\d{1,5}):\d+/);
  const code = frame && (!error?.code || error.code === "ERR_ASSERTION") ? "WORKFLOW_LINE_" + frame[1]
    : typeof error?.code === "string" && /^[0-9A-Z_]{2,16}$/.test(error.code) ? error.code : null;
  const constraint = typeof error?.constraint === "string" && /^[a-zA-Z0-9_]{1,100}$/.test(error.constraint) ? error.constraint : null;
  const table = typeof error?.table === "string" && /^[a-zA-Z0-9_]{1,100}$/.test(error.table) ? error.table : null;
  const detail = typeof error?.message === "string" ? error.message.replace(/[\r\n\t]/g, " ").slice(0, 220) : null;
  console.error(`Isolated finance transfer verification stopped during ${phase}.`, code ? `(diagnostic ${code})` : "", table ? `(table ${table})` : "", constraint ? `(constraint ${constraint})` : "", detail ? `(detail ${detail})` : "");
  process.exitCode = 1;
});
