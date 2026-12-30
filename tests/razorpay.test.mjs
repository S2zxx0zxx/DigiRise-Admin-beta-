import {test} from 'node:test';import assert from 'node:assert/strict';import {createHmac} from 'node:crypto';
import {parseSignedEvent,reconcileProviderPayment} from '../server/razorpay-evidence.mjs';
import {executeFinance} from '../server/finance.mjs';
import {razorpayHandler} from '../server/razorpay-http.mjs';
const secret='test_fixture_secret_only';
const raw=Buffer.from(JSON.stringify({event:'payment.captured',payload:{payment:{entity:{id:'pay_TEST1',amount:1}}}}));
const sign=body=>createHmac('sha256',secret).update(body).digest('hex');
const event={kind:'capture',paymentId:'pay_TEST1'};
const record={id:'pay_TEST1',order_id:'order_TEST1',currency:'INR',amount:100000,amount_refunded:0,status:'captured',captured:true};
const root=()=>({schemaVersion:1,enabled:true,migrationAccepted:true,business:{deals:{D1:{partnerId:'P1'}}},checkoutOrders:{order_TEST1:{provider:'razorpay_test',currency:'INR',amountPaise:100000,dealId:'D1',partnerId:'P1',commissionBps:1000}},ledgers:{P1:{partnerId:'P1',entries:{},payouts:{},operations:{}}}});
const err=(f,c)=>assert.throws(f,e=>e.code===c);
test('HMAC validates exact raw bytes before JSON parsing and ignores untrusted amount',()=>{assert.deepEqual(parseSignedEvent(raw,sign(raw),secret),event);err(()=>parseSignedEvent(Buffer.concat([raw,Buffer.from(' ')]),sign(raw),secret),'WEBHOOK_SIGNATURE_INVALID')});
test('only provider-side captured amount + server-owned order creates evidence, exact retry is idempotent',()=>{
 const s=root(),n=reconcileProviderPayment(s,event,record);assert.equal(n.paymentEvidence.pay_TEST1.amountPaise,100000);assert.equal(n.paymentEvidence.pay_TEST1.status,'verified');assert.equal(reconcileProviderPayment(n,event,record),n);
 err(()=>reconcileProviderPayment(s,event,{...record,amount:1}),'ORDER_NOT_RECONCILED');err(()=>reconcileProviderPayment(s,event,{...record,status:'authorized',captured:false}),'PAYMENT_NOT_CAPTURED');
 err(()=>reconcileProviderPayment(n,{kind:'capture',paymentId:'pay_TEST2'},{...record,id:'pay_TEST2'}),'ORDER_ALREADY_CLAIMED');
});
test('refund marks dispute and blocks further ledger money mutations pending reconciliation',()=>{
 let s=reconcileProviderPayment(root(),event,record);
 s=reconcileProviderPayment(s,{kind:'refund',paymentId:event.paymentId},{...record,amount_refunded:1000});
 assert.equal(s.paymentEvidence.pay_TEST1.status,'disputed');assert.equal(s.financeHolds.P1.active,true);
 err(()=>executeFinance(s,{uid:'owner',role:'founder',recent:true},{type:'credit',id:'C',partnerId:'P1',evidenceId:'pay_TEST1'}),'REVERSAL_REVIEW_REQUIRED');
});
test('disabled webhooks never initialize provider even with valid signature',async()=>{
 let called=false;const handler=razorpayHandler({env:{},getProvider:()=>{called=true}});
 const res={setHeader(){},status(code){this.code=code;return this},json(body){this.body=body;return this}};
 await handler({method:'POST',headers:{}},res);assert.equal(res.code,503);assert.equal(called,false);
});
test('valid raw signed staging request invokes only the verified payment ID adapter',async()=>{
 const calls=[];
 const env={DR_OS_V3_RAZORPAY_ENABLED:'1',DR_FIREBASE_PROJECT_ID:'staging',DR_OS_V3_STAGING_PROJECT_ID:'staging',DR_RAZORPAY_KEY_ID:'rzp_test_fixture',DR_RAZORPAY_KEY_SECRET:'fixture',DR_RAZORPAY_WEBHOOK_SECRET:secret};
 const handler=razorpayHandler({env,getProvider:()=>({reconcile:async e=>calls.push(e)})});
 const invoke=async signature=>{
  const req={method:'POST',headers:{'content-type':'application/json','x-razorpay-signature':signature},async *[Symbol.asyncIterator](){yield raw.subarray(0,7);yield raw.subarray(7)}};
  const res={setHeader(){},status(code){this.code=code;return this},json(body){this.body=body;return this}};
  await handler(req,res);return res;
 };
 assert.equal((await invoke('0'.repeat(64))).code,401);assert.deepEqual(calls,[]);
 assert.equal((await invoke(sign(raw))).code,200);assert.deepEqual(calls,[event]);
});
