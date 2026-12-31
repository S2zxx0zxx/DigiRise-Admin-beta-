// Private project access. One-time raw grant exchanged for a scoped cookie;
// only hashes stored. No user-controlled project/customer association.
import {createHash,randomBytes} from 'node:crypto';
import {FinanceError} from './finance.mjs';
import {requireFounder} from './checkout-intent.mjs';
const fail=(status,code)=>{throw new FinanceError(status,code)};
const own=(obj,k)=>obj&&Object.hasOwn(obj,k)?obj[k]:undefined;
const validId=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s)&&!['__proto__','constructor','prototype'].includes(s);
const id=s=>validId(s)?s:fail(400,'INVALID_ID');
const tokenPattern=/^[A-Za-z0-9_-]{43}$/;
const token=s=>typeof s==='string'&&tokenPattern.test(s)?s:fail(401,'GUEST_ACCESS_REQUIRED');
export const makeGuestToken=()=>randomBytes(32).toString('base64url');
export const hashGuestToken=s=>createHash('sha256').update(token(s)).digest('hex');
const hash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)?s:fail(401,'GUEST_ACCESS_REQUIRED');
const isTime=t=>Number.isSafeInteger(t)&&t>0;
const nowOrFail=t=>isTime(t)?t:fail(500,'INVALID_TIME');
const limit=s=>{if(Buffer.byteLength(JSON.stringify(s))>2_000_000)fail(503,'FINANCE_CAPACITY_REACHED')};
const label=(s,max)=>typeof s==='string'&&s.trim().length>0&&s.length<=max&&!/[\p{Cc}\p{Cf}]/u.test(s);
const allowedStatuses=['confirmed','in_progress','awaiting_customer','delivered','closed'];
const milestoneStatuses=['pending','in_progress','completed'];
export const projectIdFor=orderId=>'project_'+createHash('sha256').update(id(orderId)).digest('hex').slice(0,32);
const grantTTL=15*60_000,sessionTTL=12*60*60_000;
function ready(s){if(!s||s.schemaVersion!==1||s.enabled!==true||s.migrationAccepted!==true||s.guestAccess?.enabled!==true)fail(503,'GUEST_NOT_READY');limit(s)}
function accessError(){fail(401,'GUEST_ACCESS_REQUIRED')}
function verifiedOrder(s,orderId){
 const o=own(s.checkoutOrders,orderId),paymentId=own(s.checkoutOrderClaims,orderId),p=own(s.paymentEvidence,paymentId);
 if(!o||o.provider!=='razorpay_test'||o.currency!=='INR'||![o.customerId,o.quoteId,o.leadReference,o.scopeVersion].every(validId)||!Number.isSafeInteger(o.amountPaise)||o.amountPaise<=0||
  !p||p.status!=='verified'||p.paymentId!==paymentId||(p.orderId&&p.orderId!==orderId)||p.currency!=='INR'||p.amountPaise!==o.amountPaise||p.dealId!==o.dealId||p.partnerId!==o.partnerId||!['partner','none'].includes(o.attribution)||(o.attribution==='none'&&(p.attribution!=='none'||o.partnerId!==undefined||o.dealId!==undefined||o.commissionBps!==0)))accessError();
 // Partial or disputed payment is never automatically entitled to guest access.
 // An authorized, exact refund/access decision is a separate workflow.
 if(p.chargebackReviewRequired===true||p.amountRefundedPaise>0||p.refundReconciledPaise>0||p.refundReportedPaise>0||p.refundedPaise>0||p.amount_refunded>0)accessError();
 return {order:o,paymentId};
}
function projectFor(s,projectId){
 const p=own(s.customerProjects,projectId);
 if(!p||p.id!==projectId||p.accessRevoked===true||!allowedStatuses.includes(p.status)||!Number.isSafeInteger(p.guestEpoch)||p.guestEpoch<0)accessError();
 const {order,paymentId}=verifiedOrder(s,p.orderId);
 if(p.customerId!==order.customerId||p.paymentId!==paymentId||p.id!==projectIdFor(p.orderId)||p.quoteId!==order.quoteId)accessError();
 return p;
}
function cleanup(next,now){
 for(const key of ['grants','sessions']){
  const entries=next.guestAccess[key]??={};
  for(const [k,e] of Object.entries(entries))if(!isTime(e.expiresAt)||e.expiresAt<=now)delete entries[k];
 }
}
function validTemplate(q){
 return Array.isArray(q.milestones)&&q.milestones.length>=1&&q.milestones.length<=30&&q.milestones.every(m=>validId(m.id)&&label(m.label,120))&&new Set(q.milestones.map(m=>m.id)).size===q.milestones.length;
}
// Founder-approved onboarding from same authoritative checkout/payment state.
// Never create from a browser redirect, quote intent, arbitrary contact or deal stage.
export function onboardGuestProject(s,actor,orderId,now){
 ready(s);requireFounder(actor);return createVerifiedProject(s,orderId,now,actor.uid,'founder_review');
}
function createVerifiedProject(s,orderId,now,approvedBy,source){
 id(orderId);nowOrFail(now);
 const {order:o,paymentId}=verifiedOrder(s,orderId);
 if(!Number.isSafeInteger(o.quoteRevision)||o.quoteRevision<1||!validId(o.approvedBy)||!isTime(o.approvedAt)||!validTemplate(o))fail(409,'APPROVED_PROJECT_SCOPE_REQUIRED');
 const pid=projectIdFor(orderId),old=own(s.customerProjects,pid);
 if(old){
  if(old.orderId!==orderId||old.customerId!==o.customerId||old.paymentId!==paymentId)fail(409,'PROJECT_ID_CONFLICT');
  return s;
 }
 const next=structuredClone(s);next.customerProjects??={};
 next.customerProjects[pid]={id:pid,customerId:o.customerId,orderId,quoteId:o.quoteId,paymentId,status:'confirmed',guestEpoch:0,accessRevoked:false,
  milestones:o.milestones.map(m=>({id:m.id,label:m.label,status:'pending'})),documents:{},
  createdAt:now,approvedBy,creationSource:source,ownerUid:approvedBy,assignedPartnerId:null};
 limit(next);return next;
}
// Called only by the authenticated provider reconciliation path after its
// payment evidence transaction has committed. No synthetic founder principal,
// no external side effect, no customer link or message sent automatically.
export function autoOnboardCapturedOrder(s,orderId,paymentId,now){
 if(s?.guestAccess?.enabled!==true||s.guestAccess.autoOnboardEnabled!==true)return s;
 ready(s);id(orderId);id(paymentId);nowOrFail(now);
 const p=own(s.paymentEvidence,paymentId),o=own(s.checkoutOrders,orderId);
 if(own(s.checkoutOrderClaims,orderId)!==paymentId||!p||p.paymentId!==paymentId||p.orderId!==orderId||!o)return s;
 if(p.status!=='verified'||p.chargebackReviewRequired===true||[p.refundReportedPaise,p.refundReconciledPaise,p.amountRefundedPaise,p.refundedPaise,p.amount_refunded].some(x=>x>0))return s;
 if(o.approvalSource!=='founder_catalog_v1'||typeof o.commercialSnapshotDigest!=='string'||!/^[a-f0-9]{64}$/.test(o.commercialSnapshotDigest))return s;
 return createVerifiedProject(s,orderId,now,o.approvedBy,'verified_provider_capture');
}
export function issueGuestGrant(s,actor,projectId,grantHash,now){
 ready(s);requireFounder(actor);id(projectId);hash(grantHash);nowOrFail(now);
 const p=projectFor(s,projectId),next=structuredClone(s);cleanup(next,now);
 if(own(next.guestAccess.grants,grantHash))fail(409,'GRANT_CONFLICT');
 next.guestAccess.grants[grantHash]={projectId:p.id,customerId:p.customerId,epoch:p.guestEpoch,expiresAt:now+grantTTL,issuedAt:now,issuedBy:actor.uid,consumed:false};
 limit(next);return next;
}
export function exchangeGuestGrant(s,grantHash,sessionHash,now){
 ready(s);hash(grantHash);hash(sessionHash);nowOrFail(now);
 const grant=own(s.guestAccess.grants,grantHash);
 if(!grant||grant.consumed!==false||!isTime(grant.expiresAt)||grant.expiresAt<=now)accessError();
 const p=projectFor(s,grant.projectId);
 if(grant.customerId!==p.customerId||grant.epoch!==p.guestEpoch)accessError();
 const next=structuredClone(s);cleanup(next,now);
 if(own(next.guestAccess.sessions,sessionHash))fail(409,'SESSION_CONFLICT');
 next.guestAccess.grants[grantHash].consumed=true;
 next.guestAccess.sessions[sessionHash]={projectId:p.id,customerId:p.customerId,epoch:p.guestEpoch,issuedAt:now,expiresAt:now+sessionTTL};
 limit(next);return next;
}
function sessionProject(s,sessionHash,now){
 ready(s);hash(sessionHash);nowOrFail(now);
 const session=own(s.guestAccess.sessions,sessionHash);
 if(!session||!isTime(session.expiresAt)||session.expiresAt<=now)accessError();
 const p=projectFor(s,session.projectId);
 if(session.customerId!==p.customerId||session.epoch!==p.guestEpoch)accessError();
 return p;
}
export function revokeGuestAccess(s,actor,projectId,now){
 ready(s);requireFounder(actor);id(projectId);nowOrFail(now);
 // Founder may revoke even when payment/refund has already made access invalid.
 const p=own(s.customerProjects,projectId);
 if(!p||p.id!==projectId||!Number.isSafeInteger(p.guestEpoch)||p.guestEpoch<0||p.guestEpoch>=Number.MAX_SAFE_INTEGER)fail(404,'PROJECT_UNAVAILABLE');
 const next=structuredClone(s);next.customerProjects[projectId].guestEpoch++;
 next.customerProjects[projectId].accessRevoked=true;
 next.customerProjects[projectId].accessRevokedBy=actor.uid;next.customerProjects[projectId].accessRevokedAt=now;
 cleanup(next,now);limit(next);return next;
}
export function logoutGuest(s,sessionHash,now){
 ready(s);hash(sessionHash);nowOrFail(now);
 const next=structuredClone(s);cleanup(next,now);delete next.guestAccess.sessions[sessionHash];return next;
}
function approvedDoc(p,documentId){
 const d=own(p.documents,documentId);
 if(!d||d.id!==documentId||d.projectId!==p.id||d.customerId!==p.customerId||d.approved!==true||d.active!==true||!['proposal','invoice','deliverable'].includes(d.kind)||!label(d.title,120)||typeof d.driveFileId!=='string'||!/^[A-Za-z0-9_-]{10,200}$/.test(d.driveFileId)||d.mimeType!=='application/pdf'||typeof d.sha256!=='string'||!/^[a-f0-9]{64}$/.test(d.sha256)||!Number.isSafeInteger(d.byteLength)||d.byteLength<=0||d.byteLength>10*1024*1024)fail(404,'DOCUMENT_UNAVAILABLE');
 return d;
}
export function guestView(s,sessionHash,now){
 const p=sessionProject(s,sessionHash,now);
 const milestones=Array.isArray(p.milestones)?p.milestones.filter(m=>validId(m.id)&&label(m.label,120)&&milestoneStatuses.includes(m.status)).map(m=>({id:m.id,label:m.label,status:m.status})):[];
 const documents=[];
 for(const d of Object.values(p.documents||{})){if(!validId(d?.id))continue;try{const v=approvedDoc(p,d.id);documents.push({id:v.id,title:v.title,kind:v.kind})}catch{}}
 return {orderReference:p.orderId,status:p.status,milestones,documents,...(p.customerInstruction?{instruction:{message:p.customerInstruction.message,updatedAt:p.customerInstruction.updatedAt}}:{})};
}
export function guestDocument(s,sessionHash,documentId,now){
 const p=sessionProject(s,sessionHash,now),d=approvedDoc(p,id(documentId));
 return {fileId:d.driveFileId,mimeType:d.mimeType,sha256:d.sha256,byteLength:d.byteLength}; // server adapter only
}
export const guestSessionSeconds=sessionTTL/1000;
// Bounded global staging limiter. Stores count/window only, never an IP, link
// token or PII. Per-edge production rate limits remain mandatory.
export function consumeGuestRate(current,now,cap){
 nowOrFail(now);
 if(!Number.isSafeInteger(cap)||cap<1)fail(500,'INVALID_RATE');
 const minute=Math.floor(now/60000);
 const window=Math.max(minute,Number.isSafeInteger(current?.window)?current.window:0);
 const count=current?.window===window?current.count:0;
 if(!Number.isSafeInteger(count)||count<0||count>=cap)fail(429,'TRY_LATER');
 return {window,count:count+1};
}

 // Founder project controls use a server-derived order binding, not a browser customer selector.
