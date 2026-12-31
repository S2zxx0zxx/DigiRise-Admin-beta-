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
