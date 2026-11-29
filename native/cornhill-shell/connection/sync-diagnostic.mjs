import {syntheticNativeSelfTest} from './sync-crypto.mjs';
const el=document.getElementById('sync-diagnostic');
try{el.textContent=await syntheticNativeSelfTest()?'Local encryption compatibility: passed (synthetic only).':'Local encryption compatibility: failed.'}catch{el.textContent='Local encryption compatibility: unavailable.'}
