import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,rename} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {generateKeyPairSync,sign} from 'node:crypto';
import {inspectMigrationInventory,reviewMainInstallManifest} from './main-install-manifest.mjs';
test('main PC candidate must preserve every installed migration byte and append only',async t=>{
 const root=await mkdtemp(join(tmpdir(),'chs-main-migrations-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const installed=join(root,'installed'),candidate=join(root,'candidate');await mkdir(installed);await mkdir(candidate);
 const file=n=>String(n).padStart(3,'0')+'_synthetic.sql';
 for(let n=1;n<=142;n++){const body='-- synthetic migration '+n+'\n';await writeFile(join(installed,file(n)),body);await writeFile(join(candidate,file(n)),body)}
 await writeFile(join(candidate,file(143)),'-- synthetic additional migration\n');
 const key=generateKeyPairSync('ed25519'),now=Date.now();
 const input=async()=>{const manifestBytes=Buffer.from(JSON.stringify({product:'CHS-SOFTWARE-001',platform:'main-windows-x64',sequence:5,issuedAt:now-100,expiresAt:now+60000,migrations:await inspectMigrationInventory(candidate)}));return {manifestBytes,signature:sign(null,manifestBytes,key.privateKey),trustedPublicKey:key.publicKey,installedMigrationDirectory:installed,candidateMigrationDirectory:candidate,installedSequence:4,now}};
 const good=await input();const r=await reviewMainInstallManifest(good);assert.equal(r.installedMigrationCount,142);assert.equal(r.addedMigrations,1);assert.equal(r.installAllowed,false);
 await assert.rejects(reviewMainInstallManifest({...good,installedSequence:5}));
 await assert.rejects(reviewMainInstallManifest({...good,signature:Buffer.alloc(64)}));
 await writeFile(join(candidate,file(99)),'-- altered older migration\n');
 await assert.rejects(reviewMainInstallManifest(good));
 await assert.rejects(reviewMainInstallManifest(await input()));
 await writeFile(join(candidate,file(99)),'-- synthetic migration 99\n');
 await rename(join(candidate,file(99)),join(candidate,'099_renamed.sql'));
 await assert.rejects(reviewMainInstallManifest(await input()));
 await rename(join(candidate,'099_renamed.sql'),join(candidate,file(99)));
 await rm(join(candidate,file(143)));await rm(join(candidate,file(142)));
 await assert.rejects(reviewMainInstallManifest(await input()));
});
