import {test} from 'node:test';import assert from 'node:assert/strict';
import {catalogView,priceSelection,CATALOG_SHA,CATALOG_VERSION,CATALOG_SOURCE} from '../server/catalog/approved-catalog.mjs';
import {quoteContext,quotePreview,quoteCommand,quoteCommandResult,parseQuoteCommand} from '../server/quote-approval.mjs';
import {quoteHandler} from '../server/quote-http.mjs';
import {commercialDocumentDraft} from '../server/commercial-documents.mjs';
import {reconcileProviderPayment} from '../server/razorpay-evidence.mjs';
import {commercialDigest,validCommercialSnapshot} from '../server/quote-commercial.mjs';
import {parseProjection,projectAcceptedLead,projectionDealId} from '../server/intake-projection.mjs';
import {businessCommand,businessView} from '../server/business.mjs';
import {checkoutAttempt,reserveCheckout,finishCheckout,validateApprovedQuote,checkoutResult} from '../server/checkout-intent.mjs';
const NOW=Date.parse('2026-12-30T21:40:00.000Z'),owner={uid:'F1',role:'founder',recent:true},partner={uid:'P1_UID',role:'partner'};
const lid='12345678-1234-4234-8234-123456789abc',cid='22345678-1234-4234-8234-123456789abc',ref='DR-'+lid;
const fixture=()=>{
 const root={schemaVersion:1,enabled:true,migrationAccepted:true,quoteApprovalEnabled:true,checkoutEnabled:true,business:{enabled:true,deals:{HIST:{id:'HIST',partnerId:'P2',name:'Historic customer',contact:'legacy@example.invalid',serviceName:'Legacy',stage:'won',quotedPricePaise:800000,quotedCommissionBps:1000,createdAt:1}}},members:{P1_UID:{partnerId:'P1',active:true},P2_UID:{partnerId:'P2',active:true}},ledgers:{P1:{partnerId:'P1',entries:{},payouts:{},operations:{}}}};
 const lead=parseProjection({jobId:lid+':1:portal',reference:ref,contactId:cid,kind:'project',data:{kind:'project',name:'Fixture Client',email:'fixture@example.invalid',message:'Approved fixture scope inquiry',noticeVersion:'DR-LEADS-001',marketingConsent:false},estimate:null,status:'new',createdAt:new Date(NOW-1000).toISOString()},NOW);
 return projectAcceptedLead(root,lead,NOW);
};
const price=(selection={kind:'plan',planId:'foundation',months:3},taxPaise=0)=>({action:'preview',leadId:lid,catalogVersion:CATALOG_VERSION,catalogSha256:CATALOG_SHA,selection,taxPaise,externalCostsExcluded:true});
const approval=(state,{request=price(),operationId='OP1',attr='none',policy=null}={})=>{
 const p=quotePreview(state,owner,request,NOW);
 return {...request,action:'approve',operationId,expectedSelectionDigest:p.selectionDigest,expectedTotalPaise:p.totalAmountPaise,expectedLeadVersion:p.leadVersion,expectedAssignmentVersion:p.assignmentVersion,expectedQuoteRevision:p.quoteRevision,
  scopeText:'Fixture reviewed deliverables and duration.',termsText:'Fixture agreed full upfront billing; external costs excluded.',contractVersion:'Contract-fixture-v1',acceptanceReference:'Customer-fixture-acceptance-v1',taxTreatmentReference:'Tax-fixture-review-v1',expiryHours:24,milestoneLabels:['Scope accepted','Delivery reviewed'],
  attribution:attr,commissionPolicyId:policy,approvalConfirmed:true,customerAcceptanceConfirmed:true,taxTreatmentConfirmed:true};
};
const err=(f,c)=>assert.throws(f,e=>e.code===c);
function assignment(s){return businessCommand(s,owner,{type:'assignCanonicalLead',id:'Assign1',dealId:projectionDealId(lid),partnerId:'P1',expectedAssignmentVersion:0,authorizationConfirmed:true,reason:'Fixture authorization'},NOW)}
function policyState(){
 const s=assignment(fixture()),p=quotePreview(s,owner,price(),NOW);
 s.checkoutCommissionPolicies={PolicyV1:{id:'PolicyV1',status:'approved',partnerId:'P1',leadReference:ref,catalogVersion:CATALOG_VERSION,catalogSha256:CATALOG_SHA,selectionDigest:p.selectionDigest,contractVersion:'Contract-fixture-v1',approvalReference:'Fixture-partner-agreement-v1',approvedBy:'F1',approvedAt:NOW-1,expiresAt:NOW+172800000,commissionBase:'captured_total',commissionBps:1000,commissionRefundPolicy:'manual_review_v1'}};
 return s;
}
test('exact pinned approved catalog, all current plans and 60 services; correct tenure and mixed billing, no stack discount',()=>{
 const c=catalogView();assert.equal(c.version,'DR-PRICING-MASTER-001');assert.equal(c.sourceCommit,CATALOG_SOURCE);assert.equal(c.sha256,CATALOG_SHA);
 assert.deepEqual(c.plans.map(p=>p.standardMonthlyPaise),[2499900,4999900,7499900,16000000,899900]);assert.equal(c.services.length,60);
 assert.equal(priceSelection(price().selection,CATALOG_VERSION,CATALOG_SHA).baseAmountPaise,6899700);
 const growth=priceSelection({kind:'plan',planId:'growth',months:12},CATALOG_VERSION,CATALOG_SHA);assert.equal(growth.baseAmountPaise,49199000);
 const mixed=priceSelection({kind:'services',serviceIds:c.services.map(x=>x.id),months:3},CATALOG_VERSION,CATALOG_SHA);
 assert.equal(mixed.lines.length,60);assert.equal(mixed.discountPaise,0);assert.equal(mixed.baseAmountPaise,c.services.reduce((sum,x)=>sum+x.startingPricePaise*(x.unit==='month'?3:1),0));
 err(()=>priceSelection({kind:'plan',planId:'forged',months:3},CATALOG_VERSION,CATALOG_SHA),'CATALOG_SELECTION_INVALID');
 err(()=>priceSelection(price().selection,'forged',CATALOG_SHA),'CATALOG_VERSION_MISMATCH');
 err(()=>priceSelection(price().selection,CATALOG_VERSION,'0'.repeat(64)),'CATALOG_VERSION_MISMATCH');
 err(()=>priceSelection({kind:'services',serviceIds:['s1-1','s1-1'],months:1},CATALOG_VERSION,CATALOG_SHA),'CATALOG_SELECTION_INVALID');
});
test('owner role/recent authorization, actual canonical lead, strict command and price confirmations',()=>{
 const s=fixture(),a=approval(s);
 err(()=>quotePreview(s,partner,price(),NOW),'ROLE_FORBIDDEN');err(()=>quoteCommand(s,{...owner,recent:false},a,NOW),'RECENT_AUTH_REQUIRED');
 err(()=>quotePreview(s,owner,{...price(),leadId:'32345678-1234-4234-8234-123456789abc'},NOW),'CANONICAL_LEAD_REQUIRED');
 err(()=>quoteCommand(s,owner,{...a,amountPaise:1},NOW),'INVALID_QUOTE_COMMAND');
 err(()=>quoteCommand(s,owner,{...a,expectedTotalPaise:1},NOW),'INVALID_NUMBER');
 err(()=>quoteCommand(s,owner,{...a,expectedTotalPaise:a.expectedTotalPaise+1},NOW),'QUOTE_REVIEW_CHANGED');
 err(()=>quoteCommand(s,owner,{...a,expectedSelectionDigest:'0'.repeat(64)},NOW),'QUOTE_REVIEW_CHANGED');
 err(()=>quoteCommand(s,owner,{...a,customerAcceptanceConfirmed:false},NOW),'REVIEW_CONFIRMATION_REQUIRED');
 err(()=>quoteCommand(s,owner,{...a,taxTreatmentConfirmed:false},NOW),'REVIEW_CONFIRMATION_REQUIRED');
 err(()=>quoteCommand(s,owner,{...a,externalCostsExcluded:false},NOW),'INVALID_QUOTE_COMMAND');
 err(()=>quoteCommand(s,owner,{...a,milestoneLabels:['same','same']},NOW),'DUPLICATE_MILESTONE');
 assert.equal(Object.keys(s.checkoutQuotes||{}).length,0);
});
test('approved direct quote immutable, exact server pricing, owner references, tax recorded, no financial side effect',()=>{
 const s=fixture(),old=structuredClone(s),a=approval(s,{request:price({kind:'plan',planId:'foundation',months:3},12500)});
 const next=quoteCommand(s,owner,a,NOW),result=quoteCommandResult(next,owner,a,NOW).quote,q=next.checkoutQuotes[result.id];
 assert.deepEqual(s,old);assert.equal(q.amountPaise,6912200);assert.equal(q.customerId,cid);assert.equal(q.leadReference,ref);
 assert.equal(q.attribution,'none');assert.equal(q.commissionBps,0);assert.equal(q.partnerId,undefined);assert.equal(q.dealId,undefined);
 assert.equal(q.commercialSnapshot.taxPaise,12500);assert.equal(q.commercialSnapshot.acceptanceReference,a.acceptanceReference);assert.equal(q.commercialSnapshot.billingSchedule,'full_upfront');assert.equal(q.commercialSnapshot.externalCostsExcluded,true);
 assert.equal(q.commercialSnapshotDigest,commercialDigest(q.commercialSnapshot));assert.ok(validCommercialSnapshot(q));
 assert.deepEqual(next.ledgers,s.ledgers);assert.deepEqual(next.business.deals.HIST,s.business.deals.HIST);
 assert.equal(next.checkoutOrders,undefined);assert.equal(next.checkoutAttempts,undefined);assert.equal(next.paymentEvidence,undefined);
 assert.equal(businessView(next,partner,'deals').items.length,0);
 assert.equal(quoteCommand(next,owner,a,NOW+1),next);
 err(()=>quoteCommand(next,owner,{...a,scopeText:'Slightly different scope terms'},NOW+1),'QUOTE_IDEMPOTENCY_CONFLICT');
 err(()=>quoteCommand(next,owner,{...a,operationId:'DUPLICATE'},NOW+1),'ACTIVE_QUOTE_EXISTS');
 assert.equal(quoteContext(next,owner,lid,NOW).canApprove,false);
});
test('partner attribution uses only actual explicit approved policy mapping; no retroactive rate or direct reassignment',()=>{
 const assigned=assignment(fixture()),unapproved=approval(assigned,{attr:'partner',policy:'Unknown'});
 err(()=>quoteCommand(assigned,owner,unapproved,NOW),'COMMISSION_POLICY_NOT_VERIFIED');
 err(()=>quoteCommand(assigned,owner,approval(assigned,{attr:'none'}),NOW),'ATTRIBUTION_REVIEW_REQUIRED');
 let s=policyState();const a=approval(s,{attr:'partner',policy:'PolicyV1'});assert.equal(quotePreview(s,owner,price(),NOW).compatibleCommissionPolicies.length,1);
 const wrong=structuredClone(s);wrong.checkoutCommissionPolicies.PolicyV1.commissionBase='tax_excluded';err(()=>quoteCommand(wrong,owner,a,NOW),'COMMISSION_POLICY_NOT_VERIFIED');
 const wrongPartner=structuredClone(s);wrongPartner.checkoutCommissionPolicies.PolicyV1.partnerId='P2';err(()=>quoteCommand(wrongPartner,owner,a,NOW),'COMMISSION_POLICY_NOT_VERIFIED');
 const wrongSelection=structuredClone(s);wrongSelection.checkoutCommissionPolicies.PolicyV1.selectionDigest='0'.repeat(64);err(()=>quoteCommand(wrongSelection,owner,a,NOW),'COMMISSION_POLICY_NOT_VERIFIED');
 const stale=structuredClone(s);stale.checkoutCommissionPolicies.PolicyV1.expiresAt=NOW+1000;err(()=>quoteCommand(stale,owner,a,NOW),'COMMISSION_POLICY_NOT_VERIFIED');
 const next=quoteCommand(s,owner,a,NOW),q=quoteCommandResult(next,owner,a,NOW).quote,approved=next.checkoutQuotes[q.id];
 assert.equal(approved.commissionBps,1000);assert.equal(approved.partnerId,'P1');assert.equal(approved.dealId,projectionDealId(lid));assert.equal(approved.commercialSnapshot.commissionPolicyId,'PolicyV1');
 assert.deepEqual(next.ledgers,s.ledgers);
 err(()=>businessCommand(next,owner,{type:'assignCanonicalLead',id:'REASSIGN',dealId:projectionDealId(lid),partnerId:'P2',expectedAssignmentVersion:1,authorizationConfirmed:true,reason:'Fixture'},NOW),'ASSIGNMENT_FINANCIAL_REVIEW_REQUIRED');
});
test('lead and assignment revision CAS, closed lead and feedback request cannot create quote',()=>{
 const s=fixture(),a=approval(s);
 err(()=>quoteCommand(assignment(s),owner,a,NOW),'QUOTE_REVIEW_CHANGED');
 const changed=structuredClone(s);changed.business.deals[projectionDealId(lid)].canonicalLead.version=2;
 err(()=>quoteCommand(changed,owner,a,NOW),'QUOTE_REVIEW_CHANGED');
 changed.business.deals[projectionDealId(lid)].canonicalLead.status='closed';
 err(()=>quoteCommand(changed,owner,a,NOW),'LEAD_NOT_QUOTABLE');
 changed.business.deals[projectionDealId(lid)].canonicalLead.status='new';changed.business.deals[projectionDealId(lid)].canonicalLead.kind='feedback';
 err(()=>quoteCommand(changed,owner,a,NOW),'LEAD_NOT_QUOTABLE');
});
test('exact quote revision and explicit revocation preserve history, no second active quote',()=>{
 const initial=fixture(),a=approval(initial),s=quoteCommand(initial,owner,a,NOW),q=quoteCommandResult(s,owner,a,NOW).quote,original=structuredClone(s.checkoutQuotes[q.id]);
 const revoke={action:'revoke',operationId:'REVOKE',quoteId:q.id,revision:1,reason:'Fixture terms changed before order',cancellationConfirmed:true};
 const revoked=quoteCommand(s,owner,revoke,NOW+100);assert.equal(revoked.checkoutQuotes[q.id].status,'revoked');
 assert.deepEqual(revoked.checkoutQuotes[q.id].commercialSnapshot,original.commercialSnapshot);assert.deepEqual(revoked.checkoutQuotes[q.id].milestones,original.milestones);
 assert.equal(quoteCommand(revoked,owner,revoke,NOW+101),revoked);
 err(()=>validateApprovedQuote(revoked,q.id,1,NOW),'APPROVED_QUOTE_REQUIRED');
 const next=quoteCommand(revoked,owner,approval(revoked,{operationId:'OP2'}),NOW+101);
 assert.equal(Object.keys(next.checkoutQuotes).length,2);assert.equal(next.checkoutQuotes[q.id].revision,1);
 assert.equal(quoteContext(next,owner,lid,NOW+102).quotes[0].revision,2);
});
test('checkout fingerprint preserves immutable quote commercial snapshot; attempt prevents revocation/reapproval',()=>{
 const base=fixture(),a=approval(base),s=quoteCommand(base,owner,a,NOW),q=quoteCommandResult(s,owner,a,NOW).quote;
 assert.ok(validateApprovedQuote(s,q.id,1,NOW));
 const tampered=structuredClone(s);tampered.checkoutQuotes[q.id].commercialSnapshot.scopeText='tampered scope';
 err(()=>validateApprovedQuote(tampered,q.id,1,NOW),'APPROVED_QUOTE_REQUIRED');
 const changed=structuredClone(s);changed.checkoutQuotes[q.id].milestones[0].label='Changed milestone';
 err(()=>validateApprovedQuote(changed,q.id,1,NOW),'APPROVED_QUOTE_REQUIRED');
 let checkout=reserveCheckout(s,owner,{quoteId:q.id,revision:1},'fixture_nonce',NOW+1),attempt=checkoutAttempt(checkout,q.id);
 assert.equal(attempt.quote.commercialSnapshotDigest,q.commercialSnapshotDigest);
 const provider={id:'order_FIXTURE',entity:'order',status:'created',currency:'INR',amount:q.amountPaise,amount_paid:0,amount_due:q.amountPaise,receipt:attempt.receipt};
 checkout=finishCheckout(checkout,q.id,'fixture_nonce',provider,NOW+2);
 assert.equal(checkoutResult(checkout,q.id,NOW+3).amountPaise,q.amountPaise);
 err(()=>quoteCommand(checkout,owner,{action:'revoke',operationId:'REV',quoteId:q.id,revision:1,reason:'Fixture',cancellationConfirmed:true},NOW+3),'CHECKOUT_RECONCILIATION_REQUIRED');
 err(()=>quotePreview(checkout,owner,price(),NOW+172800000),'CHECKOUT_RECONCILIATION_REQUIRED');
 assert.equal(checkout.checkoutOrders.order_FIXTURE.commercialSnapshotDigest,q.commercialSnapshotDigest);
});
const env={DR_OS_V3_QUOTE_APPROVAL_ENABLED:'1',DR_OS_V3_BUSINESS_ENABLED:'1',DR_FIREBASE_PROJECT_ID:'staging-project',DR_OS_V3_STAGING_PROJECT_ID:'staging-project',DR_FOUNDER_UID:'F1',DR_APPROVED_CHECKOUT_CATALOG_SHA256:CATALOG_SHA};
const token={uid:'F1',role:'founder',email_verified:true,auth_time:NOW/1000,firebase:{sign_in_provider:'password',sign_in_second_factor:'totp'}};
const req=(body,bearer='ownerJWT')=>({method:'POST',headers:{authorization:'Bearer '+bearer,'content-type':'application/json'},body});
const invoke=async(handler,r)=>{const res={headers:{},setHeader(k,v){this.headers[k.toLowerCase()]=v},status(code){this.code=code;return this},json(body){this.body=body;return this}};await handler(r,res);return res};
test('actual quote HTTP handler: disabled catalog config no provider; recent founder only, atomic duplicate and failure',async()=>{
 let state=fixture(),initializations=0,commits=0,failCommit=false,queue=Promise.resolve();
 const getProvider=()=>{initializations++;return {verify:async bearer=>bearer==='ownerJWT'?token:bearer==='partnerJWT'?{...token,uid:'P1_UID',role:'partner'}:bearer==='staleJWT'?{...token,auth_time:NOW/1000-600}:Promise.reject(Error('revoked')),read:async()=>state,atomic(fn){const p=queue.then(()=>{if(failCommit)throw Error('private provider exception');state=fn(state);commits++;return state});queue=p.catch(()=>{});return p}}};
 const h=quoteHandler({env,getProvider,now:()=>NOW});
 let res=await invoke(quoteHandler({env:{...env,DR_APPROVED_CHECKOUT_CATALOG_SHA256:'wrong'},getProvider,now:()=>NOW}),req(price()));assert.equal(res.code,503);assert.equal(initializations,0);
 res=await invoke(h,req(price(),'partnerJWT'));assert.equal(res.code,403);res=await invoke(h,req(price(),'staleJWT'));assert.equal(res.code,403);res=await invoke(h,req(price(),'revokedJWT'));assert.equal(res.code,401);assert.equal(commits,0);
 res=await invoke(h,{method:'GET',headers:{authorization:'Bearer ownerJWT'},query:{leadId:lid}});assert.equal(res.code,200);assert.equal(res.body.catalog.services.length,60);assert.match(res.headers['cache-control'],/no-store/);
 const a=approval(state);failCommit=true;res=await invoke(h,req(a));assert.equal(res.code,503);assert.deepEqual(res.body,{error:'QUOTE_APPROVAL_UNAVAILABLE'});assert.equal(state.checkoutQuotes,undefined);
 failCommit=false;const [first,second]=await Promise.all([invoke(h,req(a)),invoke(h,req(a))]);assert.equal(first.code,200);assert.equal(second.code,200);assert.equal(first.body.quote.id,second.body.quote.id);assert.equal(Object.keys(state.checkoutQuotes).length,1);assert.equal(state.checkoutOrders,undefined);
});

