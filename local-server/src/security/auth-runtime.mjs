import { realpath } from "node:fs/promises";
import { isAbsolute, relative, sep } from "node:path";
import { createSmsRehearsalHandler } from "./sms-rehearsal-http-handler.mjs";
import { readLocalRuntimeDatabaseConfig } from "../db/runtime-config.mjs";
import { readLocalFinanceRuntimeDatabaseConfig } from "../db/finance-runtime-config.mjs";
import { createPostgresAuthRepositories } from "../db/auth-repositories.mjs";
import { createPostgresSchoolCatalogRepository } from "../db/school-catalog-repositories.mjs";
import { createPostgresAdmissionsRepository } from "../db/admissions-repositories.mjs";
import { createPostgresAdmissionEnquiryRepository } from "../db/admission-enquiry-repositories.mjs";
import { createPostgresAcademicsRepository } from "../db/academics-repositories.mjs";
import { createV35OfflineMarkTransactionRepository } from "../db/v35-offline-mark-transaction.mjs";
import { isV36IsolatedOfflineCommitEnabled, v116LocalPilotRequested, v116CheckJournal } from "./v36-isolated-commit-policy.mjs";
import { createPostgresAcademicTransitionRepository } from "../db/academic-transition-repositories.mjs";
import { createPostgresFinanceRepositories } from "../db/finance-repositories.mjs";
import { createArgon2PasswordHasher } from "./argon2-password-hasher.mjs";
import { createAuthService } from "./auth-service.mjs";
import { createAuthHttpHandler } from "./auth-http-handler.mjs";
import { createSchoolCatalogHttpHandler } from "./school-catalog-http-handler.mjs";
import { createSchoolRequirementsHttpHandler } from "./school-requirements-http-handler.mjs";
import { createStaffWorkspaceHandler } from "./staff-workspaces.mjs";
import { createAdmissionsHttpHandler } from "./admissions-http-handler.mjs";
import { createAdmissionEnquiryHttpHandler } from "./admission-enquiry-http-handler.mjs";
import { createLearnerProfileHttpHandler } from "./learner-profile-http-handler.mjs";
import { createAcademicsHttpHandler } from "./academics-http-handler.mjs";
import { createAcademicTransitionHttpHandler } from "./academic-transition-http-handler.mjs";
import { createPostgresStaffLeadershipRepository } from "../db/staff-leadership-repositories.mjs";
import { createStaffLeadershipHttpHandler } from "./staff-leadership-http-handler.mjs";
import { createPostgresStaffAdministrationRepository } from "../db/staff-administration-repositories.mjs";
import { createStaffAdministrationHttpHandler } from "./staff-administration-http-handler.mjs";
import { createBursarInvitationHttpHandler } from "./bursar-invitation-http-handler.mjs";
import { createCertificateSettingsHandler } from "./https-certificate-settings.mjs";
import { createPostgresBursarInvitationRepository } from "../db/bursar-invitation-repositories.mjs";
import {createConfiguredBursarMailer} from "./bursar-email-delivery.mjs";
import { createPostgresStaffOperationsRepository } from "../db/staff-operations-repositories.mjs";
import { createStaffOperationsHttpHandler } from "./staff-operations-http-handler.mjs";
import { createPostgresStaffLeaveReviewRepository } from "../db/staff-leave-review-repositories.mjs";
import { createStaffLeaveReviewHttpHandler } from "./staff-leave-review-http-handler.mjs";
import { createVicconnectHttpHandler } from "./vicconnect-http-handler.mjs";
import { createPostgresAttendanceImportRepository } from "../db/attendance-import-repositories.mjs";
import { createAttendanceImportHttpHandler } from "./attendance-import-http-handler.mjs";
import { createFinanceHttpHandler } from "./finance-http-handler.mjs";
import { createFinanceOperationsHttpHandler } from "./finance-operations-http-handler.mjs";
import { createEvidenceHttpHandler } from "./evidence-http-handler.mjs";
import { createPrivateEvidenceStore } from "./private-evidence-store.mjs";
import { createPostgresGuardianPortalRepository } from "../db/guardian-portal-repositories.mjs";
import { createGuardianPortalHttpHandler } from "./guardian-portal-http-handler.mjs";
import { createPostgresGuardianAccessRepository } from "../db/guardian-access-repositories.mjs";
import { createGuardianAccessHttpHandler } from "./guardian-access-http-handler.mjs";
import { createV74GuardianContactHttpHandler } from "./v74-guardian-contact-http-handler.mjs";
import { createPostgresParentAdmissionsRepository } from "../db/parent-admissions-repository.mjs";
import { createParentAdmissionsHttpHandler } from "./parent-admissions-http-handler.mjs";
import { createPostgresRecordsCentreRepository } from "../db/records-centre-repository.mjs";
import { createRecordsCentreHttpHandler } from "./records-centre-http-handler.mjs";
import { createPrivatePdfPreview } from "./private-pdf-preview.mjs";
import { createLocalBackupHistory } from "./local-backup-history.mjs";
import { createPostgresSchoolServicesRepository } from "../db/school-services-repository.mjs";
import { createSchoolServicesHttpHandler } from "./school-services-http-handler.mjs";
import { createPostgresDirectorAnalyticsRepository } from "../db/director-analytics-repository.mjs";
import { createDirectorAnalyticsHttpHandler } from "./director-analytics-http-handler.mjs";

