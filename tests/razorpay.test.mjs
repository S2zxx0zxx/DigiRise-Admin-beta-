import {test} from 'node:test';import assert from 'node:assert/strict';import {createHmac} from 'node:crypto';
import {parseSignedEvent,reconcileProviderPayment} from '../server/razorpay-evidence.mjs';
import {executeFinance,viewFinance} from '../server/finance.mjs';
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
 s=reconcileProviderPayment(s,{kind:'refund',paymentId:event.paymentId,refundId:'rfnd_PART1'},{...record,amount_refunded:1000},{id:'rfnd_PART1',payment_id:event.paymentId,currency:'INR',amount:1000,status:'processed'});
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
const owner={uid:'owner',role:'founder',recent:true};
const partner={uid:'partner1',role:'partner'};
const c=(type,id,evidenceId=event.paymentId,partnerId='P1')=>({type,id,evidenceId,partnerId});
const reviewedRoot=()=>{
 const s=root();s.checkoutOrders.order_TEST1.commissionRefundPolicy='proportional_net_v1';s.members={partner1:{active:true,partnerId:'P1'}};
 s.payoutDestinations={P1:{status:'verified',partnerId:'P1',destinationId:'dest1'}};return s;
};
const refundEvent=(id,paymentId=event.paymentId)=>({kind:'refund',paymentId,refundId:id});
const refund=(id,amount,status='processed',paymentId=event.paymentId)=>({id,payment_id:paymentId,currency:'INR',amount,status});
const ingest=(s,id,total,amount,status='processed')=>reconcileProviderPayment(s,refundEvent(id),{...record,amount_refunded:total},refund(id,amount,status));
test('signed refund ID and verified server refund record; forged amount, currency or refund ID rejected',()=>{
 const body=Buffer.from(JSON.stringify({event:'refund.processed',payload:{refund:{entity:{id:'rfnd_R1',payment_id:event.paymentId,amount:1}}}}));
 assert.deepEqual(parseSignedEvent(body,sign(body),secret),refundEvent('rfnd_R1'));
 const s=reconcileProviderPayment(reviewedRoot(),event,record);
 err(()=>reconcileProviderPayment(s,refundEvent('rfnd_R1'),{...record,amount_refunded:2000},refund('rfnd_R2',2000)),'REFUND_NOT_VERIFIED');
 err(()=>reconcileProviderPayment(s,refundEvent('rfnd_R1'),{...record,amount_refunded:2000},{...refund('rfnd_R1',2000),currency:'USD'}),'REFUND_NOT_VERIFIED');
 err(()=>ingest(s,'rfnd_R1',1000,100001),'REFUND_NOT_VERIFIED');
});
test('partial refund before credit, no payment claimed until recent-founder verification',()=>{
 const s=ingest(reconcileProviderPayment(reviewedRoot(),event,record),'rfnd_R1',25000,25000);
 err(()=>executeFinance(s,partner,c('reconcileRefunds','R1')),'OPERATION_FORBIDDEN');
 err(()=>executeFinance(s,{...owner,recent:false},c('reconcileRefunds','R1')),'RECENT_AUTH_REQUIRED');
 err(()=>executeFinance(s,owner,c('credit','C1')),'REVERSAL_REVIEW_REQUIRED');
 const reviewed=executeFinance(s,owner,c('reconcileRefunds','R1'));
 assert.equal(reviewed.paymentEvidence[event.paymentId].refundReconciledPaise,25000);
 assert.equal(reviewed.financeHolds.P1.active,false);
 assert.equal(executeFinance(reviewed,owner,c('reconcileRefunds','R1')),reviewed);
 assert.equal(ingest(reviewed,'rfnd_R1',25000,25000),reviewed);
 const credited=executeFinance(reviewed,owner,c('credit','C1'));
 assert.equal(viewFinance(credited,partner,'P1').available,7500);
 assert.equal(Object.keys(credited.ledgers.P1.entries).length,1);
});
test('multiple partial refunds after credit use cumulative exact paise and append-only reversals; historic credits preserved',()=>{
 let s=executeFinance(reconcileProviderPayment(reviewedRoot(),event,record),owner,c('credit','C1'));
 const historical=structuredClone(s.ledgers.P1.entries['credit_'+event.paymentId]);
 s=ingest(s,'rfnd_R1',33333,33333);
 s=executeFinance(s,owner,c('reconcileRefunds','R1'));
 assert.equal(viewFinance(s,partner,'P1').reversed,3333);
 assert.equal(viewFinance(s,partner,'P1').available,6667);
 s=ingest(s,'rfnd_R2',100000,66667);
 s=executeFinance(s,owner,c('reconcileRefunds','R2'));
 assert.equal(viewFinance(s,partner,'P1').reversed,10000);
 assert.equal(viewFinance(s,partner,'P1').available,0);
 assert.deepEqual(s.ledgers.P1.entries['credit_'+event.paymentId],historical);
 assert.equal(s.paymentEvidence[event.paymentId].status,'refunded');
 assert.equal(reconcileProviderPayment(s,event,record),s);
 assert.equal(ingest(s,'rfnd_R1',33333,33333,'pending'),s);
 err(()=>executeFinance(s,owner,c('credit','C2')),'PAYMENT_NOT_VERIFIED');
});
test('refund after a previously settled payout records a visible deficit, not fake bank reversal',()=>{
 let s=executeFinance(reconcileProviderPayment(reviewedRoot(),event,record),owner,c('credit','C1'));
 s=executeFinance(s,partner,{type:'reserve',id:'RES',partnerId:'P1',payoutId:'OUT',amount:9000});
 s.settlementEvidence={S1:{status:'verified',partnerId:'P1',payoutId:'OUT',amountPaise:9000,destinationId:'dest1',reference:'fixtureReference',currency:'INR'}};
 s=executeFinance(s,owner,{type:'settle',id:'SET',partnerId:'P1',payoutId:'OUT',evidenceId:'S1'});
 s=ingest(s,'rfnd_R1',50000,50000);s=executeFinance(s,owner,c('reconcileRefunds','R1'));
 const totals=viewFinance(s,partner,'P1');
 assert.equal(totals.debits,9000);assert.equal(totals.reversed,5000);assert.equal(totals.available,0);assert.equal(totals.recoveryShortfall,4000);assert.equal(totals.reservationShortfall,0);
 assert.equal(s.ledgers.P1.payouts.OUT.status,'settled');
 err(()=>executeFinance(s,partner,{type:'reserve',id:'RES2',partnerId:'P1',payoutId:'OUT2',amount:1}),'LEDGER_CONFLICT');
});
test('pending/failed, missing refund event, unapproved commercial policy and signed dispute all fail closed',()=>{
 let s=ingest(reconcileProviderPayment(reviewedRoot(),event,record),'rfnd_R1',0,1000,'pending');
 err(()=>executeFinance(s,owner,c('reconcileRefunds','R1')),'REFUND_NOT_VERIFIED');
 s=ingest(s,'rfnd_R1',0,1000,'failed');
 s=executeFinance(s,owner,c('reconcileRefunds','R1'));assert.equal(s.paymentEvidence[event.paymentId].status,'verified');
 s=ingest(s,'rfnd_R2',20000,10000);err(()=>executeFinance(s,owner,c('reconcileRefunds','R2')),'REFUND_RECONCILIATION_REQUIRED');
 const unapproved=ingest(reconcileProviderPayment(root(),event,record),'rfnd_R1',1000,1000);
 err(()=>executeFinance(unapproved,owner,c('reconcileRefunds','R1')),'REFUND_POLICY_NOT_VERIFIED');
 const dispute=reconcileProviderPayment(s,{kind:'dispute',paymentId:event.paymentId},{...record,amount_refunded:20000});
 assert.equal(dispute.paymentEvidence[event.paymentId].chargebackReviewRequired,true);
 err(()=>executeFinance(dispute,owner,c('reconcileRefunds','R2')),'REFUND_POLICY_NOT_VERIFIED');
});
test('two payment holds on same partner cannot overwrite each other or unblock new credit on single resolution',()=>{
 let s=reviewedRoot();s.business.deals.D2={partnerId:'P1'};s.checkoutOrders.order_TEST2={...s.checkoutOrders.order_TEST1,dealId:'D2'};
 s=ingest(reconcileProviderPayment(s,event,record),'rfnd_R1',1000,1000);
 const e2={kind:'capture',paymentId:'pay_TEST2'},r2={...record,id:'pay_TEST2',order_id:'order_TEST2'};
 s=reconcileProviderPayment(s,e2,r2);
 s=reconcileProviderPayment(s,refundEvent('rfnd_R2','pay_TEST2'),{...r2,amount_refunded:5000},refund('rfnd_R2',5000,'processed','pay_TEST2'));
 s=executeFinance(s,owner,c('reconcileRefunds','R1'));
 assert.equal(s.financeHolds.P1.active,true);
 err(()=>executeFinance(s,owner,c('credit','C1')),'REVERSAL_REVIEW_REQUIRED');
 s=executeFinance(s,owner,c('reconcileRefunds','R2','pay_TEST2'));
 assert.equal(s.financeHolds.P1.active,false);
});
test('explicit direct customer order verifies collection without creating partner membership, commission or hold',()=>{
 let s=root();s.checkoutOrders.order_TEST1={provider:'razorpay_test',currency:'INR',amountPaise:100000,commissionBps:0,attribution:'none'};
 s=reconcileProviderPayment(s,event,record);
 assert.equal(s.paymentEvidence[event.paymentId].attribution,'none');assert.equal(s.paymentEvidence[event.paymentId].partnerId,undefined);
 err(()=>executeFinance(s,owner,c('credit','NO_CREDIT')),'PAYMENT_NOT_VERIFIED');
 s=ingest(s,'rfnd_R1',50000,50000);assert.equal(s.paymentEvidence[event.paymentId].status,'verified');
 assert.equal(s.paymentEvidence[event.paymentId].refundReconciledPaise,50000);
 assert.deepEqual(s.financeHolds,{});
 s=ingest(s,'rfnd_R2',100000,50000);assert.equal(s.paymentEvidence[event.paymentId].status,'refunded');
 assert.deepEqual(s.ledgers.P1.entries,{});
 assert.equal(reconcileProviderPayment(s,event,record),s);
 const invalid=root();invalid.checkoutOrders.order_TEST1={provider:'razorpay_test',currency:'INR',amountPaise:100000,commissionBps:0};
 err(()=>reconcileProviderPayment(invalid,event,record),'ORDER_NOT_RECONCILED');
});
