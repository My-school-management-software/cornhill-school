// Finite synthetic allocation. Never recycles a slot or treats allocation as a commit.
import {DatabaseSync} from 'node:sqlite';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const hex=/^[0-9a-f]{64}$/;
const deny=()=>{throw Error('Synthetic RPC slot reservation rejected')};
export function createRpcSlotReservations({filename,mailbox,direction,slots,syntheticOnly=false}={}){
 if(syntheticOnly!==true||typeof filename!=='string'||!filename||!uuid.test(mailbox??'')||!['to-main','to-device'].includes(direction)||!Array.isArray(slots)||slots.length<1||slots.length>32||new Set(slots).size!==slots.length||slots.some(s=>!uuid.test(s??'')))deny();
 const db=new DatabaseSync(filename);
 const plan=JSON.stringify([...slots].sort());
 try{
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; CREATE TABLE IF NOT EXISTS rpc_slot_plan(id INTEGER PRIMARY KEY CHECK(id=1), mailbox TEXT NOT NULL, direction TEXT NOT NULL, plan TEXT NOT NULL); CREATE TABLE IF NOT EXISTS rpc_slot_bindings(message_id TEXT PRIMARY KEY, digest TEXT NOT NULL, slot TEXT UNIQUE NOT NULL); BEGIN IMMEDIATE;');
  const old=db.prepare('SELECT * FROM rpc_slot_plan WHERE id=1').get();
  if(old){if(old.mailbox!==mailbox||old.direction!==direction||old.plan!==plan)deny()}
  else db.prepare('INSERT INTO rpc_slot_plan VALUES(1,?,?,?)').run(mailbox,direction,plan);
  const existing=db.prepare('SELECT * FROM rpc_slot_bindings').all();
  if(existing.length>slots.length||existing.some(r=>!slots.includes(r.slot)||!uuid.test(r.message_id)||!hex.test(r.digest)))deny();
  db.exec('COMMIT');
 }catch(e){try{db.exec('ROLLBACK')}catch{}db.close();throw e}
 return Object.freeze({
 reserve({mailbox:m,direction:d,messageId,digest}={}){
  if(m!==mailbox||d!==direction||!uuid.test(messageId??'')||!hex.test(digest??''))deny();
  db.exec('BEGIN IMMEDIATE');
  try{
   const old=db.prepare('SELECT digest,slot FROM rpc_slot_bindings WHERE message_id=?').get(messageId);
   if(old){if(old.digest!==digest)deny();db.exec('COMMIT');return old.slot}
   const used=new Set(db.prepare('SELECT slot FROM rpc_slot_bindings').all().map(x=>x.slot));
   const slot=[...slots].sort().find(s=>!used.has(s));
   if(!slot)deny();
   db.prepare('INSERT INTO rpc_slot_bindings VALUES(?,?,?)').run(messageId,digest,slot);
   db.exec('COMMIT');return slot;
  }catch(e){db.exec('ROLLBACK');throw e}
 },
 status(){return Object.freeze({allocated:db.prepare('SELECT count(*) AS n FROM rpc_slot_bindings').get().n,capacity:slots.length,productionSyncEnabled:false})},
 close(){db.close()}
 });
}
