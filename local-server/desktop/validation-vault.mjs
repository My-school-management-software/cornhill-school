import { randomUUID } from "node:crypto";
import { lstat, open, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { createSecureCredentialStore } from "../src/secure-credentials.mjs";

const maxBytes=1_500_000;
const namePattern=/^[a-z0-9-]{1,110}$/;
const unavailable=()=>new Error("The protected Windows validation store is unavailable.");

export function createWindowsValidationVault(directory,safeStorage,{platform=process.platform}={}){
  if(platform!=="win32"||!safeStorage?.isEncryptionAvailable()||typeof safeStorage.encryptString!=="function"||
     typeof safeStorage.decryptString!=="function")throw unavailable();
  const filename=key=>{
    if(!namePattern.test(key??""))throw unavailable();
    return join(directory,key+".dpapi");
  };
  return createSecureCredentialStore({
    async set(key,value){
      if(Buffer.byteLength(value)>maxBytes)throw unavailable();
      const path=filename(key),temporary=join(directory,randomUUID()+".tmp");
      const sealed=safeStorage.encryptString(JSON.stringify({key,value}));
      try{
        const file=await open(temporary,"wx",0o600);
        try{await file.writeFile(sealed);await file.sync();}finally{await file.close();}
        await rename(temporary,path);
      }catch(error){await unlink(temporary).catch(()=>{});throw error;}
      finally{sealed.fill(0);}
    },
    async get(key){
      const path=filename(key);
      try{
        const entry=await lstat(path);
        if(!entry.isFile()||entry.isSymbolicLink()||entry.nlink!==1||entry.size>maxBytes+65536)throw unavailable();
        const file=await open(path,"r");
        try{
          const bytes=Buffer.alloc(entry.size+1);
          const {bytesRead}=await file.read(bytes);
          if(bytesRead!==entry.size)throw unavailable();
          try{
            const plain=JSON.parse(safeStorage.decryptString(bytes.subarray(0,bytesRead)));
            if(plain.key!==key||typeof plain.value!=="string"||Buffer.byteLength(plain.value)>maxBytes)throw unavailable();
            return plain.value;
          }finally{bytes.fill(0);}
        }finally{await file.close();}
      }catch(error){if(error.code==="ENOENT")return null;throw error;}
    },
    async delete(key){try{await unlink(filename(key));}catch(error){if(error.code!=="ENOENT")throw error;}}
  });
}
