// Provider adapter for review: reuses the existing verified client contract.
// No automatic provisioning, actual project address, credential or deployment.
import {createOutboundRelayClient} from '../../src/sync/outbound-relay-client.mjs';
export function createSupabaseRelayReview({origin,apiKey,mailbox,side,token,fetchImpl=globalThis.fetch,timeoutMs=10000}={}){
 const fail=()=>{throw new Error('Supabase relay review unavailable')};
 let u;try{u=new URL(origin)}catch{fail()}
 if(u.origin!==origin||u.protocol!=='https:'||u.port||!(/^[a-z0-9-]+\.supabase\.co$/).test(u.hostname)||typeof apiKey!=='string'||!apiKey.startsWith('sb_publishable_')||apiKey.length>256||typeof fetchImpl!=='function')fail();
 const transport=async(url,options)=>{
  const target=new URL(url);
  if(target.origin!==origin||target.pathname!=='/v1/mailboxes/'+mailbox+'/messages'||options.headers.Authorization!=='Bearer '+token)fail();
  const upload=options.method==='POST';
  if(!upload&&options.method!=='GET')fail();
  const endpoint=origin+'/rest/v1/rpc/'+(upload?'push_message':'pull_messages');
  const body=upload?{box:mailbox,secret:token,envelope:JSON.parse(options.body)}:{box:mailbox,secret:token,after_cursor:target.searchParams.get('after')};
  const response=await fetchImpl(endpoint,{method:'POST',body:JSON.stringify(body),credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal:options.signal,headers:{apikey:apiKey,'Content-Type':'application/json','Content-Profile':'chs_sync_rpc',Accept:'application/json'}});
  if(response.status!==200||response.redirected||response.url!==endpoint)fail();
  const wrapped=new Response(response.body,{status:response.status,headers:{'Content-Type':response.headers.get('content-type')??''}});
  Object.defineProperty(wrapped,'url',{value:url});return wrapped;
 };
 return createOutboundRelayClient({origin,mailbox,side,token,fetchImpl:transport,timeoutMs});
}