test('expired unused quote may be reviewed as a new immutable revision, old approval cannot be paid',()=>{
 const initial=fixture(),a=approval(initial),s=quoteCommand(initial,owner,a,NOW),old=quoteCommandResult(s,owner,a,NOW).quote,original=structuredClone(s.checkoutQuotes[old.id]),later=NOW+25*3600000;
 const preview=quotePreview(s,owner,price(),later);
 const reviewed={...a,operationId:'OP_RENEW',expectedQuoteRevision:preview.quoteRevision};
 const next=quoteCommand(s,owner,reviewed,later);
 assert.equal(Object.keys(next.checkoutQuotes).length,2);
 assert.deepEqual(next.checkoutQuotes[old.id],original);
 err(()=>reserveCheckout(next,owner,{quoteId:old.id,revision:1},'oldAttempt',later),'APPROVED_QUOTE_REQUIRED');
 assert.equal(quoteContext(next,owner,lid,later).quotes[0].revision,2);
});

test('founder quote context exposes only scoped checkout status and action eligibility, never payment secrets',()=>{
 const base=fixture(),a=approval(base),s=quoteCommand(base,owner,a,NOW),q=quoteCommandResult(s,owner,a,NOW).quote;
 let view=quoteContext(s,owner,lid,NOW).quotes[0].checkout;assert.equal(view.canCreate,true);assert.equal(view.canRecover,false);
 let state=reserveCheckout(s,owner,{quoteId:q.id,revision:1},'nonce',NOW+1);
 view=quoteContext(state,owner,lid,NOW+2).quotes[0].checkout;assert.equal(view.canCreate,false);assert.equal(view.canRecover,true);
 const attempt=checkoutAttempt(state,q.id);
 state=finishCheckout(state,q.id,'nonce',{id:'order_FIXTURE',entity:'order',status:'created',currency:'INR',amount:q.amountPaise,amount_paid:0,amount_due:q.amountPaise,receipt:attempt.receipt},NOW+3);
 view=quoteContext(state,owner,lid,NOW+4).quotes[0].checkout;assert.equal(view.orderId,'order_FIXTURE');assert.equal(view.canIssueLink,true);assert.equal(Object.hasOwn(view,'receipt'),false);
 state.checkoutOrderClaims={order_FIXTURE:'pay_FIXTURE'};state.paymentEvidence={pay_FIXTURE:{status:'verified',orderId:'order_FIXTURE'}};
 view=quoteContext(state,owner,lid,NOW+5).quotes[0].checkout;assert.equal(view.canIssueLink,false);assert.equal(view.paymentStatus,'verified');
});

