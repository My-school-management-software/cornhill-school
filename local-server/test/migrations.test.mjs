import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { assertMigrationLedgerPrefix, assertMigrationLedgerRow, migrationChecksum, prepareTransactionalMigration, sortMigrationFiles } from "../src/db/migrations.mjs";
const validSql="BEGIN;\nCREATE TABLE example (id integer);\nCOMMIT;";
test("migration filenames sort by version and reject duplicates",()=>{
 assert.deepEqual(sortMigrationFiles(["002_local_authorization_foundation.sql","001_local_identity_foundation.sql","README.md"]),["001_local_identity_foundation.sql","002_local_authorization_foundation.sql"]);
 assert.throws(()=>sortMigrationFiles(["001_identity.sql","001_permissions.sql"]),/prefixes must be unique/);
 assert.throws(()=>sortMigrationFiles("001_identity.sql"),/must be an array/);
 assert.throws(()=>sortMigrationFiles(["new_migration.sql"]),/numeric-prefix/);
});
test("migration checksums are stable SHA-256 values",()=>{
 const checksum=migrationChecksum(validSql);assert.match(checksum,/^[0-9a-f]{64}$/);
 assert.equal(migrationChecksum(validSql),checksum);assert.notEqual(migrationChecksum(validSql+" "),checksum);
});
test("isolated migration runner accepts only a checksum-verified ledger prefix",()=>{
 const migrations=[
  {fileName:"001_identity.sql",sql:"BEGIN; SELECT 1; COMMIT;"},
  {fileName:"002_finance.sql",sql:"BEGIN; SELECT 2; COMMIT;"},
  {fileName:"003_reports.sql",sql:"BEGIN; SELECT 3; COMMIT;"}
 ];
 const rows=migrations.map(migration=>({migration_name:migration.fileName.slice(0,-4),checksum:migrationChecksum(migration.sql)}));
 assert.equal(assertMigrationLedgerPrefix([],migrations),true);
 assert.equal(assertMigrationLedgerPrefix(rows.slice(0,2),migrations),true);
 assert.equal(assertMigrationLedgerPrefix(rows,migrations),true);
 assert.throws(()=>assertMigrationLedgerPrefix([rows[0],rows[2]],migrations),/ledger mismatch/);
 assert.throws(()=>assertMigrationLedgerPrefix([{...rows[0],checksum:"0".repeat(64)}],migrations),/ledger mismatch/);
 assert.throws(()=>assertMigrationLedgerPrefix(rows,migrations.slice(0,2)),/ledger mismatch/);
 assert.throws(()=>assertMigrationLedgerPrefix([rows[0]],[{...migrations[0],fileName:"001_renamed.sql"},...migrations.slice(1)]),/ledger mismatch/);
});
test("runner strips outer transaction wrapper and accepts comment headers",()=>{
 assert.equal(prepareTransactionalMigration(validSql),"CREATE TABLE example (id integer);");
 assert.equal(prepareTransactionalMigration("-- header\n/* block */\nBEGIN;\nSELECT 1;\nCOMMIT;"),"SELECT 1;");
 assert.equal(prepareTransactionalMigration("\uFEFF-- header\r\nBEGIN;\r\nSELECT 1;\r\nCOMMIT;"),"SELECT 1;");
 assert.throws(()=>prepareTransactionalMigration("/* unterminated\nBEGIN; SELECT 1; COMMIT;"),/BEGIN\/COMMIT/);
});
test("all repository migrations use valid outer transactions",async()=>{
 const dir=new URL("../migrations/",import.meta.url);const names=sortMigrationFiles(await readdir(dir));
 assert.deepEqual(names,[
 "001_local_identity_foundation.sql","002_local_authorization_foundation.sql","003_local_auth_rate_limit_indexes.sql",
 "004_local_auth_runtime_role.sql","005_local_learner_admissions_foundation.sql","006_local_academics_foundation.sql",
 "007_local_finance_foundation.sql","008_local_staff_attendance_payroll_foundation.sql",
 "009_local_attendance_salary_governance.sql","010_local_finance_payment_posting.sql",
 "011_local_finance_learner_lookup_api.sql","012_local_finance_audited_receipt_reprints.sql",
 "013_local_finance_credit_allocation.sql","014_local_finance_credit_source_lookup.sql",
 "015_local_finance_credit_allocation_recovery.sql","016_local_finance_payment_recovery.sql",
 "017_local_finance_evidence_foundation.sql","018_local_finance_evidence_file_lookup.sql",
 "019_local_finance_expense_banking_foundation.sql","020_local_expense_banking_workflows.sql","021_local_expense_banking_permission_catalog.sql","022_local_bank_balance_concurrency_guard.sql","023_local_finance_workspace_lookups.sql","024_local_finance_review_queues.sql","025_local_finance_reviewer_evidence_attachment.sql","026_local_finance_approved_expense_evidence_link.sql","027_local_finance_expense_limit_staff_lookup.sql","028_local_finance_record_evidence_lookup.sql","029_local_finance_record_history.sql","030_local_finance_workflow_permissions.sql","031_local_finance_record_archive.sql","032_local_staff_date_range_integrity.sql","033_local_payroll_period_date_integrity.sql","034_local_saturday_attendance_hours.sql","035_local_special_session_review_payroll_link.sql","036_local_special_session_authority_guard.sql","037_local_special_session_assignment_guard.sql","038_local_special_session_assignment_integrity.sql","039_local_attendance_incident_authority_guard.sql","040_local_attendance_incident_identity_guard.sql","041_local_payroll_audit_append_only.sql","042_local_attendance_adjustment_history_guard.sql","043_local_attendance_adjustment_independent_review.sql","044_local_payroll_run_finality_guard.sql","045_local_attendance_event_evidence_guard.sql","046_local_payroll_period_identity_guard.sql","047_local_salary_agreement_range_guard.sql","048_local_payroll_detail_parent_guard.sql","049_local_staff_schedule_history_guard.sql","050_local_payroll_attendance_adjustment_single_use.sql","051_local_attendance_payroll_basis_guard.sql","052_local_attendance_payroll_basis_lock.sql","053_local_payroll_adjustment_attendance_lock.sql","054_local_attendance_device_staff_mapping.sql","055_local_attendance_event_mapping_guard.sql","056_local_attendance_import_batch_finality.sql","057_local_attendance_device_identity_guard.sql","058_local_attendance_incident_day_identity.sql","059_local_salary_agreement_history_guard.sql","060_local_employment_term_range_history_guard.sql","061_local_work_schedule_definition_history_guard.sql","062_local_payroll_attendance_source_employee_period_guard.sql","063_local_payroll_line_item_reapproval_guard.sql","064_local_staff_leave_request_foundation.sql","065_local_staff_leave_request_transition_guard.sql","066_local_staff_leave_overlap_guard.sql","067_local_staff_leave_balance_ledger.sql","068_local_attendance_day_review_events.sql","069_local_attendance_day_review_guard.sql","070_local_staff_attendance_leave_reporting_views.sql","071_local_payroll_disbursement_foundation.sql","072_local_payroll_disbursement_validation.sql","073_local_payroll_disbursement_finality.sql",
 "074_local_school_catalog_read_api.sql","075_local_learner_roster_read_api.sql","076_local_learner_admission_write_api.sql","077_local_academics_workspace_api.sql","078_local_academic_period_setup.sql","079_local_staff_leadership_workspace.sql","080_local_director_staff_administration.sql","081_local_staff_operations_read_api.sql","082_local_attendance_device_import_api.sql","083_local_guardian_portal_read_scope.sql","084_local_guardian_pin_issuance_and_approval.sql","085_local_guardian_contact_lock_function.sql","086_local_staff_leave_independent_review.sql","087_local_staff_attendance_payroll_actions.sql","088_local_admission_database_integrity.sql","089_local_provisional_learner_class_guard.sql",
 "090_local_p7_index_roster_read_api.sql","091_local_learner_audit_append_only.sql",
 "092_local_learner_profile_edit_columns.sql","093_local_school_learner_catalogue_read.sql",
 "094_local_learner_source_identity_and_code_aliases.sql","095_local_academic_results_and_progression.sql",
 "096_local_data_transfer_provenance.sql","097_local_enrolment_academic_period_links.sql",
 "098_local_transfer_academic_staff_models.sql","099_local_finance_transfer_history.sql","100_local_transfer_history_vault.sql",
  "101_local_admission_runtime_insert_privileges.sql","102_local_admission_class_guard_security.sql",
  "103_local_native_operations_transfer_history.sql","104_local_finance_bank_account_lookup_type_fix.sql",
  "105_local_finance_archive_qualified_output.sql","106_local_finance_receipt_snapshot_completion.sql",
  "107_local_finance_payment_reversal_api.sql","108_local_finance_combined_fee_balance_guard.sql",
  "109_local_fee_schedules_and_finance_reports.sql","110_local_finance_bursary_adjustments.sql",
   "111_local_learner_withdrawal_and_readmission.sql","112_local_admission_enquiry_workflow.sql",
   "113_local_parent_admissions.sql","114_local_records_centre.sql","115_local_school_services_publications.sql",
   "116_local_inventory_stock_ledger.sql","117_local_guardian_finance_read.sql","118_local_scoped_transfer_history.sql",
   "119_local_class_learning_resources.sql","120_local_service_reports_and_guardian_learning.sql",
   "121_local_school_settings_app_registry.sql",
 "122_local_hosted_identity_recovery.sql", "123_local_hosted_academic_assessment_types.sql",
 "124_local_verified_source_review_archive.sql", "125_local_recovered_staff_and_fee_catalogue_bridge.sql",
 "126_local_hosted_fee_schedule_and_teaching_proposals.sql", "127_local_verified_director_recovery_decisions.sql",
 "128_local_verified_staff_pending_onboarding.sql", "129_local_director_approved_pending_teacher_access.sql",
 "130_local_recovered_teacher_pilot_activation_audit.sql", "131_local_guarded_nine_teacher_batch_and_pilot_rotation.sql",
 "132_local_rotated_recovered_teacher_exposed_password.sql", "133_local_guardian_consent_read_scope.sql",
 "134_local_report_card_policy.sql", "135_local_personal_staff_codes.sql",
 "136_local_notification_archive.sql",
 "137_local_director_analytics_snapshot.sql", "138_local_schoolwide_receipt_print_policy.sql",
 "139_v123_administrator_account_management.sql",
 "140_local_finance_oversight_read_models.sql",
 "141_local_academic_overview_reconciliation.sql",
 "142_local_offline_mark_sync_journal.sql",
 "143_local_uneb_grading_boundary_reconciliation.sql"
]);
 const historicalFixedNames = {
   "004_local_auth_runtime_role.sql": "0800a1fc55de50e50662da0475eb81fd5a669942188bde8d7a49a060d6b933bc",
   "010_local_finance_payment_posting.sql": "c9a5691a249d38f3cf634a0e5e54aec824f13ebdbcf51af2a13e8a15f833a064"
 };
 for (const name of names) {
   const source = await readFile(new URL(name, dir), "utf8");
   assert.doesNotThrow(() => prepareTransactionalMigration(source), name);
   const hardCodedGrant = /(?:GRANT|REVOKE)\s+(?:CONNECT|TEMPORARY)[\s\S]{0,80}ON DATABASE cornhill_local/i;
   if (Object.hasOwn(historicalFixedNames, name) && hardCodedGrant.test(source)) {
     assert.equal(migrationChecksum(source.replace(/\r\n/g, "\n")), historicalFixedNames[name], name);
   } else {
     assert.doesNotMatch(source, hardCodedGrant, name + " must support the isolated CI database name");
   }
 }
});
test("runner rejects malformed or destructive SQL and ledger mismatches",()=>{
 assert.throws(()=>prepareTransactionalMigration(""),/non-empty/);
 assert.throws(()=>prepareTransactionalMigration("CREATE TABLE x(id int);"),/BEGIN\/COMMIT/);
 assert.throws(()=>prepareTransactionalMigration("BEGIN; SELECT 1;"),/BEGIN\/COMMIT/);
 assert.throws(()=>prepareTransactionalMigration("BEGIN; DROP DATABASE x; COMMIT;"),/Destructive SQL/);
 assert.throws(()=>prepareTransactionalMigration("BEGIN; TRUNCATE TABLE x; COMMIT;"),/Destructive SQL/);
 const checksum=migrationChecksum(validSql);
 assert.equal(assertMigrationLedgerRow({migration_name:"001",checksum},checksum,"001"),true);
 assert.throws(()=>assertMigrationLedgerRow({migration_name:"001",checksum:"bad"},checksum,"001"),/ledger mismatch/);
});

