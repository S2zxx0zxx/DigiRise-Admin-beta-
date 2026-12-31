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
 attributeReferral:['id','type','referrerId','inviteeId','evidenceId'],
 setFollowup:['id','type','dealId','dueDate','note'],
 setMonthlyGoal:['id','type','month','target'],
 setPartnerAccess:['id','type','partnerId','expectedRevision','active','reason'],
 setWorkspaceProfile:['id','type','expectedRevision','displayName','theme','density'],
 setFounderSettings:['id','type','expectedRevision','workspaceName','supportEmail','idleMinutes']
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
  case 'setFollowup':{
   if(input.dueDate!==null&&(typeof input.dueDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(input.dueDate)||!Number.isFinite(Date.parse(input.dueDate+'T00:00:00Z'))||new Date(input.dueDate+'T00:00:00Z').toISOString().slice(0,10)!==input.dueDate))fail(400,'INVALID_FOLLOWUP_DATE');
   if(typeof input.note!=='string'||input.note.length>240||/[\p{Cc}\p{Cf}]/u.test(input.note))fail(400,'INVALID_TEXT');
   return {...c,dealId:id(input.dealId),dueDate:input.dueDate,note:input.note.trim()};
  }
  case 'setWorkspaceProfile':
   if(!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<0||!['light','dark','system'].includes(input.theme)||!['comfortable','compact'].includes(input.density))fail(400,'INVALID_PREFERENCES');
   return {...c,expectedRevision:input.expectedRevision,displayName:text(input.displayName,2,80),theme:input.theme,density:input.density};
  case 'setFounderSettings':{
   if(!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<0||!Number.isInteger(input.idleMinutes)||input.idleMinutes<5||input.idleMinutes>30)fail(400,'INVALID_SETTINGS');
   const supportEmail=typeof input.supportEmail==='string'?input.supportEmail.trim().toLowerCase():null;
   if(supportEmail===null||supportEmail.length>180||(supportEmail&&!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(supportEmail)))fail(400,'INVALID_SUPPORT_EMAIL');
   return {...c,expectedRevision:input.expectedRevision,workspaceName:text(input.workspaceName,2,60),supportEmail,idleMinutes:input.idleMinutes};
  }
  case 'setPartnerAccess':
   if(typeof input.active!=='boolean'||!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<0)fail(400,'INVALID_ACCESS_COMMAND');
   return {...c,partnerId:id(input.partnerId),expectedRevision:input.expectedRevision,active:input.active,reason:text(input.reason,3,240)};
  case 'setMonthlyGoal':
   if(typeof input.month!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.month)||!Number.isInteger(input.target)||input.target<1||input.target>50)fail(400,'INVALID_GOAL');
   return {...c,month:input.month,target:input.target};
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
const workingDeal=d=>d.canonicalLead?canonicalOpen(d):['new','contacted','qualified','proposal'].includes(d.stage);
const istDate=n=>new Date(n+19_800_000).toISOString().slice(0,10);
function ownFollowup(b,d,pid){
 const r=own(own(b.partnerFollowups,pid),d.id);
 return r&&r.assignmentVersion===(d.canonicalLead?d.assignmentVersion:0)?{dueDate:r.dueDate,note:r.note,updatedAt:r.updatedAt}:null;
}
function partnerPlanning(b,deals,pid){
 return {goals:Object.entries(own(b.partnerGoals,pid)||{}).sort(([a],[z])=>z.localeCompare(a)).slice(0,12).map(([month,target])=>({month,target})),
 followups:deals.filter(workingDeal).map(d=>({dealId:d.id,name:d.name,...(ownFollowup(b,d,pid)||{})})).filter(d=>d.dueDate).sort((a,z)=>a.dueDate.localeCompare(z.dueDate)).slice(0,50)};
}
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
  Object.values(state.checkoutAttempts||{}).some(x=>linked(x.quote))||Object.values(state.payuTestAttempts||{}).some(x=>linked(x.quote))||Object.values(state.paymentEvidence||{}).some(linked);
}
function workspacePreferences(b,actor){
 const p=own(b.workspaceProfiles,actor.uid),s=b.workspaceSettings;
 return {profile:{revision:p?.revision??0,displayName:p?.displayName??'',theme:p?.theme??'system',density:p?.density??'comfortable'},
 settings:{revision:s?.revision??0,workspaceName:s?.workspaceName??'DigiRise',supportEmail:s?.supportEmail??'',idleMinutes:Number.isInteger(s?.idleMinutes)&&s.idleMinutes>=5&&s.idleMinutes<=30?s.idleMinutes:15}};
}
export function businessView(state,actor,view,cursor){
 const scope=access(state,actor),b=state.business;
 if(cursor)id(cursor);
 if(view==='profile')return workspacePreferences(b,actor);
 if(view==='catalog')return paginate(Object.values(b.services||{}).filter(s=>scope.founder||s.active),cursor);
 const deals=['deals','clients','overview'].includes(view)?Object.values(b.deals||{}).filter(d=>scope.founder||(d.canonicalLead?explicitlyAssigned(d,scope.partnerId):d.partnerId===scope.partnerId)):[];
 if(view==='deals'){const page=paginate(deals,cursor);return {...page,items:page.items.map(d=>({...dealView(d,scope,state),...(!scope.founder&&workingDeal(d)?{followup:ownFollowup(b,d,scope.partnerId),canSetFollowup:true}:{})}))}}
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
  const members=Object.values(state.members||{}),counts=new Map();for(const m of members)counts.set(m.partnerId,(counts.get(m.partnerId)||0)+1);
  return paginate(members.map(m=>({id:m.partnerId,active:m.active===true,accessRevision:m.accessRevision??0,accessState:m.active===true?'active':m.suspended===true?'suspended':'inactive',canChangeAccess:counts.get(m.partnerId)===1&&(m.active===true||m.suspended===true)&&own(state.ledgers,m.partnerId)?.partnerId===m.partnerId,createdAt:0})),cursor);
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
  const activeSet=new Set(activePartners),verifiedByPartner=new Map(),referralsByPartner=new Map();
  for(const e of Object.values(state.paymentEvidence||{})){
   const d=own(b.deals,e.dealId),claim=own(state.paymentClaims,e.paymentId),pid=e.partnerId;
   if(activeSet.has(pid)&&e.status==='verified'&&(e.refundReconciledPaise??0)===0&&d?.partnerId===pid&&claim?.partnerId===pid){
    if(!verifiedByPartner.has(pid))verifiedByPartner.set(pid,new Set());verifiedByPartner.get(pid).add(e.dealId);
   }
  }
  for(const r of Object.values(b.referrals||{}))if(activeSet.has(r.referrerId))referralsByPartner.set(r.referrerId,(referralsByPartner.get(r.referrerId)||0)+1);
  return {policyConfigured:tiers.length>0,tiers,partners:activePartners.map(partnerId=>{
   const verified=verifiedByPartner.get(partnerId)?.size||0;
   return {partnerId,verifiedDeals:verified,tier:tiers.filter(t=>t.minDeals<=verified).at(-1)?.name??null,
    referrals:referralsByPartner.get(partnerId)||0,
    approvedBonusPaise:Object.values(own(state.ledgers,partnerId)?.entries||{}).filter(e=>e.reward===true).reduce((sum,e)=>sum+e.amount,0)};
  })};
 }
 if(view==='audit'){if(!scope.founder)fail(403,'ROLE_FORBIDDEN');return paginate(Object.values(b.audit||{}),cursor)}
 if(view==='overview'){
  const legacyDeals=deals.filter(d=>!d.canonicalLead),canonical=deals.filter(d=>d.canonicalLead);
  const counts=Object.fromEntries(stages.map(s=>[s,legacyDeals.filter(d=>d.stage===s).length]));
  const intakeCounts=Object.fromEntries(['new','qualified','closed','cancelled'].map(s=>[s,canonical.filter(d=>d.canonicalLead.status===s).length]));
  const ledger=scope.founder?null:own(state.ledgers,scope.partnerId);
  return {role:actor.role,partnerId:scope.partnerId??null,preferences:workspacePreferences(b,actor),dealCounts:counts,dealCount:legacyDeals.length,intakeCounts,intakeCount:canonical.length,finance:ledger?{...financeTotals(ledger),...(reviewRequired(state,scope.partnerId)?{reviewRequired:true}:{})}:null,...(!scope.founder?{planning:partnerPlanning(b,deals,scope.partnerId)}:{})};
 }
 fail(400,'INVALID_VIEW');
}
export function businessCommand(state,actor,input,now){
 const scope=access(state,actor,true),c=parseBusinessCommand(input);
 if(!Number.isSafeInteger(now)||now<0)fail(500,'INVALID_TIME');
 const roleAllowed=scope.founder?['stageDeal','assignCanonicalLead','upsertService','announce','publishResource','attributeReferral','setPartnerAccess','setWorkspaceProfile','setFounderSettings']:['submitDeal','readNotification','setFollowup','setMonthlyGoal','setWorkspaceProfile'];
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
 }else if(c.type==='setWorkspaceProfile'){
  b.workspaceProfiles??={};const old=own(b.workspaceProfiles,actor.uid),revision=old?.revision??0;
  if(!Number.isSafeInteger(revision)||revision>=Number.MAX_SAFE_INTEGER||revision!==c.expectedRevision)fail(409,'PROFILE_REVIEW_CHANGED');
  b.workspaceProfiles[actor.uid]={revision:revision+1,displayName:c.displayName,theme:c.theme,density:c.density,updatedAt:now};target=actor.uid;
 }else if(c.type==='setFounderSettings'){
  const revision=b.workspaceSettings?.revision??0;
  if(!Number.isSafeInteger(revision)||revision>=Number.MAX_SAFE_INTEGER||revision!==c.expectedRevision)fail(409,'SETTINGS_REVIEW_CHANGED');
  b.workspaceSettings={revision:revision+1,workspaceName:c.workspaceName,supportEmail:c.supportEmail,idleMinutes:c.idleMinutes,updatedAt:now};target='workspace_settings';
 }else if(c.type==='setPartnerAccess'){
  const rows=Object.entries(next.members||{}).filter(([,m])=>m.partnerId===c.partnerId);
  if(rows.length!==1||own(next.ledgers,c.partnerId)?.partnerId!==c.partnerId)fail(409,'MEMBERSHIP_RECONCILIATION_REQUIRED');
  const [uid,m]=rows[0],revision=m.accessRevision??0;
  if(uid===actor.uid||!Number.isSafeInteger(revision)||revision>=Number.MAX_SAFE_INTEGER||revision!==c.expectedRevision)fail(409,'ACCESS_REVIEW_CHANGED');
  // Never activate a staged or migrated identity through a membership toggle.
  if(c.active?m.active===true||m.suspended!==true:m.active!==true)fail(409,'INVALID_ACCESS_TRANSITION');
  m.active=c.active;m.suspended=!c.active;m.accessRevision=revision+1;m.accessChangedAt=now;m.accessChangedBy=actor.uid;
  target=c.partnerId;
  b.audit[c.id]={id:c.id,actorUid:actor.uid,role:actor.role,action:c.type,target,createdAt:now,active:c.active,accessRevision:m.accessRevision,reason:c.reason};
 }else if(c.type==='setFollowup'){
  const d=own(b.deals,c.dealId);
  if(!d||!workingDeal(d)||(d.canonicalLead?!explicitlyAssigned(d,scope.partnerId):d.partnerId!==scope.partnerId))fail(403,'DEAL_FORBIDDEN');
  const today=istDate(now),maxDate=istDate(now+366*86400000);
  if(c.dueDate!==null&&(c.dueDate<today||c.dueDate>maxDate))fail(400,'INVALID_FOLLOWUP_DATE');
  b.partnerFollowups??={};b.partnerFollowups[scope.partnerId]??={};
  if(c.dueDate===null)delete b.partnerFollowups[scope.partnerId][d.id];
  else b.partnerFollowups[scope.partnerId][d.id]={dueDate:c.dueDate,note:c.note,assignmentVersion:d.canonicalLead?d.assignmentVersion:0,updatedAt:now};
  target=d.id;
 }else if(c.type==='setMonthlyGoal'){
  const today=istDate(now).slice(0,7),maxMonth=istDate(now+366*86400000).slice(0,7);
  if(c.month<today||c.month>maxMonth)fail(400,'INVALID_GOAL');
  b.partnerGoals??={};b.partnerGoals[scope.partnerId]??={};b.partnerGoals[scope.partnerId][c.month]=c.target;
  target=scope.partnerId+'_'+c.month;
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
