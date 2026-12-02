"use strict";

(() => {
  const bridge=window.cornhillAndroidValidation;
  if(window.cornhillValidation||!bridge||typeof bridge.postMessage!=="function")return;
  const awaiting=new Map();
  bridge.onmessage=event=>{
    let data;
    try{data=JSON.parse(event.data);}catch{return;}
    const pending=awaiting.get(data.id);
    if(!pending)return;
    clearTimeout(pending.timeout);
    awaiting.delete(data.id);
    pending.resolve(data);
  };
  function invoke(action,body={}){
    if(awaiting.size>=2)return Promise.resolve({ok:false,state:"BUSY"});
    const id=crypto.randomUUID();
    return new Promise(resolve=>{
      const timeout=setTimeout(()=>{
        awaiting.delete(id);
        resolve({ok:false,state:"UNCONFIRMED"});
      },30000);
      awaiting.set(id,{resolve,timeout});
      try{bridge.postMessage(JSON.stringify({id,action,body}));}
      catch{clearTimeout(timeout);awaiting.delete(id);resolve({ok:false,state:"UNAVAILABLE"});}
    });
  }
  Object.defineProperty(window,"cornhillValidation",{value:Object.freeze({
    requestDevice:()=>invoke("request"),
    activateDevice:()=>invoke("activate"),
    verifyDevice:()=>invoke("verify"),
    listDevices:()=>invoke("devices"),
    decideDevice:(deviceId,revision,approve)=>invoke("decide",{deviceId,revision,approve}),
    revokeDevice:deviceId=>invoke("revoke",{deviceId}),
    queueMarks:body=>invoke("queue",body),
    status:()=>invoke("status"),
    sync:()=>invoke("sync"),
    signOut:()=>invoke("sign-out")
  })});
})();