test('commercial draft uses approved immutable scope and exact amount; receipt requires capture and never claims live payment',()=>{
 let s=fixture(),a=approval(s);s=quoteCommand(s,owner,a,NOW);const q=quoteCommandResult(s,owner,a,NOW).quote;
 const c={action:'previewDocumentDraft',quoteId:q.id,revision:1,kind:'proposal'};
 const d=commercialDocumentDraft(s,owner,c,NOW);assert.match(d.content,/INR 68997.00/);assert.match(d.content,/not a tax invoice/i);
 err(()=>commercialDocumentDraft(s,partner,c,NOW),'ROLE_FORBIDDEN');
 err(()=>commercialDocumentDraft(s,owner,{...c,kind:'receipt'},NOW),'VERIFIED_CAPTURE_REQUIRED');
 s=reserveCheckout(s,owner,{quoteId:q.id,revision:1},'draftNonce',NOW);
 const attempt=checkoutAttempt(s,q.id);s=finishCheckout(s,q.id,'draftNonce',{id:'order_FIXTURE',entity:'order',status:'created',currency:'INR',amount:q.amountPaise,amount_paid:0,amount_due:q.amountPaise,receipt:attempt.receipt},NOW+1);
 s=reconcileProviderPayment(s,{kind:'capture',paymentId:'pay_FIXTURE'},{id:'pay_FIXTURE',order_id:'order_FIXTURE',currency:'INR',amount:q.amountPaise,amount_refunded:0,status:'captured',captured:true});
 const receipt=commercialDocumentDraft(s,owner,{...c,kind:'receipt'},NOW+2);assert.match(receipt.content,/TEST MODE/);assert.match(receipt.content,/pay_FIXTURE/);
 s.paymentEvidence.pay_FIXTURE.status='disputed';err(()=>commercialDocumentDraft(s,owner,{...c,kind:'receipt'},NOW+3),'VERIFIED_CAPTURE_REQUIRED');
});

