// Candidate: opaque, authenticated, bounded outbound mailboxes. No school database.
import {createHash} from 'node:crypto';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===[...keys].sort().join(',');
const b64=(s,max,bytes)=>{if(typeof s!=='string'||s.length<1||s.length>max||!/^[A-Za-z0-9_-]+$/.test(s))return false;const b=Buffer.from(s,'base64url');return b.toString('base64url')===s&&(bytes===undefined||b.length===bytes)};
const cursorOK=s=>typeof s==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(s)&&BigInt(s)<=9223372036854775807n;
const digest=token=>createHash('sha256').update(token,'ascii').digest();
const error=(status)=>Object.assign(new Error('Relay request denied'),{status});
function envelopeOK(e,mailbox,direction,now){
 if(!exact(e,['header','nonce','ciphertext','tag'])||!exact(e.header,['product','version','mailbox','messageId','direction','createdAt','expiresAt']))return false;
 const h=e.header;
 return h.product==='CHS-SOFTWARE-001'&&h.version===1&&h.mailbox===mailbox&&UUID.test(h.messageId)&&h.direction===direction&&
 Number.isSafeInteger(h.createdAt)&&h.createdAt>=0&&h.createdAt<=now+60000&&Number.isSafeInteger(h.expiresAt)&&h.expiresAt>now&&h.expiresAt>h.createdAt&&h.expiresAt-h.createdAt<=604800000&&
 b64(e.nonce,16,12)&&b64(e.tag,22,16)&&b64(e.ciphertext,87382)&&Buffer.from(e.ciphertext,'base64url').length<=65536;
}
function reply(res,status,data){
 const body=JSON.stringify(data);
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Content-Length':Buffer.byteLength(body),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'"});
 res.end(body);
}
async function readJson(req){
 if(req.headers['content-type']!=='application/json')throw error(415);
 const n=Number(req.headers['content-length']);
 if(!Number.isSafeInteger(n)||n<1||n>90000||req.headers['transfer-encoding']!==undefined)throw error(413);
 const chunks=[];let size=0;
 for await(const chunk of req){size+=chunk.length;if(size>90000||size>n)throw error(413);chunks.push(chunk)}
 if(size!==n)throw error(400);
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{throw error(400)}
}
export function createLoopbackRelayHandler({pool,maxMessages=128,clock=Date.now}={}){
 if(!pool||typeof pool.connect!=='function'||!Number.isInteger(maxMessages)||maxMessages<1||maxMessages>1000)throw new Error('Invalid relay configuration');
 return async(req,res)=>{
  let db,transaction=false;
  try{
   // Synthetic acceptance only. Do not deploy this handler on a public interface.
   if(req.socket.encrypted!==true||req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!=='127.0.0.1:'+req.socket.localPort)throw error(403);
   if(req.headers.cookie!==undefined)throw error(400);
   const auth=req.headers.authorization;
   if(typeof auth!=='string'||!auth.startsWith('Bearer ')||!b64(auth.slice(7),43,32))throw error(401);
   const u=new URL(req.url,'https://127.0.0.1');
   const m=/^\/v1\/mailboxes\/([^/]+)\/messages$/.exec(u.pathname);
   if(!m||!UUID.test(m[1])||u.origin!=='https://127.0.0.1'||u.hash||!req.url.startsWith('/v1/'))throw error(404);
   const mailbox=m[1],base=u.pathname;
   if(req.method==='POST'&&req.url!==base)throw error(400);
   if(req.method!=='GET'&&req.method!=='POST')throw error(405);
   const after=u.searchParams.get('after');
   if(req.method==='GET'&&(!cursorOK(after)||req.url!==base+'?after='+after||req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0')))throw error(400);
   db=await pool.connect();
   await db.query('BEGIN');transaction=true;
   const result=await db.query('SELECT side FROM chs_relay_review.access_keys WHERE mailbox=$1 AND token_digest=$2 AND NOT revoked',[mailbox,digest(auth.slice(7))]);
   if(result.rowCount!==1)throw error(403);
   const side=result.rows[0].side,now=clock();
   if(!Number.isSafeInteger(now)||now<0)throw error(503);
   let answer;
   if(req.method==='POST'){
    const direction=side==='main'?'to-device':'to-main';
    const env=await readJson(req);
    if(!envelopeOK(env,mailbox,direction,now))throw error(400);
    const id=env.header.messageId,encoded=JSON.stringify(env);
    // Serialize all appends to this mailbox to keep cursor order commit-safe.
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[mailbox]);
    const prior=await db.query('SELECT envelope=$3::jsonb AS same FROM chs_relay_review.messages WHERE mailbox=$1 AND message_id=$2',[mailbox,id,encoded]);
    if(prior.rowCount===1){if(!prior.rows[0].same)throw error(409)}
    else{
     const count=await db.query('SELECT count(*)::integer AS n FROM chs_relay_review.messages WHERE mailbox=$1',[mailbox]);
     if(count.rows[0].n>=maxMessages)throw error(429);
     await db.query('INSERT INTO chs_relay_review.messages(mailbox,message_id,direction,expires_ms,envelope) VALUES($1,$2,$3,$4,$5::jsonb)',[mailbox,id,direction,env.header.expiresAt,encoded]);
    }
    answer={messageId:id,stored:true};
   }else{
    const direction=side==='main'?'to-main':'to-device';
    const rows=await db.query('SELECT cursor::text,envelope FROM chs_relay_review.messages WHERE mailbox=$1 AND direction=$2 AND cursor>$3::bigint AND expires_ms>$4 ORDER BY cursor LIMIT 8',[mailbox,direction,after,now]);
    answer={messages:rows.rows,nextCursor:rows.rows.at(-1)?.cursor??after};
   }
   await db.query('COMMIT');transaction=false;
   reply(res,200,answer);
  }catch(e){
   if(transaction&&db)try{await db.query('ROLLBACK')}catch{}
   if(!res.headersSent&&!res.destroyed)reply(res,[400,401,403,404,405,409,413,415,429,503].includes(e.status)?e.status:503,{error:'Relay request denied'});
  }finally{db?.release()}
 };
}
