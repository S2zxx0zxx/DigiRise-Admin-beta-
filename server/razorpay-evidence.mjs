import {createHmac,timingSafeEqual} from 'node:crypto';
import {FinanceError} from './finance.mjs';
const fail=(status,code)=>{throw new FinanceError(status,code)};
const own=(o,k)=>o&&Object.hasOwn(o,k)?o[k]:undefined;
const paymentId=x=>typeof x==='string'&&/^pay_[A-Za-z0-9]{1,128}$/.test(x);
const orderId=x=>typeof x==='string'&&/^order_[A-Za-z0-9]{1,128}$/.test(x);
const refundId=x=>typeof x==='string'&&/^rfnd_[A-Za-z0-9]{1,128}$/.test(x);
export function parseSignedEvent(raw,signature,secret){
 if(!Buffer.isBuffer(raw)||raw.length>65536||typeof signature!=='string'||!/^[a-fA-F0-9]{64}$/.test(signature)||typeof secret!=='string'||secret.length<16)fail(401,'WEBHOOK_SIGNATURE_INVALID');
 const expected=createHmac('sha256',secret).update(raw).digest(),actual=Buffer.from(signature,'hex');
 if(!timingSafeEqual(expected,actual))fail(401,'WEBHOOK_SIGNATURE_INVALID');
 let event;try{event=JSON.parse(raw.toString('utf8'))}catch{fail(400,'WEBHOOK_JSON_INVALID')}
 if(event?.event==='payment.captured'){
  const id=event.payload?.payment?.entity?.id;
  if(!paymentId(id))fail(400,'PAYMENT_ID_INVALID');
  return {kind:'capture',paymentId:id};
 }
 if(['refund.processed','refund.created','refund.failed'].includes(event?.event)){
  const entity=event.payload?.refund?.entity;
  if(!paymentId(entity?.payment_id)||!refundId(entity?.id))fail(400,'REFUND_ID_INVALID');
  return {kind:'refund',paymentId:entity.payment_id,refundId:entity.id};
 }
 // A signed dispute notification is sufficient to impose a review hold, never
 // to infer a chargeback amount, clear a hold, or debit an existing ledger.
 if(typeof event?.event==='string'&&event.event.startsWith('payment.dispute.')){
  const id=event.payload?.dispute?.entity?.payment_id;
  if(!paymentId(id))fail(400,'PAYMENT_ID_INVALID');
  return {kind:'dispute',paymentId:id};
 }
 return {kind:'ignored'};
}
export function reconcileProviderPayment(state,event,record,refund){
 if(!state||state.schemaVersion!==1||state.enabled!==true||state.migrationAccepted!==true)fail(503,'FINANCE_NOT_READY');
 if(!['capture','refund','dispute'].includes(event?.kind)||!paymentId(event.paymentId)||record?.id!==event.paymentId||!orderId(record.order_id)||record.currency!=='INR'||!Number.isSafeInteger(record.amount)||record.amount<=0||!Number.isSafeInteger(record.amount_refunded)||record.amount_refunded<0||record.amount_refunded>record.amount)fail(409,'PAYMENT_NOT_VERIFIED');
 const order=own(state.checkoutOrders,record.order_id);
 const deal=own(state.business?.deals,order?.dealId);
 const isDirect=order?.attribution==='none';
 const directPolicy=isDirect&&order.commissionBps===0&&!order.partnerId&&(!order.dealId||deal&&!deal.partnerId);
 const partnerPolicy=!isDirect&&typeof order?.partnerId==='string'&&deal?.partnerId===order.partnerId&&Number.isInteger(order.commissionBps)&&order.commissionBps>0&&order.commissionBps<=10000;
 if(!order||order.provider!=='razorpay_test'||order.currency!=='INR'||order.amountPaise!==record.amount||!(directPolicy||partnerPolicy))fail(409,'ORDER_NOT_RECONCILED');
 const current=own(state.paymentEvidence,record.id);
 if(own(state.checkoutOrderClaims,record.order_id)&&state.checkoutOrderClaims[record.order_id]!==record.id)fail(409,'ORDER_ALREADY_CLAIMED');
 if(current&&((current.partnerId??null)!==(order.partnerId??null)||(current.attribution==='none')!==isDirect||current.amountPaise!==record.amount||(current.dealId??null)!==(order.dealId??null)||current.commissionBps!==order.commissionBps||current.currency!=='INR'||current.orderId&&current.orderId!==record.order_id||
              current.commissionRefundPolicy&&current.commissionRefundPolicy!==order.commissionRefundPolicy))fail(409,'PAYMENT_CONFLICT');
 if(Buffer.byteLength(JSON.stringify(state))>2_000_000)fail(503,'FINANCE_CAPACITY_REACHED');
 const next=structuredClone(state);next.paymentEvidence??={};next.checkoutOrderClaims??={};next.financeHolds??={};
 const e=next.paymentEvidence[record.id]??={
  status:'verified',paymentId:record.id,orderId:record.order_id,currency:'INR',amountPaise:record.amount,commissionBps:order.commissionBps,
  ...(isDirect?{attribution:'none'}:{partnerId:order.partnerId,dealId:order.dealId}),
  ...(isDirect&&order.dealId?{dealId:order.dealId}:{}),
  ...(!isDirect&&order.commissionRefundPolicy==='proportional_net_v1'?{commissionRefundPolicy:order.commissionRefundPolicy}:{})
 };
 // A refund event can arrive before its capture event; money is not credited
 // until the provider confirms capture and all refund evidence is reconciled.
 if(record.status!=='captured'&&record.status!=='refunded'||record.captured!==true&&record.status!=='refunded')fail(409,'PAYMENT_NOT_CAPTURED');
 for(const value of [e.refundReportedPaise??0,e.refundReconciledPaise??0])if(!Number.isSafeInteger(value)||value<0||value>record.amount)fail(409,'REFUND_RECONCILIATION_REQUIRED');
 const reported=Math.max(e.refundReportedPaise??0,record.amount_refunded);
 if(reported>0)e.refundReportedPaise=reported;
 const previousReconciled=e.refundReconciledPaise??0;
 let pending=false,changedRefund=false;
 if(event.kind==='refund'){
  if(!refundId(event.refundId)||refund?.id!==event.refundId||refund.payment_id!==record.id||refund.currency!=='INR'||!Number.isSafeInteger(refund.amount)||refund.amount<=0||refund.amount>record.amount||!['pending','processed','failed'].includes(refund.status))fail(409,'REFUND_NOT_VERIFIED');
  next.refundEvidence??={};
  const previous=own(next.refundEvidence,refund.id);
  if(previous&&(previous.paymentId!==record.id||(previous.partnerId??null)!==(order.partnerId??null)||previous.currency!==refund.currency||previous.amountPaise!==refund.amount))fail(409,'REFUND_CONFLICT');
  if(previous&&previous.status!=='pending'&&refund.status==='pending'){
   // Network responses can finish out of order; never downgrade known final state.
   changedRefund=false;
  }else{
   if(previous&&previous.status!=='pending'&&previous.status!==refund.status)fail(409,'REFUND_FINAL_STATUS_CONFLICT');
   const observed={refundId:refund.id,paymentId:record.id,...(!isDirect?{partnerId:order.partnerId}:{}),currency:'INR',amountPaise:refund.amount,status:refund.status};
   changedRefund=!previous||previous.status!==observed.status;
   next.refundEvidence[refund.id]=observed;
  }
 }
 const refunds=Object.values(next.refundEvidence||{}).filter(r=>r.paymentId===record.id);
 const processed=refunds.filter(r=>r.status==='processed').reduce((sum,r)=>sum+r.amountPaise,0);
 if(!Number.isSafeInteger(processed)||processed>record.amount)fail(409,'REFUND_RECONCILIATION_REQUIRED');
 pending=refunds.some(r=>r.status==='pending');
 if(event.kind==='dispute')e.chargebackReviewRequired=true;
 if(e.chargebackReviewRequired===true||pending||reported>previousReconciled||processed>previousReconciled||changedRefund){
  e.status='disputed';
  if(!isDirect)next.financeHolds[order.partnerId]={active:true,reason:'PROVIDER_REVERSAL_REVIEW'};
 }else if(current?.status==='disputed')e.status='disputed';
 // Direct orders do not generate partner commissions; only reconcile the
 // provider payment projection. Still hold unresolved chargebacks or gaps.
 if(isDirect&&!e.chargebackReviewRequired&&!pending&&processed===reported&&(refunds.length||reported===0&&e.status==='verified')){
  e.refundReconciledPaise=processed;
  e.status=processed===record.amount?'refunded':'verified';
 }
 // Never revive refunded evidence from a stale capture webhook.
 next.checkoutOrderClaims[record.order_id]=record.id;
 if(Buffer.byteLength(JSON.stringify(next))>2_000_000)fail(503,'FINANCE_CAPACITY_REACHED');
 if(JSON.stringify(next)===JSON.stringify(state))return state;
 return next;
}
