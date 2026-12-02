import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rmdir, rm, rename, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { initializeIsolatedRecoveryAuthority, openIsolatedRecoveryAuthority } from "./recovery-authority.mjs";

test("separate recovery authority rejects a competing runtime and retains revocation across restart", async()=>{
  const directory=await realpath(await mkdtemp(join(tmpdir(),"chs-recovery-head-")));
  const file=join(directory,"authority.sqlite");
  const scope={isolatedTestVerified:true};
  const device={id:randomUUID(),staff:randomUUID(),revision:3,fingerprint:"a".repeat(64)};
  let authority;
  try{
    assert.throws(()=>openIsolatedRecoveryAuthority(file,scope));
    initializeIsolatedRecoveryAuthority(file,scope);
    assert.throws(()=>initializeIsolatedRecoveryAuthority(file,scope),{code:"EEXIST"});
    authority=openIsolatedRecoveryAuthority(file,scope);
    assert.equal(authority.allowed(device),false);
    assert.equal(authority.approve(device),true);
    assert.throws(()=>openIsolatedRecoveryAuthority(file,scope),{code:"EEXIST"});
    assert.equal(authority.revoke({...device,revision:4}),true);
    authority.close();
    authority=openIsolatedRecoveryAuthority(file,scope);
    assert.equal(authority.allowed(device),false);
    assert.equal(authority.approve(device),false);
    assert.equal(authority.approve({...device,revision:5}),false);
    assert.equal(authority.revoke({...device,staff:randomUUID()}),false);
    // Simulate an operator retiring a fence while an old process is still alive.
    await rename(file+".active",file+".retired");
    const owner=openIsolatedRecoveryAuthority(file,scope);
    try{
      assert.throws(()=>authority.allowed(device),/authority is unavailable/);
      authority.close();
      assert.throws(()=>openIsolatedRecoveryAuthority(file,scope),{code:"EEXIST"});
      assert.equal(owner.allowed(device),false);
    }finally{owner.close();}
  }finally{
    authority?.close();
    await rm(file,{force:true});
    await rm(file+'.retired',{force:true});
    await rmdir(directory);
  }
});
