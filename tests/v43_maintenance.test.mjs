import test from 'node:test';
import assert from 'node:assert/strict';
import {onRequestGet as mediaGet,onRequestHead as mediaHead} from '../functions/media/[[all]].js';
import {onRequestGet as callback} from '../functions/api/auth/callback.js';
import {onRequestGet as login} from '../functions/api/auth/login.js';
import {onRequestPost as deleteProject} from '../functions/api/admin/delete.js';

const origin='https://nickckincaid.com';
const name='tokyo-02.jpg';
function staticContext(method='GET',status=200,download=true) {
  let forwarded;
  const request=new Request(`${origin}/media/tokyo/old.jpg${download?'?download='+name:''}`,{method,headers:{'If-None-Match':'"old"','If-Modified-Since':'Mon, 01 Jan 2024 00:00:00 GMT'}});
  return {request,env:{PHOTO_BUCKET:{async get(){return null;},async head(){return null;}},ASSETS:{async fetch(req){forwarded=req;return new Response(method==='HEAD'?null:'img',{status,headers:{'Content-Type':'image/jpeg','Cache-Control':'public, max-age=3600','Content-Length':'3'}});}}},get forwarded(){return forwarded;}};
}
test('legacy static image download preserves requested filename and bypasses conditional response',async()=>{
  const ctx=staticContext();const result=await mediaGet(ctx);
  assert.equal(result.status,200);assert.equal(await result.text(),'img');
  assert.equal(result.headers.get('content-disposition'),`attachment; filename="${name}"`);
  assert.equal(result.headers.get('cache-control'),'private, no-store');
  assert.equal(ctx.forwarded.headers.get('if-none-match'),null);
  assert.equal(ctx.forwarded.headers.get('if-modified-since'),null);
});
test('legacy static HEAD download keeps headers and has no body',async()=>{
  const result=await mediaHead(staticContext('HEAD'));
  assert.equal(result.headers.get('content-length'),'3');
  assert.equal(result.headers.get('content-disposition'),`attachment; filename="${name}"`);
  assert.equal(await result.text(),'');
});
test('static download does not label a 404 as an attachment',async()=>{
  const result=await mediaGet(staticContext('GET',404));
  assert.equal(result.status,404);assert.equal(result.headers.get('content-disposition'),null);
});
test('ordinary static fallback remains unchanged',async()=>{
  const ctx=staticContext('GET',200,false);const result=await mediaGet(ctx);
  assert.equal(result.headers.get('cache-control'),'public, max-age=3600');
  assert.equal(result.headers.get('content-disposition'),null);
  assert.equal(ctx.forwarded.headers.get('if-none-match'),'"old"');
});
const env={GITHUB_TOKEN:'test',GITHUB_OAUTH_CLIENT_ID:'client',GITHUB_OAUTH_CLIENT_SECRET:'secret',ADMIN_SESSION_SECRET:'x'.repeat(32)};
function assertPrivate(result,status){assert.equal(result.status,status);assert.equal(result.headers.get('cache-control'),'no-store');assert.equal(result.headers.get('referrer-policy'),'no-referrer');}
test('OAuth callback and login error responses are explicitly private',async()=>{
  assertPrivate(await callback({env:{},request:new Request(origin+'/api/auth/callback')}),503);
  assertPrivate(await callback({env,request:new Request('https://preview.example/api/auth/callback')}),400);
  assertPrivate(await callback({env,request:new Request(origin+'/api/auth/callback?code=secret&state=bad')}),403);
  assertPrivate(login({env:{},request:new Request(origin+'/api/auth/login')}),503);
});
test('OAuth credential requests do not follow redirects, and failed provider clears state',async()=>{
  const original=globalThis.fetch;const calls=[];const state='a'.repeat(48);
  globalThis.fetch=async(url,options)=>{calls.push(options);if(calls.length===1)return Response.json({access_token:'test'});throw Error('provider redirect rejected');};
  try {
    const result=await callback({env,request:new Request(origin+`/api/auth/callback?code=code&state=${state}`,{headers:{Cookie:`photo_oauth_state=${state}`}})});
    assertPrivate(result,502);assert.equal(calls.length,2);assert.ok(calls.every(c=>c.redirect==='manual'));
    assert.match(result.headers.get('set-cookie'),/Max-Age=0/);
  } finally {globalThis.fetch=original;}
});
const A='a'.repeat(40), B='b'.repeat(40), C='c'.repeat(40), D='d'.repeat(40);
const manifestPath='media/_optimized/manifest.json';
const encode=obj=>Buffer.from(JSON.stringify(obj)).toString('base64');
async function deletion(manifestRead,manifestPinned) {
  const original=globalThis.fetch;const writes=[];
  const project={title:'Tokyo',cover:'/media/tokyo/old.jpg',gallery:[],photo_details:[]};
  globalThis.fetch=async(url,opt={})=>{
    const path=new URL(url).pathname;if((opt.method||'GET')!=='GET')writes.push(path);
    if(path.endsWith('/contents/content/projects/tokyo.json'))return Response.json({sha:A,content:encode(project)});
    if(path.endsWith('/contents/content/projects'))return Response.json([{type:'file',name:'tokyo.json',sha:A}]);
    if(path.endsWith('/contents/media/tokyo'))return Response.json([]);
    if(path.endsWith('/contents/'+manifestPath))return manifestRead?Response.json({sha:manifestRead,content:encode({'/media/tokyo/old.jpg':[]})}):Response.json({}, {status:404});
    if(path.endsWith('/git/ref/heads/main'))return Response.json({object:{sha:C}});
    if(path.endsWith('/git/commits/'+C))return Response.json({tree:{sha:D}});
    if(path.endsWith('/git/trees/'+D))return Response.json({tree:[{type:'blob',path:'content/projects/tokyo.json',sha:A},...(manifestPinned?[{type:'blob',path:manifestPath,sha:manifestPinned}]:[])]});
    if(path.endsWith('/git/trees'))return Response.json({sha:D});
    if(path.endsWith('/git/commits'))return Response.json({sha:C});
    if(path.endsWith('/git/refs/heads/main'))return Response.json({});
    throw Error('Unexpected request '+path);
  };
  try {const result=await deleteProject({request:new Request(origin+'/api/admin/delete',{method:'POST',body:JSON.stringify({slug:'tokyo',revision:A,confirmTitle:'Tokyo'})}),env});return {status:result.status,body:await result.json(),writes};}
  finally{globalThis.fetch=original;}
}
test('project delete refuses independently changed, added, or removed thumbnail manifest',async()=>{
  for(const [read,pinned] of [[A,B],[null,B],[A,null]]){
    const result=await deletion(read,pinned);assert.equal(result.status,409);assert.match(result.body.error,/Thumbnail manifest changed/);assert.deepEqual(result.writes,[]);
  }
});
test('project delete proceeds with consistent thumbnail manifest',async()=>{
  for(const [read,pinned] of [[A,A],[null,null]]){
    const result=await deletion(read,pinned);assert.equal(result.status,200,JSON.stringify(result));assert.equal(result.writes.length,3);
  }
});
