// Public installer website integration contract. Status-only until a separately
// reviewed signed release pipeline exists. This code cannot install or update.
export function installerStatus(m) {
  const blocked = Object.freeze({product:'CHS-SOFTWARE-001',releaseAvailable:false,
    windowsUrl:null,androidUrl:null,automaticUpdatesEnabled:false,
    message:'Production packages are not yet available. Existing school software remains in use.'});
  // Future release delivery requires an authenticated, signature-verifying
  // updater and a separate approval. Never use an untrusted manifest URL.
  if (!m || m.schemaVersion !== 1 || m.product !== 'CHS-SOFTWARE-001') return blocked;
  return blocked;
}
