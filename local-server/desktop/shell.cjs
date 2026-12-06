const { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, session } = require('electron');
const { spawn } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { verifyPinnedCertificate } = require('./certificate-policy.cjs');
const { getDesktopConnection, readDesktopRoot, probeDesktopHealth, isTransientExternalHealth,
  retryExternalHealth, readValidationProfile } = require('./connection-policy.cjs');

function startDesktop(mode, validation) {
  const { name, origin, appId, rootFingerprint } = validation || getDesktopConnection(mode);
  const verifies = (data, hostname) => validation ? validation.acceptCertificate?.(data, hostname) === true :
    verifyPinnedCertificate(data, rootData, hostname, Date.now(), rootFingerprint);
  const projectRoot = path.resolve(process.env.CORNHILL_PROJECT_ROOT || path.join(os.homedir(), 'cornhill-school', 'local-server'));
  const launcher = path.join(projectRoot, 'windows', 'Start-CORNHILL-Test.ps1');
  const stopper = path.join(projectRoot, 'windows', 'Stop-CORNHILL-Test.ps1');
  const testConfigPath = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
    'CORNHILL', 'TestInstallation-20261124', 'test.env');
  const validationProfilePath = validation ? process.env.CORNHILL_PHASE_AB_PROFILE : undefined;
  let updateBusy = false;
  let productionUpdate;
  let windowRef;
  let stopValidation;
  let ownsTestService = false;
  let quitting = false;
  const diagnosticsDir = path.join(os.tmpdir(), 'CORNHILL', validation ? 'CombinedValidation' : mode === 'test' ? 'TestInstallation' : 'MainInstallation');
  const diagnosticsFile = path.join(diagnosticsDir, 'desktop-startup.log');
  const smokeMode = process.env.CORNHILL_DESKTOP_SMOKE_TEST === '1';
  let rootData;
  app.setName(name);
  if (process.platform === 'win32') app.setAppUserModelId(appId);
  if (validation) app.setPath('userData', path.join(app.getPath('appData'), name, validation.runId));
  else app.setPath('userData', path.join(app.getPath('appData'), name));

  function diagnostic(operation, error, attributes = {}) {
    try {
      fs.mkdirSync(diagnosticsDir, { recursive: true });
      const entry = {
        time: new Date().toISOString(),
        operation,
        ...(error ? { errorClass: String(error.name || 'Error').slice(0, 80), errorCode: String(error.code || 'UNKNOWN').slice(0, 48) } : {}),
        ...attributes
      };
      fs.appendFileSync(diagnosticsFile, `${JSON.stringify(entry)}\n`, { encoding: 'utf8' });
    } catch { /* Diagnostics must never block startup or shutdown. */ }
  }

  function safeStartupMessage(error) {
    switch (error?.code) {
      case 'PROJECT_MISSING': return 'The CORNHILL project folder could not be found for this Windows account.';
      case 'CONFIG_MISSING': return 'The separate private CORNHILL TEST configuration is missing.';
      case 'LAUNCHER_FAILED': return 'The local launcher failed. Check Node.js 22+ and PostgreSQL 17.';
      case 'MAIN_SERVICE_NOT_READY': return 'Start the CORNHILL service on localhost:4174, or ask the administrator to enable the approved desktop startup option.';
      case 'SERVICE_IDENTITY_INVALID': return 'The service did not identify itself as the expected CORNHILL environment.';
      case 'VALIDATION_SERVICE_NOT_READY': return 'Verify the isolated synthetic service and select its matching validation profile.';
      case 'VALIDATION_PILOT_CLOSED': return 'Open CORNHILL Validation after the supervised pilot console reports that the public authority is ready.';
      case 'VALIDATION_GATEWAY_UNAVAILABLE': return 'The public pilot authority did not respond. Check the supervised pilot console for connector recovery before reopening.';
      case 'VALIDATION_SIGN_IN_MISSING': return 'The validation sign-in screen could not be verified.';
      case 'TEST_SERVICE_NOT_READY': return 'The TEST service did not become ready. Check PostgreSQL 17 and the local setup.';
      case 'TLS_UNTRUSTED': return 'The CORNHILL HTTPS certificate did not pass the approved localhost certificate checks.';
      case 'TLS_ROOT_PIN_MISMATCH': return 'The packaged localhost certificate authority did not match the approved CORNHILL identity.';
      default: return 'An unexpected startup error occurred. Sanitized diagnostics were saved in the local desktop log.';
    }
  }

  function installAppScopedCertificateTrust() {
    rootData = validation ? validation.certificate : readDesktopRoot(mode);
    if (!validation?.external) session.defaultSession.setCertificateVerifyProc((request, callback) => {
      const accepted = verifies(request.certificate?.data, request.hostname);
      diagnostic('tls-certificate-verification', null, { accepted, hostnameIsLocalhost: request.hostname === 'localhost' });
      callback(accepted ? 0 : -2);
    });
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
      let allowed = false;
      try { allowed = new URL(details.url).origin === origin; } catch { }
      callback({ cancel: !allowed });
    });
    diagnostic('app-scoped-root-trust-installed');
  }

  app.on('certificate-error', (event, _webContents, url, _error, certificate, callback) => {
    if (validation?.external) { callback(false); return; }
    let accepted = false;
    try {
      const requestUrl = new URL(url);
      accepted = requestUrl.origin === origin &&
        verifies(certificate?.data, requestUrl.hostname);
    } catch (error) { diagnostic('tls-certificate-error-check-failed', error); }
    diagnostic('tls-certificate-error', null, { accepted });
    if (accepted) event.preventDefault();
    callback(accepted);
  });

  diagnostic('main-process-loaded');
  if (smokeMode) {
    try { app.setPath('userData', path.join(os.tmpdir(), `cornhill-${mode}-electron-smoke-${process.pid}`)); }
    catch (error) { diagnostic('smoke-user-data-path', error); throw error; }
  }

  async function readHealth(timeout, attempt) {
    const result = await probeDesktopHealth(mode, rootData, validation, undefined, timeout);
    diagnostic('health-response', null, { attempt, httpStatus: result.httpStatus, healthy: result.healthy, errorCode: result.errorCode });
    return result;
  }

  function runHiddenPowerShell(scriptPath) {
    return new Promise((resolve, reject) => {
      const child = spawn('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath
      ], { cwd: projectRoot, windowsHide: true, env: process.env, stdio: 'ignore' });
      child.once('error', reject);
      child.once('exit', (code) => {
        diagnostic('powershell-launcher-exit', null, { exitCode: Number.isInteger(code) ? code : -1 });
        code === 0 ? resolve() : reject(Object.assign(new Error('The local TEST launcher failed. Check Node.js and PostgreSQL 17.'), { code: 'LAUNCHER_FAILED' }));
      });
    });
  }

  function serviceError(health, unavailableCode) {
    const tlsCodes = [
      'TLS_UNTRUSTED', 'SELF_SIGNED_CERT_IN_CHAIN', 'CERT_AUTHORITY_INVALID',
      'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'ERR_TLS_CERT_ALTNAME_INVALID', 'CERT_HAS_EXPIRED'
    ];
    const code = tlsCodes.includes(health.errorCode) ? 'TLS_UNTRUSTED' :
      health.errorCode === 'SERVICE_IDENTITY_INVALID' ? health.errorCode : unavailableCode;
    return Object.assign(new Error('The expected local CORNHILL HTTPS service did not verify.'), { code });
  }

  async function startMainService() {
    const entry = path.join(projectRoot, 'scripts', 'start-local-auth.mjs');
    if (!fs.existsSync(entry)) throw Object.assign(new Error('Main server files are missing.'), { code: 'PROJECT_MISSING' });
    // Load the school user's existing profile, with no inherited CORNHILL overrides.
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:CORNHILL_|NODE_OPTIONS$|NODE_PATH$|PG)/i.test(key)));
    const child = spawn('node.exe', ['--env-file=.env', entry, '--desktop-main-startup'], {
      cwd: projectRoot, env, stdio: 'ignore', windowsHide: true, detached: true
    });
    let stopped = false;
    child.once('error', error => {
      stopped = true;
      diagnostic('main-launcher-unavailable', error);
    });
    child.once('exit', code => {
      stopped = true;
      diagnostic('main-launcher-exited', null, { exitCode: Number.isInteger(code) ? code : -1 });
    });
    child.unref();
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const health = await readHealth();
      if (health.healthy) { diagnostic('main-service-ready'); return; }
      if (stopped || !['ECONNREFUSED', 'ETIMEDOUT'].includes(health.errorCode)) {
        throw serviceError(health, 'MAIN_SERVICE_NOT_READY');
      }
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    throw serviceError({}, 'MAIN_SERVICE_NOT_READY');
  }

  async function ensureService() {
    const initialHealth = validation?.external ? await retryExternalHealth(readHealth) : await readHealth();
    if (initialHealth.healthy) { diagnostic('existing-service-connected'); return; }
    if (validation) {
      const code = validation.external && initialHealth.httpStatus === 404 ? 'VALIDATION_PILOT_CLOSED' :
        validation.external && isTransientExternalHealth(initialHealth) ? 'VALIDATION_GATEWAY_UNAVAILABLE' : 'VALIDATION_SERVICE_NOT_READY';
      throw serviceError(initialHealth, code);
    }
    if (mode === 'main') {
      if (smokeMode || initialHealth.errorCode !== 'ECONNREFUSED') throw serviceError(initialHealth, 'MAIN_SERVICE_NOT_READY');
      await startMainService();
      return;
    }
    if (initialHealth.errorCode !== 'ECONNREFUSED') throw serviceError(initialHealth, 'TEST_SERVICE_NOT_READY');
    diagnostic('test-service-not-ready');
    if (!fs.existsSync(launcher)) throw Object.assign(new Error('The CORNHILL project folder was not found for this Windows account.'), { code: 'PROJECT_MISSING' });
    if (!fs.existsSync(testConfigPath)) throw Object.assign(new Error('The separate CORNHILL TEST configuration is missing.'), { code: 'CONFIG_MISSING' });
    diagnostic('test-launcher-starting');
    await runHiddenPowerShell(launcher);
    ownsTestService = true;
    diagnostic('test-launcher-finished', null, { serviceStartedByApp: ownsTestService });
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const health = await readHealth();
      if (health.healthy) { diagnostic('test-service-ready'); return; }
      if (!['ECONNREFUSED', 'ETIMEDOUT'].includes(health.errorCode)) throw serviceError(health, 'TEST_SERVICE_NOT_READY');
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw Object.assign(new Error('CORNHILL TEST did not become ready. Check PostgreSQL 17 and the private local setup.'), { code: 'TEST_SERVICE_NOT_READY' });
  }

  async function createWindow({ smoke = false } = {}) {
    diagnostic('window-creation-starting');
    windowRef = new BrowserWindow({
      width: 1280,
      height: 850,
      minWidth: 900,
      minHeight: 650,
      show: false,
      title: validation ? 'CORNHILL NURSERY AND PRIMARY SCHOOL — VALIDATION' : mode === 'main' ? 'CORNHILL NURSERY AND PRIMARY SCHOOL' : 'CORNHILL NURSERY AND PRIMARY SCHOOL — TEST',
      icon: path.join(__dirname, 'assets', 'cornhill.ico'),
      backgroundColor: '#f5f7f7',
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        ...(validation ? { preload: path.join(__dirname, 'validation-preload.cjs') } : {})
      }
    });
    if (validation) {
      const runtimePath=app.isPackaged ? path.join(process.resourcesPath, 'validation-runtime', 'desktop', 'validation-host.mjs') : path.join(__dirname, 'validation-host.mjs');
      const {installValidationHost}=await import(pathToFileURL(runtimePath).href);
      stopValidation=await installValidationHost({ipcMain,safeStorage,window:windowRef,profile:validation,root:app.getPath('userData'),smoke});
    }
    windowRef.webContents.on('will-navigate', (event, target) => {
      try { if (new URL(target).origin !== origin) event.preventDefault(); }
      catch { event.preventDefault(); }
    });
    windowRef.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    let markReady;
    const ready = new Promise((resolve) => { markReady = resolve; });
    windowRef.once('ready-to-show', () => {
      diagnostic('window-ready-to-show');
      if (!smoke) windowRef?.show();
      markReady();
    });
    windowRef.webContents.on('did-fail-load', (_event, errorCode) => diagnostic('window-load-failed', null, { errorCode }));
    windowRef.on('closed', () => { windowRef = null; });
    await Promise.all([windowRef.loadURL(`${origin}/app`), ready]);
    diagnostic('window-load-succeeded');
  }

  function currentUpdatePolicy() {
    if (!validation?.updates || !windowRef || !validationProfilePath) throw new Error('Validation channel unavailable.');
    // Reload the administrator-provisioned profile so restart is not required for revocation.
    const current = readValidationProfile(validationProfilePath);
    if (current.external || current.runId !== validation.runId || current.origin !== validation.origin ||
        current.certificate !== validation.certificate || !current.updates ||
        current.updates.origin !== validation.updates.origin) throw new Error('Validation profile changed.');
    return current.updates;
  }

  async function runValidationUpdateAction(recheck = false) {
    if (updateBusy) return;
    updateBusy = true;
    try {
      const updates = currentUpdatePolicy();
      const runtime = app.isPackaged ? path.join(process.resourcesPath,'validation-runtime','src','software-update.mjs') :
        path.join(__dirname,'..','src','software-update.mjs');
      const updater = await import(pathToFileURL(runtime).href);
      const directory = path.join(app.getPath('userData'),'verified-updates');
      const common = { currentVersion: app.getVersion(), directory, keyring: updates.keyring };
      const result = recheck ? await updater.verifyAvailableStagedValidationUpdate(common) :
        await updater.stageValidationUpdate({ ...common, origin: updates.origin });
      // Re-read trust after the asynchronous operation and recheck the staged bytes.
      const latest = currentUpdatePolicy();
      await updater.verifyStagedValidationUpdate({ ...common, keyring: latest.keyring,
        directory: path.join(directory, result.version + '-' + result.sha256) });
      if (windowRef) await dialog.showMessageBox(windowRef,{type:'info',
        message: recheck ? 'Staged validation update reverified' : 'Verified validation update staged',
        detail:'Version '+result.version+' is verified for administrator review. No installer was launched and the running application has not changed.'});
    } catch { if(windowRef)await dialog.showMessageBox(windowRef,{type:'error',
      message:'The validation update could not be verified. The running application has not changed.'}); }
    finally { updateBusy = false; }
  }

  async function importOfflineValidationUpdate() {
    if (!validation?.updates || !windowRef) return;
    const selected = await dialog.showOpenDialog(windowRef, {
      title: 'Import approved CORNHILL offline update',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'CORNHILL update package', extensions: ['exe', 'manifest', 'json'] }
      ]
    });
    if (selected.canceled || selected.filePaths.length !== 2) return;
    const packagePath = selected.filePaths.find(file => !/manifest\.json$/i.test(file) && /\.exe$/i.test(file));
    const manifestPath = selected.filePaths.find(file => /manifest\.json$/i.test(file));
    if (!packagePath || !manifestPath) {
      await dialog.showMessageBox(windowRef, {
        type: 'error', title: 'Offline update rejected',
        message: 'Select both the signed package and its manifest.json file.',
        buttons: ['Close']
      });
      return;
    }
    try {
      const runtime = app.isPackaged ? path.join(process.resourcesPath,'update-runtime') :
        path.join(__dirname,'..','src');
      const updater = await import(pathToFileURL(path.join(runtime,'software-update.mjs')).href);
      const packager = await import(pathToFileURL(path.join(runtime,'offline-update-package.mjs')).href);
      const windows = await import(pathToFileURL(path.join(runtime,'windows-validation-package.mjs')).href);
      const updates = currentUpdatePolicy();
      const result = await packager.stageOfflineUpdatePackage({
        packagePath, manifestPath,
        destination: path.join(app.getPath('userData'),'offline-updates'),
        currentVersion: app.getVersion(),
        keyring: updates.keyring,
        verifyManifest: (manifest,keyring,version) =>
          updater.verifyUpdateManifest(manifest,keyring,version,{production:false}),
        verifyPublisher: windows.verifyWindowsPublisher
      });
      await dialog.showMessageBox(windowRef, {
        type: 'info', title: 'Offline update verified',
        message: 'CORNHILL '+result.version+' is staged.',
        detail: 'The package, approved manifest and publisher identity passed verification. No installer was launched.',
        buttons: ['Close']
      });
    } catch (error) {
      diagnostic('offline-update-import-rejected', error);
      await dialog.showMessageBox(windowRef, {
        type: 'error', title: 'Offline update rejected',
        message: 'The removable-media package did not pass the approved security checks.',
        detail: 'The running application has not changed.',
        buttons: ['Close']
      });
    }
  }

  async function checkProductionUpdate(manual = false) {
    if (updateBusy || smokeMode || !app.isPackaged) return;
    updateBusy = true;
    try {
      const runtime = path.join(process.resourcesPath,'update-runtime','software-update.mjs');
      const {stageProductionUpdate,productionUpdatePolicy: keyring} = await import(pathToFileURL(runtime).href);
      if (keyring.keys.length === 0 || keyring.packageOrigins.length !== 1) {
        if (manual && windowRef) await dialog.showMessageBox(windowRef,{type:'info',
          message:'The production update channel is awaiting release approval.'});
        return;
      }
      productionUpdate = await stageProductionUpdate({ keyring, currentVersion: app.getVersion(),
        packageOrigin:keyring.packageOrigins[0],directory:path.join(app.getPath('userData'),'u') });
      if (manual && windowRef) await dialog.showMessageBox(windowRef,{type:'info',
        message:'CORNHILL '+productionUpdate.version+' is verified and staged for administrator installation.'});
    } catch { if (manual && windowRef) await dialog.showMessageBox(windowRef,{type:'error',
      message:'No production update could be verified.'}); }
    finally { updateBusy = false; }
  }

  async function start({ smoke = false } = {}) {
    try {
      diagnostic('application-starting');
      installAppScopedCertificateTrust();
      Menu.setApplicationMenu(Menu.buildFromTemplate([
        { label: 'CORNHILL', submenu: [
          ...(validation?.updates ? [{label:'Check and stage validation update',click:()=>void runValidationUpdateAction()},
            {label:'Reverify staged validation update',click:()=>void runValidationUpdateAction(true)},
            {label:'Import Offline Update',click:()=>void importOfflineValidationUpdate()}] : []),
          ...(!validation && mode==='main' && app.isPackaged ?
            [{label:'Check for CORNHILL updates',click:()=>void checkProductionUpdate(true)}] : []),
          { label: 'Quit ' + name, accelerator: 'Alt+F4', click: () => app.quit() }] }
      ]));
      await ensureService();
      await createWindow({ smoke });
      if (!smoke && app.isPackaged && mode === 'main') {
        try {
          const runtime = path.join(process.resourcesPath,'update-runtime','update-recovery-journal.mjs');
          const {createUpdateRecoveryJournal}=await import(pathToFileURL(runtime).href);
          const journal=createUpdateRecoveryJournal(path.join(app.getPath('userData'),'update-recovery'));
          const pending=await journal.read();
          if (pending) {
            diagnostic('update-recovery-journal-observed',null,{phase:pending.phase,version:pending.version,previousVersion:pending.previousVersion});
            await dialog.showMessageBox(windowRef,{
              type:'warning',title:'CORNHILL update recovery review required',
              message:'A previous update was interrupted before final verification.',
              detail:'Running version and database health must be reviewed. No automatic application or database rollback is allowed without the approved recovery procedure.',
              buttons:['Continue']
            });
          }
        } catch (error) {
          diagnostic('update-recovery-journal-check-failed',error);
          await dialog.showMessageBox(windowRef,{
            type:'error',title:'CORNHILL recovery journal could not be verified',
            message:'Automatic update recovery is unavailable until the journal is reviewed.',
            detail:'The application will not launch a staged installer.',
            buttons:['Close']
          });
        }
      }
      if (!smoke && !validation && mode==='main') void checkProductionUpdate();
      if (smoke) {
        if (validation) {
          const signInVisible = await windowRef.webContents.executeJavaScript(
            "Boolean(document.querySelector('#login:not([hidden])')?.getClientRects().length && document.querySelector('#staff-chooser button[data-login-mode=director]')?.getClientRects().length)");
          if (!signInVisible) throw Object.assign(new Error('The validation sign-in screen did not open.'), { code: 'VALIDATION_SIGN_IN_MISSING' });
          diagnostic('validation-sign-in-visible');
        }
        diagnostic('smoke-startup-succeeded');
        await stopValidation?.();
        stopValidation=undefined;
        diagnostic('smoke-validation-host-closed');
        windowRef?.destroy();
        windowRef = null;
        if (ownsTestService) await runHiddenPowerShell(stopper);
        diagnostic('smoke-request-exit');
        app.exit(0);
      }
    } catch (error) {
      diagnostic('application-start-failed', error);
      if (smoke) { app.exit(1); return; }
      await dialog.showMessageBox({
        type: 'error',
        title: name + ' could not start',
        message: validation?.external ? name + ' could not open the public pilot.' : name + ' could not connect to its protected local service.',
        detail: safeStartupMessage(error),
        buttons: ['Close']
      });
      app.quit();
    }
  }

  if (smokeMode) {
    app.whenReady().then(() => { diagnostic('electron-ready-smoke-test'); return start({ smoke: true }); })
      .catch((error) => { diagnostic('smoke-handler-failed', error); app.exit(1); });
  } else {
    if (mode === 'main' && !app.requestSingleInstanceLock()) { app.quit(); return; }
    app.on('second-instance', () => {
      if (!windowRef) return;
      if (windowRef.isMinimized()) windowRef.restore();
      windowRef.focus();
    });
    app.whenReady().then(start).catch((error) => { diagnostic('application-ready-handler-failed', error); app.exit(1); });
    app.on('activate', () => { if (!windowRef) void start(); });
  }
  app.on('before-quit', (event) => {
    diagnostic('application-before-quit', null, { ownsTestService });
    if (quitting) return;
    if (stopValidation) {
      event.preventDefault();
      quitting=true;
      stopValidation().catch(() => {}).finally(() => app.quit());
      return;
    }
    if (!ownsTestService) return;
    event.preventDefault();
    quitting = true;
    runHiddenPowerShell(stopper).catch(() => {}).finally(() => app.quit());
  });
  app.on('window-all-closed', () => { if (!smokeMode && process.platform !== 'darwin') app.quit(); });
}

module.exports = { startDesktop };
