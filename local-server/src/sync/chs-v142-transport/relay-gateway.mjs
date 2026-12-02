import { randomUUID } from "node:crypto";
import { lstatSync, realpathSync, closeSync, openSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createRelayHandler } from "./relay-cloud-core.mjs";
import { createRelayGatewayAuthorization } from "./relay-gateway-token.mjs";

const maxBodyBytes=100000;
const denied=()=>new Error("Isolated relay configuration rejected.");
const backpressure=()=>Object.assign(new Error("Relay capacity exhausted."),{code:"RELAY_BUSY"});
const dbVersion=1;

function requirePrivateFile(filename,initialize){
  if(typeof filename!=="string"||!isAbsolute(filename)||resolve(filename)!==filename||
     realpathSync(dirname(filename))!==dirname(filename))throw denied();
  if(initialize)closeSync(openSync(filename,"wx",0o600));
  const stat=lstatSync(filename);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||realpathSync(filename)!==filename||
     (process.platform!=="win32"&&(stat.mode&0o077)!==0))throw denied();
}

function openRelayStore({filename,initialize,adminId,adminPublic,mainId,mainPublic,epoch,clock=Date.now}){
  requirePrivateFile(filename,initialize);
  const db=new DatabaseSync(filename);
  let tail=Promise.resolve(),queued=0,closed=false;
  try{
    db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=3000; PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON;");
    if(initialize){
      db.exec(`BEGIN;
        CREATE TABLE authority(id INTEGER PRIMARY KEY CHECK(id=1),adminid TEXT NOT NULL,adminkey TEXT NOT NULL,mainid TEXT NOT NULL,mainkey TEXT NOT NULL) STRICT;
        CREATE TABLE devices(id TEXT PRIMARY KEY,publickey TEXT NOT NULL UNIQUE,revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1))) STRICT;
        CREATE TABLE grants(mailbox TEXT PRIMARY KEY REFERENCES devices(id),revision INTEGER NOT NULL,expires INTEGER NOT NULL,epoch TEXT NOT NULL) STRICT;
        CREATE TABLE relay_clock(id INTEGER PRIMARY KEY CHECK(id=1),observed INTEGER NOT NULL,epoch TEXT NOT NULL) STRICT;
        INSERT INTO relay_clock VALUES(1,0,'');
        CREATE TABLE requests(actor TEXT NOT NULL,id TEXT NOT NULL,expires INTEGER NOT NULL,PRIMARY KEY(actor,id)) STRICT;
        CREATE TABLE messages(seq INTEGER PRIMARY KEY,mailbox TEXT NOT NULL REFERENCES devices(id),direction TEXT NOT NULL,id TEXT NOT NULL,encoded TEXT NOT NULL,digest TEXT NOT NULL,expires INTEGER NOT NULL,ack INTEGER NOT NULL DEFAULT 0 CHECK(ack IN (0,1)),UNIQUE(mailbox,direction,id)) STRICT;
        CREATE INDEX pending_delivery ON messages(mailbox,direction,ack,seq);
        CREATE INDEX requests_expiry ON requests(expires);`);
      db.prepare("INSERT INTO authority VALUES(1,?,?,?,?)").run(adminId,adminPublic,mainId,mainPublic);
      db.exec("PRAGMA application_id=1128812082; PRAGMA user_version=1; COMMIT;");
    }
    const pin=db.prepare("SELECT * FROM authority WHERE id=1").get();
    if(pin?.adminid!==adminId||pin.adminkey!==adminPublic||pin.mainid!==mainId||pin.mainkey!==mainPublic||
       db.prepare("PRAGMA application_id").get().application_id!==1128812082||
       db.prepare("PRAGMA user_version").get().user_version!==dbVersion||
       db.prepare("PRAGMA quick_check").get().quick_check!=="ok")throw denied();
    db.prepare('UPDATE relay_clock SET epoch=? WHERE id=1').run(epoch);
  }catch(error){db.close();throw error;}
  const tx={
    get:(sql,...args)=>db.prepare(sql).get(...args),
    all:(sql,...args)=>db.prepare(sql).all(...args),
    run:(sql,...args)=>db.prepare(sql).run(...args)
  };
  return {
    transaction(work){
      if(closed)throw denied();
      if(queued>=32)throw backpressure();
      queued++;
      const pending=tail.then(async()=>{
        db.exec("BEGIN IMMEDIATE");
        let result,error;
        try{
          const now=clock();
          const head=tx.get("SELECT observed,epoch FROM relay_clock WHERE id=1");
          if(head?.epoch!==epoch||!Number.isSafeInteger(now)||!Number.isSafeInteger(head.observed)||now<head.observed)throw denied();
          tx.run("UPDATE relay_clock SET observed=? WHERE id=1",now);
          db.exec("SAVEPOINT command");
          try{result=await work(tx,now);}
          catch(failure){error=failure;db.exec("ROLLBACK TO command");}
          db.exec("RELEASE command; COMMIT;");
        }catch(failure){db.exec("ROLLBACK");throw failure;}
        if(error)throw error;
        return result;
      }).finally(()=>{queued--;});
      tail=pending.catch(()=>{});
      return pending;
    },
    async close(){if(!closed){closed=true;await tail;db.close();}}
  };
}

