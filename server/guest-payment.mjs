// Guest checkout is a narrow capability for an already-approved test order.
// It never creates an order, quote, payment evidence, project, payout or ledger
// entry. Only the existing independently authenticated provider webhook can
// establish capture/refund truth.
import {createHmac,timingSafeEqual} from 'node:crypto';
import {FinanceError} from './finance.mjs';
import {checkoutReady,requireFounder,checkoutAttempt,checkoutResult} from './checkout-intent.mjs';
const fail=(status,code)=>{throw new FinanceError(status,code)};
const own=(obj,k)=>obj&&Object.hasOwn(obj,k)?obj[k]:undefined;
const validOrderId=s=>typeof s==='string'&&/^order_[A-Za-z0-9]{1,128}$/.test(s);
const validPaymentId=s=>typeof s==='string'&&/^pay_[A-Za-z0-9]{1,128}$/.test(s);
const hash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)?s:fail(401,'PAYMENT_ACCESS_REQUIRED');
const nowOrFail=n=>Number.isSafeInteger(n)&&n>0?n:fail(500,'INVALID_TIME');
const orderId=s=>validOrderId(s)?s:fail(400,'INVALID_ORDER');
const size=s=>{if(Buffer.byteLength(JSON.stringify(s))>2_000_000)fail(503,'FINANCE_CAPACITY_REACHED')};
const denied=()=>fail(401,'PAYMENT_ACCESS_REQUIRED');
const GRANT_MS=15*60_000,SESSION_MS=30*60_000,LEASE_MS=5*60_000,MAX_CHECKOUT_SECONDS=180;
export const paymentSessionSeconds=SESSION_MS/1000;
function ready(s){checkoutReady(s);if(s.guestPayment?.enabled!==true)fail(503,'GUEST_PAYMENT_NOT_READY')}
function mapping(s,id){
 const o=own(s.checkoutOrders,orderId(id));
 if(!o||o.provider!=='razorpay_test'||o.currency!=='INR'||!Number.isSafeInteger(o.amountPaise)||o.amountPaise<100||typeof o.quoteId!=='string'||!Number.isSafeInteger(o.quoteRevision)||o.quoteRevision<1||
  typeof o.customerId!=='string'||!Number.isSafeInteger(o.expiresAt)||o.expiresAt<=0||!/^dr_[a-f0-9]{32}$/.test(o.receipt||''))denied();
 const a=checkoutAttempt(s,o.quoteId);
 if(!a||a.status!=='created'||a.orderId!==id||a.receipt!==o.receipt||!a.quote)denied();
 // Both private mapping and reserved snapshot must be the same accepted object.
 for(const k of Object.keys(a.quote)){
  if(k==='milestones'){
   if(!Array.isArray(o.milestones)||o.milestones.length!==a.quote.milestones.length||o.milestones.some((m,i)=>m.id!==a.quote.milestones[i].id||m.label!==a.quote.milestones[i].label))denied();
  }else if(o[k]!==a.quote[k])denied();
 }
 if((o.attribution==='none'&&(o.commissionBps!==0||o.partnerId!==undefined||o.dealId!==undefined))||
  (o.attribution==='partner'&&(!o.partnerId||!o.dealId))||!['none','partner'].includes(o.attribution))denied();
 return o;
}
function paidState(s,id,o){
 const claim=own(s.checkoutOrderClaims,id);
 if(!claim)return Object.values(s.paymentEvidence||{}).some(p=>p?.orderId===id)?'payment_review_required':null;
 const p=own(s.paymentEvidence,claim);
 if(!p||p.paymentId!==claim||p.orderId!==id||p.currency!==o.currency||p.amountPaise!==o.amountPaise||
  p.partnerId!==o.partnerId||p.dealId!==o.dealId||(o.attribution==='none'&&p.attribution!=='none'))return 'payment_review_required';
 if(p.status==='refunded')return 'payment_refunded';
 if(p.status!=='verified'||p.chargebackReviewRequired===true||p.refundReportedPaise>0||p.refundReconciledPaise>0)return 'payment_review_required';
 return 'payment_confirmed';
}
function eligible(s,id,o,now){
 const result=checkoutResult(s,o.quoteId,now);
 if(result.status!=='order_created_test'||result.orderId!==id||result.amountPaise!==o.amountPaise||result.currency!==o.currency||o.expiresAt-now<30_000)fail(409,'QUOTE_NOT_PAYABLE');
}
function cleanup(next,now){
 for(const bucket of ['grants','sessions']){
  const rows=next.guestPayment[bucket]??={};
  for(const [k,v] of Object.entries(rows))if(!Number.isSafeInteger(v.expiresAt)||v.expiresAt<=now)delete rows[k];
 }
}
function generation(s,id){const row=own(s.guestPayment.orders,id);return row&&row.revoked!==true&&Number.isSafeInteger(row.epoch)&&row.epoch>=1?row:denied()}
function scoped(s,sessionHash,now){
 ready(s);hash(sessionHash);nowOrFail(now);
 const session=own(s.guestPayment.sessions,sessionHash);
 if(!session||!Number.isSafeInteger(session.expiresAt)||session.expiresAt<=now)denied();
 const o=mapping(s,session.orderId),g=generation(s,session.orderId);
 if(session.customerId!==o.customerId||session.epoch!==g.epoch)denied();
 return {session,o,id:session.orderId,g};
}
export function issuePaymentGrant(s,actor,id,grantHash,now){
 ready(s);requireFounder(actor);hash(grantHash);nowOrFail(now);
 const o=mapping(s,id);eligible(s,id,o,now);
 if(o.approvedBy!==actor.uid||paidState(s,id,o)!==null)fail(409,'QUOTE_NOT_PAYABLE');
 const old=own(s.guestPayment.orders,id),epoch=(old?.epoch??0)+1;
 if(!Number.isSafeInteger(epoch)||epoch<1)fail(409,'PAYMENT_ACCESS_CONFLICT');
 const next=structuredClone(s);cleanup(next,now);next.guestPayment.orders??={};next.guestPayment.grants??={};
 if(own(next.guestPayment.grants,grantHash))fail(409,'PAYMENT_ACCESS_CONFLICT');
 next.guestPayment.orders[id]={epoch,revoked:false,issuedBy:actor.uid,issuedAt:now};
 next.guestPayment.grants[grantHash]={orderId:id,customerId:o.customerId,epoch,expiresAt:Math.min(now+GRANT_MS,o.expiresAt),consumed:false};
 // Reissue invalidates old grants/sessions, not any in-progress provider modal.
 size(next);return next;
}
export function exchangePaymentGrant(s,grantHash,sessionHash,now){
 ready(s);hash(grantHash);hash(sessionHash);nowOrFail(now);
 const grant=own(s.guestPayment.grants,grantHash);
 if(!grant||grant.consumed!==false||!Number.isSafeInteger(grant.expiresAt)||grant.expiresAt<=now)denied();
 const o=mapping(s,grant.orderId),g=generation(s,grant.orderId);
 if(grant.customerId!==o.customerId||grant.epoch!==g.epoch)denied();
 if(paidState(s,grant.orderId,o)===null)eligible(s,grant.orderId,o,now);
 const next=structuredClone(s);cleanup(next,now);next.guestPayment.sessions??={};
 if(own(next.guestPayment.sessions,sessionHash))fail(409,'PAYMENT_ACCESS_CONFLICT');
 next.guestPayment.grants[grantHash].consumed=true;
 next.guestPayment.sessions[sessionHash]={orderId:grant.orderId,customerId:grant.customerId,epoch:grant.epoch,expiresAt:now+SESSION_MS};
 size(next);return next;
}
export function revokePaymentGrant(s,actor,id,now){
 ready(s);requireFounder(actor);orderId(id);nowOrFail(now);
 const old=own(s.guestPayment.orders,id);
 if(!old||!Number.isSafeInteger(old.epoch)||old.epoch>=Number.MAX_SAFE_INTEGER)fail(404,'PAYMENT_ACCESS_UNAVAILABLE');
 const next=structuredClone(s);cleanup(next,now);
 next.guestPayment.orders[id]={epoch:old.epoch+1,revoked:true,revokedBy:actor.uid,revokedAt:now};
 return next;
}
export function logoutPayment(s,sessionHash,now){
 ready(s);hash(sessionHash);nowOrFail(now);const next=structuredClone(s);cleanup(next,now);
 delete next.guestPayment.sessions[sessionHash];return next;
}
function liveLease(s,id,now){
 const v=own(s.guestPayment.launches,id);
 return v&&Number.isSafeInteger(v.expiresAt)&&v.expiresAt>now?v:null;
}
export function paymentView(s,sessionHash,now){
 const {o,id}=scoped(s,sessionHash,now),base={testMode:true,orderReference:id,amountPaise:o.amountPaise,currency:o.currency};
 const paid=paidState(s,id,o);if(paid)return {...base,status:paid};
 try{eligible(s,id,o,now)}catch(e){if(e instanceof FinanceError&&e.status>=400&&e.status<500)return {...base,status:'quote_review_required'};throw e}
 const lease=liveLease(s,id,now);
 if(lease?.status==='awaiting_confirmation')return {...base,status:'awaiting_confirmation'};
 if(lease)return {...base,status:'checkout_in_progress',retryAfterSeconds:Math.ceil((lease.expiresAt-now)/1000)};
 return {...base,status:'checkout_ready'};
}
export function reservePaymentLaunch(s,sessionHash,launchHash,now){
 hash(launchHash);const {session,o,id}=scoped(s,sessionHash,now);
 if(paidState(s,id,o)!==null)fail(409,'PAYMENT_ALREADY_RECORDED');
 eligible(s,id,o,now);
 if(liveLease(s,id,now))fail(409,'CHECKOUT_IN_PROGRESS');
 const next=structuredClone(s);next.guestPayment.launches??={};
 next.guestPayment.launches[id]={launchHash,sessionHash,status:'preparing',expiresAt:now+LEASE_MS,epoch:session.epoch};size(next);return next;
}
export function launchOrder(s,sessionHash,launchHash,now){
 const {o,id,session}=scoped(s,sessionHash,now),lease=liveLease(s,id,now);
 if(!lease||lease.launchHash!==hash(launchHash)||lease.sessionHash!==sessionHash||lease.epoch!==session.epoch)fail(409,'CHECKOUT_IN_PROGRESS');
 return {id,o,lease};
}
function allAttemptsFailed(record,attempts,id,amount,currency){
 if(record.status!=='attempted'||!Number.isSafeInteger(record.attempts)||record.attempts<1||record.attempts>30||
  attempts?.entity!=='collection'||attempts.count!==record.attempts||!Array.isArray(attempts.items)||attempts.items.length!==record.attempts)return false;
 const ids=new Set();
 return attempts.items.every(p=>{
  if(!validPaymentId(p?.id)||ids.has(p.id)||p.order_id!==id||p.amount!==amount||p.currency!==currency||p.status!=='failed'||p.captured!==false)return false;
  ids.add(p.id);return true;
 });
}
export function finishPaymentLaunch(s,sessionHash,launchHash,record,now,attempts){
 const {id,o,lease}=launchOrder(s,sessionHash,launchHash,now);
 if(lease.status!=='preparing')fail(409,'CHECKOUT_IN_PROGRESS');
 if(paidState(s,id,o)!==null)return s;
 eligible(s,id,o,now);
 // Never trust a browser-provided expected amount; check actual provider order.
 if(!record||record.id!==id||record.entity!=='order'||record.currency!==o.currency||record.amount!==o.amountPaise||record.receipt!==o.receipt||record.partial_payment===true||
  !Number.isSafeInteger(record.amount_paid)||record.amount_paid<0||record.amount_paid>o.amountPaise||record.amount_due!==o.amountPaise-record.amount_paid)fail(409,'PROVIDER_ORDER_MISMATCH');
 const next=structuredClone(s),v=next.guestPayment.launches[id];
 if(record.status==='paid'||record.amount_paid>0){
  // Observation blocks retry; not a payment capture or ledger claim.
  v.status='awaiting_confirmation';v.expiresAt=own(s.guestPayment.sessions,sessionHash).expiresAt;
 }else if(((record.status==='created'&&record.attempts===0)||allAttemptsFailed(record,attempts,id,o.amountPaise,o.currency))&&record.amount_paid===0&&record.amount_due===o.amountPaise){
  v.status='prepared';
 }else{
  // Attempted order has uncertain history: let founder reconcile provider before retry.
  v.status='awaiting_confirmation';v.expiresAt=own(s.guestPayment.sessions,sessionHash).expiresAt;
 }
 size(next);return next;
}
export function paymentCheckoutOptions(s,sessionHash,launchHash,keyId,now){
 if(!/^rzp_test_[A-Za-z0-9]+$/.test(keyId||''))fail(503,'GUEST_PAYMENT_NOT_ENABLED');
 const {id,o,lease}=launchOrder(s,sessionHash,launchHash,now);
 const paid=paidState(s,id,o);if(paid)return {...paymentView(s,sessionHash,now)};
 if(lease.status!=='prepared')return paymentView(s,sessionHash,now);
 eligible(s,id,o,now);
 return {testMode:true,status:'checkout_prepared',orderReference:id,amountPaise:o.amountPaise,currency:o.currency,keyId,
  timeoutSeconds:Math.min(MAX_CHECKOUT_SECONDS,Math.floor((o.expiresAt-now)/1000))};
}
// Official Checkout callback HMAC is only an authenticity hint. The exact
// stored order ID is taken from the session, never trusted from the callback.
export function verifyPaymentHint(s,sessionHash,details,secret,now){
 const {id}=scoped(s,sessionHash,now);
 if(details.orderId!==id||!validPaymentId(details.paymentId)||typeof details.signature!=='string'||!/^[a-fA-F0-9]{64}$/.test(details.signature)||typeof secret!=='string'||secret.length<8)fail(400,'CHECKOUT_CALLBACK_INVALID');
 const expected=createHmac('sha256',secret).update(id+'|'+details.paymentId).digest(),given=Buffer.from(details.signature,'hex');
 if(!timingSafeEqual(expected,given))fail(400,'CHECKOUT_CALLBACK_INVALID');
 return id;
}
export function recordPaymentHint(s,sessionHash,details,secret,now){
 const id=verifyPaymentHint(s,sessionHash,details,secret,now),{session,o}=scoped(s,sessionHash,now);
 if(paidState(s,id,o)!==null)return s;
 const lease=liveLease(s,id,now);
 if(!lease||lease.sessionHash!==sessionHash||lease.epoch!==session.epoch||!['prepared','awaiting_confirmation'].includes(lease.status))fail(409,'CHECKOUT_NOT_PREPARED');
 const next=structuredClone(s),v=next.guestPayment.launches[id];
 v.status='awaiting_confirmation';v.expiresAt=session.expiresAt;size(next);return next;
}
