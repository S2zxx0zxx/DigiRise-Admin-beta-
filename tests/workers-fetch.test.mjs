import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createPortalFetch} from '../server/workers/fetch-adapter.mjs';
import {razorpayHandler} from '../server/razorpay-http.mjs';
import worker from '../server/workers/entry.mjs';
const BASE='https://portal-staging.example.invalid';
const names=['business','checkout','finance','guest-payment','guest','identity','intake-projection','payu-checkout','payu-callback','payu-handoff','payu-return','provision','quote','razorpay-webhook'];
const enabled={DR_WORKERS_CANDIDATE_ENABLED:'1'};
const req=(path,init)=>new Request(BASE+path,init);
const post=(path,body,headers={})=>req(path,{method:'POST',body,headers:{'content-type':'application/json',...headers}});
const expectPrivate=r=>{assert.match(r.headers.get('cache-control'),/private.*no-store/);assert.equal(r.headers.get('x-content-type-options'),'nosniff');assert.equal(r.headers.get('x-frame-options'),'DENY');assert.equal(r.headers.get('referrer-policy'),'no-referrer')};
const fixture=handlers=>createPortalFetch(handlers,{enabled:env=>env===enabled});
test('Worker candidate off by default, all exact real API handlers fail closed without flags',async()=>{
 for(const n of names){const off=await worker.fetch(post('/api/'+n,'{}'),{});assert.equal(off.status,503);assert.equal((await off.json()).error,'WORKERS_CANDIDATE_DISABLED');expectPrivate(off);
 const denied=await worker.fetch(post('/api/'+n,'{}'),enabled);assert.equal(denied.status,503);assert.notEqual((await denied.json()).error,'HANDLER_UNAVAILABLE');expectPrivate(denied);}
 for(const p of ['/','/server/firebase-finance.mjs','/api/unknown','/api/finance/','/api/%66inance'])assert.equal((await worker.fetch(req(p),enabled)).status,404);
});
test('bounded request body and exact query adaptation, legacy headers preserved',async()=>{
 let calls=0;const f=fixture({finance:async(r,s)=>{calls++;assert.equal(r.body,' {"test":1} ');assert.equal(r.query.partnerId,'P1');assert.equal(r.headers.authorization,'Bearer fixture');assert.equal(r.headers.host,'portal-staging.example.invalid');s.setHeader('Vary','Authorization');s.setHeader('Cache-Control','public');return s.status(201).json({ok:true})}});
 const r=await f(post('/api/finance?partnerId=P1',' {"test":1} ',{authorization:'Bearer fixture'}),enabled);assert.equal(r.status,201);assert.deepEqual(await r.json(),{ok:true});assert.equal(r.headers.get('vary'),'Authorization');expectPrivate(r);
 for(const p of ['/api/finance?partnerId=P1&partnerId=P2','/api/finance?__proto__=x'])assert.equal((await f(post(p,'{}'),enabled)).status,400);
 const l=await f(post('/api/finance','a'.repeat(4097)),enabled);assert.equal(l.status,413);
 const invalid=await f(post('/api/finance',new Uint8Array([0xff])),enabled);assert.equal(invalid.status,400);
 const len=await f(post('/api/finance','{}',{'content-length':'1'}),enabled);assert.equal(len.status,400);
 const host=await f(post('/api/finance','{}',{host:'evil.example.invalid'}),enabled);assert.equal(host.status,403);
 const encoded=await f(post('/api/finance','{}',{'content-encoding':'gzip'}),enabled);assert.equal(encoded.status,415);
 assert.equal(calls,1);
});
test('streamed over-limit chunk cancels request before handler',async()=>{
 let calls=0,cancelled=false;const f=fixture({provision:async()=>{calls++}});
 const stream=new ReadableStream({pull(c){c.enqueue(new Uint8Array(1025))},cancel(){cancelled=true}});
 const r=await f(req('/api/provision',{method:'POST',body:stream,duplex:'half'}),enabled);
 assert.equal(r.status,413);assert.equal(calls,0);assert.equal(cancelled,true);
});
test('byte-identical signed Razorpay webhook retains HMAC verification, no provider on altered bytes',async()=>{
 const secret='fixture_signing_key_only';const raw=Buffer.from('{ "event":"payment.captured", "payload":{"payment":{"entity":{"id":"pay_TEST1"}}} }\n');
 const signature=createHmac('sha256',secret).update(raw).digest('hex');const calls=[];
 const env={DR_OS_V3_RAZORPAY_ENABLED:'1',DR_FIREBASE_PROJECT_ID:'staging',DR_OS_V3_STAGING_PROJECT_ID:'staging',DR_RAZORPAY_KEY_ID:'rzp_test_fixture',DR_RAZORPAY_KEY_SECRET:'fixture',DR_RAZORPAY_WEBHOOK_SECRET:secret};
 const f=fixture({'razorpay-webhook':razorpayHandler({env,getProvider:()=>({reconcile:async e=>calls.push(e)})})});
 const wrong=await f(post('/api/razorpay-webhook',Buffer.concat([raw,Buffer.from(' ')]),{'x-razorpay-signature':signature}),enabled);assert.equal(wrong.status,401);assert.equal(calls.length,0);
 const r=await f(post('/api/razorpay-webhook',raw,{'x-razorpay-signature':signature}),enabled);assert.equal(r.status,200);assert.deepEqual(calls,[{kind:'capture',paymentId:'pay_TEST1'}]);expectPrivate(r);
});
test('binary PDF and Set-Cookie response preserve original bytes and scoped controls',async()=>{
 const bytes=Buffer.from([0x25,0x50,0x44,0x46,0,255]);const f=fixture({guest:async(req,res)=>{res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition','attachment; filename="DigiRise-document.pdf"');res.setHeader('Set-Cookie','dr_guest=fixture; HttpOnly; Secure; SameSite=Strict; Path=/api/guest');res.setHeader('Content-Length',String(bytes.length));return res.status(200).send(bytes)}});
 const r=await f(req('/api/guest?action=document'),enabled);assert.equal(r.status,200);assert.deepEqual(Buffer.from(await r.arrayBuffer()),bytes);assert.match(r.headers.get('set-cookie'),/HttpOnly; Secure; SameSite=Strict/);assert.equal(r.headers.get('content-length'),String(bytes.length));expectPrivate(r);
});
test('handler failure and missing response fail closed, no exception details leaked',async()=>{
 for(const h of [async()=>{throw Error('secret diagnostic')},async()=>{}]){const f=fixture({finance:h}),r=await f(req('/api/finance'),enabled);assert.equal(r.status,503);assert.equal((await r.json()).error,'HANDLER_UNAVAILABLE');expectPrivate(r)}
});
