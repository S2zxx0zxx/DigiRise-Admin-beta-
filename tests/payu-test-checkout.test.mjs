import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {reserveCheckout} from '../server/checkout-intent.mjs';
import {payuTestCheckoutCandidate} from '../server/payu-test-checkout.mjs';
const now=1700000000000,actor={role:'founder',uid:'F1',recent:true};
const env={DR_OS_V3_PAYU_TEST_ENABLED:'1',DR_FIREBASE_PROJECT_ID:'demo-payu',DR_OS_V3_STAGING_PROJECT_ID:'demo-payu',DR_FIREBASE_DATABASE_URL:'https://demo-payu-default-rtdb.firebaseio.com',DR_FOUNDER_UID:'F1',DR_PAYU_TEST_MERCHANT_ID:'123',DR_PAYU_TEST_MERCHANT_KEY:'fixture_key',DR_PAYU_TEST_MERCHANT_SALT:'fixture_salt_only_not_real',DR_PAYU_TEST_CALLBACK_ORIGIN:'https://isolated-staging.digiriseindia.tech',DR_PAYU_TEST_APPROVED_ORIGIN:'https://isolated-staging.digiriseindia.tech'};
const q={id:'Q1',revision:1,status:'approved',customerId:'C1',leadReference:'lead_1',catalogVersion:'catalog1',contractVersion:'contract1',scopeVersion:'scope1',termsVersion:'terms1',attribution:'none',approvedBy:'F1',approvedAt:now-1000,expiresAt:now+3600000,currency:'INR',amountPaise:2499900,commissionBps:0,commissionRefundPolicy:'manual_review_v1',milestones:[{id:'Scope',label:'Scope approval'}]};
const root=()=>({schemaVersion:1,enabled:true,migrationAccepted:true,checkoutEnabled:true,payuTestEnabled:true,business:{enabled:true,deals:{}},checkoutQuotes:{Q1:structuredClone(q)},ledgers:{historical:{amount:5}}});
const txn='drp_0123456789abcdef0123',request={quoteId:'Q1',revision:1};
function fixture(initial=root(),options={}){
 let state=initial,calls=0,queue=Promise.resolve();const store={read:async()=>structuredClone(state),atomic:fn=>{const p=queue.then(()=>state=fn(state));queue=p.catch(()=>{});return p}};
 const adapter=payuTestCheckoutCandidate({env:options.env??env,store,makeTxn:()=>txn,now:()=>now,verifyProvider:async req=>{calls++;assert.equal(req.url,'https://test.payu.in/merchant/postservice?form=2');if(options.providerError)throw Error('unavailable');return {status:1,transaction_details:{[txn]:{txnid:txn,mihpayid:'12345',status:'success',unmappedstatus:'captured',productinfo:'DigiRise sandbox quote',firstname:'Sandbox',udf1:'digirise-test',amt:'24999.00',transaction_amount:'24999.00',...options.observation}}}},});
 return{adapter,state:()=>state,calls:()=>calls};
}
function callback(form){
 const {key,txnid,amount,productinfo,firstname,email,udf1,udf2,udf3,udf4,udf5}=form.fields;
 const status='success',hash=createHash('sha512').update([env.DR_PAYU_TEST_MERCHANT_SALT,status,'','','','','',udf5,udf4,udf3,udf2,udf1,email,firstname,productinfo,amount,txnid,key].join('|')).digest('hex');
 return new URLSearchParams({key,txnid,amount,productinfo,firstname,email,udf1,udf2,udf3,udf4,udf5,status,hash}).toString();
}
test('disabled, legacy checkout, invalid staging, unauthorized actor and arbitrary price fail closed',async()=>{
 for(const e of [{...env,DR_OS_V3_PAYU_TEST_ENABLED:'0'},{...env,DR_OS_V3_CHECKOUT_ENABLED:'1'},{...env,DR_FIREBASE_PROJECT_ID:'digirise-partner-os'}])await assert.rejects(fixture(root(),{env:e}).adapter.begin(actor,request));
 const f=fixture();await assert.rejects(f.adapter.begin({...actor,role:'partner'},request));await assert.rejects(f.adapter.begin(actor,{...request,amountPaise:1}));assert.equal(f.state().payuTestAttempts,undefined);
});
test('atomic single reservation, exact quote amount, replay and provider error cannot create paid state',async()=>{
 const f=fixture(),results=await Promise.allSettled([f.adapter.begin(actor,request),f.adapter.begin(actor,request)]);assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 const form=results.find(x=>x.status==='fulfilled').value.form;assert.equal(form.fields.amount,'24999.00');
 const a=f.state().payuTestAttempts[txn];assert.equal(a.status,'form_reserved');assert.ok(!JSON.stringify(a).includes(env.DR_PAYU_TEST_MERCHANT_SALT));assert.equal(f.calls(),0);assert.deepEqual(f.state().ledgers,root().ledgers);
});
test('signed callback independently verified and stored only for review, exact duplicates idempotent',async()=>{
 const f=fixture(),r=await f.adapter.begin(actor,request),body=callback(r.form);
 await assert.rejects(f.adapter.reconcile(txn,body+'&status=success'));assert.equal(f.calls(),0);
 const result=await f.adapter.reconcile(txn,body);assert.equal(result.status,'captured_review_required');assert.deepEqual(f.state().ledgers,root().ledgers);assert.equal(f.state().paymentEvidence,undefined);const previous=f.state();
 await f.adapter.reconcile(txn,body);assert.equal(f.state(),previous);
});
test('provider mismatch, network failure, quote mutation and legacy checkout block capture',async()=>{
 for(const options of [{observation:{amt:'1.00'}},{providerError:true}]){
  const f=fixture(root(),options),r=await f.adapter.begin(actor,request);await assert.rejects(f.adapter.reconcile(txn,callback(r.form)));assert.equal(f.state().payuTestAttempts[txn].status,'form_reserved');
 }
 const f=fixture(),r=await f.adapter.begin(actor,request);f.state().checkoutQuotes.Q1.amountPaise=1;await assert.rejects(f.adapter.reconcile(txn,callback(r.form)));assert.equal(f.calls(),0);
 const legacy=root();legacy.checkoutOrders={old:{quoteId:'Q1'}};await assert.rejects(fixture(legacy).adapter.begin(actor,request));
});

