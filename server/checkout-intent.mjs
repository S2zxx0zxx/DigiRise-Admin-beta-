// Staging-only checkout order creation from a server-reviewed quote.
// Canonical enquiry is owned by the intake gateway. Never accept an estimate,
// payment amount, partner commission or checkout mapping from the browser.
import {createHash} from 'node:crypto';
import {FinanceError} from './finance.mjs';
import {validCommercialSnapshot} from './quote-commercial.mjs';
const fail=(status,code)=>{throw new FinanceError(status,code)};
const own=(obj,k)=>obj&&Object.hasOwn(obj,k)?obj[k]:undefined;
const validId=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s)&&!['__proto__','constructor','prototype'].includes(s);
const id=s=>validId(s)?s:fail(400,'INVALID_ID');
const ms=n=>Number.isSafeInteger(n)&&n>0;
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const validMilestones=m=>Array.isArray(m)&&m.length>=1&&m.length<=30&&m.every(x=>validId(x?.id)&&typeof x.label==='string'&&x.label.trim().length>0&&x.label.length<=120&&!/[\p{Cc}\p{Cf}]/u.test(x.label))&&new Set(m.map(x=>x.id)).size===m.length;
const digest=s=>createHash('sha256').update(s).digest('hex');
const size=s=>{if(Buffer.byteLength(JSON.stringify(s))>2_000_000)fail(503,'FINANCE_CAPACITY_REACHED')};
export function checkoutReady(state){
 if(!state||state.schemaVersion!==1||state.enabled!==true||state.migrationAccepted!==true||state.business?.enabled!==true||state.checkoutEnabled!==true)fail(503,'CHECKOUT_NOT_READY');
 size(state);
}
export function requireFounder(actor){
 if(actor?.role!=='founder'||!validId(actor.uid))fail(403,'ROLE_FORBIDDEN');
 if(actor.recent!==true)fail(403,'RECENT_AUTH_REQUIRED');
}
export function parseCheckoutRequest(input){
 const recover=exact(input,['quoteId','revision','providerOrderId']);
 if((!recover&&!exact(input,['quoteId','revision']))||!Number.isSafeInteger(input.revision)||input.revision<1||
   (recover&&(typeof input.providerOrderId!=='string'||!/^order_[A-Za-z0-9]{1,128}$/.test(input.providerOrderId))))fail(400,'INVALID_CHECKOUT_COMMAND');
 return {quoteId:id(input.quoteId),revision:input.revision,...(recover?{providerOrderId:input.providerOrderId}:{})};
}
// This projection must be supplied by trusted canonical quote approval; never
// exposed as a customer-facing write API. Explicit commission policy/terms only.
export function validateApprovedQuote(state,quoteId,revision,now,{allowExpired=false}={}){
 checkoutReady(state);
 const q=own(state.checkoutQuotes,id(quoteId)),d=own(state.business.deals,q?.dealId);
 if(!ms(now)||!q||q.id!==quoteId||q.revision!==revision||q.status!=='approved'||!validCommercialSnapshot(q)||q.currency!=='INR'||!ms(q.amountPaise)||q.amountPaise<100||!validMilestones(q.milestones)||!ms(q.approvedAt)||!ms(q.expiresAt)||q.expiresAt<=q.approvedAt||q.approvedAt>now||(!allowExpired&&q.expiresAt<=now)||![q.customerId,q.leadReference,q.catalogVersion,q.contractVersion,q.termsVersion,q.scopeVersion,q.approvedBy].every(validId)||
  !['partner','none'].includes(q.attribution)||!Number.isInteger(q.commissionBps)||q.commissionBps<0||q.commissionBps>10000||
  !['proportional_net_v1','manual_review_v1'].includes(q.commissionRefundPolicy)||
  (q.attribution==='partner'&&(!validId(q.partnerId)||!validId(q.dealId)||q.commissionBps<=0||!d||d.partnerId!==q.partnerId||!Object.values(state.members||{}).some(m=>m.active===true&&m.partnerId===q.partnerId)))||
  (q.attribution==='none'&&(q.commissionBps!==0||q.partnerId!==undefined||q.dealId!==undefined||q.commissionRefundPolicy!=='manual_review_v1')))fail(409,'APPROVED_QUOTE_REQUIRED');
 return q;
}
function quoteSnapshot(q){
 return {quoteId:q.id,quoteRevision:q.revision,customerId:q.customerId,leadReference:q.leadReference,catalogVersion:q.catalogVersion,contractVersion:q.contractVersion,termsVersion:q.termsVersion,scopeVersion:q.scopeVersion,attribution:q.attribution,...(q.attribution==='partner'?{dealId:q.dealId,partnerId:q.partnerId}:{}),amountPaise:q.amountPaise,currency:q.currency,commissionBps:q.commissionBps,commissionRefundPolicy:q.commissionRefundPolicy,approvedBy:q.approvedBy,approvedAt:q.approvedAt,expiresAt:q.expiresAt,...(q.approvalSource?{approvalSource:q.approvalSource,commercialSnapshotDigest:q.commercialSnapshotDigest}:{}),milestones:q.milestones.map(m=>({id:m.id,label:m.label}))};
}
export const intentId=quoteId=>'quote_'+digest(id(quoteId)).slice(0,32);
const receiptFor=key=>'dr_'+digest(key).slice(0,32); // <=40, no PII
export function reserveCheckout(state,actor,input,nonce,now){
 requireFounder(actor);checkoutReady(state);
 const request=parseCheckoutRequest(input);if(request.providerOrderId)fail(400,'INVALID_CHECKOUT_COMMAND');id(nonce);
 const key=intentId(request.quoteId),existing=own(state.checkoutAttempts,key);
 // One provider order per quote ID, never silently create a new payable order
 // after timeout or revision change. Recovery requires independently verified
 // provider evidence. Duplicate requests never reissue the external POST.
 const q=validateApprovedQuote(state,request.quoteId,request.revision,now,{allowExpired:!!existing});
 if(q.approvedBy!==actor.uid)fail(409,'QUOTE_APPROVAL_REVIEW_REQUIRED');
 if(Object.values(state.payuTestAttempts||{}).some(a=>a.quote?.leadReference===q.leadReference))fail(409,'CHECKOUT_RECONCILIATION_REQUIRED');
 const snapshot=quoteSnapshot(q);
 if(existing){
  if(existing.quoteFingerprint!==digest(JSON.stringify(snapshot)))fail(409,'QUOTE_CHANGED_REVIEW_REQUIRED');
  return state;
 }
 const next=structuredClone(state);next.checkoutAttempts??={};
 next.checkoutAttempts[key]={id:key,status:'creating',receipt:receiptFor(key),quote:snapshot,quoteFingerprint:digest(JSON.stringify(snapshot)),nonce,createdAt:now,actorUid:actor.uid};
 size(next);return next;
}
export function checkoutAttempt(state,quoteId){return own(state.checkoutAttempts,intentId(quoteId))}
export function finishCheckout(state,quoteId,nonce,providerRecord,now){
 checkoutReady(state);
 const attempt=checkoutAttempt(state,quoteId);
 if(!attempt||attempt.nonce!==nonce)fail(409,'CHECKOUT_ATTEMPT_CONFLICT');
 const q=attempt.quote;
 if(!providerRecord||typeof providerRecord.id!=='string'||!/^order_[A-Za-z0-9]{1,128}$/.test(providerRecord.id)||
  providerRecord.entity!=='order'||providerRecord.status!=='created'||providerRecord.currency!==q.currency||providerRecord.amount!==q.amountPaise||
  providerRecord.amount_paid!==0||providerRecord.amount_due!==q.amountPaise||providerRecord.receipt!==attempt.receipt)fail(409,'PROVIDER_ORDER_MISMATCH');
 if(attempt.status==='created'){
  if(attempt.orderId!==providerRecord.id)fail(409,'PROVIDER_ORDER_CONFLICT');return state;
 }
 if(!['creating','reconciliation_required'].includes(attempt.status))fail(409,'CHECKOUT_ATTEMPT_CONFLICT');
 // A quote changed/revoked in-flight cannot silently be distributed as payable.
 const current=validateApprovedQuote(state,q.quoteId,q.quoteRevision,now);
 if(attempt.quoteFingerprint!==digest(JSON.stringify(quoteSnapshot(current))))fail(409,'QUOTE_CHANGED_REVIEW_REQUIRED');
 if(own(state.checkoutOrders,providerRecord.id))fail(409,'PROVIDER_ORDER_CONFLICT');
 const next=structuredClone(state),a=checkoutAttempt(next,quoteId);next.checkoutOrders??={};
 next.checkoutOrders[providerRecord.id]={...q,provider:'razorpay_test',receipt:attempt.receipt,createdAt:now};
 a.status='created';a.orderId=providerRecord.id;a.completedAt=now;size(next);return next;
}
export function holdCheckout(state,quoteId,nonce,now){
 checkoutReady(state);
 const a=checkoutAttempt(state,quoteId);
 if(!a||a.nonce!==nonce)fail(409,'CHECKOUT_ATTEMPT_CONFLICT');
 if(a.status!=='creating')return state;
 const next=structuredClone(state),n=checkoutAttempt(next,quoteId);
 n.status='reconciliation_required';n.reviewRequiredAt=now;size(next);return next;
}

