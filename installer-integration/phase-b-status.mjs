// Safe public status contract: compatible with current installation-center preview.
// Actual downloads remain unavailable; never interpret CI artifacts as releases.
export function phaseBStatus(){
 return Object.freeze({
  product:'CHS-SOFTWARE-001',institution:'CORNHILL NURSERY AND PRIMARY SCHOOL',
  preview:true,releaseAuthorized:false,windows:null,android:null,
  automaticUpdatesEnabled:false,publicGuardianAccessEnabled:false,schoolRecordsStored:false,
  packageStatus:Object.freeze({
   mainWindows:'REVIEW_REQUIRED',windows:'PRIVATE_VALIDATION',android:'PRIVATE_VALIDATION',
   updates:'REVIEW_REQUIRED'
  }),
  notice:'Keep using the current school software. No approved production installer is available.'
 });
}