test('PayU attempt prevents legacy provider order takeover for this quote',async()=>{const f=fixture();await f.adapter.begin(actor,request);assert.throws(()=>reserveCheckout(f.state(),actor,request,'legacy_nonce',now),e=>e.code==='CHECKOUT_RECONCILIATION_REQUIRED')});

import {payuTestHandler} from '../server/payu-test-http.mjs';
import {verifyPayuTestRequest} from '../server/payu-test-provider.mjs';
import {createPortalFetch} from '../server/workers/fetch-adapter.mjs';
test('actual candidate HTTP/Worker transport: disabled, founder+scope, raw callback replay, malformed and unknown fail closed',async()=>{
 let state=root(),calls=0,reads=0,initializations=0,queue=Promise.resolve();
 const store={read:async()=>{reads++;return structuredClone(state)},verify:async token=>({uid:token==='founderJwt'?'F1':'P1',role:token==='founderJwt'?'founder':'partner',email_verified:true,auth_time:now/1000,firebase:{sign_in_provider:'password',sign_in_second_factor:'totp'}}),atomic:fn=>{const p=queue.then(()=>state=fn(state));queue=p.catch(()=>{});return p}};
 const opts={env,getStore:async()=>{initializations++;return store},now:()=>now,makeTxn:()=>txn,verifyProvider:async req=>{calls++;return {status:1,transaction_details:{[txn]:{txnid:txn,mihpayid:'12345',status:'success',unmappedstatus:'captured',productinfo:'DigiRise sandbox quote',firstname:'Sandbox',udf1:'digirise-test',amt:'24999.00',transaction_amount:'24999.00'}}}}};
 const base=env.DR_PAYU_TEST_CALLBACK_ORIGIN,handlers={'payu-checkout':payuTestHandler({...opts,kind:'checkout'}),'payu-callback':payuTestHandler({...opts,kind:'callback'}),'payu-return':payuTestHandler({...opts,kind:'return'})};
 const f=createPortalFetch(handlers,{enabled:e=>e===env});
 const post=(name,body,headers,origin=base)=>new Request(origin+'/api/'+name,{method:'POST',body,headers});
 const headers={'content-type':'application/json',origin:base,authorization:'Bearer founderJwt'};
 assert.equal((await f(post('payu-checkout',JSON.stringify(request),headers),{})).status,503);assert.equal(initializations,0);
 assert.equal((await f(post('payu-checkout',JSON.stringify(request),headers,'https://www.digiriseindia.tech'),env)).status,403);assert.equal(initializations,0);
 assert.equal((await f(post('payu-checkout',JSON.stringify(request),{...headers,authorization:'Bearer partnerJwt'}),env)).status,403);
 const r=await f(post('payu-checkout',JSON.stringify(request),headers),env);assert.equal(r.status,201);const result=await r.json();assert.equal(result.form.fields.amount,'24999.00');assert.match(r.headers.get('cache-control'),/no-store/);
 assert.equal((await f(post('payu-checkout',JSON.stringify(request),headers),env)).status,409);
 const ch={'content-type':'application/x-www-form-urlencoded'},raw=callback(result.form);
 // A direct Founder API form is not the private handoff browser flow.
 assert.equal((await f(post('payu-return',raw,ch),env)).status,409);assert.equal(calls,0);
 assert.equal((await f(post('payu-callback',raw+'&txnid='+txn,ch),env)).status,400);assert.equal(calls,0);
 const before=initializations,readBefore=reads;assert.equal((await f(post('payu-callback',raw.replace(txn,'drp_aaaaaaaaaaaaaaaaaaaa'),ch),env)).status,401);assert.equal(initializations,before);assert.equal(reads,readBefore);assert.equal(calls,0);
 const unknown=callback({...result.form,fields:{...result.form.fields,txnid:'drp_aaaaaaaaaaaaaaaaaaaa'}});assert.equal((await f(post('payu-callback',unknown,ch),env)).status,409);assert.equal(calls,0);
 assert.ok(!JSON.stringify(result).includes(env.DR_PAYU_TEST_MERCHANT_SALT));
 const confirmed=await f(post('payu-callback',raw,ch),env);assert.equal(confirmed.status,200);assert.equal((await confirmed.json()).status,'captured_review_required');assert.equal(calls,1);
 assert.equal((await f(post('payu-callback',raw,ch),env)).status,200);assert.equal(calls,1);assert.deepEqual(state.ledgers,root().ledgers);assert.equal(state.paymentEvidence,undefined);
});
test('bounded test provider adapter permits only fixed sandbox verify, non-JSON/oversize/unavailable rejected',async()=>{
 const req={url:'https://test.payu.in/merchant/postservice?form=2',method:'POST',redirect:'error',body:new URLSearchParams({key:'fixture_key',command:'verify_payment',var1:txn,hash:'a'.repeat(128)}).toString()};let calls=0;
 const fetcher=async(url,opts)=>{calls++;assert.equal(url,req.url);assert.equal(opts.redirect,'error');assert.equal(opts.method,'POST');assert.ok(opts.signal);return new Response('{"status":1}',{headers:{'content-type':'application/json'}})};
 assert.deepEqual(await verifyPayuTestRequest(req,fetcher),{status:1});await assert.rejects(verifyPayuTestRequest({...req,url:'https://secure.payu.in/merchant/postservice'},fetcher));assert.equal(calls,1);
 for(const response of [new Response('x'),new Response(' '.repeat(65537),{headers:{'content-type':'application/json'}}),new Response('{}',{status:500,headers:{'content-type':'application/json'}})])await assert.rejects(verifyPayuTestRequest(req,async()=>response));
});

