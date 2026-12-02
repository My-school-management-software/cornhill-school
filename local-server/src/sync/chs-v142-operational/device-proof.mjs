export function enrollmentProofBytes(c){
  return Buffer.from(JSON.stringify(['CHS-SOFTWARE-001:LOCAL-ENROLLMENT-V2',c.operation,c.challengeId,c.deviceId,c.staffId,c.fingerprint,c.nonce,c.expiresAt]));
}
export function deviceCommitProofBytes({epoch,deviceId,revision,staffId,digest,expiresAt}){
  return Buffer.from(JSON.stringify(['CHS-SOFTWARE-001:MARK-AUTHORITY-V1',epoch,deviceId,revision,staffId,digest,expiresAt]));
}
