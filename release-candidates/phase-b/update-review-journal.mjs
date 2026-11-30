// CHS-SOFTWARE-001 — synthetic, durable update acceptance journal.
// No installer execution, source replacement, backup restoration or release switch.
// Evidence callbacks are trusted local adapters; production implementation must
// independently verify native signatures, backup identity and installed version.
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
const sha=/^[a-f0-9]{64}$/;
const deny=()=>{throw Error('Update review denied')};
const platforms=new Set(['windows-x64','android-arm64','main-windows-x64']);
const seq=x=>Number.isSafeInteger(x)&&x>=1;
export function createUpdateReviewJournal({filename,platform,installedSequence,syntheticOnly=false,clock=Date.now}={}){
 if(syntheticOnly!==true||typeof filename!=='string'||!filename||!platforms.has(platform)||!seq(installedSequence)||typeof clock!=='function')deny();
 const db=new DatabaseSync(filename);
 try{
  db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; CREATE TABLE IF NOT EXISTS identity(id INTEGER PRIMARY KEY CHECK(id=1), platform TEXT NOT NULL, installed INTEGER NOT NULL, high_water INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS reviews(id TEXT PRIMARY KEY, sequence INTEGER NOT NULL UNIQUE, digest TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('staged','rehearsing','rehearsed','failed')), backup_digest TEXT, created_at INTEGER NOT NULL);");
  db.prepare('INSERT OR IGNORE INTO identity VALUES(1,?,?,?)').run(platform,installedSequence,installedSequence);
  const i=db.prepare('SELECT * FROM identity WHERE id=1').get();
  if(i.platform!==platform||i.installed!==installedSequence)deny();
 }catch(e){db.close();throw e}
 const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}};
 const view=r=>Object.freeze({reviewId:r.id,sequence:r.sequence,sha256:r.digest,state:r.state,installAllowed:false,productionReleaseEnabled:false,requiresIndependentApproval:true});
 const row=id=>db.prepare('SELECT * FROM reviews WHERE id=?').get(id);
 const time=()=>{const n=clock();if(!Number.isSafeInteger(n)||n<0)deny();return n};
 function fail(id){return tx(()=>{if(db.prepare("UPDATE reviews SET state='failed' WHERE id=? AND state='rehearsing'").run(id).changes!==1)deny();return view(row(id))})}
 return Object.freeze({
  stage({sequence,sha256,platform:target}={}){
   if(target!==platform||!seq(sequence)||!sha.test(sha256??''))deny();
   return tx(()=>{
    const old=db.prepare('SELECT * FROM reviews WHERE sequence=?').get(sequence);
    if(old){if(old.digest!==sha256||old.state==='failed')deny();return view(old)}
    const i=db.prepare('SELECT * FROM identity WHERE id=1').get();
    if(sequence<=i.high_water||db.prepare("SELECT count(*) AS n FROM reviews WHERE state IN ('staged','rehearsing')").get().n!==0)deny();
    const id=randomUUID();
    db.prepare("INSERT INTO reviews(id,sequence,digest,state,created_at) VALUES(?,?,?,'staged',?)").run(id,sequence,sha256,time());
    db.prepare('UPDATE identity SET high_water=? WHERE id=1').run(sequence);
    return view(row(id));
   });
  },
  async rehearse({reviewId,verifyNativePackage,verifyIsolatedRestore,runIsolatedUpgrade}={}){
   if(typeof verifyNativePackage!=='function'||typeof verifyIsolatedRestore!=='function'||typeof runIsolatedUpgrade!=='function')deny();
   const r=tx(()=>{const current=row(reviewId);if(!current||current.state!=='staged')deny();db.prepare("UPDATE reviews SET state='rehearsing' WHERE id=?").run(reviewId);return current});
   const scope=Object.freeze({platform,sequence:r.sequence,sha256:r.digest,syntheticOnly:true});
   try{
    const sig=await verifyNativePackage(scope);
    if(sig?.verified!==true||sig.platform!==platform||sig.sequence!==r.sequence||sig.sha256!==r.digest)deny();
    const backup=await verifyIsolatedRestore(scope);
    if(backup?.verified!==true||backup.isolated!==true||backup.workingDatabaseWrites!==0||!sha.test(backup.backupSha256??'')||backup.sourceSequence!==installedSequence)deny();
    const evidence=await runIsolatedUpgrade(Object.freeze({...scope,backupSha256:backup.backupSha256}));
    if(evidence?.passed!==true||evidence.isolated!==true||evidence.workingDatabaseWrites!==0||evidence.rollbackVerified!==true||evidence.sequence!==r.sequence||evidence.sha256!==r.digest||evidence.backupSha256!==backup.backupSha256)deny();
    return tx(()=>{if(db.prepare("UPDATE reviews SET state='rehearsed',backup_digest=? WHERE id=? AND state='rehearsing'").run(backup.backupSha256,reviewId).changes!==1)deny();return view(row(reviewId))});
   }catch{fail(reviewId);deny()}
  },
  // Explicit recovery after the previous rehearsal process has stopped.
  // Never mark a crashed operation successful, and never roll back high_water.
  recoverInterrupted({previousProcessStopped}={}){
   if(previousProcessStopped!==true)deny();
   return tx(()=>({failedReviews:db.prepare("UPDATE reviews SET state='failed' WHERE state='rehearsing'").run().changes,installAllowed:false}));
  },
  status(){const i=db.prepare('SELECT * FROM identity WHERE id=1').get();return Object.freeze({platform,installedSequence:i.installed,highestReviewedSequence:i.high_water,installAllowed:false,productionReleaseEnabled:false})},
  close(){db.close()}
 });
}
