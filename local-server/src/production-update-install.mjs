// Operating-system adapters supply verified evidence. No live installer is
// started by the update checker, and this coordinator never restores a database.
export async function installReviewedProductionUpdate({expected,approve,verifyStaged,queueStatus,
  prepareRecovery,install,verifyHealth,restore,reverifyRollback,record,recoveryJournal}) {
  if(!expected||!/^[a-f0-9]{64}$/.test(expected.sha256??"")||
      typeof expected.version!=="string"||!/^\d+\.\d+\.\d+$/.test(expected.version)) throw Error("UPDATE_IDENTITY_REQUIRED");
  if(await approve(expected)!==true)throw Error("UPDATE_APPROVAL_REQUIRED");
  const ensureEmpty=async()=>{
    const queue=await queueStatus();
    if(queue?.newWritesBlocked!==true||queue.pending!==0||queue.inFlight!==0||queue.needsReview!==0)
      throw Error("UPDATE_QUEUE_NOT_SAFE");
  };
  await ensureEmpty();
  const prior=await prepareRecovery();
  if(prior?.verified!==true||prior.databaseCompatible!==true||prior.rollbackReady!==true||
      !/^\d+\.\d+\.\d+$/.test(prior.version??""))throw Error("UPDATE_RECOVERY_NOT_READY");
  const staged=await verifyStaged();
  if(staged?.verified!==true||staged.sha256!==expected.sha256||staged.version!==expected.version)
    throw Error("UPDATE_STAGE_CHANGED");
  await record({phase:"prepared",previousVersion:prior.version,version:staged.version,sha256:staged.sha256});
  if(recoveryJournal){
    await recoveryJournal.prepare({previousVersion:prior.version,version:staged.version,sha256:staged.sha256});
    const persisted=await recoveryJournal.read();
    if(persisted?.phase!=="prepared"||persisted.previousVersion!==prior.version||
       persisted.version!==staged.version||persisted.sha256!==staged.sha256)throw Error("UPDATE_RECOVERY_JOURNAL_FAILED");
  }
  await ensureEmpty();
  const immediate=await verifyStaged();
  if(immediate?.verified!==true||immediate.sha256!==staged.sha256||immediate.version!==staged.version||
      immediate.packagePath!==staged.packagePath)throw Error("UPDATE_STAGE_CHANGED");
  // "prepared" is durable before Windows is invoked. If the process itself is
  // interrupted, a fresh administrator inspection must reconcile this state.
  try {
    if(await install(immediate)!==true||await verifyHealth(staged.version)!==true)throw Error("UPDATE_HEALTH_FAILED");
    await record({phase:"installed",version:staged.version});
    await recoveryJournal?.clear();
    return {state:"INSTALLED",version:staged.version};
  } catch {
    try{
      if(await reverifyRollback(prior)!==true||await restore(prior)!==true||
          await verifyHealth(prior.version)!==true)throw Error("UPDATE_ROLLBACK_FAILED");
      await record({phase:"rolled-back",version:prior.version});
      await recoveryJournal?.clear();
      return {state:"ROLLED_BACK",version:prior.version};
    }catch{
      await record({phase:"recovery-required",version:prior.version});
      return {state:"RECOVERY_REQUIRED",version:prior.version};
    }
  }
}

export async function inspectInterruptedProductionUpdate({journal,inspectInstalled,verifyHealth}){
  if(journal?.phase!=="prepared")throw Error("UPDATE_PENDING_JOURNAL_REQUIRED");
  const observed=await inspectInstalled();
  if(observed?.verified===true&&[journal.previousVersion,journal.version].includes(observed.version)&&
      await verifyHealth(observed.version)===true)
    return {state:"HEALTHY_REVIEW_REQUIRED",version:observed.version};
  return {state:"RECOVERY_REQUIRED",version:journal.previousVersion};
}
