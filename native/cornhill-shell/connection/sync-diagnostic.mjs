import {syntheticNativeSelfTest} from './sync-crypto.mjs';
import {syntheticRpcCodecSelfTest} from './rpc-envelope-codec.mjs';
const el=document.getElementById('sync-diagnostic');
try{el.textContent=await syntheticNativeSelfTest()&&await syntheticRpcCodecSelfTest()?'Local encryption and RPC format compatibility: passed (synthetic only).':'Local encryption or RPC format compatibility: failed.'}catch{el.textContent='Local encryption or RPC format compatibility: unavailable.'}