export function founderProjectView(s,actor,orderId){
 ready(s);requireFounder(actor);id(orderId);
 const pid=projectIdFor(orderId),p=own(s.customerProjects,pid);
 if(!p){verifiedOrder(s,orderId);return {projectId:pid,orderReference:orderId,status:'not_onboarded'};}
 if(p.id!==pid||p.orderId!==orderId)fail(409,'PROJECT_ID_CONFLICT');
 return {projectId:pid,orderReference:orderId,status:p.status,revision:p.revision??0,accessRevoked:p.accessRevoked===true,
 ownerAssigned:(p.ownerUid??p.approvedBy)===actor.uid,assignedPartnerId:p.assignedPartnerId??null,customerInstruction:p.customerInstruction?{message:p.customerInstruction.message,updatedAt:p.customerInstruction.updatedAt}:null,
 milestones:(p.milestones||[]).map(m=>({id:m.id,label:m.label,status:m.status})),documents:Object.values(p.documents||{}).map(d=>({id:d.id,title:d.title,kind:d.kind,active:d.active===true}))};
}
export function advanceGuestProject(s,actor,command,now){
 ready(s);requireFounder(actor);nowOrFail(now);
 const p=projectFor(s,projectIdFor(command.orderId)),revision=p.revision??0;
 if(!Number.isSafeInteger(revision)||revision<0||revision>=Number.MAX_SAFE_INTEGER||
 !Number.isSafeInteger(command.expectedRevision)||command.expectedRevision!==revision)fail(409,'PROJECT_REVIEW_CHANGED');
 const next=structuredClone(s),target=next.customerProjects[p.id];
 if(command.action==='milestone'){
  const m=target.milestones.find(x=>x.id===command.milestoneId);
  if(!m||!['confirmed','in_progress','awaiting_customer'].includes(p.status)||
   !({pending:['in_progress'],in_progress:['completed'],completed:[]}[m.status]||[]).includes(command.status))fail(409,'INVALID_PROJECT_TRANSITION');
  m.status=command.status;if(target.status==='confirmed')target.status='in_progress';
 }else if(command.action==='projectStatus'){
  const transitions={confirmed:['in_progress'],in_progress:['awaiting_customer','delivered'],awaiting_customer:['in_progress','delivered'],delivered:['closed'],closed:[]};
  if(!(transitions[p.status]||[]).includes(command.status)||
   (command.status==='delivered'&&!target.milestones.every(m=>m.status==='completed')))fail(409,'INVALID_PROJECT_TRANSITION');
  target.status=command.status;
 }else fail(400,'INVALID_GUEST_ACTION');
 target.revision=revision+1;
 target.progressAudit??={};target.progressAudit[String(target.revision)]={actor:actor.uid,at:now,action:command.action,status:command.status,...(command.action==='milestone'?{milestoneId:command.milestoneId}:{})};
 limit(next);return next;
}