import {assertPayuFirebaseScope,validatedPayuFirebaseConfig} from '../server/payu-firebase-scope.mjs';
test('real Firebase adapter refuses emulator flags from bindings or process, no SDK initialization for wrong scope',()=>{
 assert.doesNotThrow(()=>assertPayuFirebaseScope(env,{}));
 for(const k of ['FIREBASE_AUTH_EMULATOR_HOST','FIREBASE_DATABASE_EMULATOR_HOST']) {
  assert.throws(()=>assertPayuFirebaseScope({...env,[k]:'127.0.0.1:9000'},{}));
  assert.throws(()=>assertPayuFirebaseScope(env,{[k]:'127.0.0.1:9000'}));
 }
 assert.throws(()=>validatedPayuFirebaseConfig({...env,DR_FIREBASE_PROJECT_ID:'digirise-partner-os'}));
 assert.throws(()=>validatedPayuFirebaseConfig({...env,DR_FIREBASE_SERVICE_ACCOUNT_JSON:'{"project_id":"wrong"}'}));
});
test('Worker explicit environment controls PayU route admission without leaking binding to legacy handlers',async()=>{
 let initialized=0;const h=payuTestHandler({kind:'callback',env:{},getStore:async()=>{initialized++;throw Error('must not initialize on invalid hash')}});
 let legacyArgs;
 const f=createPortalFetch({'payu-callback':h,finance:async(...args)=>{legacyArgs=args.length;return args[1].status(200).json({ok:true})}},{enabled:()=>true});
 const body=new URLSearchParams({key:env.DR_PAYU_TEST_MERCHANT_KEY,txnid:txn,amount:'24999.00',productinfo:'DigiRise sandbox quote',firstname:'Sandbox',email:'sandbox@example.invalid',udf1:'digirise-test',udf2:'',udf3:'',udf4:'',udf5:'',status:'success',hash:'a'.repeat(128)}).toString();
 const req=()=>new Request(env.DR_PAYU_TEST_CALLBACK_ORIGIN+'/api/payu-callback',{method:'POST',body,headers:{'content-type':'application/x-www-form-urlencoded'}});
 assert.equal((await f(req(),{})).status,503);assert.equal((await f(req(),env)).status,401);assert.equal(initialized,0);
 await f(new Request(env.DR_PAYU_TEST_CALLBACK_ORIGIN+'/api/finance'),env);assert.equal(legacyArgs,2);
});

