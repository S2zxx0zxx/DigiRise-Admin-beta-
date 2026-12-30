import {createHmac,timingSafeEqual} from 'node:crypto';
import {FinanceError} from './finance.mjs';
const fail=(status,code)=>{throw new FinanceError(status,code)};
const own=(o,k)=>o&&Object.hasOwn(o,k)?o[k]:undefined;
const paymentId=x=>typeof x==='string'&&/^pay_[A-Za-z0-9]{1,128}$/.test(x);
const orderId=x=>typeof x==='string'&&/^order_[A-Za-z0-9]{1,128}$/.test(x);
export function parseSignedEvent(raw,signature,secret){
 if(!Buffer.isBuffer(raw)||raw.length>65536||typeof signature!=='string'||!/^[a-fA-F0-9]{64}$/.test(signature)||typeof secret!=='string'||secret.length<16)fail(401,'WEBHOOK_SIGNATURE_INVALID');
 const expected=createHmac('sha256',secret).update(raw).digest(),actual=Buffer.from(signature,'hex');
 if(!timingSafeEqual(expected,actual))fail(401,'WEBHOOK_SIGNATURE_INVALID');
 let event;try{event=JSON.parse(raw.toString('utf8'))}catch{fail(400,'WEBHOOK_JSON_INVALID')}
 if(event.event==='payment.captured'){
  const id=event.payload?.payment?.entity?.id;
  if(!paymentId(id))fail(400,'PAYMENT_ID_INVALID');
  return {kind:'capture',paymentId:id};
 }
 if(event.event==='refund.processed'||event.event==='refund.created'){
  const id=event.payload?.refund?.entity?.payment_id;
  if(!paymentId(id))fail(400,'PAYMENT_ID_INVALID');
  return {kind:'refund',paymentId:id};
 }
 return {kind:'ignored'};
}
export function reconcileProviderPayment(state,event,record){
 if(!state||state.schemaVersion!==1||state.enabled!==true||state.migrationAccepted!==true)fail(503,'FINANCE_NOT_READY');
 if(!paymentId(event.paymentId)||record?.id!==event.paymentId||!orderId(record.order_id)||record.currency!=='INR'||!Number.isSafeInteger(record.amount)||record.amount<=0||!Number.isSafeInteger(record.amount_refunded)||record.amount_refunded<0||record.amount_refunded>record.amount)fail(409,'PAYMENT_NOT_VERIFIED');
 const order=own(state.checkoutOrders,record.order_id);
 const deal=own(state.business?.deals,order?.dealId);
 if(!order||order.provider!=='razorpay_test'||order.currency!=='INR'||order.amountPaise!==record.amount||!deal||deal.partnerId!==order.partnerId||!Number.isInteger(order.commissionBps)||order.commissionBps<=0||order.commissionBps>10000)fail(409,'ORDER_NOT_RECONCILED');
 const current=own(state.paymentEvidence,record.id);
 // The same checkout order may not produce multiple commission evidence records.
 if(own(state.checkoutOrderClaims,record.order_id)&&state.checkoutOrderClaims[record.order_id]!==record.id)fail(409,'ORDER_ALREADY_CLAIMED');
 if(current&&current.partnerId!==order.partnerId)fail(409,'PAYMENT_CONFLICT');
 if(Buffer.byteLength(JSON.stringify(state))>2_000_000)fail(503,'FINANCE_CAPACITY_REACHED');
 const next=structuredClone(state);next.paymentEvidence??={};next.checkoutOrderClaims??={};next.financeHolds??={};
 if(event.kind==='refund'||record.amount_refunded>0||record.status==='refunded'){
  // Never automatically decrement a paid commission. Freeze financial actions until
  // verified reconciliation explicitly resolves the dispute/reversal.
  if(!current)next.paymentEvidence[record.id]={status:'disputed',paymentId:record.id,partnerId:order.partnerId,dealId:order.dealId,currency:'INR',amountPaise:record.amount,commissionBps:order.commissionBps};
  else next.paymentEvidence[record.id].status='disputed';
  next.checkoutOrderClaims[record.order_id]=record.id;
  next.financeHolds[order.partnerId]={active:true,reason:'PROVIDER_REVERSAL_REVIEW',paymentId:record.id};
 }else{
  if(record.status!=='captured'||record.captured!==true)fail(409,'PAYMENT_NOT_CAPTURED');
  if(current){
   if(current.status==='disputed')fail(409,'REVERSAL_REVIEW_REQUIRED');
   if(current.amountPaise!==record.amount||current.dealId!==order.dealId||current.commissionBps!==order.commissionBps)fail(409,'PAYMENT_CONFLICT');
   return state;
  }
  next.paymentEvidence[record.id]={status:'verified',paymentId:record.id,partnerId:order.partnerId,dealId:order.dealId,currency:'INR',amountPaise:record.amount,commissionBps:order.commissionBps};
  next.checkoutOrderClaims[record.order_id]=record.id;
 }
 if(Buffer.byteLength(JSON.stringify(next))>2_000_000)fail(503,'FINANCE_CAPACITY_REACHED');
 return next;
}
