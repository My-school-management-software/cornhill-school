import {createServer,request} from "node:https";
import {createIsolatedRelayGateway} from "./relay-gateway.mjs";

export async function listenIsolatedRelay({port=0,tls,isolatedTestVerified,approvedExternalOrigin,...configuration}={}){
  if(isolatedTestVerified!==true||!Number.isInteger(port)||(port!==0&&(port<49152||port>65535))||
     !tls?.key||!tls?.cert||process.env.NODE_TLS_REJECT_UNAUTHORIZED==="0"){
    throw new Error("Isolated relay listener configuration rejected.");
  }
  if(approvedExternalOrigin!==undefined){
    const external=new URL(approvedExternalOrigin);
    if(external.origin!==approvedExternalOrigin||external.protocol!=="https:"||external.port||external.hostname.endsWith(".localhost")||
       !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(external.hostname))
      throw new Error("Isolated external origin rejected.");
  }
  let gateway;
  const server=createServer({...tls,minVersion:"TLSv1.2",requestTimeout:10000,headersTimeout:5000,maxHeaderSize:8192},
    (request,response)=>{
      if(!gateway){response.writeHead(503).end();return;}
      void gateway.handle(request,response).catch(()=>response.destroy());
    });
  server.maxConnections=64;
  try{
    await new Promise((resolve,reject)=>server.once("error",reject).listen(port,"127.0.0.1",resolve));
    const origin=approvedExternalOrigin??"https://localhost:"+server.address().port;
    gateway=createIsolatedRelayGateway({...configuration,origin,isolatedTestVerified:true});
    return Object.freeze({
      origin,
      async close(){
        if(server.listening){
          const stop=new Promise(resolve=>server.close(resolve));
          server.closeAllConnections();
          await stop;
        }
        await gateway.close();
      }
    });
  }catch(error){if(server.listening)await new Promise(resolve=>server.close(resolve));throw error;}
}

export function createIsolatedRelayFetch(origin,ca){
  const allowed=new URL(origin);
  if(allowed.protocol!=="https:"||allowed.hostname!=="localhost"||allowed.origin!==origin||!ca)
    throw new Error("Isolated relay trust configuration rejected.");
  return (target,options)=>new Promise((resolve,reject)=>{
    if(new URL(target).origin!==origin||process.env.NODE_TLS_REJECT_UNAUTHORIZED==="0"){
      reject(new Error("Relay TLS origin rejected."));return;
    }
    const req=request(target,{family:4,agent:false,method:options.method,headers:options.headers,
      signal:options.signal,ca,rejectUnauthorized:true},res=>{
      const chunks=[];
      let size=0;
      res.on("data",chunk=>{
        size+=chunk.length;
        if(size>100000){res.destroy(new Error("Relay response too large."));return;}
        chunks.push(chunk);
      });
      res.on("error",reject);
      res.on("end",()=>resolve(new Response(Buffer.concat(chunks),{status:res.statusCode,headers:res.headers})));
    });
    req.on("error",reject);
    req.end(options.body);
  });
}
