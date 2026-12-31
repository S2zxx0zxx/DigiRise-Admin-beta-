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
function reserve(state,actor,input,txn,nonce,c,now,handoff){
 ready(state);requireFounder(actor);
 if(actor.uid!==c.founder||!exactId(txn)||typeof nonce!=='string'||!nonce)fail(403,'PAYU_ATTEMPT_FORBIDDEN');
 const request=parseCheckoutRequest(input);if(request.providerOrderId)fail(400,'INVALID_CHECKOUT_COMMAND');
 const q=validateApprovedQuote(state,request.quoteId,request.revision,now);
 if(handoff&&(state.payuTestHandoffEnabled!==true||q.approvalSource!=='founder_catalog_v1'))fail(503,'PAYU_HANDOFF_NOT_READY');
 if(q.approvedBy!==actor.uid||checkoutAttempt(state,q.id)||Object.values(state.checkoutAttempts||{}).some(a=>a.quote?.leadReference===q.leadReference)||Object.values(state.checkoutOrders||{}).some(o=>o.quoteId===q.id||o.leadReference===q.leadReference)||Object.values(state.payuTestAttempts||{}).some(a=>a.quote?.leadReference===q.leadReference))fail(409,'PAYU_QUOTE_LOCKED');
 if(own(state.payuTestAttempts,txn))fail(409,'PAYU_ATTEMPT_CONFLICT');
 const next=structuredClone(state);next.payuTestAttempts??={};
 next.payuTestAttempts[txn]={txnid:txn,provider:'payu_test',merchant:c.merchant,keyDigest:c.keyDigest,project:c.project,origin:c.origin,quote:structuredClone(q),quoteDigest:digest(canonical(q)),nonce,status:'form_reserved',createdAt:now,...(handoff?{handoff:{generation:1,grantHash:handoff.grantHash,grantExpiresAt:Math.min(q.expiresAt,now+15*60_000),consumed:false}}:{})};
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
// A second explicit capability is needed to move beyond the Founder-local
// preview. This is still synthetic sandbox only, not a customer payment link.
export function payuTestHandoffAdmission(env){
 const c=payuTestAdmission(env),secret=env.DR_PAYU_TEST_HANDOFF_SECRET;
 if(env.DR_OS_V3_PAYU_TEST_HANDOFF_ENABLED!=='1'||env.DR_PAYU_TEST_HANDOFF_HEADERS_VERIFIED_ORIGIN!==c.origin||typeof secret!=='string'||secret.length<32||secret.length>256||secret===c.config.salt||secret===c.config.key)fail(503,'PAYU_HANDOFF_NOT_ENABLED');
 return {...c,secret};
}
const hashPattern=/^[a-f0-9]{64}$/;
const verifiedHash=h=>typeof h==='string'&&hashPattern.test(h)?h:fail(401,'PAYU_HANDOFF_ACCESS_REQUIRED');
function handoffReady(state){ready(state);if(state.payuTestHandoffEnabled!==true)fail(503,'PAYU_HANDOFF_NOT_READY')}
function handoffFor(state,c,field,hash,now){
 handoffReady(state);verifiedHash(hash);
 const entries=Object.values(state.payuTestAttempts||{}).filter(a=>a?.handoff?.[field]===hash);
 if(entries.length!==1)fail(401,'PAYU_HANDOFF_ACCESS_REQUIRED');
 const a=validateAttempt(state,entries[0].txnid,c,now),h=a.handoff;
 if(field==='grantHash'&&(h.revoked===true||h.consumed!==false||!Number.isSafeInteger(h.grantExpiresAt)||h.grantExpiresAt<=now))fail(401,'PAYU_HANDOFF_ACCESS_REQUIRED');
 if(field==='sessionHash'&&(h.consumed!==true||!Number.isSafeInteger(h.sessionExpiresAt)||h.sessionExpiresAt<=now||h.revoked===true))fail(401,'PAYU_HANDOFF_ACCESS_REQUIRED');
 return a;
}
function handoffView(a,now){
 const status=a.status==='captured_review_required'?'captured_review_required':a.status==='noncapture_review_required'?'noncapture_review_required':a.status!=='form_reserved'||a.handoff.formOfferedAt!==undefined||a.handoff.formMarker!==undefined||a.quote.expiresAt<=now?'review_required':'sandbox_ready';
 return {testMode:true,transactionReference:a.txnid,amountPaise:a.quote.amountPaise,currency:'INR',status};
}
// Recovery changes only access to the same never-offered transaction. Any
// recorded form marker (even malformed) is ambiguous and must remain locked.
export function recoverableHandoffGeneration(a){
 const h=a?.handoff;
 if(a?.status!=='form_reserved'||!h||typeof h!=='object'||Array.isArray(h)||h.formOfferedAt!==undefined||h.formMarker!==undefined||a.evidence!==undefined||a.observations!==undefined||typeof h.consumed!=='boolean'||h.revoked!==undefined&&typeof h.revoked!=='boolean')return null;
 const generation=h.generation===undefined?1:h.generation,audit=h.recoveryAudit===undefined?[]:h.recoveryAudit;
 if(!Number.isSafeInteger(generation)||generation<1||generation>8||!Array.isArray(audit)||audit.length!==generation-1||audit.some((e,i)=>!e||e.generation!==i+1||!['reissue','revoke'].includes(e.action)||!Number.isSafeInteger(e.at)||e.at<=0||typeof e.actorUid!=='string'||!e.actorUid||typeof e.consumed!=='boolean'||typeof e.revoked!=='boolean'||e.grantHash!==undefined&&!hashPattern.test(e.grantHash)||e.sessionHash!==undefined&&!hashPattern.test(e.sessionHash)))return null;
 const activeGrant=hashPattern.test(h.grantHash||'')&&Number.isSafeInteger(h.grantExpiresAt)&&h.grantExpiresAt>0;
 const activeSession=hashPattern.test(h.sessionHash||'')&&Number.isSafeInteger(h.sessionExpiresAt)&&h.sessionExpiresAt>0;
 if(h.revoked===true&&h.grantHash===undefined){if(h.consumed!==true||h.grantExpiresAt!==undefined||h.sessionHash!==undefined||h.sessionExpiresAt!==undefined)return null}
 else if(!activeGrant||(h.consumed===true?!activeSession:h.sessionHash!==undefined||h.sessionExpiresAt!==undefined||h.revoked===true))return null;
 return generation;
}
function recoveryTarget(state,c,actor,input,now,action){
 handoffReady(state);requireFounder(actor);
 if(actor.uid!==c.founder||!input||Object.keys(input).length!==3||!Number.isSafeInteger(input.expectedGeneration)||input.expectedGeneration<1)fail(400,'PAYU_HANDOFF_INVALID_ACTION');
 const request=parseCheckoutRequest({quoteId:input.quoteId,revision:input.revision}),q=validateApprovedQuote(state,request.quoteId,request.revision,now,{allowExpired:action==='revoke'});
 if(q.approvalSource!=='founder_catalog_v1'||q.approvedBy!==actor.uid)fail(409,'PAYU_HANDOFF_REVIEW_REQUIRED');
 const rows=Object.values(state.payuTestAttempts||{}).filter(x=>x.quote?.leadReference===q.leadReference);
 if(rows.length!==1)fail(409,'PAYU_HANDOFF_REVIEW_REQUIRED');
 const a=validateAttempt(state,rows[0].txnid,c,now),gen=recoverableHandoffGeneration(a);
 if(a.quote.id!==q.id||a.quote.revision!==q.revision||gen===null||gen!==input.expectedGeneration||action==='reissue'&&gen>=8||action==='revoke'&&a.handoff.revoked===true)fail(409,'PAYU_HANDOFF_REVIEW_REQUIRED');
 return a;
}
function recoverHandoff(state,c,actor,input,now,action,grantHash){
 const a=recoveryTarget(state,c,actor,input,now,action),h=a.handoff,gen=recoverableHandoffGeneration(a);
 if(action==='reissue'){
  verifiedHash(grantHash);
  if(Object.values(state.payuTestAttempts||{}).some(x=>x?.handoff?.grantHash===grantHash||x?.handoff?.sessionHash===grantHash||x?.handoff?.recoveryAudit?.some?.(e=>e.grantHash===grantHash||e.sessionHash===grantHash)))fail(409,'PAYU_HANDOFF_CONFLICT');
 }
 const audit=[...(h.recoveryAudit||[]),{generation:gen,action,at:now,actorUid:actor.uid,...(hashPattern.test(h.grantHash||'')?{grantHash:h.grantHash}:{}),...(hashPattern.test(h.sessionHash||'')?{sessionHash:h.sessionHash}:{}),consumed:h.consumed===true,revoked:h.revoked===true}];
 const next=structuredClone(state);
 next.payuTestAttempts[a.txnid].handoff={generation:gen+1,recoveryAudit:audit,...(action==='reissue'?{grantHash,grantExpiresAt:Math.min(a.quote.expiresAt,now+15*60_000),consumed:false}:{revoked:true,consumed:true})};
 size(next);return next;
}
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
  async issueHandoff(actor,input,grantHash){
   const c=payuTestHandoffAdmission(env);requireFounder(actor);verifiedHash(grantHash);
   if(actor.uid!==c.founder)fail(403,'ROLE_FORBIDDEN');
   const txn=makeTxn(),nonce=makeNonce();
   buildPayuTestForm(c.config,binding({txnid:txn,quote:{amountPaise:100}}),c.origin);
   const s=await store.atomic(current=>{
    handoffReady(current);
    if(Object.values(current.payuTestAttempts||{}).some(a=>a?.handoff?.grantHash===grantHash))fail(409,'PAYU_HANDOFF_CONFLICT');
    return reserve(current,actor,input,txn,nonce,c,now(),{grantHash});
   });
   const a=validateAttempt(s,txn,c,now());
   if(a.nonce!==nonce||a.handoff?.grantHash!==grantHash||a.status!=='form_reserved')fail(409,'PAYU_ATTEMPT_CONFLICT');
   return {status:'sandbox_handoff_created',expiresInSeconds:Math.max(0,Math.floor((a.handoff.grantExpiresAt-now())/1000))};
  },
  async reissueHandoff(actor,input,grantHash){
   const c=payuTestHandoffAdmission(env);verifiedHash(grantHash);
   const s=await store.atomic(current=>recoverHandoff(current,c,actor,input,now(),'reissue',grantHash));
   const rows=Object.values(s.payuTestAttempts||{}).filter(a=>a.handoff?.grantHash===grantHash);
   if(rows.length!==1||rows[0].handoff.generation!==input.expectedGeneration+1)fail(409,'PAYU_HANDOFF_CONFLICT');
   const a=validateAttempt(s,rows[0].txnid,c,now());
   return {status:'sandbox_handoff_created',expiresInSeconds:Math.max(0,Math.floor((a.handoff.grantExpiresAt-now())/1000))};
  },
  async revokeHandoff(actor,input){
   const c=payuTestHandoffAdmission(env);
   await store.atomic(current=>recoverHandoff(current,c,actor,input,now(),'revoke'));
   return {status:'sandbox_handoff_revoked'};
  },
  async exchangeHandoff(grantHash,sessionHash){
   const c=payuTestHandoffAdmission(env);verifiedHash(sessionHash);
   const s=await store.atomic(current=>{
    const t=now(),a=handoffFor(current,c,'grantHash',grantHash,t);
    if(a.status!=='form_reserved'||a.handoff.formOfferedAt!==undefined||a.handoff.formMarker!==undefined||a.quote.expiresAt<=t||Object.values(current.payuTestAttempts||{}).some(x=>x?.handoff?.sessionHash===sessionHash))fail(409,'PAYU_HANDOFF_CONFLICT');
    const next=structuredClone(current),h=next.payuTestAttempts[a.txnid].handoff;
    h.consumed=true;h.sessionHash=sessionHash;h.sessionExpiresAt=Math.min(a.quote.expiresAt,t+30*60_000);
    size(next);return next;
   });
   const a=handoffFor(s,c,'sessionHash',sessionHash,now());
   return {status:'authorized',expiresInSeconds:Math.max(0,Math.floor((a.handoff.sessionExpiresAt-now())/1000))};
  },
  async handoffStatus(sessionHash){
   const c=payuTestHandoffAdmission(env),t=now(),a=handoffFor(await store.read(),c,'sessionHash',sessionHash,t);
   return handoffView(a,t);
  },
  async prepareHandoff(sessionHash){
   const c=payuTestHandoffAdmission(env);
   const marker=makeNonce();
   const s=await store.atomic(current=>{
    const t=now(),a=handoffFor(current,c,'sessionHash',sessionHash,t);
    if(handoffView(a,t).status!=='sandbox_ready')fail(409,'PAYU_HANDOFF_REVIEW_REQUIRED');
    const next=structuredClone(current),h=next.payuTestAttempts[a.txnid].handoff;
    h.formOfferedAt=t;h.formMarker=marker;size(next);return next;
   });
   const a=handoffFor(s,c,'sessionHash',sessionHash,now());
   if(a.handoff.formMarker!==marker||a.status!=='form_reserved'||a.quote.expiresAt<=now())fail(409,'PAYU_HANDOFF_REVIEW_REQUIRED');
   const expiresInSeconds=Math.min(180,Math.floor((Math.min(a.quote.expiresAt,a.handoff.sessionExpiresAt)-now())/1000));
   if(expiresInSeconds<=0)fail(409,'PAYU_HANDOFF_REVIEW_REQUIRED');
   return {testMode:true,transactionReference:a.txnid,amountPaise:a.quote.amountPaise,currency:'INR',status:'sandbox_form_ready',expiresInSeconds,form:buildPayuTestForm(c.config,binding(a),c.origin,{browserReturn:true})};
  },
  async logoutHandoff(sessionHash){
   const c=payuTestHandoffAdmission(env);
   await store.atomic(current=>{
    const a=handoffFor(current,c,'sessionHash',sessionHash,now()),next=structuredClone(current);
    next.payuTestAttempts[a.txnid].handoff.revoked=true;
    return next;
   });
   return {status:'signed_out'};
  },
  async reconcile(txn,raw,{requireHandoff=false}={}){
   const c=payuTestAdmission(env);if(!exactId(txn))fail(400,'PAYU_ATTEMPT_INVALID');
   if(validatePayuTestCallbackEnvelope(c.config,raw).txnid!==txn)fail(400,'PAYU_ATTEMPT_INVALID');
   const a=validateAttempt(await store.read(),txn,c,now()),b=binding(a);
   validatePayuTestCallback(c.config,b,raw);
   if(requireHandoff&&!a.handoff)fail(409,'PAYU_HANDOFF_REVIEW_REQUIRED');
   if(a.handoff&&(!Number.isSafeInteger(a.handoff.formOfferedAt)||typeof a.handoff.formMarker!=='string'||!a.handoff.formMarker))fail(409,'PAYU_HANDOFF_REVIEW_REQUIRED');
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
