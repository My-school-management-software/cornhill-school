export const SCHOOL_ACCEPTANCE_AREAS=Object.freeze([
  Object.freeze({area:"admissions",ui:"admissions-office",api:"admissions",database:true,acceptance:"synthetic"}),
  Object.freeze({area:"learners-codes-lin",ui:"school",api:"school-catalog/admissions",database:true,acceptance:"synthetic"}),
  Object.freeze({area:"class-register-transfers",ui:"school",api:"admissions/academic-transition",database:true,acceptance:"synthetic"}),
  Object.freeze({area:"fees-balances-payments",ui:"bursar",api:"finance",database:true,acceptance:"synthetic"}),
  Object.freeze({area:"receipts-reconciliation",ui:"bursar",api:"finance/evidence",database:true,acceptance:"synthetic"}),
  Object.freeze({area:"income-expense-bursary",ui:"finance",api:"finance",database:true,acceptance:"synthetic"}),
  Object.freeze({area:"academic-marks-grading",ui:"academics",api:"academics",database:true,acceptance:"synthetic"}),
  Object.freeze({area:"report-cards-history",ui:"academics/records",api:"academics/records-centre",database:true,acceptance:"synthetic"}),
  Object.freeze({area:"staff-attendance-payroll",ui:"staff-operations",api:"staff-operations/attendance",database:true,acceptance:"synthetic"}),
  Object.freeze({area:"requirements-nursery",ui:"school-requirements",api:"school-requirements",database:true,acceptance:"synthetic"}),
  Object.freeze({area:"guardian-portal",ui:"guardian",api:"guardian-portal/access",database:true,acceptance:"synthetic"}),
  Object.freeze({area:"permissions-settings",ui:"app/leadership",api:"authorization/staff-services",database:true,acceptance:"synthetic"}),
  Object.freeze({area:"backup-restoration",ui:"app/settings",api:"school-services/local-backup",database:true,acceptance:"synthetic"})
]);

export function getSchoolAcceptanceMatrix(){
  return Object.freeze({
    stage:"local-synthetic",
    ready:false,
    areas:SCHOOL_ACCEPTANCE_AREAS.map(area=>Object.freeze({
      ...area,
      status:"source_integrated",
      operationalAcceptance:"not_supervised"
    }))
  });
}