test('GST invoice preparation requires owner-reviewed legal identity and exact line/tax allocation; never issues a statutory number',()=>{
 const base=fixture(),p=quotePreview(base,owner,price(undefined,1241946),NOW),a=approval(base,{request:price(undefined,1241946)}),s=quoteCommand(base,owner,a,NOW),q=quoteCommandResult(s,owner,a,NOW).quote,record=s.checkoutQuotes[q.id],snap=record.commercialSnapshot;
 const command={action:'previewDocumentDraft',quoteId:q.id,revision:1,kind:'tax_invoice_draft'};
 err(()=>commercialDocumentDraft(s,owner,command,NOW),'INVOICE_REVIEW_REQUIRED');
 // Synthetic one-plan 18% taxable service, reviewed 9% CGST + 9% SGST.
 assert.equal(snap.lines.length,1);assert.equal(p.baseAmountPaise,6899700);
 const review={status:'approved',approvedBy:owner.uid,quoteId:q.id,quoteRevision:1,quoteDigest:record.commercialSnapshotDigest,customerId:record.customerId,supplyType:'domestic_taxable_service',reverseCharge:false,reviewReference:'FixtureReview',reviewedAt:NOW,supplyDate:'2026-12-30',proposedIssueDate:'2026-12-31',irnApplicability:'not_required',taxMode:'CGST_SGST',
 supplier:{legalName:'Synthetic Supplier',address:'Synthetic address',gstin:'19AAAAA0000A1Z5',stateCode:'19',registrationEvidence:'Synthetic evidence'},
 recipient:{legalName:'Synthetic Recipient',address:'Synthetic address',gstin:null,stateCode:'19'},placeOfSupply:{code:'19',name:'West Bengal'},
 lines:[{index:0,sac:'9983',discountPaise:snap.discountPaise,rateBps:1800,cgstPaise:620973,sgstPaise:620973,utgstPaise:0,igstPaise:0}]};
 s.invoiceReviews={[q.id]:review};const draft=commercialDocumentDraft(s,owner,command,NOW);
 assert.match(draft.content,/UNALLOCATED/);assert.match(draft.content,/NOT ISSUED/);assert.match(draft.content,/INR 81416.46/);
 const bad=structuredClone(s);bad.invoiceReviews[q.id].lines[0].cgstPaise--;err(()=>commercialDocumentDraft(bad,owner,command,NOW),'INVOICE_TAX_MISMATCH');
 const mismatch=structuredClone(s);mismatch.invoiceReviews[q.id].placeOfSupply.code='10';err(()=>commercialDocumentDraft(mismatch,owner,command,NOW),'INVOICE_TAX_JURISDICTION_MISMATCH');
 assert.equal(s.invoices,undefined);assert.equal(s.invoiceSequences,undefined);
});

