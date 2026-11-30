import {Buffer} from 'node:buffer';
// Provider-neutral HTTPS request handler candidate; no listening socket or deployment configuration.
const MAX=100000;
export function createRelayEndpoint(handler,{trustedSupabaseGateway=false}={}){if(typeof handler?.handle!=='function')throw Error('HANDLER_REQUIRED');return async request=>{
 const respond=(status,data)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff'}});
 const deny=(status)=>respond(status,{state:'DENIED',authoritativeCommit:false});
 try{const u=new URL(request.url);if((trustedSupabaseGateway?(!['http:','https:'].includes(u.protocol)||!['/','/chs-synthetic-relay','/functions/v1/chs-synthetic-relay'].includes(u.pathname)):(u.protocol!=='https:'||u.pathname!=='/relay/v1/command'))||u.search||u.hash||request.method!=='POST')return deny(404);
 if(request.headers.get('content-type')!=='application/json'||request.headers.has('origin')||request.headers.has('content-encoding'))return deny(415);
 const length=request.headers.get('content-length');if(length!==null&&(!/^\d+$/.test(length)||Number(length)<1||Number(length)>MAX))return deny(413);
 if(!request.body)return deny(400);const reader=request.body.getReader();let size=0;const chunks=[];while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX){await reader.cancel();return deny(413)}chunks.push(Buffer.from(value))}if(!size||(length!==null&&size!==Number(length)))return deny(400);
 const raw=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));const command=JSON.parse(raw);if(JSON.stringify(command)!==raw)return deny(400);
 try{return respond(200,await handler.handle(command))}catch(e){if(['MAILBOX_QUOTA','IDENTITY_QUOTA','REQUEST_QUOTA','DEVICE_QUOTA','GLOBAL_IDENTITY_QUOTA','GLOBAL_PAYLOAD_QUOTA'].includes(e?.code))return respond(429,{state:'BACKPRESSURE',authoritativeCommit:false});return deny(400)}
 }catch{return deny(400)}
}}