test("migration 004 accepts only its exact historical identity and current checksum",()=>{
 const expectedCurrent="11e644deae1e5b7c74329f3072155b6180eac9b17de7f9a483734a4a1ce924d5";
 const historical="f42c39ea84e57ab726a462b158b2ec879e62e331f52e25c911c3d190789a02e1";
 assert.equal(assertMigrationLedgerRow({migration_name:"004_local_auth_runtime_role",checksum:historical},expectedCurrent,"004_local_auth_runtime_role","004_local_auth_runtime_role.sql"),true);
 assert.equal(assertMigrationLedgerRow({migration_name:"004_local_auth_runtime_role",checksum:"0800a1fc55de50e50662da0475eb81fd5a669942188bde8d7a49a060d6b933bc"},"7170d26d34170d9ae83369c6f76f6fce11e46f86611d1fc3f45a76fdc089d006","004_local_auth_runtime_role","004_local_auth_runtime_role.sql"),true);
});

test("migration 010 accepts only its exact historical identity and current checksum",()=>{
 const expectedCurrent="dc283fcacaa7d0d65674b7245b2a47ca58275f0cdebb21d0e5b26cdf0795422f";
 const historical="cf43a4d218ea910480527c93efa8b87f4cec0c2bd3c4ac24281edd18af6976fa";
 assert.equal(assertMigrationLedgerRow({migration_name:"010_local_finance_payment_posting",checksum:historical},expectedCurrent,"010_local_finance_payment_posting","010_local_finance_payment_posting.sql"),true);
 assert.equal(assertMigrationLedgerRow({migration_name:"010_local_finance_payment_posting",checksum:"c9a5691a249d38f3cf634a0e5e54aec824f13ebdbcf51af2a13e8a15f833a064"},"702f72eb28fc0a881551b7096f54891413c3bfbae2a1fc78d068b4cbdd8ba094","010_local_finance_payment_posting","010_local_finance_payment_posting.sql"),true);
});

