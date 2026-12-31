// Idempotent partner provisioning saga. The orchestrator must authenticate founder and verify Auth user.
import {createHash} from 'node:crypto';
import {FinanceError} from './finance.mjs';
const fail=(status,code)=>{throw new FinanceError(status,code)};
const own=(o,k)=>o&&Object.hasOwn(o,k)?o[k]:undefined;
const valid=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&!['constructor','prototype','__proto__'].includes(x);
export function provisioningIntent({actor,uid,application,user,founderUid}){
 if(actor?.role!=='founder'||actor.recent!==true||actor.uid!==founderUid)fail(403,'RECENT_FOUNDER_AUTH_REQUIRED');
 if(!valid(uid)||uid===founderUid)fail(400,'INVALID_PARTNER_UID');
 if(!application||!['approved_pending_provisioning','provisioned'].includes(application.status))fail(409,'APPLICATION_NOT_APPROVED');
 if(!user||user.uid!==uid||user.disabled||user.emailVerified!==true||(user.customClaims?.role&&user.customClaims.role!=='partner')||Object.keys(user.customClaims||{}).some(k=>k!=='role'))fail(409,'IDENTITY_NOT_ELIGIBLE');
 const digest=createHash('sha256').update(uid).digest('hex');
 return {uid,partnerId:'P_'+digest.slice(0,32),provisioningId:'application_'+digest};
}
export function stageMember(state,intent,activate=false){
 if(!state||state.schemaVersion!==1||state.enabled!==true||state.migrationAccepted!==true)fail(503,'MIGRATION_NOT_ACCEPTED');
 const {uid,partnerId,provisioningId}=intent;
 if(!valid(uid)||!valid(partnerId)||!valid(provisioningId))fail(400,'INVALID_INTENT');
 const old=own(state.members,uid);
 if(old&&(old.provisioningId!==provisioningId||old.partnerId!==partnerId))fail(409,'EXISTING_MEMBERSHIP_REQUIRES_RECONCILIATION');
 if(old?.suspended===true)fail(409,'MEMBERSHIP_SUSPENDED');
 if(old?.active===true){if(own(state.ledgers,partnerId)?.partnerId!==partnerId)fail(409,'LEDGER_MISSING');return state;}
 const next=structuredClone(state);next.members??={};next.ledgers??={};
 if(!old){
  if(activate||own(state.ledgers,partnerId)||Object.values(state.members||{}).some(m=>m.partnerId===partnerId))fail(409,'MEMBERSHIP_CONFLICT');
  next.members[uid]={partnerId,provisioningId,active:false};
  next.ledgers[partnerId]={partnerId,entries:{},payouts:{},operations:{}};
 }else if(activate){
  if(own(state.ledgers,partnerId)?.partnerId!==partnerId)fail(409,'LEDGER_MISSING');
  next.members[uid].active=true;
 }
 if(Buffer.byteLength(JSON.stringify(next))>2_000_000)fail(503,'WORKSPACE_CAPACITY_REACHED');
 return next;
}
export function finishApplication(state,intent,when){
 if(!state||state.schemaVersion!==1||state.enabled!==true)fail(503,'IDENTITY_NOT_READY');
 const old=own(state.applications,intent.uid);
 if(old?.status==='provisioned'){
  if(old.partnerId!==intent.partnerId)fail(409,'PROVISIONING_CONFLICT');return state;
 }
 if(old?.status!=='approved_pending_provisioning')fail(409,'APPLICATION_NOT_APPROVED');
 const next=structuredClone(state);
 next.applications[intent.uid]={...old,status:'provisioned',partnerId:intent.partnerId,provisionedAt:when};
 return next;
}
export async function provisionPartner({actor,uid,founderUid,adapter,now=Date.now()}){
 if(actor?.role!=='founder'||actor.recent!==true||actor.uid!==founderUid)fail(403,'RECENT_FOUNDER_AUTH_REQUIRED');
 if(!valid(uid)||uid===founderUid)fail(400,'INVALID_PARTNER_UID');
 const [application,user]=await Promise.all([adapter.application(uid),adapter.user(uid)]);
 const intent=provisioningIntent({actor,uid,application,user,founderUid});
 // Claims never grant access alone; membership stays inactive until claims succeed.
 await adapter.stage(intent,false);
 await adapter.assignPartnerClaim(uid,user.customClaims||{});
 await adapter.stage(intent,true);
 // Safe retry if final status write fails after activation.
 await adapter.finish(intent,now);
 return {status:'provisioned',partnerId:intent.partnerId};
}
