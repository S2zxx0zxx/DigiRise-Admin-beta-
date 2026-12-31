// Private pilot business engine. Membership is checked in the same transaction as writes.
import {createHash} from 'node:crypto';
import {FinanceError,financeTotals,reviewRequired,payoutReview} from './finance.mjs';
const fail=(status,code)=>{throw new FinanceError(status,code)};
const own=(o,k)=>o&&Object.hasOwn(o,k)?o[k]:undefined;
function id(x){if(typeof x!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(x)||['__proto__','constructor','prototype'].includes(x))fail(400,'INVALID_ID');return x}
function text(x,min,max){if(typeof x!=='string')fail(400,'INVALID_TEXT');const s=x.trim().replace(/\s+/g,' ');if(s.length<min||s.length>max||/[\p{Cc}\p{Cf}]/u.test(s))fail(400,'INVALID_TEXT');return s}
const stages=['new','contacted','qualified','proposal','won','lost','archived'];
const transitions={new:['contacted','lost'],contacted:['qualified','lost'],qualified:['proposal','lost'],proposal:['won','lost'],won:['archived'],lost:['archived'],archived:[]};
const schema={
 submitDeal:['id','type','name','contact','serviceId','consent'],
 stageDeal:['id','type','dealId','stage'],
 assignCanonicalLead:['id','type','dealId','partnerId','expectedAssignmentVersion','authorizationConfirmed','reason'],
 upsertService:['id','type','serviceId','name','pricePaise','commissionBps','active'],
 announce:['id','type','title','message'],
 readNotification:['id','type','notificationId'],
 publishResource:['id','type','resourceId','category','title','content','active'],
 attributeReferral:['id','type','referrerId','inviteeId','evidenceId']
};
export function parseBusinessCommand(input){
 if(!input||typeof input!=='object'||!Object.hasOwn(schema,input.type)||Object.keys(input).length!==schema[input.type].length||schema[input.type].some(k=>!Object.hasOwn(input,k)))fail(400,'INVALID_COMMAND');
 const c={type:input.type,id:id(input.id)};
 if(/^(gateway_|projection_)/.test(c.id))fail(400,'INVALID_OPERATION_ID');
 switch(c.type){
  case 'submitDeal':{
   const contact=text(input.contact,3,254);
   if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(contact)&&!/^\+?[0-9 ()-]{7,22}$/.test(contact))fail(400,'INVALID_CONTACT');
   if(input.consent!==true)fail(400,'CONTACT_CONSENT_REQUIRED');
   return {...c,name:text(input.name,2,100),contact,serviceId:id(input.serviceId),consent:true};
  }
  case 'stageDeal':if(!stages.includes(input.stage))fail(400,'INVALID_STAGE');return {...c,dealId:id(input.dealId),stage:input.stage};
  case 'assignCanonicalLead': {
   if(input.authorizationConfirmed!==true||!Number.isSafeInteger(input.expectedAssignmentVersion)||input.expectedAssignmentVersion<0)fail(400,'ASSIGNMENT_AUTHORIZATION_REQUIRED');
   return {...c,dealId:id(input.dealId),partnerId:input.partnerId===null?null:id(input.partnerId),expectedAssignmentVersion:input.expectedAssignmentVersion,authorizationConfirmed:true,reason:text(input.reason,2,240)};
  }
  case 'upsertService':
   if(!Number.isSafeInteger(input.pricePaise)||input.pricePaise<=0||!Number.isInteger(input.commissionBps)||input.commissionBps<0||input.commissionBps>10000||typeof input.active!=='boolean')fail(400,'INVALID_SERVICE');
   return {...c,serviceId:id(input.serviceId),name:text(input.name,2,100),pricePaise:input.pricePaise,commissionBps:input.commissionBps,active:input.active};
  case 'announce':return {...c,title:text(input.title,2,120),message:text(input.message,2,1200)};
  case 'readNotification':return {...c,notificationId:id(input.notificationId)};
  case 'publishResource':
   if(!['sales','service','guidelines','onboarding'].includes(input.category)||typeof input.active!=='boolean')fail(400,'INVALID_RESOURCE');
   return {...c,resourceId:id(input.resourceId),category:input.category,title:text(input.title,2,120),content:text(input.content,2,2500),active:input.active};
  case 'attributeReferral':return {...c,referrerId:id(input.referrerId),inviteeId:id(input.inviteeId),evidenceId:id(input.evidenceId)};
 }
}
function access(state,actor,write=false){
 if(!state||state.schemaVersion!==1||state.enabled!==true||state.business?.enabled!==true)fail(503,'BUSINESS_NOT_READY');
 if(actor.role==='founder'){if(write&&actor.recent!==true)fail(403,'RECENT_AUTH_REQUIRED');return {founder:true}}
 if(actor.role!=='partner')fail(403,'ROLE_FORBIDDEN');
 const member=own(state.members,actor.uid);
 if(member?.active!==true||Object.values(state.members||{}).filter(m=>m.active===true&&m.partnerId===member.partnerId).length!==1)fail(403,'PARTNER_FORBIDDEN');
 return {founder:false,partnerId:id(member.partnerId)};
}
const ordered=(entries)=>entries.sort((a,b)=>b.createdAt-a.createdAt||(a.id<b.id?-1:a.id>b.id?1:0));
function paginate(entries,cursor){
 const sorted=ordered(entries);
 const index=cursor?sorted.findIndex(e=>e.id===cursor):-1;
 if(cursor&&index<0)fail(400,'INVALID_CURSOR');
 const page=sorted.slice(index+1,index+51);
 return {items:page,nextCursor:index+51<sorted.length?page.at(-1).id:null};
}
const explicitlyAssigned=(d,pid)=>d.partnerId===pid&&d.assignmentAuthorized===true&&typeof d.assignmentApprovedBy==='string'&&Number.isSafeInteger(d.assignmentVersion)&&d.assignmentVersion>0;
const canonicalOpen=d=>['new','qualified'].includes(d.canonicalLead?.status);
const assignable=d=>!!d.canonicalLead&&!['partner','feedback'].includes(d.canonicalLead.kind)&&canonicalOpen(d);
// Preserve actual legacy rows; strip internal receipts/digests and unnecessary
// intake fields from every canonical projection returned to a partner.
function dealView(d,scope,state){
 if(!d.canonicalLead)return d;
 const lead=d.canonicalLead,common={id:d.id,serviceName:d.serviceName,canonicalLead:{reference:lead.reference,status:lead.status,kind:lead.kind},createdAt:d.createdAt,updatedAt:d.updatedAt};
 if(scope.founder){const locked=assignmentFinanciallyLocked(state,d);return {...common,name:d.name,contact:d.contact,partnerId:d.partnerId??null,
  canonicalLead:{...common.canonicalLead,id:lead.id,contactId:lead.contactId,version:lead.version},
  intakeDetails:d.intakeDetails,intakeEstimate:d.intakeEstimate??null,assignmentVersion:d.assignmentVersion,
  assignmentAllowed:assignable(d)&&!locked,assignmentRemovalAllowed:!!d.partnerId&&!locked,assignmentLocked:locked};}
 // Closed/cancelled intake remains visible as assigned history. Contact fields
 // are no longer required to work an inactive request and are not returned.
 return {...common,...(canonicalOpen(d)?{name:d.name,contact:d.contact}:{name:'Inactive intake'}),partnerId:d.partnerId};
}
function assignmentFinanciallyLocked(state,d){
 const linked=x=>x?.dealId===d.id||x?.leadReference===d.canonicalLead.reference;
 return Object.values(state.checkoutQuotes||{}).some(linked)||Object.values(state.checkoutOrders||{}).some(linked)||
  Object.values(state.checkoutAttempts||{}).some(x=>linked(x.quote))||Object.values(state.paymentEvidence||{}).some(linked);
}
export function businessView(state,actor,view,cursor){
 const scope=access(state,actor),b=state.business;
 if(cursor)id(cursor);
 const deals=Object.values(b.deals||{}).filter(d=>scope.founder||(d.canonicalLead?explicitlyAssigned(d,scope.partnerId):d.partnerId===scope.partnerId));
 if(view==='catalog')return paginate(Object.values(b.services||{}).filter(s=>scope.founder||s.active),cursor);
 if(view==='deals'){const page=paginate(deals,cursor);return {...page,items:page.items.map(d=>dealView(d,scope,state))}}
 if(view==='clients'){
  const grouped=new Map();
  for(const d of ordered(deals)){
   if(d.canonicalLead&&!scope.founder&&!canonicalOpen(d))continue;
   const key=d.canonicalLead?'canonical:'+d.canonicalLead.contactId:d.partnerId+':'+d.contact.toLowerCase();
   if(!grouped.has(key))grouped.set(key,{id:d.id,name:d.name,contact:d.contact,partnerId:d.partnerId,createdAt:d.createdAt,dealCount:0});
   grouped.get(key).dealCount++;
  }
  return paginate([...grouped.values()],cursor);
 }
 if(view==='announcements')return paginate(Object.values(b.announcements||{}),cursor);
 if(view==='inbox'){if(scope.founder)fail(403,'ROLE_FORBIDDEN');return paginate(Object.values(b.notifications||{}).filter(n=>n.partnerId===scope.partnerId&&(!n.canonicalLeadAssignment||explicitlyAssigned(own(b.deals,n.dealId)||{},scope.partnerId))),cursor)}
 if(view==='partners'){
  if(!scope.founder)fail(403,'ROLE_FORBIDDEN');
  return paginate(Object.values(state.members||{}).map(m=>({id:m.partnerId,active:m.active===true,createdAt:0})),cursor);
 }
 if(view==='payments'){
  if(!scope.founder)fail(403,'ROLE_FORBIDDEN');
  return paginate(Object.entries(state.paymentEvidence||{}).map(([evidenceId,e])=>({id:evidenceId,partnerId:e.partnerId,attribution:e.attribution??null,paymentId:e.paymentId,status:e.status,amountPaise:e.amountPaise,commissionBps:e.commissionBps,refundReportedPaise:e.refundReportedPaise??0,refundReconciledPaise:e.refundReconciledPaise??0,refundPolicyConfigured:e.commissionRefundPolicy==='proportional_net_v1',chargebackReviewRequired:e.chargebackReviewRequired===true,createdAt:e.createdAt||0})),cursor);
 }
 if(view==='destination'){
  if(scope.founder)fail(403,'ROLE_FORBIDDEN');
  const d=own(state.payoutDestinations,scope.partnerId);
  return {verified:d?.status==='verified'&&d.partnerId===scope.partnerId,maskedLabel:d?.status==='verified'&&typeof d.maskedLabel==='string'&&/^[A-Za-z0-9* •-]{1,40}$/.test(d.maskedLabel)&&/[*•]/.test(d.maskedLabel)?d.maskedLabel:null};
 }
 if(view==='payouts'){
  const ledgers=Object.values(state.ledgers||{}).filter(l=>scope.founder||l.partnerId===scope.partnerId);
  return paginate(ledgers.flatMap(l=>Object.entries(l.payouts||{}).map(([payoutId,p])=>({id:createHash('sha256').update(JSON.stringify([l.partnerId,payoutId])).digest('hex'),payoutId,partnerId:l.partnerId,amountPaise:p.amount,status:p.status,createdAt:p.createdAt||0,...(scope.founder?{review:payoutReview(state,l.partnerId,payoutId,p)}:{})}))),cursor);
 }
 if(view==='resources')return paginate(Object.values(b.resources||{}).filter(r=>scope.founder||r.active),cursor);
 if(view==='rewards'){
  const activePartners=scope.founder?Object.values(state.members||{}).filter(m=>m.active).map(m=>m.partnerId):[scope.partnerId];
  const tiers=Array.isArray(b.rewardPolicy?.tiers)?b.rewardPolicy.tiers.filter(t=>typeof t.name==='string'&&Number.isSafeInteger(t.minDeals)&&t.minDeals>=0&&Number.isSafeInteger(t.bonusPaise)&&t.bonusPaise>=0).sort((a,b)=>a.minDeals-b.minDeals):[];
  return {policyConfigured:tiers.length>0,tiers,partners:activePartners.map(partnerId=>{
   const verified=new Set();
   for(const e of Object.values(state.paymentEvidence||{})){
    const d=own(b.deals,e.dealId),claim=own(state.paymentClaims,e.paymentId);
    if(e.status==='verified'&&(e.refundReconciledPaise??0)===0&&e.partnerId===partnerId&&d?.partnerId===partnerId&&claim?.partnerId===partnerId)verified.add(e.dealId);
   }
   return {partnerId,verifiedDeals:verified.size,tier:tiers.filter(t=>t.minDeals<=verified.size).at(-1)?.name??null,
    referrals:Object.values(b.referrals||{}).filter(r=>r.referrerId===partnerId).length,
    approvedBonusPaise:Object.values(own(state.ledgers,partnerId)?.entries||{}).filter(e=>e.reward===true).reduce((sum,e)=>sum+e.amount,0)};
  })};
 }
 if(view==='audit'){if(!scope.founder)fail(403,'ROLE_FORBIDDEN');return paginate(Object.values(b.audit||{}),cursor)}
 if(view==='overview'){
  const legacyDeals=deals.filter(d=>!d.canonicalLead),canonical=deals.filter(d=>d.canonicalLead);
  const counts=Object.fromEntries(stages.map(s=>[s,legacyDeals.filter(d=>d.stage===s).length]));
  const intakeCounts=Object.fromEntries(['new','qualified','closed','cancelled'].map(s=>[s,canonical.filter(d=>d.canonicalLead.status===s).length]));
  const ledger=scope.founder?null:own(state.ledgers,scope.partnerId);
  return {role:actor.role,partnerId:scope.partnerId??null,dealCounts:counts,dealCount:legacyDeals.length,intakeCounts,intakeCount:canonical.length,finance:ledger?{...financeTotals(ledger),...(reviewRequired(state,scope.partnerId)?{reviewRequired:true}:{})}:null};
 }
 fail(400,'INVALID_VIEW');
}
export function businessCommand(state,actor,input,now){
 const scope=access(state,actor,true),c=parseBusinessCommand(input);
 if(!Number.isSafeInteger(now)||now<0)fail(500,'INVALID_TIME');
 const roleAllowed=scope.founder?['stageDeal','assignCanonicalLead','upsertService','announce','publishResource','attributeReferral']:['submitDeal','readNotification'];
 if(!roleAllowed.includes(c.type))fail(403,'OPERATION_FORBIDDEN');
 const fingerprint=createHash('sha256').update(JSON.stringify(c)).digest('hex'),old=own(state.business.operations,c.id);
 if(old){if(old.actorUid!==actor.uid||old.fingerprint!==fingerprint)fail(409,'IDEMPOTENCY_CONFLICT');return state}
 if(own(state.business.audit,c.id))fail(409,'IDEMPOTENCY_CONFLICT');
 if(Buffer.byteLength(JSON.stringify(state))>2_000_000)fail(503,'WORKSPACE_CAPACITY_REACHED');
 const next=structuredClone(state),b=next.business;
 for(const key of ['deals','services','announcements','notifications','operations','audit','resources','referrals'])b[key]??={};
 let target;
 if(c.type==='submitDeal'){
  const service=own(b.services,c.serviceId);
  if(!service?.active)fail(409,'SERVICE_UNAVAILABLE');
  if(own(b.deals,c.id))fail(409,'DEAL_ID_USED');
  // Catalog snapshot is informational; no lead stage creates ledger credit.
  b.deals[c.id]={id:c.id,partnerId:scope.partnerId,name:c.name,contact:c.contact,serviceId:c.serviceId,serviceName:service.name,quotedPricePaise:service.pricePaise,quotedCommissionBps:service.commissionBps,stage:'new',consentRecordedAt:now,createdAt:now,updatedAt:now};target=c.id;
 }else if(c.type==='stageDeal'){
  const d=own(b.deals,c.dealId);
  if(d?.canonicalLead)fail(409,'CANONICAL_STATUS_READ_ONLY');
  if(!d||!transitions[d.stage]?.includes(c.stage))fail(409,'INVALID_STAGE_TRANSITION');
  d.stage=c.stage;d.updatedAt=now;target=c.dealId;
  b.notifications[c.id]={id:c.id,partnerId:d.partnerId,kind:'deal_stage',dealId:d.id,stage:c.stage,read:false,createdAt:now};
 }else if(c.type==='assignCanonicalLead'){
  const d=own(b.deals,c.dealId);
  if(!d?.canonicalLead||!scope.founder)fail(409,'CANONICAL_LEAD_REQUIRED');
  if(d.assignmentVersion!==c.expectedAssignmentVersion)fail(409,'ASSIGNMENT_VERSION_CONFLICT');
  if(c.partnerId!==null&&!assignable(d))fail(409,'LEAD_NOT_ASSIGNABLE');
  if(assignmentFinanciallyLocked(next,d))fail(409,'ASSIGNMENT_FINANCIAL_REVIEW_REQUIRED');
  const previous=d.partnerId??null;
  if(previous===c.partnerId)fail(409,'ASSIGNMENT_UNCHANGED');
  if(c.partnerId!==null&&Object.values(next.members||{}).filter(m=>m.active===true&&m.partnerId===c.partnerId).length!==1)fail(409,'PARTNER_NOT_ACTIVE');
  if(c.partnerId===null){delete d.partnerId;d.assignmentAuthorized=false}
  else{
   d.partnerId=c.partnerId;d.assignmentAuthorized=true;
   b.notifications[c.id]={id:c.id,partnerId:c.partnerId,kind:'lead_assigned',canonicalLeadAssignment:true,dealId:d.id,stage:d.canonicalLead.status,read:false,createdAt:now};
  }
  d.assignmentVersion++;d.assignmentApprovedBy=actor.uid;d.assignmentApprovedAt=now;d.assignmentReason=c.reason;d.updatedAt=now;
  target=d.id;
  // Audit is founder-only and contains no lead contact. Reassignment does not
  // reinterpret historic contracts, create commission or change canonical status.
  b.audit[c.id]={id:c.id,actorUid:actor.uid,role:actor.role,action:c.type,target,createdAt:now,assignmentVersion:d.assignmentVersion,
   ...(previous?{previousPartnerId:previous}:{}),...(c.partnerId?{newPartnerId:c.partnerId}:{}),reason:c.reason};
 }else if(c.type==='upsertService'){
  const previous=own(b.services,c.serviceId);
  b.services[c.serviceId]={id:c.serviceId,name:c.name,pricePaise:c.pricePaise,commissionBps:c.commissionBps,active:c.active,createdAt:previous?.createdAt??now,updatedAt:now};target=c.serviceId;
 }else if(c.type==='announce'){
  b.announcements[c.id]={id:c.id,title:c.title,message:c.message,createdAt:now};target=c.id;
 }else if(c.type==='publishResource'){
  const previous=own(b.resources,c.resourceId);
  b.resources[c.resourceId]={id:c.resourceId,category:c.category,title:c.title,content:c.content,active:c.active,createdAt:previous?.createdAt??now,updatedAt:now};target=c.resourceId;
 }else if(c.type==='attributeReferral'){
  if(c.referrerId===c.inviteeId)fail(409,'SELF_REFERRAL_FORBIDDEN');
  const active=new Set(Object.values(state.members||{}).filter(m=>m.active).map(m=>m.partnerId));
  const evidence=own(state.referralEvidence,c.evidenceId);
  if(!active.has(c.referrerId)||!active.has(c.inviteeId)||!evidence||evidence.status!=='verified'||evidence.referrerId!==c.referrerId||evidence.inviteeId!==c.inviteeId)fail(409,'REFERRAL_NOT_VERIFIED');
  if(own(b.referrals,c.inviteeId))fail(409,'REFERRAL_ALREADY_ATTRIBUTED');
  b.referrals[c.inviteeId]={id:c.inviteeId,referrerId:c.referrerId,inviteeId:c.inviteeId,evidenceId:c.evidenceId,createdAt:now};target=c.inviteeId;
 }else{
  const n=own(b.notifications,c.notificationId);
  if(!n||n.partnerId!==scope.partnerId||n.canonicalLeadAssignment&&!explicitlyAssigned(own(b.deals,n.dealId)||{},scope.partnerId))fail(403,'NOTIFICATION_FORBIDDEN');
  n.read=true;target=c.notificationId;
 }
 b.operations[c.id]={actorUid:actor.uid,fingerprint};
 b.audit[c.id]??={id:c.id,actorUid:actor.uid,role:actor.role,action:c.type,target,createdAt:now};
 if(Buffer.byteLength(JSON.stringify(next))>2_000_000)fail(503,'WORKSPACE_CAPACITY_REACHED');
 return next;
}