test('independently verified failure/cancellation/pending/auth never unlock; retained observation and later capture are idempotent',async()=>{
 for(const observation of [{status:'failure',unmappedstatus:'failed',net_amount_debit:'0.00'},{status:'failure',unmappedstatus:'userCancelled'},{status:'pending',unmappedstatus:'pending'},{status:'success',unmappedstatus:'auth'}]){
  const f=fixture(root(),{observation}),r=await f.adapter.begin(actor,request),body=callback(r.form);
  assert.equal((await f.adapter.reconcile(txn,body)).status,'noncapture_review_required');
  let a=f.state().payuTestAttempts[txn];assert.equal(Object.values(a.observations).length,1);assert.equal(Object.values(a.observations)[0].evidence.status,'noncapture_observed');assert.equal(a.evidence,undefined);
  const before=f.state();await f.adapter.reconcile(txn,body);assert.equal(f.state(),before);await assert.rejects(f.adapter.begin(actor,request));assert.throws(()=>reserveCheckout(f.state(),actor,request,'legacy_nonce',now));
  observation.status='success';observation.unmappedstatus='captured';observation.net_amount_debit='24999.00';
  assert.equal((await f.adapter.reconcile(txn,body)).status,'captured_review_required');a=f.state().payuTestAttempts[txn];assert.equal(Object.values(a.observations).length,1);assert.equal(a.evidence.status,'captured');assert.equal(f.state().paymentEvidence,undefined);assert.deepEqual(f.state().ledgers,root().ledgers);
 }
});
test('ambiguous provider status, wrong amount or changed payment identity cannot release or capture the quote',async()=>{
 for(const observation of [{status:'failure',unmappedstatus:'unknown'},{status:'failure',unmappedstatus:'failed',amt:'1.00'},{status:'pending',unmappedstatus:'captured'}]){
  const f=fixture(root(),{observation}),r=await f.adapter.begin(actor,request);await assert.rejects(f.adapter.reconcile(txn,callback(r.form)));assert.equal(f.state().payuTestAttempts[txn].status,'form_reserved');await assert.rejects(f.adapter.begin(actor,request));
 }
 const observation={status:'failure',unmappedstatus:'failed'},f=fixture(root(),{observation}),r=await f.adapter.begin(actor,request),body=callback(r.form);await f.adapter.reconcile(txn,body);
 observation.status='success';observation.unmappedstatus='captured';observation.mihpayid='99999';await assert.rejects(f.adapter.reconcile(txn,body));assert.equal(f.state().payuTestAttempts[txn].status,'noncapture_review_required');
});
