import { lstat, mkdir, open, rename, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";

const exactVersion=/^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$/;
const digest=/^[a-f0-9]{64}$/;

function fail(){throw Object.assign(new Error("UPDATE_RECOVERY_JOURNAL_UNTRUSTED"),{code:"UPDATE_RECOVERY_JOURNAL_UNTRUSTED"});}

export function createUpdateRecoveryJournal(directory,{readFileImpl,writeFileImpl}={}){
  if(typeof directory!=="string"||directory.length<3||typeof readFileImpl!=="function"&&readFileImpl!==undefined||
     typeof writeFileImpl!=="function"&&writeFileImpl!==undefined)fail();
  const root=resolve(directory),filename=join(root,"update-recovery.json");
  const fsRead=readFileImpl??(async path=>{
    const {readFile}=await import("node:fs/promises");
    return readFile(path);
  });
  const fsWrite=writeFileImpl??(async(path,bytes)=>{
    const file=await open(path,"wx",0o600);
    try{await file.writeFile(bytes);await file.sync();}finally{await file.close();}
  });
  function validate(record){
    if(!record||typeof record!=="object"||Array.isArray(record)||record.phase!=="prepared"||
       !exactVersion.test(record.previousVersion??"")||!exactVersion.test(record.version??"")||
       !digest.test(record.sha256??"")||typeof record.updatedAt!== "string"||
       !Number.isSafeInteger(Date.parse(record.updatedAt)))fail();
  }
  return Object.freeze({
    async prepare({previousVersion,version,sha256,updatedAt=new Date().toISOString()}){
      if(!exactVersion.test(previousVersion??"")||!exactVersion.test(version??"")||!digest.test(sha256??""))fail();
      await mkdir(root,{recursive:true,mode:0o700});
      const entry=await lstat(root);
      if(!entry.isDirectory()||entry.isSymbolicLink()||entry.nlink!==1)fail();
      const temporary=join(root,"."+randomUUID()+".tmp");
      try{
        const record={phase:"prepared",previousVersion,version,sha256,updatedAt};
        validate(record);
        await fsWrite(temporary,Buffer.from(JSON.stringify(record),"utf8"));
        await rename(temporary,filename);
      }catch(error){await unlink(temporary).catch(()=>{});throw error;}
    },
    async read(){
      let entry;
      try{entry=await lstat(filename);}catch(error){if(error.code==="ENOENT")return null;throw error;}
      if(!entry.isFile()||entry.isSymbolicLink()||entry.nlink!==1||entry.size>4096)fail();
      const bytes=await fsRead(filename);
      let record;
      try{record=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));validate(record);}catch{fail();}
      return Object.freeze(record);
    },
    async clear(){
      try{await unlink(filename);}catch(error){if(error.code==="ENOENT")return false;throw error;}
      return true;
    },
    filename
  });
}
