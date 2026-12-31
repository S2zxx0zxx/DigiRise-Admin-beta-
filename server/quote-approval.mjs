import {recoverableHandoffGeneration} from './payu-test-checkout.mjs';
// An owner-reviewed, staging-only quote producer. No payment/provider calls.
import {FinanceError} from './finance.mjs';
import {requireFounder,checkoutAttempt} from './checkout-intent.mjs';
import {catalogView,priceSelection,CATALOG_VERSION,CATALOG_SHA,CATALOG_SOURCE} from './catalog/approved-catalog.mjs';
import {commercialDigest,scopeVersionFor,termsVersionFor,validCommercialSnapshot} from './quote-commercial.mjs';
const fail=(status,code)=>{throw new FinanceError(status,code)};
const own=(o,k)=>o&&Object.hasOwn(o,k)?o[k]:undefined;
const validId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&!['__proto__','constructor','prototype'].includes(x);
const id=x=>validId(x)?x:fail(400,'INVALID_ID');
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const num=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max?x:fail(400,'INVALID_NUMBER');
const text=(x,min,max,allowLines=false)=>{
 if(typeof x!=='string'||x.length>max||(allowLines?/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\p{Cf}]/u.test(x):/[\p{Cc}\p{Cf}]/u.test(x)))fail(400,'INVALID_REVIEW_TEXT');
 const value=x.trim().normalize('NFC');if(value.length<min||value.length>max)fail(400,'INVALID_REVIEW_TEXT');return value;
};
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)?x:fail(400,'INVALID_DIGEST');
const leadId=x=>typeof x==='string'&&uuid.test(x)?x:fail(400,'INVALID_LEAD');
const size=s=>{if(Buffer.byteLength(JSON.stringify(s))>2_000_000)fail(503,'WORKSPACE_CAPACITY_REACHED')};
export function quoteReady(state){
 if(!state||state.schemaVersion!==1||state.enabled!==true||state.migrationAccepted!==true||state.business?.enabled!==true||state.quoteApprovalEnabled!==true)fail(503,'QUOTE_APPROVAL_NOT_READY');
 size(state);
}
const previewKeys=['action','leadId','catalogVersion','catalogSha256','selection','taxPaise','externalCostsExcluded'];
const approveKeys=[...previewKeys,'operationId','expectedSelectionDigest','expectedTotalPaise','expectedLeadVersion','expectedAssignmentVersion','expectedQuoteRevision','scopeText','termsText','contractVersion','acceptanceReference','taxTreatmentReference','expiryHours','milestoneLabels','attribution','commissionPolicyId','approvalConfirmed','customerAcceptanceConfirmed','taxTreatmentConfirmed'];
export function parseQuoteCommand(input){
 if(!input||!['preview','approve','revoke'].includes(input.action))fail(400,'INVALID_QUOTE_COMMAND');
 if(input.action==='revoke'){
  if(!exact(input,['action','operationId','quoteId','revision','reason','cancellationConfirmed'])||input.cancellationConfirmed!==true)fail(400,'INVALID_QUOTE_COMMAND');
  return {action:'revoke',operationId:id(input.operationId),quoteId:id(input.quoteId),revision:num(input.revision,1,999999),reason:text(input.reason,2,240),cancellationConfirmed:true};
 }
 if(!exact(input,input.action==='approve'?approveKeys:previewKeys)||input.externalCostsExcluded!==true)fail(400,'INVALID_QUOTE_COMMAND');
 const priced=priceSelection(input.selection,input.catalogVersion,input.catalogSha256);
 const taxPaise=num(input.taxPaise,0,Number.MAX_SAFE_INTEGER);
 if(!Number.isSafeInteger(priced.baseAmountPaise+taxPaise))fail(400,'INVALID_TOTAL');
 const c={action:input.action,leadId:leadId(input.leadId),catalogVersion:CATALOG_VERSION,catalogSha256:CATALOG_SHA,selection:priced.selection,taxPaise,externalCostsExcluded:true};
 if(input.action==='preview')return c;
 if(input.approvalConfirmed!==true||input.customerAcceptanceConfirmed!==true||input.taxTreatmentConfirmed!==true||!['partner','none'].includes(input.attribution)||!Array.isArray(input.milestoneLabels)||input.milestoneLabels.length<1||input.milestoneLabels.length>30)fail(400,'REVIEW_CONFIRMATION_REQUIRED');
 const milestoneLabels=input.milestoneLabels.map(x=>text(x,1,120));
 if(new Set(milestoneLabels).size!==milestoneLabels.length)fail(400,'DUPLICATE_MILESTONE');
 return {...c,operationId:id(input.operationId),expectedSelectionDigest:digest(input.expectedSelectionDigest),expectedTotalPaise:num(input.expectedTotalPaise,100,Number.MAX_SAFE_INTEGER),
  expectedLeadVersion:num(input.expectedLeadVersion,1,999999),expectedAssignmentVersion:num(input.expectedAssignmentVersion,0,999999),expectedQuoteRevision:num(input.expectedQuoteRevision,0,999999),
  scopeText:text(input.scopeText,10,3000,true),termsText:text(input.termsText,10,3000,true),contractVersion:id(input.contractVersion),acceptanceReference:id(input.acceptanceReference),taxTreatmentReference:id(input.taxTreatmentReference),expiryHours:num(input.expiryHours,1,168),
  milestoneLabels,attribution:input.attribution,commissionPolicyId:input.commissionPolicyId===null?null:id(input.commissionPolicyId),approvalConfirmed:true,customerAcceptanceConfirmed:true,taxTreatmentConfirmed:true};
}
function leadFor(state,lid){
 const d=own(state.business?.deals,'gateway_'+leadId(lid)),canonical=d?.canonicalLead;
 if(!canonical||canonical.id!==lid||canonical.reference!=='DR-'+lid||!uuid.test(canonical.contactId||'')||!Number.isSafeInteger(canonical.version)||canonical.version<1||
  !Number.isSafeInteger(d.assignmentVersion)||d.assignmentVersion<0||typeof canonical.kind!=='string')fail(409,'CANONICAL_LEAD_REQUIRED');
 return d;
}
const eligibleLead=d=>['new','qualified'].includes(d.canonicalLead.status)&&!['partner','feedback'].includes(d.canonicalLead.kind);
function quotesFor(state,ref){
 const all=Object.values(state.checkoutQuotes||{}).filter(q=>q.leadReference===ref);
 if(all.some(q=>!validId(q.id)||!Number.isSafeInteger(q.revision)||q.revision<1)||new Set(all.map(q=>q.revision)).size!==all.length)fail(409,'QUOTE_HISTORY_CONFLICT');
 return all.sort((a,b)=>b.revision-a.revision);
}
function financiallyLocked(state,ref){
 return Object.values(state.checkoutAttempts||{}).some(a=>a.quote?.leadReference===ref)||Object.values(state.payuTestAttempts||{}).some(a=>a.quote?.leadReference===ref)||Object.values(state.checkoutOrders||{}).some(o=>o.leadReference===ref);
}
function policyValid(state,p,d,actor,selectionDigest,now,expiresAt=now){
 return p&&validId(p.id)&&p.status==='approved'&&p.partnerId===d.partnerId&&p.leadReference===d.canonicalLead.reference&&p.catalogVersion===CATALOG_VERSION&&p.catalogSha256===CATALOG_SHA&&
  p.selectionDigest===selectionDigest&&validId(p.contractVersion)&&validId(p.approvalReference)&&p.approvedBy===actor.uid&&Number.isSafeInteger(p.approvedAt)&&p.approvedAt>0&&p.approvedAt<=now&&Number.isSafeInteger(p.expiresAt)&&p.expiresAt>expiresAt&&
  p.commissionBase==='captured_total'&&Number.isInteger(p.commissionBps)&&p.commissionBps>0&&p.commissionBps<=10000&&['manual_review_v1','proportional_net_v1'].includes(p.commissionRefundPolicy)&&
  d.assignmentAuthorized===true&&Object.values(state.members||{}).filter(m=>m.active===true&&m.partnerId===d.partnerId).length===1;
}
const quoteSummary=(q,now)=>({id:q.id,revision:q.revision,status:q.status==='approved'&&q.expiresAt<=now?'expired':q.status,amountPaise:q.amountPaise,currency:q.currency,attribution:q.attribution,...(q.partnerId?{partnerId:q.partnerId}:{}),approvedAt:q.approvedAt,expiresAt:q.expiresAt,...(q.commercialSnapshot?{commercialSnapshot:q.commercialSnapshot,commercialSnapshotDigest:q.commercialSnapshotDigest}:{})});
function checkoutSummary(state,q,actor,now,payuPreview=false,payuHandoff=false,payuSelected=false){
 const attempt=checkoutAttempt(state,q.id),order=attempt?.orderId?own(state.checkoutOrders,attempt.orderId):null;
 const eligible=q.status==='approved'&&q.approvalSource==='founder_catalog_v1'&&q.approvedBy===actor.uid&&q.expiresAt>now&&validCommercialSnapshot(q);
 const payu=Object.values(state.payuTestAttempts||{}).filter(a=>a.quote?.leadReference===q.leadReference);
 if(payu.length===1&&!attempt&&payuHandoff&&state.payuTestHandoffEnabled===true){
  const a=payu[0],generation=recoverableHandoffGeneration(a);
  if(generation!==null&&a.quote?.id===q.id&&a.quote.revision===q.revision&&q.status==='approved'&&q.approvalSource==='founder_catalog_v1'&&q.approvedBy===actor.uid&&validCommercialSnapshot(q))return {status:'payu_test_handoff_unoffered',canCreate:false,canRecover:false,payuHandoffGeneration:generation,canReissueHandoff:eligible&&generation<8,canRevokeHandoff:a.handoff.revoked!==true};
 }
 if(payu.length)return {status:payu.length===1&&!attempt?(payu[0].status==='captured_review_required'?'payu_test_captured_review_required':payu[0].status==='noncapture_review_required'?'payu_test_noncapture_review_required':'payu_test_review_required'):'payu_test_conflict_review_required',canCreate:false,canRecover:false};
 if(payuPreview&&state.payuTestEnabled===true&&!attempt&&!order&&!Object.values(state.checkoutOrders||{}).some(o=>o.leadReference===q.leadReference)&&!Object.values(state.checkoutAttempts||{}).some(a=>a.quote?.leadReference===q.leadReference))return {status:'not_started',canCreate:false,canRecover:false,...(eligible?{payuPreview:true,...(payuHandoff&&state.payuTestHandoffEnabled===true?{payuHandoff:true}:{})}:{})};
 if(payuSelected&&!attempt&&!order)return {status:'payu_test_not_enabled',canCreate:false,canRecover:false};
 const claim=order?own(state.checkoutOrderClaims,attempt.orderId):null;
 const evidence=claim?own(state.paymentEvidence,claim):null;
 const paymentRecorded=!!claim||!!order&&Object.values(state.paymentEvidence||{}).some(p=>p?.orderId===attempt.orderId);
 return {status:attempt?.status??'not_started',canCreate:!payuSelected&&eligible&&!attempt,canRecover:!payuSelected&&eligible&&['creating','reconciliation_required'].includes(attempt?.status),
 ...(order&&attempt.status==='created'&&order.quoteId===q.id&&order.quoteRevision===q.revision?{orderId:attempt.orderId,canIssueLink:!payuSelected&&eligible&&!paymentRecorded,canRevokeLink:!payuSelected&&!!own(state.guestPayment?.orders,attempt.orderId)&&own(state.guestPayment.orders,attempt.orderId).revoked!==true,paymentStatus:evidence?.status??(paymentRecorded?'review_required':'not_recorded')}: {})};
}
export function quoteContext(state,actor,lid,now,{payuPreview=false,payuHandoff=false,payuSelected=false}={}){
 quoteReady(state);requireFounder(actor);const d=leadFor(state,lid),quotes=quotesFor(state,d.canonicalLead.reference);
 return {catalog:catalogView(),leadId:lid,leadReference:d.canonicalLead.reference,leadStatus:d.canonicalLead.status,leadVersion:d.canonicalLead.version,assignmentVersion:d.assignmentVersion,partnerId:d.partnerId??null,
  quoteRevision:quotes[0]?.revision??0,quotes:quotes.slice(0,30).map(q=>({...quoteSummary(q,now),checkout:checkoutSummary(state,q,actor,now,payuPreview,payuHandoff,payuSelected),canRevoke:q.status==='approved'&&q.approvalSource==='founder_catalog_v1'&&q.approvedBy===actor.uid&&!checkoutAttempt(state,q.id)&&!financiallyLocked(state,q.leadReference)})),canApprove:eligibleLead(d)&&!financiallyLocked(state,d.canonicalLead.reference)&&!quotes.some(q=>q.status==='approved'&&q.expiresAt>now)};
}
export function quotePreview(state,actor,input,now){
 quoteReady(state);requireFounder(actor);
 const c=parseQuoteCommand(input);if(!['preview','approve'].includes(c.action))fail(400,'INVALID_QUOTE_COMMAND');
 const d=leadFor(state,c.leadId);if(!eligibleLead(d))fail(409,'LEAD_NOT_QUOTABLE');
 const priced=priceSelection(c.selection,c.catalogVersion,c.catalogSha256),selectionDigest=commercialDigest(priced.selection),totalAmountPaise=priced.baseAmountPaise+c.taxPaise;
 if(!Number.isSafeInteger(totalAmountPaise)||totalAmountPaise<100)fail(409,'INVALID_TOTAL');
 const quotes=quotesFor(state,d.canonicalLead.reference);
 if(financiallyLocked(state,d.canonicalLead.reference))fail(409,'CHECKOUT_RECONCILIATION_REQUIRED');
 if(quotes.some(q=>q.status==='approved'&&q.expiresAt>now))fail(409,'ACTIVE_QUOTE_EXISTS');
 const compatibleCommissionPolicies=Object.entries(state.checkoutCommissionPolicies||{}).filter(([key,p])=>key===p?.id&&policyValid(state,p,d,actor,selectionDigest,now)).slice(0,30).map(([,p])=>({id:p.id,contractVersion:p.contractVersion,commissionBps:p.commissionBps,commissionBase:p.commissionBase,commissionRefundPolicy:p.commissionRefundPolicy,expiresAt:p.expiresAt}));
 return {...priced,currency:'INR',catalogVersion:CATALOG_VERSION,catalogSha256:CATALOG_SHA,selectionDigest,taxPaise:c.taxPaise,totalAmountPaise,externalCostsExcluded:true,billingSchedule:'full_upfront',
  leadReference:d.canonicalLead.reference,leadVersion:d.canonicalLead.version,assignmentVersion:d.assignmentVersion,quoteRevision:quotes[0]?.revision??0,partnerId:d.partnerId??null,compatibleCommissionPolicies};
}
const quoteIdFor=(ref,revision)=>'quote_'+commercialDigest([ref,revision]).slice(0,48);
export function quoteCommand(state,actor,input,now){
 quoteReady(state);requireFounder(actor);if(!Number.isSafeInteger(now)||now<=0)fail(500,'INVALID_TIME');
 const c=parseQuoteCommand(input);if(c.action==='preview')fail(400,'INVALID_QUOTE_COMMAND');
 const fp=commercialDigest(c),prior=own(state.quoteApprovalOps,c.operationId);
 if(prior){
  if(prior.actorUid!==actor.uid||prior.fingerprint!==fp)fail(409,'QUOTE_IDEMPOTENCY_CONFLICT');
  return state;
 }
 const next=structuredClone(state);next.quoteApprovalOps??={};next.checkoutQuotes??={};next.business.audit??={};
 let q;
 if(c.action==='revoke'){
  q=own(next.checkoutQuotes,c.quoteId);
  if(!q||q.revision!==c.revision||q.status!=='approved'||q.approvalSource!=='founder_catalog_v1'||q.approvedBy!==actor.uid||!validCommercialSnapshot(q))fail(409,'QUOTE_REVIEW_REQUIRED');
  if(checkoutAttempt(state,q.id)||financiallyLocked(state,q.leadReference))fail(409,'CHECKOUT_RECONCILIATION_REQUIRED');
  q.status='revoked';q.revokedAt=now;q.revokedBy=actor.uid;q.revocationReason=c.reason;
 }else{
  const d=leadFor(state,c.leadId),p=quotePreview(state,actor,c,now);
  if(p.selectionDigest!==c.expectedSelectionDigest||p.totalAmountPaise!==c.expectedTotalPaise||p.leadVersion!==c.expectedLeadVersion||p.assignmentVersion!==c.expectedAssignmentVersion||p.quoteRevision!==c.expectedQuoteRevision)fail(409,'QUOTE_REVIEW_CHANGED');
  if(p.quoteRevision>=999999)fail(503,'WORKSPACE_CAPACITY_REACHED');
  const revision=p.quoteRevision+1,qid=quoteIdFor(p.leadReference,revision),expiresAt=now+c.expiryHours*3_600_000;
  if(own(next.checkoutQuotes,qid)||!Number.isSafeInteger(expiresAt))fail(409,'QUOTE_HISTORY_CONFLICT');
  let attribution={attribution:c.attribution,commissionBps:0,commissionRefundPolicy:'manual_review_v1'},policy;
  if(c.attribution==='partner'){
   if(c.commissionPolicyId===null)fail(409,'COMMISSION_POLICY_NOT_VERIFIED');
   policy=own(state.checkoutCommissionPolicies,id(c.commissionPolicyId));
   if(policy?.id!==c.commissionPolicyId||policy?.contractVersion!==c.contractVersion||!policyValid(state,policy,d,actor,p.selectionDigest,now,expiresAt))fail(409,'COMMISSION_POLICY_NOT_VERIFIED');
   attribution={attribution:'partner',partnerId:d.partnerId,dealId:d.id,commissionBps:policy.commissionBps,commissionRefundPolicy:policy.commissionRefundPolicy};
  }else if(c.commissionPolicyId!==null||d.partnerId)fail(409,'ATTRIBUTION_REVIEW_REQUIRED');
  const milestones=c.milestoneLabels.map((label,i)=>({id:'milestone_'+(i+1),label}));
  const scopeVersion=scopeVersionFor({scope:c.scopeText,milestones}),termsVersion=termsVersionFor({terms:c.termsText,taxTreatmentReference:c.taxTreatmentReference,billingSchedule:'full_upfront',externalCostsExcluded:true});
  const snapshot={catalogVersion:CATALOG_VERSION,catalogSha256:CATALOG_SHA,catalogSourceCommit:CATALOG_SOURCE,selection:p.selection,selectionDigest:p.selectionDigest,lines:p.lines,discountPaise:p.discountPaise,baseAmountPaise:p.baseAmountPaise,taxPaise:p.taxPaise,totalAmountPaise:p.totalAmountPaise,
   currency:'INR',scopeText:c.scopeText,termsText:c.termsText,scopeVersion,termsVersion,contractVersion:c.contractVersion,acceptanceReference:c.acceptanceReference,taxTreatmentReference:c.taxTreatmentReference,externalCostsExcluded:true,billingSchedule:'full_upfront',customerAcceptanceConfirmed:true,taxTreatmentConfirmed:true,
   leadReference:d.canonicalLead.reference,customerId:d.canonicalLead.contactId,leadVersion:d.canonicalLead.version,assignmentVersion:d.assignmentVersion,
   ...attribution,...(policy?{commissionPolicyId:policy.id,commissionBase:policy.commissionBase,commissionApprovalReference:policy.approvalReference}:{}),
   approvedBy:actor.uid,approvedAt:now,expiresAt};
  q={id:qid,revision,status:'approved',customerId:d.canonicalLead.contactId,leadReference:d.canonicalLead.reference,catalogVersion:CATALOG_VERSION,contractVersion:c.contractVersion,scopeVersion,termsVersion,...attribution,currency:'INR',amountPaise:p.totalAmountPaise,approvedBy:actor.uid,approvedAt:now,expiresAt,milestones,approvalSource:'founder_catalog_v1',commercialSnapshot:snapshot,commercialSnapshotDigest:commercialDigest(snapshot)};
  if(!validCommercialSnapshot(q))fail(409,'QUOTE_REVIEW_REQUIRED');
  next.checkoutQuotes[qid]=q;
 }
 const auditId='quote_review_'+commercialDigest(c.operationId).slice(0,48);
 if(own(next.business.audit,auditId))fail(409,'QUOTE_IDEMPOTENCY_CONFLICT');
 next.quoteApprovalOps[c.operationId]={actorUid:actor.uid,fingerprint:fp,quoteId:q.id,action:c.action};
 next.business.audit[auditId]={id:auditId,actorUid:actor.uid,role:'founder',action:c.action==='approve'?'quote_approved':'quote_revoked',target:q.id,createdAt:now,revision:q.revision};
 size(next);return next;
}
export function quoteCommandResult(state,actor,input,now){
 requireFounder(actor);
 const c=parseQuoteCommand(input),op=own(state.quoteApprovalOps,c.operationId),q=own(state.checkoutQuotes,op?.quoteId);
 if(!op||!q||op.actorUid!==actor.uid||op.fingerprint!==commercialDigest(c))fail(409,'QUOTE_REVIEW_REQUIRED');
 return {quote:quoteSummary(q,now)};
}