const busy=new Set(["RELAY_BUSY","MAILBOX_QUOTA","GLOBAL_PAYLOAD_QUOTA","GLOBAL_IDENTITY_QUOTA","IDENTITY_QUOTA","REQUEST_QUOTA","DEVICE_QUOTA"]);
function write(response,status,value){
  const body=JSON.stringify(value);
  response.writeHead(status,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","Content-Length":Buffer.byteLength(body),
    "X-Content-Type-Options":"nosniff"});
  response.end(body);
}

export function createIsolatedRelayGateway({origin,filename,initialize=false,isolatedTestVerified=false,gatewayAuth,...settings}={}){
  const authority=new URL(origin);
  if(isolatedTestVerified!==true||authority.protocol!=="https:"||authority.origin!==origin||typeof initialize!=="boolean")throw denied();
  const authorization=createRelayGatewayAuthorization({...gatewayAuth,clock:settings.clock});
  const epoch=randomUUID();
  const store=openRelayStore({filename,initialize,...settings,epoch});
  let core;
  try{core=createRelayHandler({...settings,store,requireCurrentGrant:true,grantEpoch:epoch});}
  catch(error){void store.close();throw error;}
  return Object.freeze({
    async handle(request,response){
      if(!request.socket.encrypted||request.headers.host!==authority.host){write(response,421,{error:"Destination not verified."});return;}
      let subject;
      try{subject=authorization.authenticate(request.headers.authorization);}
      catch{write(response,401,{error:"Relay credential denied."});return;}
      if(request.url==="/relay/v1/epoch"&&request.method==="GET"){
        if(subject!==settings.mainId){write(response,403,{error:"Relay request denied."});return;}
        write(response,200,{epoch,productionSyncEnabled:false});return;
      }
      if(request.url!=="/relay/v1/command"){write(response,404,{error:"Route unavailable."});return;}
      if(request.method!=="POST"){write(response,405,{error:"Method unavailable."});return;}
      if(request.headers["content-type"]?.split(";")[0].trim()!=="application/json"||
         request.headers["content-encoding"]!==undefined){write(response,415,{error:"Expected JSON."});return;}
      const length=request.headers["content-length"];
      if(length!==undefined&&(!/^\d{1,6}$/.test(length)||Number(length)>maxBodyBytes)){
        response.setHeader("Connection","close");
        write(response,413,{error:"Request too large."});return;
      }
      let body;
      try{
        const chunks=[];
        let bytes=0;
        for await(const part of request){
          bytes+=part.length;
          if(bytes>maxBodyBytes){
            response.setHeader("Connection","close");
            write(response,413,{error:"Request too large."});return;
          }
          chunks.push(part);
        }
        body=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks)));
      }catch{if(!response.destroyed)write(response,400,{error:"Invalid relay request."});return;}
      try{
        if(body?.actor!==subject){write(response,403,{error:"Relay request denied."});return;}
        const result=await core.handle(body);
        write(response,200,{...result,productionSyncEnabled:false});
      }catch(error){
        if(busy.has(error?.code))write(response,429,{error:"Relay capacity temporarily unavailable."});
        else write(response,403,{error:"Relay request denied."});
      }
    },
    close:()=>store.close()
  });
}
