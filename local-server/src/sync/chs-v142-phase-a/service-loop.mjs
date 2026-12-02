// Continuous bounded supervisor with explicit lifetime and backoff; never starts itself.
// No production transport, secrets, or school record writer is created here.
import {setTimeout as delay} from 'node:timers/promises';
export function createPhaseAServiceLoop({cycle,intervalMs=15000,maxBackoffMs=120000,wait=(ms,signal)=>delay(ms,undefined,{signal}),retryJitter=0,random=Math.random,isolatedTestVerified=false}={}){
 if(isolatedTestVerified!==true||typeof cycle!=='function'||typeof wait!=='function'||!Number.isSafeInteger(intervalMs)||intervalMs<1000||intervalMs>60000||!Number.isSafeInteger(maxBackoffMs)||maxBackoffMs<intervalMs||maxBackoffMs>300000||
    !Number.isFinite(retryJitter)||retryJitter<0||retryJitter>0.5||typeof random!=='function')throw Error('Isolated synchronization supervisor denied');
 const nextDelay=failures=>{
  const bound=Math.min(maxBackoffMs,intervalMs*2**failures);
  const sample=failures&&retryJitter?random():1;
  if(!Number.isFinite(sample)||sample<0||sample>1)throw Error('Invalid retry jitter');
  return Math.max(intervalMs,Math.floor(bound*(1-retryJitter*(1-sample))));
 };
 let active=null,controller,report={attempts:0,completed:0,waitingForJournal:0,failed:0,unsafeResult:false,productionSyncEnabled:false};
 return Object.freeze({
  start(){if(active||report.unsafeResult)return false;controller=new AbortController();const signal=controller.signal;active=(async()=>{let failures=0;while(!signal.aborted){report.attempts++;let r,returned=false;try{r=await cycle({signal});returned=true}catch(error){if(error?.code==='CHS_UNSAFE_SYNC_RESULT'){report.unsafeResult=true;report.failed++;break}if(signal.aborted)break}if(returned&&r?.productionSyncEnabled!==false){report.unsafeResult=true;report.failed++;break}try{if(!returned)throw Error();if(r.state==='COMPLETE'){report.completed++;failures=0}else if(r.state==='AWAITING_AUTHORITATIVE_COMMIT'){report.waitingForJournal++;failures=0}else throw Error()}catch{report.failed++;failures=Math.min(failures+1,10)}if(signal.aborted)break;try{await wait(nextDelay(failures),signal)}catch{if(!signal.aborted)throw Error('Supervisor wait failed')}}})().finally(()=>{active=null});active.catch(()=>{});return true},
  async stop(){const running=active;if(!running)return;controller.abort();await running},
  status(){return Object.freeze({...report,running:active!==null})}
 });
}