function documentRevision(s,actor,command){
 ready(s);requireFounder(actor);
 const p=projectFor(s,projectIdFor(command.orderId)),revision=p.revision??0;
 if(!Number.isSafeInteger(revision)||revision<0||revision>=Number.MAX_SAFE_INTEGER||command.expectedRevision!==revision)fail(409,'PROJECT_REVIEW_CHANGED');
 return p;
}
export function reviewProjectDocument(s,actor,command){
 const p=documentRevision(s,actor,command);
 if(!['proposal','invoice','deliverable'].includes(command.kind)||!label(command.title,120)||typeof command.fileId!=='string'||!/^[A-Za-z0-9_-]{10,200}$/.test(command.fileId))fail(400,'INVALID_DOCUMENT');
 if(Object.keys(p.documents||{}).length>=50)fail(409,'DOCUMENT_LIMIT');
 // Do not reuse a private file across different customer projects, even after withdrawal.
 for(const project of Object.values(s.customerProjects||{}))for(const d of Object.values(project.documents||{}))
  if(d.driveFileId===command.fileId)fail(409,'DOCUMENT_FILE_ALREADY_BOUND');
 return p;
}
export function publishProjectDocument(s,actor,command,metadata,now){
 const p=reviewProjectDocument(s,actor,command);nowOrFail(now);
 if(command.confirmed!==true||!metadata||metadata.fileId!==command.fileId||metadata.mimeType!=='application/pdf'||metadata.sha256!==command.expectedSha256||!/^[a-f0-9]{64}$/.test(metadata.sha256||'')||!Number.isSafeInteger(metadata.byteLength)||metadata.byteLength<=0||metadata.byteLength>10*1024*1024)fail(409,'DOCUMENT_REVIEW_CHANGED');
 const next=structuredClone(s),target=next.customerProjects[p.id],revision=(p.revision??0)+1,documentId='doc_'+createHash('sha256').update(p.id+'|'+command.fileId).digest('hex').slice(0,32);
 target.documents??={};if(own(target.documents,documentId))fail(409,'DOCUMENT_FILE_ALREADY_BOUND');
 target.documents[documentId]={id:documentId,projectId:p.id,customerId:p.customerId,title:command.title,kind:command.kind,approved:true,active:true,driveFileId:metadata.fileId,mimeType:metadata.mimeType,byteLength:metadata.byteLength,sha256:metadata.sha256,approvedAt:now,approvedBy:actor.uid};
 target.revision=revision;target.progressAudit??={};target.progressAudit[String(revision)]={actor:actor.uid,at:now,action:'publishDocument',documentId};limit(next);return next;
}
export function withdrawProjectDocument(s,actor,command,now){
 ready(s);requireFounder(actor);nowOrFail(now);
 // Removal must remain possible even if payment is disputed or guest access is revoked.
 const pid=projectIdFor(command.orderId),p=own(s.customerProjects,pid),revision=p?.revision??0;
 if(!p||p.id!==pid||p.orderId!==command.orderId)fail(404,'PROJECT_UNAVAILABLE');
 if(!Number.isSafeInteger(revision)||revision<0||revision>=Number.MAX_SAFE_INTEGER||command.expectedRevision!==revision)fail(409,'PROJECT_REVIEW_CHANGED');
 const d=own(p.documents,id(command.documentId));
 if(!d||d.id!==command.documentId||d.projectId!==pid||d.customerId!==p.customerId||d.active!==true)fail(404,'DOCUMENT_UNAVAILABLE');
 const next=structuredClone(s),target=next.customerProjects[pid];target.documents[d.id].active=false;target.documents[d.id].withdrawnAt=now;target.documents[d.id].withdrawnBy=actor.uid;target.revision=revision+1;target.progressAudit??={};target.progressAudit[String(target.revision)]={actor:actor.uid,at:now,action:'withdrawDocument',documentId:d.id};limit(next);return next;
}

