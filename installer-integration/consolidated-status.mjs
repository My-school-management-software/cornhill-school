// Installer-center review status. Never publish validation packages as production downloads.
export const completionTracks=Object.freeze([
 Object.freeze({id:'main-database',status:'reconciliation-candidate',remaining:'transactional main writer, real current-permission checks'}),
 Object.freeze({id:'relay',status:'isolated-https-postgres-tested',remaining:'authorized provider, production deployment and retention'}),
 Object.freeze({id:'native',status:'validation-builds-only',remaining:'platform key storage, actual client integration and signatures'}),
 Object.freeze({id:'guardian',status:'read-projection-candidate',remaining:'public authentication, scoped read service and approval'}),
 Object.freeze({id:'installer-updates',status:'release-locked',remaining:'signed artifacts, pinned native updater and rollback acceptance'}),
 Object.freeze({id:'acceptance',status:'pending',remaining:'real devices, school workflows and five formal gates'})
]);
export function consolidatedReleaseStatus(){return Object.freeze({product:'CHS-SOFTWARE-001',tracks:completionTracks,releaseAvailable:false,automaticUpdatesEnabled:false,windowsUrl:null,androidUrl:null,formalGatesPassed:0})}
