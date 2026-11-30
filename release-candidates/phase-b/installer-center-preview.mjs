// Public status only: no download links or keys, no publication switch.
const tracks=[
 ['main','Main school computer','Local PostgreSQL installation and verified backup/restore'],
 ['windows','Windows 10/11','Standalone staff EXE'],
 ['android','Android','Standalone ARM64 staff APK'],
 ['updates','Updates','Signed package verification and recovery']
];
export function installerCenterPreview(){
 return Object.freeze({product:'CHS-SOFTWARE-001',phase:'B',releaseAvailable:false,automaticUpdatesEnabled:false,
  notice:'Existing school software remains in use. No production package is approved.',
  packages:Object.freeze(tracks.map(([id,name,description])=>Object.freeze({id,name,description,status:'REVIEW_REQUIRED',downloadUrl:null}))),
  codexReminder:'Finish remaining Phase A operational integration and exact local acceptance with Codex before production release.'});
}