test("checksum compatibility rejects unknown checksums, changed names and changed migration SQL",()=>{
 const current="11e644deae1e5b7c74329f3072155b6180eac9b17de7f9a483734a4a1ce924d5";
 const historical="f42c39ea84e57ab726a462b158b2ec879e62e331f52e25c911c3d190789a02e1";
 assert.throws(()=>assertMigrationLedgerRow({migration_name:"004_local_auth_runtime_role",checksum:"0".repeat(64)},current,"004_local_auth_runtime_role","004_local_auth_runtime_role.sql"),/ledger mismatch/);
 assert.throws(()=>assertMigrationLedgerRow({migration_name:"004_local_finance_payment_posting",checksum:historical},current,"004_local_auth_runtime_role","004_local_auth_runtime_role.sql"),/ledger mismatch/);
 assert.throws(()=>assertMigrationLedgerRow({migration_name:"004_local_auth_runtime_role",checksum:historical},"a".repeat(64),"004_local_auth_runtime_role","004_local_auth_runtime_role.sql"),/ledger mismatch/);
 assert.throws(()=>assertMigrationLedgerRow({migration_name:"004_local_auth_runtime_role",checksum:historical},current,"004_local_auth_runtime_role","004_local_auth_runtime_role.renamed.sql"),/ledger mismatch/);
 assert.throws(()=>assertMigrationLedgerRow({migration_name:"003_local_auth_rate_limit_indexes",checksum:historical},current,"003_local_auth_rate_limit_indexes","003_local_auth_rate_limit_indexes.sql"),/ledger mismatch/);
});
