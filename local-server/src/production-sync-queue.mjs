import { DatabaseSync } from "node:sqlite";
import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { randomUUID } from "node:crypto";

const digest=/^[a-f0-9]{64}$/;
const fail=()=>{throw Object.assign(new Error("PRODUCTION_SYNC_QUEUE_UNAVAILABLE"),{code:"PRODUCTION_SYNC_QUEUE_UNAVAILABLE"});};

export async function createProductionSyncQueue(directory,{isolatedTestVerified=false}={}){
  if(isolatedTestVerified!==true||typeof directory!=="string"||!isAbsolute(directory)||resolve(directory)!==directory)fail();
  await lstat(directory).catch(error=>{if(error.code==="ENOENT")fail();throw error;});
  if(await realpath(directory)!==directory)fail();
  const db=new DatabaseSync(resolve(directory,"production-sync.sqlite"));
  try{
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF;
      CREATE TABLE IF NOT EXISTS queue(
        operation_id TEXT PRIMARY KEY,
        digest TEXT NOT NULL,
        state TEXT NOT NULL CHECK(state IN ('queued','in-flight','confirmed','conflict','review')),
        payload TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        changed_at INTEGER NOT NULL
      );`);
  }catch(error){db.close();throw error;}
  const tx=fn=>{db.exec("BEGIN IMMEDIATE");try{const value=fn();db.exec("COMMIT");return value}catch(error){db.exec("ROLLBACK");throw error;}};
  return Object.freeze({
    enqueue(operationId,payload,digestValue,{now=Date.now()}={}){
      if(!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(operationId??"")||
         !digest.test(digestValue??"")||!payload||typeof payload!=="object"||Array.isArray(payload))fail();
      const serialized=JSON.stringify(payload);
      return tx(()=>{
        const existing=db.prepare("SELECT digest,payload FROM queue WHERE operation_id=?").get(operationId);
        if(existing){
          if(existing.digest!==digestValue||existing.payload!==serialized)fail();
          return "duplicate";
        }
        db.prepare("INSERT INTO queue VALUES(?,?,?,?,?,?)").run(operationId,digestValue,"queued",serialized,now,now);
        return "queued";
      });
    },
    status(){
      const row=db.prepare(`SELECT
        coalesce(sum(CASE WHEN state='queued' THEN 1 ELSE 0 END),0) pending,
        coalesce(sum(CASE WHEN state='in-flight' THEN 1 ELSE 0 END),0) inFlight,
        coalesce(sum(CASE WHEN state IN ('conflict','review') THEN 1 ELSE 0 END),0) needsReview
        FROM queue`).get();
      return Object.freeze({
        pending:Number(row.pending),inFlight:Number(row.inFlight),needsReview:Number(row.needsReview)
      });
    },
    maintenanceStatus(newWritesBlocked){
      if(typeof newWritesBlocked!=="boolean")fail();
      const counts=this.status();
      return Object.freeze({...counts,newWritesBlocked});
    },
    markConfirmed(operationId){
      if(!/^[a-f0-9-]{36}$/.test(operationId??""))fail();
      return tx(()=>{
        const result=db.prepare("UPDATE queue SET state='confirmed',changed_at=? WHERE operation_id=? AND state='queued'").run(Date.now(),operationId);
        return result.changes===1;
      });
    },
    markReview(operationId,state="conflict"){
      if(!["conflict","review"].includes(state)||!/^[a-f0-9-]{36}$/.test(operationId??""))fail();
      return tx(()=>{
        const result=db.prepare("UPDATE queue SET state=?,changed_at=? WHERE operation_id=?").run(state,Date.now(),operationId);
        return result.changes===1;
      });
    },
    close(){db.close();}
  });
}
