// V124: build-owned endpoint. Never trust a user-entered URL for school sign-in.
// This candidate has no provisioned gateway; it must remain locked.
export const APPROVED_GATEWAY_ORIGIN = null;

export function approvedGateway(configuredOrigin) {
  if (typeof configuredOrigin !== 'string' || configuredOrigin.length > 253) return null;
  let u;
  try { u = new URL(configuredOrigin); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port ||
      u.pathname !== '/' || u.search || u.hash ||
      configuredOrigin !== u.origin) return null;
  const host = u.hostname;
  const labels = host.split('.');
  if (labels.length < 2 || !labels.every(s => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)) ||
      !/^[a-z]{2,63}$/.test(labels.at(-1))) return null;
  const denied = ['localhost','local','internal','invalid','example','test','trycloudflare.com',
    'vercel.app','supabase.co','supabase.in','supabase.com'];
  if (denied.some(s => host === s || host.endsWith('.'+s))) return null;
  return Object.freeze({origin:u.origin,appUrl:u.origin+'/app'});
}
export function gatewayStartupState(){
  return Object.freeze({gatewayConfigured:approvedGateway(APPROVED_GATEWAY_ORIGIN)!==null,
    gatewayVerified:false,automaticSyncEnabled:false,cloudFinanceWritesAllowed:false,softwareIsReleased:false});
}
if(typeof document!=='undefined'){
  document.addEventListener('DOMContentLoaded',()=>{
    // No remote navigation in this validation binary, even if someone edits local storage.
    const state=gatewayStartupState();
    document.getElementById('status').textContent=state.gatewayConfigured?
      'Gateway address configured. This test build is not authorised for school sign-in.':
      'Outbound synchronization is not yet provisioned. School sign-in is unavailable in this test build.';
  });
}
