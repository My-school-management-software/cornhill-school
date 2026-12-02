import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {runInNewContext} from "node:vm";
import {randomUUID} from "node:crypto";

test("Android bridge shares validation controls with Windows without exposing keys or sessions",async()=>{
  const code=await readFile(new URL("../public/validation-android.js",import.meta.url),"utf8");
  const calls=[];
  const android={postMessage(value){calls.push(JSON.parse(value));}};
  const win={cornhillAndroidValidation:android};
  runInNewContext(code,{window:win,crypto:{randomUUID},setTimeout,clearTimeout});
  assert.equal(win.cornhillValidation.sign,undefined);
  assert.equal(win.cornhillValidation.getCookie,undefined);
  const result=win.cornhillValidation.requestDevice();
  assert.equal(calls[0].action,"request");
  android.onmessage({data:JSON.stringify({id:calls[0].id,ok:true,result:{state:"pending_approval"}})});
  assert.equal((await result).result.state,"pending_approval");
  const desktop={cornhillValidation:{native:"windows"},cornhillAndroidValidation:android};
  runInNewContext(code,{window:desktop});
  assert.equal(desktop.cornhillValidation.native,"windows");
  const browser={};
  runInNewContext(code,{window:browser});
  assert.equal(browser.cornhillValidation,undefined);
});
