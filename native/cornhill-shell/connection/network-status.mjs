// V143: online/offline events are advisory only, never authorise login or retry writes.
export function networkStatus(online){
 return Object.freeze({networkAvailable:online===true,gatewayVerified:false,automaticSyncEnabled:false,loginAuthorized:false,
 message:online===true?'Network available. School gateway has not been verified.':'Network unavailable or unknown. No school connection established.'});
}
export function attachNetworkStatus({target,events,online}){
 const update=()=>{target.textContent=networkStatus(online()).message};
 update();events.addEventListener('online',update);events.addEventListener('offline',update);
 return ()=>{events.removeEventListener('online',update);events.removeEventListener('offline',update)};
}
if(typeof document!=='undefined')document.addEventListener('DOMContentLoaded',()=>{
 const target=document.getElementById('network-status');
 if(target)attachNetworkStatus({target,events:globalThis,online:()=>navigator.onLine});
});
