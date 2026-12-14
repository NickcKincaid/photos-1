import test from 'node:test';
import assert from 'node:assert/strict';
import {onRequestGet as callback} from '../functions/api/auth/callback.js';
import {verifySession} from '../admin-lib/session.js';
const origin='https://nickckincaid.com';
const env={GITHUB_TOKEN:'fake',GITHUB_OAUTH_CLIENT_ID:'fake-client',GITHUB_OAUTH_CLIENT_SECRET:'fake-secret',ADMIN_SESSION_SECRET:'x'.repeat(32)};
const state='a'.repeat(48);
const request=()=>new Request(`${origin}/api/auth/callback?code=fake-code&state=${state}`,{headers:{Cookie:`photo_oauth_state=${state}`}});
async function simulate(responses, check){
  const real=globalThis.fetch, warn=console.warn, calls=[], logs=[];
  globalThis.fetch=async(url,opt)=>{
    calls.push({url,opt});
    // Emulate an older compatibility date: only manual is accepted here.
    assert.equal(opt.redirect,'manual');
    const next=responses[calls.length-1];
    if(next instanceof Error)throw next;
    assert.ok(next,'unexpected outbound request'); return next;
  };
  console.warn=(...args)=>logs.push(args);
  try {await check(await callback({env,request:request()}),calls,logs);}
  finally {globalThis.fetch=real; console.warn=warn;}
}
const token=()=>Response.json({access_token:'fake-token'});
const user=(login='nickckincaid')=>Response.json({login,id:123});
const redirected=()=>new Response(null,{status:302,headers:{Location:'https://untrusted.invalid/'}});
function failure(result,calls,logs,n,stage,status){
  assert.equal(result.status,502); assert.equal(calls.length,n);
  assert.equal(result.headers.get('cache-control'),'no-store');
  assert.match(result.headers.get('set-cookie'),/Max-Age=0/);
  assert.deepEqual(logs,[['GitHub OAuth callback failed',{stage,upstreamStatus:status}]]);
}
test('V43a completes OAuth on older Cloudflare redirect mode and issues a valid session',async()=>{
  await simulate([token(),user()],async(result,calls,logs)=>{
    assert.equal(result.status,303);assert.equal(result.headers.get('location'),'/admin/');
    assert.equal(calls.length,2);assert.equal(calls[0].url,'https://github.com/login/oauth/access_token');
    assert.equal(calls[1].url,'https://api.github.com/user');assert.deepEqual(logs,[]);
    const cookies=result.headers.getSetCookie(); const session=cookies.find(c=>c.startsWith('photo_session='));
    assert.ok(session);assert.match(session,/HttpOnly; Secure; SameSite=Lax/);
    assert.equal((await verifySession({env,request:new Request(origin+'/admin/',{headers:{Cookie:session.split(';')[0]}})})).ok,true);
  });
});
test('V43a rejects token exchange redirects without following them',async()=>{
  await simulate([redirected()],(r,c,l)=>failure(r,c,l,1,'token-exchange',302));
});
test('V43a rejects account lookup redirects without following them',async()=>{
  await simulate([token(),redirected()],(r,c,l)=>failure(r,c,l,2,'account-lookup',302));
});
test('V43a logs safe stage information on transport failures, not secrets',async()=>{
  await simulate([new Error('fake-secret fake-code')],(r,c,l)=>failure(r,c,l,1,'token-exchange',null));
});
test('V43a rejects an unauthorized GitHub account without issuing a session',async()=>{
  await simulate([token(),user('somebody-else')],(r,c,l)=>{
    assert.equal(r.status,403); assert.equal(c.length,2);assert.doesNotMatch(r.headers.get('set-cookie'),/photo_session=/); assert.deepEqual(l,[]);
  });
});
test('V43a rejects provider error payloads even with HTTP 200',async()=>{
  await simulate([Response.json({error:'bad_verification_code'})],(r,c,l)=>failure(r,c,l,1,'token-exchange',200));
});