test('PayU preview capability is default-off, founder-only, exact staging host and server state gated; review locks never imply paid',async()=>{
 const base=fixture(),a=approval(base),s=quoteCommand(base,owner,a,NOW),q=quoteCommandResult(s,owner,a,NOW).quote;s.payuTestEnabled=true;
 const origin='https://isolated-staging.digiriseindia.tech',settings={...env,DR_OS_V3_PAYU_TEST_ENABLED:'1',DR_FIREBASE_DATABASE_URL:'https://staging-project-default-rtdb.firebaseio.com',DR_PAYU_TEST_MERCHANT_ID:'123',DR_PAYU_TEST_MERCHANT_KEY:'fixture_key',DR_PAYU_TEST_MERCHANT_SALT:'fixture_salt_only',DR_PAYU_TEST_CALLBACK_ORIGIN:origin,DR_PAYU_TEST_APPROVED_ORIGIN:origin};
 const getProvider=()=>({verify:async bearer=>bearer==='ownerJWT'?token:{...token,uid:'P1_UID',role:'partner'},read:async()=>s});
 const get=(cfg,host,bearer='ownerJWT')=>invoke(quoteHandler({env:cfg,getProvider,now:()=>NOW}),{method:'GET',headers:{authorization:'Bearer '+bearer,host},query:{leadId:lid}});
 for(const [cfg,host] of [[env,'isolated-staging.digiriseindia.tech'],[settings,'www.digiriseindia.tech'],[{...settings,DR_PAYU_TEST_APPROVED_ORIGIN:'https://other-staging.digiriseindia.tech'},'isolated-staging.digiriseindia.tech']]){
  const r=await get(cfg,host);assert.equal(r.code,200);assert.notEqual(r.body.quotes[0].checkout.payuPreview,true);if(cfg.DR_OS_V3_PAYU_TEST_ENABLED==='1')assert.equal(r.body.quotes[0].checkout.canCreate,false);
 }
 const r=await get(settings,'isolated-staging.digiriseindia.tech');assert.deepEqual(r.body.quotes[0].checkout,{status:'not_started',canCreate:false,canRecover:false,payuPreview:true});assert.ok(!JSON.stringify(r.body).includes(settings.DR_PAYU_TEST_MERCHANT_SALT));assert.equal((await get(settings,'isolated-staging.digiriseindia.tech','partnerJWT')).code,403);
 for(const [attemptStatus,expected] of [['form_reserved','payu_test_review_required'],['noncapture_review_required','payu_test_noncapture_review_required'],['captured_review_required','payu_test_captured_review_required']]){
  s.payuTestAttempts={drp_fixture:{quote:s.checkoutQuotes[q.id],status:attemptStatus}};const result=await get(settings,'isolated-staging.digiriseindia.tech');assert.deepEqual(result.body.quotes[0].checkout,{status:expected,canCreate:false,canRecover:false});assert.equal(result.body.quotes[0].canRevoke,false);
 }
});