function privateRecordsStore(env) {
  const recordsPath = env.CORNHILL_RECORDS_EVIDENCE_PATH;
  const financePath = env.CORNHILL_PRIVATE_EVIDENCE_PATH;
  let verified;
  return async () => {
    if (!recordsPath || !isAbsolute(recordsPath)) return null;
    verified ??= (async () => {
      try {
        const recordsRoot = await realpath(recordsPath);
        if (financePath) {
          const financeRoot = await realpath(financePath);
          const disjoint = (from, to) => {
            const rel = relative(from, to);
            return isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep);
          };
          if (!disjoint(recordsRoot, financeRoot) || !disjoint(financeRoot, recordsRoot)) return null;
        }
        return await createPrivateEvidenceStore({ rootPath: recordsRoot });
      } catch { return null; }
    })();
    return verified;
  };
}

export async function createLocalAuthRuntime({
  env = process.env,
  poolFactory,
  financePoolFactory,
  passwordHasherFactory = createArgon2PasswordHasher,
  bursarMailer = undefined,
  testInstallation = false, testDatabaseIdentityVerified = false, isolatedRelayAuthority, externalValidationOrigin, requireApprovedStaffDevice = false, deviceDiagnostic, pilotEndsAt, smsRehearsal
} = {}) {
  if (pilotEndsAt !== undefined && (!testInstallation || !testDatabaseIdentityVerified || !externalValidationOrigin))
    throw new Error("Pilot sessions require a verified isolated authority.");
  if (smsRehearsal && (!pilotEndsAt || !requireApprovedStaffDevice || !testInstallation || !testDatabaseIdentityVerified))
    throw new Error("SMS rehearsal requires a verified device-bound synthetic pilot.");
  const config = readLocalRuntimeDatabaseConfig(env);
  const financeConfig = readLocalFinanceRuntimeDatabaseConfig(env);
  const fingerprintSecret = env.CORNHILL_AUTH_FINGERPRINT_SECRET ?? "";
  if (Buffer.byteLength(fingerprintSecret, "utf8") < 32 || fingerprintSecret.startsWith("REPLACE_WITH_")) {
    throw new TypeError("A private authentication fingerprint secret of at least 32 bytes is required.");
  }
  if (typeof passwordHasherFactory !== "function") throw new TypeError("A password hasher factory is required.");

  let pool;
  let financePool;
  let enrollmentRuntime;
  let evidenceEnabled = false;
  try {
    const { Pool } = await import("pg");
    if (poolFactory !== undefined && typeof poolFactory !== "function") {
      throw new TypeError("Authentication database pool factory must be a function.");
    }
    pool = poolFactory ? await poolFactory(config) : new Pool(config);
    if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function" || typeof pool.end !== "function") {
      throw new TypeError("Authentication database pool contract is incomplete.");
    }

    const authClient = await pool.connect();
    let authIdentity;
    try {
      authIdentity = await authClient.query(
        "SELECT current_user AS database_user, current_database() AS database_name"
      );
    } finally {
      authClient.release();
    }
    if (authIdentity.rows[0]?.database_user !== "cornhill_auth_api" ||
        authIdentity.rows[0]?.database_name !== config.database) {
      throw new Error("Local authentication database identity check failed.");
    }

    const passwordHasher = await passwordHasherFactory();
    if (!passwordHasher || typeof passwordHasher.createDummyHash !== "function" ||
        typeof passwordHasher.hash !== "function" || typeof passwordHasher.isArgon2idHash !== "function" || typeof passwordHasher.verify !== "function") {
      throw new TypeError("Argon2id password hasher contract is incomplete.");
    }
    const dummyArgon2idHash = await passwordHasher.createDummyHash();
    if (!passwordHasher.isArgon2idHash(dummyArgon2idHash)) {
      throw new Error("Argon2id dummy hash did not meet the configured policy.");
    }

    const repositories = createPostgresAuthRepositories(pool);
    const authService = createAuthService({
      ...repositories, passwordHasher, dummyArgon2idHash, fingerprintSecret, sessionDeadline: pilotEndsAt
    });
    if (env.CORNHILL_ISOLATED_DEVICE_ENROLLMENT !== undefined) {
      const {createIsolatedEnrollmentRuntime} = await import("../sync/chs-v142-operational/enrollment-runtime.mjs");
      enrollmentRuntime = await createIsolatedEnrollmentRuntime({env,config,authService,pool,testInstallation,testDatabaseIdentityVerified,isolatedRelayAuthority, externalValidationOrigin, requireApprovedStaffDevice, deviceDiagnostic});
    }
    if (requireApprovedStaffDevice && !enrollmentRuntime?.staffDeviceAccess) {
      throw new Error("Staff device authorization is unavailable.");
    }
    const guardianPortalRepository = createPostgresGuardianPortalRepository(pool);
    const authRouteHandler = createAuthHttpHandler({
      authService, expectedOrigin: env.CORNHILL_LOCAL_ORIGIN,
      teacherDirectoryRepository: createPostgresStaffAdministrationRepository(pool),
      verifyGuardianEntry: enrollmentRuntime ? guardianPortalRepository.verifyApprovedEntry : undefined
    });
    const schoolCatalogRepository = createPostgresSchoolCatalogRepository(pool);
    const admissionsRepository = createPostgresAdmissionsRepository(pool);
    const admissionsRouteHandler = createAdmissionsHttpHandler({ authService, admissionsRepository, expectedOrigin: env.CORNHILL_LOCAL_ORIGIN });
    const admissionEnquiryRepository = createPostgresAdmissionEnquiryRepository(pool);
    const admissionEnquiryRouteHandler = createAdmissionEnquiryHttpHandler({ authService, repository: admissionEnquiryRepository, expectedOrigin: env.CORNHILL_LOCAL_ORIGIN });
    const learnerProfileRouteHandler = createLearnerProfileHttpHandler({ authService, repository: admissionsRepository, expectedOrigin: env.CORNHILL_LOCAL_ORIGIN });
    const academicsRepository = createPostgresAcademicsRepository(pool);
    // Isolated tests retain V36 policy. V116 additionally allows an explicitly
    // supervised loopback-only working pilot; default working startup remains off.
    const v36IsolatedTestOnly = isV36IsolatedOfflineCommitEnabled({
      testInstallation, testDatabaseIdentityVerified, env
    });
    const v116Pilot = v116LocalPilotRequested({env,config,testInstallation,testDatabaseIdentityVerified});
    if (v116Pilot && !await v116CheckJournal(pool)) throw new Error("V116 local pilot journal permissions not verified.");
    const v36OfflineRepository = createV35OfflineMarkTransactionRepository(pool,{deviceCurrent:enrollmentRuntime?.deviceCurrent});
    const academicsRouteHandler = createAcademicsHttpHandler({
      authService, academicsRepository, expectedOrigin: env.CORNHILL_LOCAL_ORIGIN,
      offlineMarkCommitRepository: v36OfflineRepository,
      verifyDeviceCommitProof: enrollmentRuntime?.verifyCommitProof,
      offlineMarkCommitEnabled: v36IsolatedTestOnly || v116Pilot ||
        (Boolean(enrollmentRuntime) && env.CORNHILL_OFFLINE_MARK_COMMIT_ISOLATED_TEST === "DIRECTOR_APPROVED_SYNTHETIC_ONLY")
    });
    // Posting remains OFF by default. No installation procedure turns this flag on.
    const transitionRepository = createPostgresAcademicTransitionRepository(pool, {
      postingEnabled: env.CORNHILL_APPROVED_TRANSITIONS_POSTING === 'DIRECTOR_ACCEPTED_AFTER_ISOLATED_TESTS'
    });
    const transitionRouteHandler = createAcademicTransitionHttpHandler({
      authService, repository: transitionRepository, expectedOrigin: env.CORNHILL_LOCAL_ORIGIN
    });
    const staffLeadershipRepository = createPostgresStaffLeadershipRepository(pool);
    const leadershipRouteHandler = createStaffLeadershipHttpHandler({
      authService, repository: staffLeadershipRepository, expectedOrigin: env.CORNHILL_LOCAL_ORIGIN
    });
    const staffAdministrationRepository = createPostgresStaffAdministrationRepository(pool);
    const staffAdministrationRouteHandler = createStaffAdministrationHttpHandler({
      authService, repository: staffAdministrationRepository, passwordHasher,
      expectedOrigin: env.CORNHILL_LOCAL_ORIGIN, activationSecret: fingerprintSecret,
      onError(diagnostic) {
        if (["verify-code","credential-setup","issue-code"].includes(diagnostic?.operation)) {
          console.warn(JSON.stringify({event:"staff_activation",...diagnostic}));
        }
      }
    });
    const bursarInvitationRouteHandler = createBursarInvitationHttpHandler({
      authService, repository: createPostgresBursarInvitationRepository(pool),
      passwordHasher, expectedOrigin: env.CORNHILL_LOCAL_ORIGIN,
      // Invitation emails require an independently approved and connected provider.
      // A missing mailer fails closed. No plaintext invitation tokens are returned to the Director.
      mailer: bursarMailer===undefined ? createConfiguredBursarMailer(env) : bursarMailer
    });
    const staffOperationsRepository = createPostgresStaffOperationsRepository(pool);
    const staffOperationsRouteHandler = createStaffOperationsHttpHandler({
      authService, repository: staffOperationsRepository, expectedOrigin: env.CORNHILL_LOCAL_ORIGIN
    });
    const staffLeaveReviewRepository = createPostgresStaffLeaveReviewRepository(pool);
    const staffLeaveReviewRouteHandler = createStaffLeaveReviewHttpHandler({
      authService, repository: staffLeaveReviewRepository, expectedOrigin: env.CORNHILL_LOCAL_ORIGIN
    });
    const vicconnectRouteHandler = createVicconnectHttpHandler({
      authService, pool, expectedOrigin: env.CORNHILL_LOCAL_ORIGIN
    });
    const attendanceImportRepository = createPostgresAttendanceImportRepository(pool);
    const attendanceImportRouteHandler = createAttendanceImportHttpHandler({
      authService, repository: attendanceImportRepository, expectedOrigin: env.CORNHILL_LOCAL_ORIGIN
    });
    const guardianAccessRepository = createPostgresGuardianAccessRepository(pool);
    const guardianAccessRouteHandler = createGuardianAccessHttpHandler({
      authService, repository: guardianAccessRepository, passwordHasher,
      expectedOrigin: env.CORNHILL_LOCAL_ORIGIN
    });
    const guardianPortalRouteHandler = createGuardianPortalHttpHandler({
      authService, repository: guardianPortalRepository, expectedOrigin: env.CORNHILL_LOCAL_ORIGIN
    });
    const schoolCatalogRouteHandler = createSchoolCatalogHttpHandler({
      authService, schoolRepository: schoolCatalogRepository,
      expectedOrigin: env.CORNHILL_LOCAL_ORIGIN
    });
    const v74GuardianContactHandler = createV74GuardianContactHttpHandler({authService,pool,expectedOrigin:env.CORNHILL_LOCAL_ORIGIN});
    const schoolRequirementsRouteHandler = createSchoolRequirementsHttpHandler({
      authService, pool, expectedOrigin: env.CORNHILL_LOCAL_ORIGIN
    });

    const parentAdmissionsRouteHandler = createParentAdmissionsHttpHandler({
      repository: createPostgresParentAdmissionsRepository(pool),
      passwordHasher, dummyArgon2idHash, fingerprintSecret, expectedOrigin: env.CORNHILL_LOCAL_ORIGIN
    });
    const recordsCentreRouteHandler = createRecordsCentreHttpHandler({
      repository: createPostgresRecordsCentreRepository(pool),
      authService, getEvidenceStore: privateRecordsStore(env), expectedOrigin: env.CORNHILL_LOCAL_ORIGIN,
      renderPdfPage: createPrivatePdfPreview(env.CORNHILL_LOCAL_PDF_RENDERER)
    });
    const schoolServicesRouteHandler = createSchoolServicesHttpHandler({
      repository: createPostgresSchoolServicesRepository(pool),
      authService, expectedOrigin: env.CORNHILL_LOCAL_ORIGIN,
      readBackupHistory: createLocalBackupHistory(pilotEndsAt === undefined ? env.LOCALAPPDATA : undefined)
    });
    const directorAnalyticsRouteHandler = createDirectorAnalyticsHttpHandler({
      repository: createPostgresDirectorAnalyticsRepository(pool),
      authService, expectedOrigin: env.CORNHILL_LOCAL_ORIGIN
    });
    const certificateSettingsHandler = createCertificateSettingsHandler({
      authService, expectedOrigin: env.CORNHILL_LOCAL_ORIGIN, localAppData: env.LOCALAPPDATA
    });
    const staffWorkspaceHandler = createStaffWorkspaceHandler({authService,pilot:pilotEndsAt!==undefined});
    const smsHandler = smsRehearsal && createSmsRehearsalHandler({ authService,
      expectedOrigin: env.CORNHILL_LOCAL_ORIGIN, outbox: smsRehearsal });
    const schoolRoutes = async (request, response) => {
      if (enrollmentRuntime && await enrollmentRuntime.handler(request,response)) return true;
      if (await staffWorkspaceHandler(request,response)) return true;
      if (await certificateSettingsHandler(request, response)) return true;
      if (await bursarInvitationRouteHandler(request, response)) return true;
      if (await staffAdministrationRouteHandler(request, response)) return true;
      if (await authRouteHandler(request, response)) return true;
      if (smsHandler && await smsHandler(request, response)) return true;
      if (await directorAnalyticsRouteHandler(request, response)) return true;
      if (await parentAdmissionsRouteHandler(request, response)) return true;
      if (await recordsCentreRouteHandler(request, response)) return true;
      if (await schoolServicesRouteHandler(request, response)) return true;
        if (await guardianAccessRouteHandler(request, response)) return true;
      if (await v74GuardianContactHandler(request, response)) return true;
      if (await guardianPortalRouteHandler(request, response)) return true;
      if (await schoolCatalogRouteHandler(request, response)) return true;
      if (await schoolRequirementsRouteHandler(request, response)) return true;
      if (await admissionEnquiryRouteHandler(request, response)) return true;
      if (await admissionsRouteHandler(request, response)) return true;
      if (await learnerProfileRouteHandler(request, response)) return true;
      if (await academicsRouteHandler(request, response)) return true;
      if (await transitionRouteHandler(request, response)) return true;
      if (await staffOperationsRouteHandler(request, response)) return true;
      if (await staffLeaveReviewRouteHandler(request, response)) return true;
      if (await vicconnectRouteHandler(request, response)) return true;
      if (await attendanceImportRouteHandler(request, response)) return true;
      return leadershipRouteHandler(request, response);
    };
    let routeHandler = schoolRoutes;
    let financeEnabled = false;
    if (financeConfig) {
      if (financePoolFactory !== undefined && typeof financePoolFactory !== "function") {
        throw new TypeError("Finance database pool factory must be a function.");
      }
      financePool = financePoolFactory ? await financePoolFactory(financeConfig) : new Pool(financeConfig);
      if (!financePool || typeof financePool.connect !== "function" ||
          typeof financePool.query !== "function" || typeof financePool.end !== "function") {
        throw new TypeError("Finance database pool contract is incomplete.");
      }
      const financeClient = await financePool.connect();
      let financeIdentity;
      try {
        financeIdentity = await financeClient.query(
          "SELECT current_user AS database_user, current_database() AS database_name"
        );
      } finally {
        financeClient.release();
      }
      if (financeIdentity.rows[0]?.database_user !== "cornhill_finance_api" ||
          financeIdentity.rows[0]?.database_name !== financeConfig.database) {
        throw new Error("Local finance database identity check failed.");
      }
      const financeRepository = createPostgresFinanceRepositories(financePool);
      const financeOperationsRouteHandler = createFinanceOperationsHttpHandler({
        authService, financeRepository, expectedOrigin: env.CORNHILL_LOCAL_ORIGIN
      });
      const financeRouteHandler = createFinanceHttpHandler({
        authService, financeRepository, expectedOrigin: env.CORNHILL_LOCAL_ORIGIN
      });
      const evidenceRoot = env.CORNHILL_PRIVATE_EVIDENCE_PATH;
      let evidenceRouteHandler = null;
      if (typeof evidenceRoot === "string" && evidenceRoot.trim()) {
        const evidenceStore = await createPrivateEvidenceStore({ rootPath: evidenceRoot });
        evidenceRouteHandler = createEvidenceHttpHandler({
          authService,
          evidenceRepository: financeRepository,
          evidenceStore,
          expectedOrigin: env.CORNHILL_LOCAL_ORIGIN
        });
        evidenceEnabled = true;
      }
      routeHandler = async (request, response) => {
        if (await schoolRoutes(request, response)) return true;
        if (await financeOperationsRouteHandler(request, response)) return true;
        if (await financeRouteHandler(request, response)) return true;
        return evidenceRouteHandler ? evidenceRouteHandler(request, response) : false;
      };
      financeEnabled = true;
    }

    let closed = false;
    return Object.freeze({
      authService,
      approveSoleDirectorDevice:enrollmentRuntime?.approveSoleDirectorDevice,
      listPilotDeviceRequests:enrollmentRuntime?.listPilotDeviceRequests,
      authHandler: enrollmentRuntime?.staffDeviceAccess ? async (request, response) => {
        const access = enrollmentRuntime.staffDeviceAccess;
        if (await access.handle(request, response)) return true;
        const handled = await routeHandler(request, response);
        if (handled && request.method === "POST" && response.statusCode === 200 &&
            new URL(request.url, env.CORNHILL_LOCAL_ORIGIN).pathname === "/api/v1/auth/logout") {
          access.forget(request.headers.cookie);
        }
        return handled;
      } : routeHandler,
      financeEnabled,
      offlineAcademicLocalPilot: v116Pilot,
      evidenceEnabled,
      fullSchoolEvidence: Object.freeze({
        frontendIntegrated: true,
        hostedDependenciesRemoved: true,
        schoolApiParity: false,
        offlineSyncAccepted: false,
        multiDeviceAccepted: false
      }),
      databaseUser: "cornhill_auth_api",
      financeDatabaseUser: financeEnabled ? "cornhill_finance_api" : null,
      async close() {
        if (closed) return;
        closed = true;
        const errors = [];
        try { enrollmentRuntime?.close(); } catch { errors.push(true); }
        for (const activePool of [financePool, pool]) {
          if (!activePool) continue;
          try { await activePool.end(); } catch { errors.push(true); }
        }
        if (errors.length) throw new Error("A local database pool could not close cleanly.");
      }
    });
  } catch (cause) {
    try { enrollmentRuntime?.close(); } catch { /* Preserve the original startup failure. */ }
    for (const activePool of [financePool, pool]) {
      if (activePool && typeof activePool.end === "function") {
        try { await activePool.end(); } catch { /* Preserve generic startup failure. */ }
      }
    }
    throw new Error(
      "Local authentication runtime could not start. Check private runtime configuration, database role grants and HTTPS origin.",
      { cause }
    );
  }
}
