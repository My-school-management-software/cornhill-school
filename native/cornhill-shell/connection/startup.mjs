// CORNHILL V89 independent-internet client launch. No passwords or gateway API calls.
const forbiddenHosts=['vercel.app','supabase.co','supabase.in','supabase.com'];
export function validateGatewayAddress(input){
  if(typeof input!=='string'||input.length>400)return {ok:false,reason:'Enter the secure CORNHILL gateway address.'};
  const candidate=input.trim();
  if(!/^https:\/\//i.test(candidate))return {ok:false,reason:'A secure https:// address is required.'};
  let url;
  try{url=new URL(candidate)}catch{return {ok:false,reason:'This is not a valid Internet address.'}}
  if(url.protocol!=='https:'||!url.hostname||url.username||url.password)return {ok:false,reason:'Use HTTPS without a username or password.'};
  if(url.pathname!=='/'||url.search||url.hash)return {ok:false,reason:'Enter the gateway origin only, without a page, query or fragment.'};
  const host=url.hostname.toLowerCase().replace(/\.$/,'');
  if(!/^[a-z0-9.\-\[\]:]+$/i.test(host))return {ok:false,reason:'The gateway hostname is invalid.'};
  if(forbiddenHosts.some(s=>host===s||host.endsWith('.'+s)))return {ok:false,reason:'Use the independent CORNHILL gateway, not a Vercel/Supabase address.'};
  if(['localhost','127.0.0.1','[::1]'].includes(host))return {ok:false,reason:'Localhost reaches only this device. Enter the remote school gateway.'};
  return {ok:true,origin:url.origin,appUrl:url.origin+'/app'};
}
export function gatewayStartupState(){
  return Object.freeze({cloudFinanceWritesAllowed:false,automaticSyncEnabled:false,gatewayVerified:false,softwareIsReleased:false});
}
if(typeof document!=='undefined'){
  document.addEventListener('DOMContentLoaded',()=>{
    const input=document.getElementById('gateway');
    const status=document.getElementById('status');
    const open=document.getElementById('open');
    const form=document.getElementById('gateway-form');
    try{input.value=localStorage.getItem('cornhill.gateway.origin.v89')||''}catch{}
    const refresh=()=>{
      const result=validateGatewayAddress(input.value);
      open.hidden=!result.ok;
      open.removeAttribute('href');
      if(result.ok){
        open.href=result.appUrl;
        status.textContent='Address format accepted. Gateway identity and connection are not yet verified.';
      }else status.textContent=result.reason;
      return result;
    };
    input.addEventListener('input',refresh);
    form.addEventListener('submit',event=>{
      event.preventDefault();
      const result=refresh();
      if(!result.ok)return;
      try{localStorage.setItem('cornhill.gateway.origin.v89',result.origin)}catch{}
      window.location.assign(result.appUrl);
    });
    open.addEventListener('click',event=>{
      const result=refresh();
      if(!result.ok){event.preventDefault();return}
      try{localStorage.setItem('cornhill.gateway.origin.v89',result.origin)}catch{}
    });
    refresh();
  });
}
