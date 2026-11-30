// Candidate only: use a separate disposable database for evaluation. No automatic connection or migration.
const numeric=new Set(['n','identities','retained','pending','expiredunacknowledged','expires','ack','revoked','seq','payloadbytes']);
function normalize(row){if(!row)return undefined;return Object.fromEntries(Object.entries(row).map(([k,v])=>{if(numeric.has(k)&&typeof v==='string'){const n=Number(v);if(!Number.isSafeInteger(n))throw Error('UNSAFE_DB_NUMBER');return [k,n]}return [k,v]}))}
export function createPostgresRelayStore(pool){
 if(typeof pool?.connect!=='function')throw Error('POOL_REQUIRED');
 return Object.freeze({async transaction(work){const c=await pool.connect();let broken=false;try{
  await c.query('BEGIN');await c.query('SET LOCAL search_path = chs_relay_candidate, pg_catalog');await c.query("SET LOCAL lock_timeout = '5s'");await c.query("SET LOCAL statement_timeout = '10s'");
  // Single pinned authority row serializes commands across instances. No automatic bootstrap.
  const lock=await c.query('SELECT id FROM authority WHERE id=1 FOR UPDATE');if(lock.rowCount!==1)throw Error('AUTHORITY_NOT_INITIALIZED');
  const query=async(sql,args)=>{let i=0;const converted=sql.replace(/\?/g,()=>`$${++i}`);if(i!==args.length)throw Error('BIND_COUNT');return c.query(converted,args)};
  const value=await work({get:async(sql,...args)=>normalize((await query(sql,args)).rows[0]),all:async(sql,...args)=>(await query(sql,args)).rows.map(normalize),run:async(sql,...args)=>{await query(sql,args)}});
  await c.query('COMMIT');return value;
 }catch(e){try{await c.query('ROLLBACK')}catch{broken=true}throw e}finally{c.release(broken?Error('ROLLBACK_FAILED'):undefined)}}});
}
