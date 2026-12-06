import { installReviewedProductionUpdate } from "./production-update-install.mjs";

export async function runControlledProductionUpdate({
  expected,approve,verifyStaged,prepareRecovery,install,verifyHealth,restore,
  reverifyRollback,record,recoveryJournal,writeFreeze
}){
  if(!writeFreeze||typeof writeFreeze.acquire!=="function"||typeof writeFreeze.verify!=="function"||
     typeof writeFreeze.release!=="function")throw Object.assign(new Error("UPDATE_FREEZE_REQUIRED"),{code:"UPDATE_FREEZE_REQUIRED"});
  await writeFreeze.acquire();
  try{
    const result=await installReviewedProductionUpdate({
      expected,approve,verifyStaged,queueStatus:()=>writeFreeze.verify(),prepareRecovery,
      install,verifyHealth,restore,reverifyRollback,record,recoveryJournal
    });
    await writeFreeze.release();
    return result;
  }catch(error){
    await writeFreeze.release().catch(()=>{});
    throw error;
  }
}
