// Evidence review only. Never changes the actual server readiness flags.
export const acceptanceMatrix=Object.freeze({
 frontend_not_integrated:Object.freeze([
 'complete-local-navigation','admissions-ui','academic-ui','finance-ui','leadership-ui','attendance-ui','guardian-ui','report-printing'
 ]),
 school_api_parity_incomplete:Object.freeze([
 'role-isolation','admission-permanent-code-lin','class-promotion-repeat','nursery-materials-per-learner','nursery-lower-upper-marking','report-snapshots','multi-item-finance-allocation','previous-term-debt','bursary-and-receipt-reversal','staff-attendance-payroll','guardian-current-scope'
 ]),
 hosted_dependencies_pending:Object.freeze([
 'local-authoritative-database','core-workflows-internet-off','approved-relay-only','backup-restore-isolated','exact-migration-lineage','no-unapproved-hosted-dependency'
 ]),
 offline_sync_not_accepted:Object.freeze([
 'offline-academic-outbox','reconnect-exactly-once','conflict-no-overwrite','revoked-assignment-denied','interrupted-sync-recovery','offline-finance-posting-denied','authoritative-journal-reconciliation'
 ]),
 multi_device_acceptance_pending:Object.freeze([
 'windows10-fresh-install','windows11-fresh-install','android-fresh-install','native-signed-upgrade-rollback','independent-network-main-windows-android','device-revocation','guardian-cross-family-denied','capacity-30-plus-bounded'
 ])
});
const physical=new Set(['windows10-fresh-install','windows11-fresh-install','android-fresh-install','native-signed-upgrade-rollback','independent-network-main-windows-android','device-revocation','guardian-cross-family-denied','capacity-30-plus-bounded']);
const sha=/^[a-f0-9]{64}$/,commit=/^[a-f0-9]{40}$/;
const deny=()=>{throw Error('Invalid or unsafe acceptance report')};
const exact=(o,keys)=>o&&Object.getPrototypeOf(o)===Object.prototype&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const cases=Object.values(acceptanceMatrix).flat();
export function blankAcceptanceReport(sourceCommit,migrationCount){
 if(typeof sourceCommit!=='string'||!commit.test(sourceCommit)||!Number.isSafeInteger(migrationCount)||migrationCount<142)deny();
 return {product:'CHS-SOFTWARE-001',schemaVersion:1,sourceCommit,migrationCount,isolated:true,syntheticRecordsOnly:true,workingDatabaseWrites:0,productionCloudWrites:0,checks:cases.map(id=>({id,result:'NOT_RUN',mode:'NONE',evidenceSha256:null}))};
}
export function reviewAcceptanceReport(report,{expectedCommit,expectedMigrationCount,syntheticOnly=false}={}){
 if(syntheticOnly!==true||typeof expectedCommit!=='string'||!commit.test(expectedCommit)||!Number.isSafeInteger(expectedMigrationCount)||expectedMigrationCount<142)deny();
 if(!exact(report,['product','schemaVersion','sourceCommit','migrationCount','isolated','syntheticRecordsOnly','workingDatabaseWrites','productionCloudWrites','checks'])||report.product!=='CHS-SOFTWARE-001'||report.schemaVersion!==1||report.sourceCommit!==expectedCommit||report.migrationCount!==expectedMigrationCount||report.isolated!==true||report.syntheticRecordsOnly!==true||report.workingDatabaseWrites!==0||report.productionCloudWrites!==0||!Array.isArray(report.checks)||report.checks.length!==cases.length)deny();
 const records=new Map();
 for(const c of report.checks){
  if(!exact(c,['id','result','mode','evidenceSha256'])||!cases.includes(c.id)||records.has(c.id)||!['PASS','FAIL','BLOCKED','NOT_RUN'].includes(c.result)||!['NONE','SIMULATED','ISOLATED_RUNTIME','PHYSICAL'].includes(c.mode))deny();
  if(c.result==='NOT_RUN'){if(c.mode!=='NONE'||c.evidenceSha256!==null)deny()}
  else if(c.mode==='NONE'||typeof c.evidenceSha256!=='string'||!sha.test(c.evidenceSha256))deny();
  records.set(c.id,c);
 }
 const meets=id=>{const c=records.get(id);return c.result==='PASS'&&(physical.has(id)?c.mode==='PHYSICAL':['ISOLATED_RUNTIME','PHYSICAL'].includes(c.mode))};
 const gates=Object.entries(acceptanceMatrix).map(([code,ids])=>Object.freeze({code,required:ids.length,reportedQualified:ids.filter(meets).length,allRequiredReported:ids.every(meets),formalGateCleared:false}));
 return Object.freeze({product:report.product,sourceCommit:expectedCommit,migrationCount:expectedMigrationCount,requiredChecks:cases.length,reportedQualifiedChecks:cases.filter(meets).length,gates:Object.freeze(gates),formalGatesCleared:0,productionReleaseEnabled:false,independentEvidenceReviewRequired:true});
}
