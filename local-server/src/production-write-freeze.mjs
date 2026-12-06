import { lstat, mkdir, open, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";

const fail=code=>{throw Object.assign(new Error(code),{code});};

export function createProductionWriteFreeze({queueStatus,freezeWrites,releaseWrites,directory}={}){
  if(typeof queueStatus!=="function"||typeof freezeWrites!=="function"||typeof releaseWrites!=="function"||
     typeof directory!=="string"||directory.length<3)fail("UPDATE_FREEZE_ADAPTER_REQUIRED");
  const root=resolve(directory),lock=join(root,"school-update-write-freeze.lock");
  let acquired=false;
  async function verifyQueue(){
    const queue=await queueStatus();
    if(queue?.newWritesBlocked!==true||!Number.isSafeInteger(queue.pending)||queue.pending!==0||
       !Number.isSafeInteger(queue.inFlight)||queue.inFlight!==0||
       !Number.isSafeInteger(queue.needsReview)||queue.needsReview!==0)fail("UPDATE_QUEUE_NOT_SAFE");
    return Object.freeze({newWritesBlocked:true,pending:0,inFlight:0,needsReview:0});
  }
  async function releaseFreeze(){
    if(!acquired)return false;
    await releaseWrites();
    await unlink(lock).catch(error=>{if(error.code!=="ENOENT")throw error;});
    acquired=false;
    return true;
  }
  return Object.freeze({
    async acquire(){
      if(acquired)return verifyQueue();
      await mkdir(root,{recursive:true,mode:0o700});
      const entry=await lstat(root);
      if(!entry.isDirectory()||entry.isSymbolicLink()||entry.nlink!==1)fail("UPDATE_FREEZE_DIRECTORY_UNTRUSTED");
      const file=await open(lock,"wx",0o600);
      await file.writeFile(randomUUID()+"\n");await file.sync();await file.close();
      acquired=true;
      try{
        await freezeWrites();
        return await verifyQueue();
      }catch(error){
        await releaseFreeze().catch(()=>{});
        throw error;
      }
    },
    async verify(){if(!acquired)fail("UPDATE_WRITE_FREEZE_NOT_ACQUIRED");return verifyQueue();},
    async status(){
      return {acquired,queue:acquired?await verifyQueue().catch(()=>null):null};
    },
    release:releaseFreeze
  });
}
