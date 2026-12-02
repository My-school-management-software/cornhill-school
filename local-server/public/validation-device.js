"use strict";

(() => {
  const native=window.cornhillValidation;
  if(!native)return;
  const panel=document.createElement("section");
  panel.className="workspace-card";
  panel.hidden=true;
  const title=document.createElement("h2");
  title.textContent="Validation device";
  const message=document.createElement("p");
  message.setAttribute("role","status");
  const devices=document.createElement("div");
  let principalId,displayedRoles,revision=0,refreshing=false;
  function button(label,action,target=panel){
    const control=document.createElement("button");
    control.type="button";
    control.textContent=label;
    control.addEventListener("click",async()=>{
      control.disabled=true;
      const current=revision;
      try{
        const response=await action();
        if(revision!==current)return;
        if(!response?.ok){message.textContent="Sign in or verify device approval before continuing.";return;}
        const result=response.result;
        message.textContent=(result?.state??"Ready").replaceAll("_"," ")+(Number.isInteger(result?.pending)?" · "+result.pending+" pending":"");
        if(result?.state==="pending_approval"&&typeof result.fingerprint==="string"){
          message.textContent += " · Device "+result.deviceId+" · Fingerprint "+result.fingerprint;
        }
      }catch{if(revision===current)message.textContent="Validation device temporarily unavailable.";}
      finally{control.disabled=false;}
    });
    target.append(control);
  }
  async function list(){
    const current=revision;
    const result=await native.listDevices();
    if(current!==revision)return {ok:false};
    devices.replaceChildren();
    if(!result.ok)return result;
    for(const row of result.result){
      const line=document.createElement("div");
      line.textContent=row.platform+" "+row.deviceId+" · "+row.state.replaceAll("_"," ");
      if(row.state==="pending_approval"){
        button("Approve",async()=>{if(current!==revision)return;const answer=await native.decideDevice(row.deviceId,row.revision,true);await list();return answer;},line);
        button("Reject",async()=>{if(current!==revision)return;const answer=await native.decideDevice(row.deviceId,row.revision,false);await list();return answer;},line);
      }
      if(row.state==="approved"){
        button("Revoke",async()=>{if(current!==revision)return;const answer=await native.revokeDevice(row.deviceId);await list();return answer;},line);
      }
      devices.append(line);
    }
    return result;
  }
  const actions=document.createElement("div");
  panel.append(title,actions,message,devices);
  async function reconcile(){
    if(refreshing)return;
    refreshing=true;
    try{await refreshSession();}finally{refreshing=false;}
  }
  async function refreshSession(){
    let data;
    try{
      const response=await fetch("/api/v1/auth/session",{cache:"no-store",signal:AbortSignal.timeout(5000)});
      data=response.ok?await response.json():null;
    }catch{return;}
    const p=data?.principal;
    if(p?.principalType!=="staff"||!Array.isArray(p.roles)){
      if(principalId){principalId=undefined;revision++;actions.replaceChildren();devices.replaceChildren();void native.signOut();}
      panel.hidden=true;return;
    }
    const currentRoles=[...p.roles].sort().join(" ");
    if(p.id===principalId&&currentRoles===displayedRoles){
      const connection=await native.status();
      if(connection?.ok&&typeof connection.result?.state==="string"){
        const {state,pending,review}=connection.result;
        if(state==="SIGN_IN_OR_VERIFY")message.textContent="Device approval or sign-in needs to be renewed.";
        else if(Number.isInteger(pending))message.textContent=pending+" pending · "+review+" need review";
      }
      return;
    }
    principalId=p.id;
    displayedRoles=currentRoles;
    revision++;
    panel.hidden=false;
    actions.replaceChildren();devices.replaceChildren();
    const director=p.roles.includes("director");
    const teacher=p.roles.some(role=>["teacher","class_teacher","upper_primary_teacher","lower_primary_teacher","nursery_head"].includes(role));
    if(director)button("Review device requests",list,actions);
    if(data.deviceApprovalRequired||teacher){
      button("Request device approval",native.requestDevice,actions);
      const reloadAfter=action=>async()=>{const result=await action();if(result?.ok)window.location.reload();return result;};
      const complete=data.deviceApprovalRequired?reloadAfter:action=>action;
      button("Activate approved device",complete(native.activateDevice),actions);
      button("Verify device",complete(native.verifyDevice),actions);
      if(teacher&&!director)button("Check queue",native.sync,actions);
    }else if(!director)panel.hidden=true;
  }
  window.addEventListener("DOMContentLoaded",()=>{
    document.querySelector("main")?.prepend(panel);
    void reconcile().catch(()=>{});
  });
  window.addEventListener("online",()=>{void reconcile().catch(()=>{});void native.sync().catch(()=>{});});
  window.addEventListener("pageshow",()=>void reconcile().catch(()=>{}));
  setInterval(()=>void reconcile().catch(()=>{}),10000);
})();