import {payuTestHandoffHandler} from '../server/payu-test-handoff-http.mjs';
import {createPortalFetch} from '../server/workers/fetch-adapter.mjs';
import {validSandboxForm} from '../js/payu-test-handoff.mjs';
import {payuTestCheckoutCandidate} from '../server/payu-test-checkout.mjs';
import {createHash} from 'node:crypto';
import {payuTestHandler} from '../server/payu-test-http.mjs';
test('PayU synthetic handoff is separately admitted and quote scoped; single-use grant/form, no financial mutation',async()=>{
 const initial=fixture(),a=approval(initial),approved=quoteCommand(initial,owner,a,NOW),q=quoteCommandResult(approved,owner,a,NOW).quote;
 approved.payuTestEnabled=true;approved.payuTestHandoffEnabled=true;
 let state=approved,initializations=0,queue=Promise.resolve(),reads=0,clock=NOW;
 const origin='https://isolated-staging.digiriseindia.tech',cfg={...env,DR_OS_V3_PAYU_TEST_ENABLED:'1',DR_OS_V3_PAYU_TEST_HANDOFF_ENABLED:'1',DR_FIREBASE_DATABASE_URL:'https://staging-project-default-rtdb.firebaseio.com',DR_PAYU_TEST_MERCHANT_ID:'123',DR_PAYU_TEST_MERCHANT_KEY:'fixture_key',DR_PAYU_TEST_MERCHANT_SALT:'fixture_salt_only',DR_PAYU_TEST_HANDOFF_SECRET:'fixture_independent_handoff_signing_secret_only',DR_PAYU_TEST_HANDOFF_HEADERS_VERIFIED_ORIGIN:origin,DR_PAYU_TEST_CALLBACK_ORIGIN:origin,DR_PAYU_TEST_APPROVED_ORIGIN:origin};
 const store={verify:async t=>t==='ownerJWT'?token:{...token,uid:'P1_UID',role:'partner'},read:async()=>{reads++;return structuredClone(state)},atomic(fn){const p=queue.then(()=>state=fn(state));queue=p.catch(()=>{});return p}};
 const getStore=async()=>{initializations++;return store};
 const handler=payuTestHandoffHandler({env:{},getStore,now:()=>clock,makeTxn:()=> 'drp_0123456789abcdef0123'});
 const transport=createPortalFetch({'payu-handoff':handler},{enabled:x=>x!==null});
 const post=(body,headers={},settings=cfg,url=origin)=>transport(new Request(url+'/api/payu-handoff',{method:'POST',body:JSON.stringify(body),headers:{origin,'content-type':'application/json',...headers}}),settings);
 const issue={action:'issue',quoteId:q.id,revision:q.revision},auth={authorization:'Bearer ownerJWT'};
 assert.equal((await post(issue,auth,{...cfg,DR_OS_V3_PAYU_TEST_HANDOFF_ENABLED:'0'})).status,503);
 assert.equal((await post(issue,auth,cfg,'https://www.digiriseindia.tech')).status,403);
 assert.equal((await post({action:'exchange',token:'a'.repeat(43)+'.'+'b'.repeat(43)})).status,401);assert.equal(initializations,0);assert.equal(reads,0);
 assert.equal((await post(issue,{authorization:'Bearer partnerJWT'})).status,403);
 state.payuTestHandoffEnabled=false;assert.equal((await post(issue,auth)).status,503);state.payuTestHandoffEnabled=true;
 assert.equal((await post({...issue,amountPaise:1},auth)).status,400);assert.equal(state.payuTestAttempts,undefined);
 const r=await post(issue,auth),issued=await r.json();assert.equal(r.status,201);assert.equal(issued.status,'sandbox_handoff_created');
 const link=new URL(issued.url),grant=link.hash.slice(1);assert.equal(link.origin,origin);assert.equal(link.pathname,'/payu-test-handoff.html');assert.ok(!JSON.stringify(state).includes(grant));assert.ok(!JSON.stringify(issued).includes(cfg.DR_PAYU_TEST_MERCHANT_SALT));
 assert.equal((await post(issue,auth)).status,409);
 const context=quoteContext(state,owner,lid,NOW,{payuPreview:true,payuHandoff:true});assert.equal(context.quotes[0].checkout.canCreate,false);assert.equal(context.quotes[0].canRevoke,false);
 const exchanged=await post({action:'exchange',token:grant}),cookie=exchanged.headers.get('set-cookie');assert.equal(exchanged.status,200);assert.match(cookie,/HttpOnly; Secure; SameSite=Strict/);const ch={cookie:cookie.split(';')[0]};
 assert.equal((await post({action:'exchange',token:grant})).status,401);
 const status=await post({action:'status'},ch),view=await status.json();assert.equal(status.status,200);assert.equal(view.status,'sandbox_ready');assert.equal(view.amountPaise,q.amountPaise);
 const txn=view.transactionReference,amount=String(BigInt(q.amountPaise)/100n)+'.'+String(BigInt(q.amountPaise)%100n).padStart(2,'0'),key=cfg.DR_PAYU_TEST_MERCHANT_KEY;
 const signed={key,txnid:txn,amount,productinfo:'DigiRise sandbox quote',firstname:'Sandbox',email:'sandbox@example.invalid',udf1:'digirise-test',udf2:'',udf3:'',udf4:'',udf5:'',status:'success'};
 signed.hash=createHash('sha512').update([cfg.DR_PAYU_TEST_MERCHANT_SALT,signed.status,'','','','','',signed.udf5,signed.udf4,signed.udf3,signed.udf2,signed.udf1,signed.email,signed.firstname,signed.productinfo,signed.amount,signed.txnid,signed.key].join('|')).digest('hex');
 let providerCalls=0;const reconciler=payuTestCheckoutCandidate({env:cfg,store,now:()=>clock,verifyProvider:async()=>{providerCalls++;throw Error('Must not call provider before form offer')}});
 await assert.rejects(reconciler.reconcile(txn,new URLSearchParams(signed).toString()),e=>e.code==='PAYU_HANDOFF_REVIEW_REQUIRED');assert.equal(providerCalls,0);
 const prepared=await Promise.all([post({action:'prepare'},ch),post({action:'prepare'},ch)]),ok=prepared.find(x=>x.status===200);
 assert.equal(prepared.filter(x=>x.status===200).length,1);const form=await ok.json();assert.ok(validSandboxForm(form,view,origin));assert.equal(form.form.fields.email,'sandbox@example.invalid');
 assert.ok(!JSON.stringify(form).includes(cfg.DR_PAYU_TEST_MERCHANT_SALT));assert.ok(!JSON.stringify(form).includes('fixture@example.invalid'));
 const after=await (await post({action:'status'},ch)).json();assert.equal(after.status,'review_required');
 let verifyCalls=0;
 const verifyProvider=async()=>{verifyCalls++;return {status:1,transaction_details:{[txn]:{txnid:txn,mihpayid:'12345',status:'success',unmappedstatus:'captured',productinfo:signed.productinfo,firstname:signed.firstname,udf1:signed.udf1,amt:amount,transaction_amount:amount}}}};
 const returnRoutes=createPortalFetch({'payu-return':payuTestHandler({kind:'return',getStore,now:()=>clock,verifyProvider}),'payu-callback':payuTestHandler({kind:'callback',getStore,now:()=>clock,verifyProvider})},{enabled:()=>true});
 const callbackRequest=(route,fields)=>returnRoutes(new Request(origin+'/api/'+route,{method:'POST',body:new URLSearchParams(fields).toString(),headers:{'content-type':'application/x-www-form-urlencoded'}}),cfg);
 const beforeInvalid=initializations,invalidReturn=await callbackRequest('payu-return',{...signed,hash:'a'.repeat(128)});assert.equal(invalidReturn.status,401);assert.equal(initializations,beforeInvalid);assert.equal(verifyCalls,0);
 const validReturn=await callbackRequest('payu-return',signed),html=await validReturn.text();assert.equal(validReturn.status,200);assert.match(validReturn.headers.get('content-type'),/text\/html/);assert.match(validReturn.headers.get('content-security-policy'),/frame-ancestors 'none'/);assert.match(validReturn.headers.get('cache-control'),/no-store/);assert.match(html,/does not confirm a real payment/);assert.ok(!html.includes(txn)&&!html.includes(amount)&&!html.includes(signed.hash));assert.equal(verifyCalls,1);
 const hook=await callbackRequest('payu-callback',signed);assert.equal(hook.status,200);assert.equal((await hook.json()).status,'captured_review_required');assert.equal(verifyCalls,1);
 assert.deepEqual(state.ledgers,initial.ledgers);assert.equal(state.paymentEvidence,undefined);assert.equal(state.checkoutOrders,undefined);assert.equal(state.customerProjects,undefined);
 assert.equal((await post({action:'logout'},ch)).status,200);assert.equal((await post({action:'status'},ch)).status,401);assert.equal((await post(issue,auth)).status,409);
 // Scope changes before consumption and expired/foreign signed grants fail closed.
 state=structuredClone(approved);delete state.payuTestAttempts;const fresh=await (await post(issue,auth)).json(),newGrant=new URL(fresh.url).hash.slice(1);clock=NOW+16*60_000;
 assert.equal((await post({action:'exchange',token:newGrant})).status,401);clock=NOW;
 assert.equal((await post({action:'exchange',token:newGrant}, {},{...cfg,DR_PAYU_TEST_MERCHANT_ID:'456'})).status,401);
 state.checkoutQuotes[q.id].amountPaise++;assert.equal((await post({action:'exchange',token:newGrant})).status,409);
});
test('PayU private handoff capability requires matching server state and separate secret without exposing it',async()=>{
 const initial=fixture(),a=approval(initial),s=quoteCommand(initial,owner,a,NOW);s.payuTestEnabled=true;
 const origin='https://isolated-staging.digiriseindia.tech',cfg={...env,DR_OS_V3_PAYU_TEST_ENABLED:'1',DR_OS_V3_PAYU_TEST_HANDOFF_ENABLED:'1',DR_FIREBASE_DATABASE_URL:'https://staging-project-default-rtdb.firebaseio.com',DR_PAYU_TEST_MERCHANT_ID:'123',DR_PAYU_TEST_MERCHANT_KEY:'fixture_key',DR_PAYU_TEST_MERCHANT_SALT:'fixture_salt_only',DR_PAYU_TEST_HANDOFF_SECRET:'fixture_independent_handoff_signing_secret_only',DR_PAYU_TEST_HANDOFF_HEADERS_VERIFIED_ORIGIN:origin,DR_PAYU_TEST_CALLBACK_ORIGIN:origin,DR_PAYU_TEST_APPROVED_ORIGIN:origin};
 const get=(settings)=>invoke(quoteHandler({env:settings,getProvider:()=>({verify:async()=>token,read:async()=>s}),now:()=>NOW}),{method:'GET',headers:{authorization:'Bearer ownerJWT',host:'isolated-staging.digiriseindia.tech'},query:{leadId:lid}});
 assert.equal((await get(cfg)).body.quotes[0].checkout.payuHandoff,undefined);
 s.payuTestHandoffEnabled=true;assert.equal((await get({...cfg,DR_PAYU_TEST_HANDOFF_SECRET:undefined})).body.quotes[0].checkout.payuHandoff,undefined);
 for(const headersOrigin of [undefined,'https://wrong-staging.digiriseindia.tech'])assert.equal((await get({...cfg,DR_PAYU_TEST_HANDOFF_HEADERS_VERIFIED_ORIGIN:headersOrigin})).body.quotes[0].checkout.payuHandoff,undefined);
 const r=await get(cfg);assert.equal(r.body.quotes[0].checkout.payuHandoff,true);assert.ok(!JSON.stringify(r.body).includes(cfg.DR_PAYU_TEST_HANDOFF_SECRET));
});