export function recoverableCheckout(state,actor,input,now){
 requireFounder(actor);const request=parseCheckoutRequest(input);
 if(!request.providerOrderId)fail(400,'INVALID_CHECKOUT_COMMAND');
 const q=validateApprovedQuote(state,request.quoteId,request.revision,now),a=checkoutAttempt(state,request.quoteId);
 if(!a||!['creating','reconciliation_required','created'].includes(a.status)||q.approvedBy!==actor.uid||
  a.quoteFingerprint!==digest(JSON.stringify(quoteSnapshot(q)))||(a.status==='created'&&a.orderId!==request.providerOrderId))fail(409,'CHECKOUT_RECONCILIATION_CONFLICT');
 return a;
}

export function checkoutResult(state,quoteId,now){
 const a=checkoutAttempt(state,quoteId);if(!a)fail(404,'CHECKOUT_UNAVAILABLE');
 const q=validateApprovedQuote(state,a.quote.quoteId,a.quote.quoteRevision,now,{allowExpired:true});
 if(a.quoteFingerprint!==digest(JSON.stringify(quoteSnapshot(q))))fail(409,'QUOTE_CHANGED_REVIEW_REQUIRED');
 if(a.status==='created'&&q.expiresAt>now)return {status:'order_created_test',orderId:a.orderId,amountPaise:q.amountPaise,currency:q.currency};
 if(a.status==='created')return {status:'quote_expired_review_required'};
 return {status:'reconciliation_required'};
}
