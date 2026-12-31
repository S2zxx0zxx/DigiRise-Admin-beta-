import {FinanceError,principal} from './finance.mjs';
const fail=(status,code)=>{throw new FinanceError(status,code)};
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v)&&!['constructor','prototype','__proto__'].includes(v);
const own=(o,k)=>o&&Object.hasOwn(o,k)?o[k]:undefined;
export function identityActor(token,founderUid,now){
 if(!token||!id(token.uid)||token.email_verified!==true||!token.firebase?.sign_in_provider||token.firebase.sign_in_provider==='anonymous')fail(401,'VERIFIED_EMAIL_REQUIRED');
 if(token.role==='founder'||token.uid===founderUid)return principal(token,founderUid,now);
 if(token.role==='partner'||!token.role)return {uid:token.uid,role:token.role||'applicant'};
 fail(403,'ROLE_FORBIDDEN');
}
export function parseIdentityCommand(input){
 if(!input||typeof input!=='object'||Array.isArray(input))fail(400,'INVALID_COMMAND');
 const keys=Object.keys(input).sort().join(',');
 if(input.type==='revokeSelfSessions'&&keys==='type')return {type:'revokeSelfSessions'};
 if(input.type==='requestAccountDeletion'&&keys==='type')return {type:'requestAccountDeletion'};
 if(input.type==='acknowledgeDeletionRequest'&&keys==='type,uid'&&id(input.uid))return {type:input.type,uid:input.uid};
 if(input.type==='apply'&&keys==='name,type'){
  if(typeof input.name!=='string')fail(400,'INVALID_NAME');
  const name=input.name.trim().replace(/\s+/g,' ');
  if(name.length<2||name.length>80||/[\p{Cc}\p{Cf}]/u.test(name))fail(400,'INVALID_NAME');
  return {type:'apply',name};
 }
 if(input.type==='review'&&keys==='decision,type,uid'&&id(input.uid)&&['approve','reject'].includes(input.decision))return {type:'review',uid:input.uid,decision:input.decision};
 fail(400,'INVALID_COMMAND');
}
function ready(state){if(!state||state.schemaVersion!==1||state.enabled!==true)fail(503,'IDENTITY_NOT_READY')}
export function applicationView(state,actor){
 ready(state);
 const a=own(state.applications,actor.uid);
 return {role:actor.role,application:a?{name:a.name,status:a.status,submittedAt:a.submittedAt}:null};
}
export function applicationQueue(state,actor){
 ready(state);
 if(actor.role!=='founder')fail(403,'ROLE_FORBIDDEN');
 const pending=Object.entries(state.applications||{}).filter(([,a])=>a.status==='pending')
 .sort((a,b)=>a[1].submittedAt-b[1].submittedAt).slice(0,50);
 return {applications:pending.map(([uid,a])=>({uid,name:a.name,status:a.status,submittedAt:a.submittedAt})),provisioning:Object.entries(state.applications||{}).filter(([,a])=>a.status==='approved_pending_provisioning').slice(0,50).map(([uid,a])=>({uid,name:a.name,status:a.status,submittedAt:a.submittedAt}))};
}
export function applyIdentity(state,actor,input,timestamp){
 ready(state);
 if(!Number.isSafeInteger(timestamp)||timestamp<0)fail(500,'INVALID_TIME');
 const c=parseIdentityCommand(input);
 if(Buffer.byteLength(JSON.stringify(state))>500_000)fail(503,'APPLICATION_CAPACITY_REACHED');
 const next=structuredClone(state);next.applications??={};
 if(c.type==='apply'){
  if(actor.role!=='applicant')fail(403,'ROLE_FORBIDDEN');
  const previous=own(state.applications,actor.uid);
  if(previous){if(previous.name===c.name)return state;fail(409,'APPLICATION_ALREADY_EXISTS')}
  next.applications[actor.uid]={name:c.name,status:'pending',submittedAt:timestamp};
 }else if(c.type==='review'){
  if(actor.role!=='founder'||actor.recent!==true)fail(403,'RECENT_FOUNDER_AUTH_REQUIRED');
  const a=own(next.applications,c.uid);
  const status=c.decision==='approve'?'approved_pending_provisioning':'rejected';
  if(a?.status===status)return state;
  if(a?.status!=='pending')fail(409,'APPLICATION_NOT_PENDING');
  a.status=status;a.reviewedAt=timestamp;a.reviewedBy=actor.uid;
 }else fail(400,'INVALID_COMMAND');
 if(Buffer.byteLength(JSON.stringify(next))>500_000)fail(503,'APPLICATION_CAPACITY_REACHED');
 return next;
}

// Private request ledger, never an account erasure or access-revocation operation.
const deletionSummary=a=>a?{status:a.status,requestedAt:a.requestedAt,...(a.reviewedAt!==undefined?{reviewedAt:a.reviewedAt}:{})}:null;
export function deletionRequestView(state,actor){
 ready(state);
 if(!id(actor?.uid)||!['applicant','partner','founder'].includes(actor.role))fail(403,'ROLE_FORBIDDEN');
 return {request:deletionSummary(own(state.deletionRequests,actor.uid))};
}
export function deletionRequestQueue(state,actor){
 ready(state);
 if(actor?.role!=='founder'||actor.recent!==true)fail(403,'RECENT_FOUNDER_AUTH_REQUIRED');
 const queued=Object.entries(state.deletionRequests||{}).filter(([,r])=>r.status==='requested').sort((a,b)=>a[1].requestedAt-b[1].requestedAt);
 return {requests:queued.slice(0,50).map(([uid,r])=>({uid,...deletionSummary(r)})),remaining:Math.max(0,queued.length-50)};
}
export function applyDeletionRequest(state,actor,input,timestamp){
 ready(state);
 if(!id(actor?.uid)||!['applicant','partner','founder'].includes(actor.role))fail(403,'ROLE_FORBIDDEN');
 if(actor.recent!==true)fail(403,'RECENT_AUTH_REQUIRED');
 if(!Number.isSafeInteger(timestamp)||timestamp<0)fail(500,'INVALID_TIME');
 const c=parseIdentityCommand(input);
 if(Buffer.byteLength(JSON.stringify(state))>500_000)fail(503,'APPLICATION_CAPACITY_REACHED');
 const existing=own(state.deletionRequests,c.type==='requestAccountDeletion'?actor.uid:c.uid);
 if(c.type==='requestAccountDeletion'&&existing){
  if(['requested','under_review'].includes(existing.status))return state;
  fail(409,'REQUEST_REVIEW_REQUIRED');
 }
 if(c.type==='acknowledgeDeletionRequest'){
  if(actor.role!=='founder')fail(403,'RECENT_FOUNDER_AUTH_REQUIRED');
  if(!existing)fail(404,'REQUEST_NOT_FOUND');
  if(existing.status==='under_review')return state;
  if(existing.status!=='requested')fail(409,'REQUEST_REVIEW_REQUIRED');
 }else if(c.type!=='requestAccountDeletion')fail(400,'INVALID_COMMAND');
 const next=structuredClone(state);next.deletionRequests??={};
 if(c.type==='requestAccountDeletion')next.deletionRequests[actor.uid]={status:'requested',requestedAt:timestamp};
 else next.deletionRequests[c.uid]={...existing,status:'under_review',reviewedAt:timestamp,reviewedBy:actor.uid};
 if(Buffer.byteLength(JSON.stringify(next))>500_000)fail(503,'APPLICATION_CAPACITY_REACHED');
 return next;
}
