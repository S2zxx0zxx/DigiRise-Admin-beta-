import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {reserveCheckout} from '../server/checkout-intent.mjs';
import {payuTestCheckoutCandidate} from '../server/payu-test-checkout.mjs';
const now=1700000000000,actor={role:'founder',uid:'F1',recent:true};
const env={DR_OS_V3_PAYU_TEST_ENABLED:'1',DR_FIREBASE_PROJECT_ID:'demo-payu',DR_OS_V3_STAGING_PROJECT_ID:'demo-payu',DR_FIREBASE_DATABASE_URL:'https://demo-payu-default-rtdb.firebaseio.com',DR_FOUNDER_UID:'F1',DR_PAYU_TEST_MERCHANT_ID:'123',DR_PAYU_TEST_MERCHANT_KEY:'fixture_key',DR_PAYU_TEST_MERCHANT_SALT:'fixture_salt_only_not_real',DR_PAYU_TEST_CALLBACK_ORIGIN:'https://isolated-staging.digiriseindia.tech'};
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