test('same unoffered handoff rotation/revocation is CAS protected, expiry safe, and cannot reopen after form issue',async()=>{
 const base=fixture(),a=approval(base),initial=quoteCommand(base,owner,a,NOW),q=quoteCommandResult(initial,owner,a,NOW).quote;
 initial.payuTestEnabled=true;initial.payuTestHandoffEnabled=true;
 const origin='https://isolated-staging.digiriseindia.tech',cfg={...env,DR_OS_V3_PAYU_TEST_ENABLED:'1',DR_OS_V3_PAYU_TEST_HANDOFF_ENABLED:'1',DR_FIREBASE_DATABASE_URL:'https://staging-project-default-rtdb.firebaseio.com',DR_PAYU_TEST_MERCHANT_ID:'123',DR_PAYU_TEST_MERCHANT_KEY:'fixture_key',DR_PAYU_TEST_MERCHANT_SALT:'fixture_salt_only',DR_PAYU_TEST_HANDOFF_SECRET:'fixture_independent_handoff_signing_secret_only',DR_PAYU_TEST_HANDOFF_HEADERS_VERIFIED_ORIGIN:origin,DR_PAYU_TEST_CALLBACK_ORIGIN:origin,DR_PAYU_TEST_APPROVED_ORIGIN:origin};
 let state=structuredClone(initial),clock=NOW,queue=Promise.resolve(),generated=0;
 const store={verify:async t=>t==='ownerJWT'?{...token,auth_time:clock/1000}:t==='staleJWT'?{...token,auth_time:clock/1000-600}:{...token,uid:'P1_UID',role:'partner',auth_time:clock/1000},read:async()=>structuredClone(state),atomic(fn){const p=queue.then(()=>state=fn(state));queue=p.catch(()=>{});return p}};
 const handler=payuTestHandoffHandler({env:{},getStore:async()=>store,now:()=>clock,makeTxn:()=>{generated++;return 'drp_0123456789abcdef0123'}});
 const f=createPortalFetch({'payu-handoff':handler},{enabled:()=>true});
 const post=(body,headers={},settings=cfg)=>f(new Request(origin+'/api/payu-handoff',{method:'POST',body:JSON.stringify(body),headers:{origin,'content-type':'application/json',...headers}}),settings);
 const auth={authorization:'Bearer ownerJWT'},issue={action:'issue',quoteId:q.id,revision:q.revision};
 const recovery=(action,expectedGeneration)=>({action,quoteId:q.id,revision:q.revision,expectedGeneration});
 const grantOf=x=>new URL(x.url).hash.slice(1),getContext=()=>quoteContext(state,owner,lid,clock,{payuPreview:true,payuHandoff:true,payuSelected:true}).quotes[0].checkout;
 assert.equal((await post(issue,auth,{...cfg,DR_PAYU_TEST_HANDOFF_HEADERS_VERIFIED_ORIGIN:undefined})).status,503);
 const first=await (await post(issue,auth)).json(),g1=grantOf(first),txnid=Object.keys(state.payuTestAttempts)[0],frozen=structuredClone(state.payuTestAttempts[txnid].quote);
 assert.equal(getContext().payuHandoffGeneration,1);assert.equal(getContext().canReissueHandoff,true);
 clock=NOW+16*60_000;
 assert.equal((await post({action:'exchange',token:g1})).status,401);
 assert.equal((await post(recovery('reissue',1),{authorization:'Bearer partnerJWT'})).status,403);
 assert.equal((await post(recovery('reissue',1),{authorization:'Bearer staleJWT'})).status,403);
 const rotations=await Promise.all([post(recovery('reissue',1),auth),post(recovery('reissue',1),auth)]);assert.equal(rotations.filter(x=>x.status===201).length,1);assert.equal(rotations.filter(x=>x.status===409).length,1);
 const g2=grantOf(await rotations.find(x=>x.status===201).json());assert.equal(getContext().payuHandoffGeneration,2);assert.equal(generated,1);assert.equal(Object.keys(state.payuTestAttempts).length,1);assert.deepEqual(state.payuTestAttempts[txnid].quote,frozen);
 assert.equal((await post({action:'exchange',token:g1})).status,401);
 const x2=await post({action:'exchange',token:g2}),cookie2={cookie:x2.headers.get('set-cookie').split(';')[0]};assert.equal(x2.status,200);
 // Rotate while a valid, still-unoffered session exists; it is revoked atomically.
 const g3=grantOf(await (await post(recovery('reissue',2),auth)).json());
 assert.equal((await post({action:'prepare'},cookie2)).status,401);
 assert.equal((await post({action:'exchange',token:g2})).status,401);
 assert.equal((await post(recovery('revoke',2),auth)).status,409);
 const revoked=await post(recovery('revoke',3),auth);assert.equal(revoked.status,200);assert.equal((await revoked.json()).status,'sandbox_handoff_revoked');
 assert.equal(getContext().payuHandoffGeneration,4);assert.equal(getContext().canRevokeHandoff,false);
 assert.equal((await post({action:'exchange',token:g3})).status,401);
 const g4=grantOf(await (await post(recovery('reissue',4),auth)).json()),x4=await post({action:'exchange',token:g4}),cookie4={cookie:x4.headers.get('set-cookie').split(';')[0]};
 const beforeRace=structuredClone(state);
 // CAS protects prepare/rotation race; if form offer commits first recovery is forbidden.
 const raced=await Promise.all([post({action:'prepare'},cookie4),post(recovery('reissue',5),auth)]);
 assert.equal(raced.filter(x=>x.status===200||x.status===201).length,1);
 if(raced[0].status===200){assert.equal(raced[1].status,409);assert.equal((await post(recovery('revoke',5),auth)).status,409)}
 else {assert.equal(raced[1].status,201);assert.equal((await post({action:'prepare'},cookie4)).status,401)}
 assert.equal(generated,1);assert.equal(Object.keys(state.payuTestAttempts).length,1);assert.deepEqual(state.payuTestAttempts[txnid].quote,frozen);assert.deepEqual(state.ledgers,initial.ledgers);assert.equal(state.checkoutOrders,undefined);assert.equal(state.paymentEvidence,undefined);
 assert.equal(quoteContext(state,owner,lid,clock,{payuPreview:true,payuHandoff:true}).quotes[0].canRevoke,false);
 assert.throws(()=>reserveCheckout(state,owner,{quoteId:q.id,revision:q.revision},'legacy',clock),e=>e.code==='CHECKOUT_RECONCILIATION_REQUIRED');
 const audit=state.payuTestAttempts[txnid].handoff.recoveryAudit;assert.ok(audit.length>=4);assert.ok(audit.every(x=>!Object.hasOwn(x,'token')));assert.ok(!JSON.stringify(state).includes(g1));
 // Any malformed offer marker is ambiguous, independently forbidding recovery and prepare.
 state=structuredClone(beforeRace);state.payuTestAttempts[txnid].handoff.formMarker=null;
 assert.equal((await post(recovery('reissue',5),auth)).status,409);assert.equal((await post({action:'prepare'},cookie4)).status,409);
 // Expired quote cannot be reissued even though no form was offered.
 state=structuredClone(beforeRace);clock=NOW+25*3600000;assert.equal((await post(recovery('reissue',5),auth)).status,409);assert.equal((await post(recovery('revoke',5),auth)).status,200);
 // Bounded immutable recovery history: refuse additional rotations instead of deleting audit.
 state=structuredClone(beforeRace);clock=NOW;for(let generation=5;generation<=7;generation++)assert.equal((await post(recovery('reissue',generation),auth)).status,201);
 assert.equal(getContext().canReissueHandoff,false);assert.equal(getContext().canRevokeHandoff,true);assert.equal((await post(recovery('reissue',8),auth)).status,409);assert.equal((await post(recovery('revoke',8),auth)).status,200);
 assert.equal(state.payuTestAttempts[txnid].handoff.recoveryAudit.length,8);assert.equal((await post(recovery('reissue',9),auth)).status,409);assert.equal(state.payuTestAttempts[txnid].handoff.recoveryAudit.length,8);
});
