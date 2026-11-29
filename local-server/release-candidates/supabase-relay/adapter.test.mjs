import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {createSupabaseRelayReview} from './adapter.mjs';
import {sealMailboxMessage} from '../../src/sync/outbound-mailbox-envelope.mjs';
const origin='https://synthetic.supabase.co',mailbox=randomUUID(),token=randomBytes(32).toString('base64url'),apiKey='sb_publishable_synthetic_only',side='device';
const envelope=sealMailboxMessage({mailbox,direction:'to-main',payload:Buffer.from('synthetic'),key:randomBytes(32)});
test('provider adapter preserves exact upload and pull contracts without forwarding service keys',async()=>{
 const client=createSupabaseRelayReview({origin,mailbox,token,apiKey,side,fetchImpl:async(url,opts)=>{
  assert.equal(opts.redirect,'error');assert.equal(opts.credentials,'omit');assert.equal(opts.headers.Authorization,undefined);assert.equal(opts.headers.apikey,apiKey);
  const body=JSON.parse(opts.body);assert.equal(body.box,mailbox);assert.equal(body.secret,token);
  const upload=url.endsWith('/push_message');assert.equal(url,origin+'/rest/v1/rpc/'+(upload?'push_message':'pull_messages'));
  if(upload)assert.deepEqual(body.envelope,envelope);else assert.equal(body.after_cursor,'0');
  const r=new Response(JSON.stringify(upload?{messageId:envelope.header.messageId,stored:true}:{messages:[],nextCursor:'0'}),{headers:{'content-type':'application/json'}});Object.defineProperty(r,'url',{value:url});return r;
 }});
 const r=await client.upload(envelope);assert.equal(r.authoritativeCommitConfirmed,false);assert.equal((await client.pull()).persistCursorAutomatically,false);
});
test('untrusted project origin, privileged keys and redirected response refused',async()=>{
 for(const patch of [{origin:'https://evil.invalid'},{apiKey:'sb_secret_no'},{apiKey:'service-role'}])assert.throws(()=>createSupabaseRelayReview({origin,mailbox,token,apiKey,side,...patch}));
 const client=createSupabaseRelayReview({origin,mailbox,token,apiKey,side,fetchImpl:async()=>new Response('{}')});await assert.rejects(client.upload(envelope));
});
