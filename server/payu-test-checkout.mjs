// Inert internal checkout candidate. No route, SDK binding, actual provider calls or financial credit.
import {createHash,randomBytes} from 'node:crypto';
import {FinanceError} from './finance.mjs';
import {isolatedDatabaseURL} from './staging.mjs';
import {validateApprovedQuote,requireFounder,parseCheckoutRequest,checkoutAttempt} from './checkout-intent.mjs';
import {newPayuTestTransactionId,buildPayuTestForm,validatePayuTestCallback,validatePayuTestCallbackEnvelope,buildPayuTestVerifyRequest,verifiedPayuTestObservation} from './payu-test-core.mjs';
const fail=(status,code)=>{throw new FinanceError(status,code)};
const own=(o,k)=>o&&Object.hasOwn(o,k)?o[k]:undefined;
const exactId=x=>typeof x==='string'&&/^drp_[a-f0-9]{20}$/.test(x);
const digest=x=>createHash('sha256').update(x).digest('hex');
const canonical=x=>x===null||typeof x!=='object'?JSON.stringify(x):Array.isArray(x)?'['+x.map(canonical).join(',')+']':'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}';
const size=s=>{if(Buffer.byteLength(JSON.stringify(s))>2_000_000)fail(503,'FINANCE_CAPACITY_REACHED')};
export function payuTestAdmission(env){
 if(env.DR_OS_V3_PAYU_TEST_ENABLED!=='1'||env.DR_OS_V3_RAZORPAY_ENABLED==='1'||env.DR_OS_V3_CHECKOUT_ENABLED==='1'||!isolatedDatabaseURL(env)||!env.DR_FOUNDER_UID||!/^[0-9]{1,20}$/.test(env.DR_PAYU_TEST_MERCHANT_ID||'')||typeof env.DR_PAYU_TEST_MERCHANT_KEY!=='string'||!env.DR_PAYU_TEST_MERCHANT_KEY||typeof env.DR_PAYU_TEST_MERCHANT_SALT!=='string'||env.DR_PAYU_TEST_MERCHANT_SALT.length<16||!env.DR_PAYU_TEST_CALLBACK_ORIGIN||env.DR_PAYU_TEST_CALLBACK_ORIGIN!==env.DR_PAYU_TEST_APPROVED_ORIGIN)fail(503,'PAYU_TEST_NOT_ENABLED');
 return {config:{mode:'test',key:env.DR_PAYU_TEST_MERCHANT_KEY,salt:env.DR_PAYU_TEST_MERCHANT_SALT,approvedOrigin:env.DR_PAYU_TEST_APPROVED_ORIGIN},merchant:env.DR_PAYU_TEST_MERCHANT_ID,keyDigest:digest(env.DR_PAYU_TEST_MERCHANT_KEY),origin:env.DR_PAYU_TEST_CALLBACK_ORIGIN,project:env.DR_FIREBASE_PROJECT_ID,founder:env.DR_FOUNDER_UID};
}
function ready(state){if(state?.payuTestEnabled!==true)fail(503,'PAYU_TEST_NOT_READY');size(state)}
function lookup(state,txn){const a=own(state.payuTestAttempts,txn);if(!a||a.txnid!==txn)fail(409,'PAYU_ATTEMPT_UNKNOWN');return a}
function binding(a){return {txnid:a.txnid,currency:'INR',amountPaise:a.quote.amountPaise,productinfo:'DigiRise sandbox quote',firstname:'Sandbox',email:'sandbox@example.invalid',phone:'9999999999'}}
function validateAttempt(state,txn,c,now){
 ready(state);const a=lookup(state,txn);
 if(a.merchant!==c.merchant||a.keyDigest!==c.keyDigest||a.project!==c.project||a.provider!=='payu_test'||a.origin!==c.origin)fail(409,'PAYU_ATTEMPT_CONTEXT_MISMATCH');
 const q=validateApprovedQuote(state,a.quote.id,a.quote.revision,now,{allowExpired:true});
 if(digest(canonical(q))!==a.quoteDigest||checkoutAttempt(state,q.id)||Object.values(state.checkoutAttempts||{}).some(x=>x.quote?.leadReference===q.leadReference)||Object.values(state.checkoutOrders||{}).some(o=>o.quoteId===q.id||o.leadReference===q.leadReference))fail(409,'PAYU_QUOTE_CHANGED_REVIEW_REQUIRED');
 return a;
}
function reserve(state,actor,input,txn,nonce,c,now){
 ready(state);requireFounder(actor);
 if(actor.uid!==c.founder||!exactId(txn)||typeof nonce!=='string'||!nonce)fail(403,'PAYU_ATTEMPT_FORBIDDEN');
 const request=parseCheckoutRequest(input);if(request.providerOrderId)fail(400,'INVALID_CHECKOUT_COMMAND');
 const q=validateApprovedQuote(state,request.quoteId,request.revision,now);
 if(q.approvedBy!==actor.uid||checkoutAttempt(state,q.id)||Object.values(state.checkoutAttempts||{}).some(a=>a.quote?.leadReference===q.leadReference)||Object.values(state.checkoutOrders||{}).some(o=>o.quoteId===q.id||o.leadReference===q.leadReference)||Object.values(state.payuTestAttempts||{}).some(a=>a.quote?.leadReference===q.leadReference))fail(409,'PAYU_QUOTE_LOCKED');
 if(own(state.payuTestAttempts,txn))fail(409,'PAYU_ATTEMPT_CONFLICT');
 const next=structuredClone(state);next.payuTestAttempts??={};
 next.payuTestAttempts[txn]={txnid:txn,provider:'payu_test',merchant:c.merchant,keyDigest:c.keyDigest,project:c.project,origin:c.origin,quote:structuredClone(q),quoteDigest:digest(canonical(q)),nonce,status:'form_reserved',createdAt:now};
 size(next);return next;
}
function recordObservation(state,txn,c,now,evidence){
 const a=validateAttempt(state,txn,c,now);
 if(evidence.txnid!==txn||evidence.currency!==a.quote.currency||evidence.amountPaise!==a.quote.amountPaise||evidence.provider!=='payu_test'||!['captured','noncapture_observed'].includes(evidence.status))fail(409,'PAYU_CAPTURE_UNVERIFIED');
 if(a.status==='captured_review_required'){
  if(canonical(a.evidence)!==canonical(evidence))fail(409,'PAYU_CAPTURE_CONFLICT');
  return state;
 }
 if(!['form_reserved','noncapture_review_required'].includes(a.status)||Object.values(state.payuTestAttempts||{}).some(x=>x.txnid!==txn&&(x.evidence?.paymentId===evidence.paymentId||Object.values(x.observations||{}).some(o=>o.evidence?.paymentId===evidence.paymentId)))||Object.values(a.observations||{}).some(o=>o.evidence?.paymentId!==evidence.paymentId))fail(409,'PAYU_CAPTURE_CONFLICT');
 const next=structuredClone(state);const n=next.payuTestAttempts[txn];
 if(evidence.status==='noncapture_observed'){
  const key=digest(canonical(evidence));n.observations??={};
  if(Object.hasOwn(n.observations,key))return state;
  if(Object.keys(n.observations).length>=8)fail(409,'PAYU_OBSERVATION_REVIEW_REQUIRED');
  n.observations[key]={evidence,observedAt:now};n.status='noncapture_review_required';
 }else{n.status='captured_review_required';n.evidence=evidence;n.observedAt=now}
 size(next);return next;
}
// Injected store is explicitly private/atomic and provider verification is injected.
// This factory is NOT wired to Firebase, HTTP, UI, or deployed Worker. A test
// observation never authorizes ledger credit, onboarding, refund, or payout.
export function payuTestCheckoutCandidate({env,store,verifyProvider,now=Date.now,makeTxn=newPayuTestTransactionId,makeNonce=()=>randomBytes(24).toString('hex')}){
 return {
  async begin(actor,input){
   const c=payuTestAdmission(env);requireFounder(actor);if(actor.uid!==c.founder)fail(403,'ROLE_FORBIDDEN');
   const txn=makeTxn(),nonce=makeNonce();
   // Validate candidate origin/credentials before reserving. No outgoing request.
   buildPayuTestForm(c.config,{...binding({txnid:txn,quote:{amountPaise:100}})},c.origin);
   const s=await store.atomic(current=>reserve(current,actor,input,txn,nonce,c,now()));
   const a=validateAttempt(s,txn,c,now());
   if(a.nonce!==nonce||a.status!=='form_reserved')fail(409,'PAYU_ATTEMPT_CONFLICT');
   return {status:'sandbox_form_ready',txnid:txn,form:buildPayuTestForm(c.config,binding(a),c.origin)};
  },
  async reconcile(txn,raw){
   const c=payuTestAdmission(env);if(!exactId(txn))fail(400,'PAYU_ATTEMPT_INVALID');
   if(validatePayuTestCallbackEnvelope(c.config,raw).txnid!==txn)fail(400,'PAYU_ATTEMPT_INVALID');
   const a=validateAttempt(await store.read(),txn,c,now()),b=binding(a);
   validatePayuTestCallback(c.config,b,raw);
   if(a.status==='captured_review_required')return {status:a.status,txnid:txn};
   // Authentication of callback alone is insufficient; never trust callback amount/status.
   const request=buildPayuTestVerifyRequest(c.config,b);
   const response=await verifyProvider(request);
   const evidence=verifiedPayuTestObservation(c.config,b,response);
   const final=await store.atomic(current=>recordObservation(current,txn,c,now(),evidence));
   return {status:lookup(final,txn).status,txnid:txn};
  }
 };
}
