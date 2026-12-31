import {test} from 'node:test';import assert from 'node:assert/strict';
import {provisioningIntent,stageMember,finishApplication,provisionPartner} from '../server/provisioning.mjs';
const actor={uid:'owner',role:'founder',recent:true},uid='applicant';
const application={status:'approved_pending_provisioning'},user={uid,emailVerified:true,disabled:false};
const intent=()=>provisioningIntent({actor,uid,application,user,founderUid:'owner'});
const root=()=>({schemaVersion:1,enabled:true,migrationAccepted:true,members:{},ledgers:{}});
const identity=()=>({schemaVersion:1,enabled:true,applications:{applicant:application}});
const err=(f,code)=>assert.throws(f,e=>e.code===code);
test('founder recent MFA, approved verified real identity and distinct founder UID',()=>{
 for(const args of [{actor:{uid:'p',role:'partner'}},{actor:{...actor,recent:false}}])err(()=>provisioningIntent({actor,uid,application,user,founderUid:'owner',...args}),'RECENT_FOUNDER_AUTH_REQUIRED');
 err(()=>provisioningIntent({actor,uid,application:{status:'pending'},user,founderUid:'owner'}),'APPLICATION_NOT_APPROVED');
 err(()=>provisioningIntent({actor,uid,application,user:{...user,emailVerified:false},founderUid:'owner'}),'IDENTITY_NOT_ELIGIBLE');
});
test('migration required; incomplete provisioning has no access; retry is idempotent',()=>{
 const i=intent();err(()=>stageMember({...root(),migrationAccepted:false},i),'MIGRATION_NOT_ACCEPTED');
 let s=stageMember(root(),i);assert.equal(s.members[uid].active,false);assert.equal(s.ledgers[i.partnerId].partnerId,i.partnerId);
 s=stageMember(s,i,true);assert.equal(s.members[uid].active,true);assert.equal(stageMember(s,i,true),s);
 const done=finishApplication(identity(),i,1);assert.equal(done.applications[uid].status,'provisioned');assert.equal(finishApplication(done,i,2),done);
});
test('saga leaves access inactive when claims fail; retry completes without duplicate ledger',async()=>{
 let finance=root(),idstate=identity(),claimsFail=true;
 const adapter={application:async()=>idstate.applications[uid],user:async()=>user,stage:async(i,a)=>{finance=stageMember(finance,i,a)},assignPartnerClaim:async()=>{if(claimsFail)throw Error('test failure')},finish:async(i,t)=>{idstate=finishApplication(idstate,i,t)}};
 await assert.rejects(()=>provisionPartner({actor,uid,founderUid:'owner',adapter}),/test failure/);
 assert.equal(finance.members[uid].active,false);assert.equal(Object.keys(finance.ledgers).length,1);
 claimsFail=false;await provisionPartner({actor,uid,founderUid:'owner',adapter});
 assert.equal(finance.members[uid].active,true);assert.equal(idstate.applications[uid].status,'provisioned');assert.equal(Object.keys(finance.ledgers).length,1);
});

test('provisioning retry cannot reactivate a founder-suspended membership',()=>{
 const i=intent(),s=stageMember(stageMember(root(),i),i,true);s.members[uid].active=false;s.members[uid].suspended=true;
 err(()=>stageMember(s,i,false),'MEMBERSHIP_SUSPENDED');err(()=>stageMember(s,i,true),'MEMBERSHIP_SUSPENDED');
});