/** Operational ownership is separate from immutable payment/commission attribution.
 * Assigning a project does not grant guest links, document access or new payment claims. */
export function manageProjectOperations(s,actor,command,now){
 ready(s);requireFounder(actor);nowOrFail(now);
 const p=projectFor(s,projectIdFor(command.orderId)),revision=p.revision??0;
 if(!Number.isSafeInteger(revision)||revision<0||revision>=Number.MAX_SAFE_INTEGER||command.expectedRevision!==revision)fail(409,'PROJECT_REVIEW_CHANGED');
 if(!['confirmed','in_progress','awaiting_customer'].includes(p.status)||command.confirmed!==true)fail(409,'PROJECT_OPERATION_NOT_ALLOWED');
 const next=structuredClone(s),target=next.customerProjects[p.id],audit={actor:actor.uid,at:now,action:command.action};
 if(command.action==='assignProject'){
  if(!label(command.reason,240))fail(400,'INVALID_ASSIGNMENT_REASON');
  if(command.partnerId!==null){
   id(command.partnerId);
   if(Object.values(s.members||{}).filter(m=>m.active===true&&m.partnerId===command.partnerId).length!==1)fail(409,'PARTNER_NOT_ACTIVE');
  }
  target.ownerUid=actor.uid;target.assignedPartnerId=command.partnerId;
  audit.previousPartnerId=p.assignedPartnerId??null;audit.assignedPartnerId=command.partnerId;audit.reason=command.reason;
 }else if(command.action==='publishInstruction'){
  if(typeof command.message!=='string'||command.message.length>1000||!label(command.message,1000))fail(400,'INVALID_INSTRUCTION');
  target.customerInstruction={message:command.message.trim(),updatedAt:now,approvedBy:actor.uid};
 }else if(command.action==='withdrawInstruction'){
  if(!p.customerInstruction)fail(409,'INSTRUCTION_UNAVAILABLE');
  delete target.customerInstruction;
 }else fail(400,'INVALID_GUEST_ACTION');
 target.revision=revision+1;target.progressAudit??={};target.progressAudit[String(target.revision)]=audit;
 limit(next);return next;
}
