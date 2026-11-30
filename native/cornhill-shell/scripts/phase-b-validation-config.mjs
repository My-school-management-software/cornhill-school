// Mutates only the ephemeral CI checkout for private test packaging.
import {readFileSync,writeFileSync} from 'node:fs';
export function validationConfig(c){
 if(c?.identifier!=='ug.co.cornhill.school'||c?.productName!=='CHS-SOFTWARE-001'||c?.build?.frontendDist!=='../connection'||!Array.isArray(c?.app?.security?.capabilities)||c.app.security.capabilities.length!==0)throw Error('Unreviewed native configuration');
 return {...c,identifier:'ug.co.cornhill.school.validation',productName:'CHS Private Validation',app:{...c.app,windows:c.app.windows.map(w=>({...w,title:'CHS-SOFTWARE-001 — PRIVATE VALIDATION',minWidth:320,minHeight:480}))}};
}
if(process.argv[1]&&import.meta.url===new URL('file:'+process.argv[1].replaceAll('\\','/')).href||process.argv[1]?.endsWith('phase-b-validation-config.mjs')){
 if(process.env.CI!=='true'||process.env.GITHUB_ACTIONS!=='true')throw Error('CI-only validation configuration');
 const path=new URL('../src-tauri/tauri.conf.json',import.meta.url);
 writeFileSync(path,JSON.stringify(validationConfig(JSON.parse(readFileSync(path,'utf8'))),null,2)+'\n');
}
