import { closeSync, fstatSync, lstatSync, openSync, realpathSync, unlinkSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const fingerprint=/^[a-f0-9]{64}$/;
const unavailable=()=>new Error("Current recovery authority is unavailable.");
const valid=device=>uuid.test(device?.id??"")&&uuid.test(device?.staff??"")&&
  fingerprint.test(device?.fingerprint??"")&&Number.isSafeInteger(device?.revision)&&device.revision>=1;

function verifyPath(filename) {
  if(typeof filename!=="string"||!isAbsolute(filename)||resolve(filename)!==filename)throw unavailable();
  const parent=dirname(filename);
  if(realpathSync(parent)!==parent||!lstatSync(parent).isDirectory())throw unavailable();
}

export function initializeIsolatedRecoveryAuthority(filename,{isolatedTestVerified=false}={}) {
  if(isolatedTestVerified!==true)throw unavailable();
  verifyPath(filename);
  closeSync(openSync(filename,"wx",0o600));
  const db=new DatabaseSync(filename);
  try{
    db.exec(`PRAGMA synchronous=FULL;
      BEGIN;
      CREATE TABLE approval_events (
        device_id TEXT PRIMARY KEY, staff_id TEXT NOT NULL, fingerprint TEXT NOT NULL,
        revision INTEGER NOT NULL, revoked INTEGER NOT NULL CHECK (revoked IN (0,1))
      ) STRICT;
      CREATE TRIGGER no_approval_delete BEFORE DELETE ON approval_events
        BEGIN SELECT RAISE(ABORT,'Recovery authority history cannot be deleted'); END;
      CREATE TRIGGER no_approval_reactivation BEFORE UPDATE ON approval_events
        WHEN NEW.device_id<>OLD.device_id OR NEW.staff_id<>OLD.staff_id OR NEW.fingerprint<>OLD.fingerprint OR
        NEW.revision<OLD.revision OR NEW.revoked<>1
        BEGIN SELECT RAISE(ABORT,'Recovery authority rollback or reactivation denied'); END;
      PRAGMA application_id=1128812081;
      PRAGMA user_version=1;
      COMMIT;`);
  }finally{db.close();}
}

export function openIsolatedRecoveryAuthority(filename,{isolatedTestVerified=false}={}) {
  if(isolatedTestVerified!==true)throw unavailable();
  verifyPath(filename);
  const stat=lstatSync(filename);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||realpathSync(filename)!==filename||
      (process.platform!=="win32"&&(stat.mode&0o077)!==0))throw unavailable();
  const lease=filename+".active";
  // Never steal this fence. A crash requires an administrator to verify the
  // old runtime is down before clearing its stale isolated lease.
  const leaseHandle=openSync(lease,"wx",0o600);
  const fence=fstatSync(leaseHandle);
  let db,closed=false;
  function fenceIsCurrent(){
    try{
      const current=lstatSync(lease);
      return current.isFile()&&!current.isSymbolicLink()&&current.dev===fence.dev&&current.ino===fence.ino;
    }catch(error){if(error.code==="ENOENT")return false;throw error;}
  }
  function live(){
    if(closed||!fenceIsCurrent())throw unavailable();
    const current=lstatSync(filename);
    if(current.dev!==stat.dev||current.ino!==stat.ino||!current.isFile()||current.isSymbolicLink())throw unavailable();
  }
  function close(){
    if(closed)return;
    closed=true;
    try{db?.close();}finally{
      closeSync(leaseHandle);
      if(fenceIsCurrent())unlinkSync(lease);
    }
  }
  try{
    db=new DatabaseSync(filename);
    db.exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF;");
    if(db.prepare("PRAGMA application_id").get().application_id!==1128812081||
      db.prepare("PRAGMA user_version").get().user_version!==1||
      db.prepare("PRAGMA quick_check").get().quick_check!=="ok")throw unavailable();
    const find=db.prepare("SELECT * FROM approval_events WHERE device_id=?");
    const approve=db.prepare("INSERT OR IGNORE INTO approval_events VALUES (?,?,?,?,0)");
    const revoke=db.prepare(`INSERT INTO approval_events VALUES (?,?,?,?,1)
      ON CONFLICT(device_id) DO UPDATE SET revoked=1,revision=max(revision,excluded.revision)
      WHERE staff_id=excluded.staff_id AND fingerprint=excluded.fingerprint`);
    const allowed=device=>{
      live();
      if(!valid(device))return false;
      const row=find.get(device.id);
      return row?.revoked===0&&row.staff_id===device.staff&&row.fingerprint===device.fingerprint&&row.revision===device.revision;
    };
    return Object.freeze({
      allowed,
      approve(device){
        live();
        if(!valid(device))throw unavailable();
        approve.run(device.id,device.staff,device.fingerprint,device.revision);
        return allowed(device);
      },
      revoke(device){
        live();
        if(!valid(device))throw unavailable();
        return revoke.run(device.id,device.staff,device.fingerprint,device.revision).changes===1;
      },
      close
    });
  }catch(error){close();throw error;}
}
