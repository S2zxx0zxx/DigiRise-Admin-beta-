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
  const r=await get(cfg,host);assert.equal(r.code,200);assert.notEqual(r.body.quotes[0].checkout.payuPreview,true);
 }
 const r=await get(settings,'isolated-staging.digiriseindia.tech');assert.deepEqual(r.body.quotes[0].checkout,{status:'not_started',canCreate:false,canRecover:false,payuPreview:true});assert.ok(!JSON.stringify(r.body).includes(settings.DR_PAYU_TEST_MERCHANT_SALT));assert.equal((await get(settings,'isolated-staging.digiriseindia.tech','partnerJWT')).code,403);
 for(const [attemptStatus,expected] of [['form_reserved','payu_test_review_required'],['noncapture_review_required','payu_test_noncapture_review_required'],['captured_review_required','payu_test_captured_review_required']]){
  s.payuTestAttempts={drp_fixture:{quote:s.checkoutQuotes[q.id],status:attemptStatus}};const result=await get(settings,'isolated-staging.digiriseindia.tech');assert.deepEqual(result.body.quotes[0].checkout,{status:expected,canCreate:false,canRecover:false});assert.equal(result.body.quotes[0].canRevoke,false);
 }
});
