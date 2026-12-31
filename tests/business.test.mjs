import {test} from 'node:test';import assert from 'node:assert/strict';
import {businessView,businessCommand} from '../server/business.mjs';
const owner={uid:'owner',role:'founder',recent:true},p1={uid:'one',role:'partner'},p2={uid:'two',role:'partner'};
const root=()=>({schemaVersion:1,enabled:true,members:{one:{partnerId:'P1',active:true},two:{partnerId:'P2',active:true}},ledgers:{P1:{partnerId:'P1',entries:{},payouts:{},operations:{}}},business:{enabled:true}});
const service={type:'upsertService',id:'SOP',serviceId:'S1',name:'Service',pricePaise:100000,commissionBps:1500,active:true};
const deal={type:'submitDeal',id:'DEAL1',serviceId:'S1',name:'Test Client',contact:'test@example.invalid',consent:true};
const err=(f,code)=>assert.throws(f,e=>e.code===code);
test('server catalog policy and strict role scope',()=>{
 const s=root();err(()=>businessCommand(s,p1,service,1),'OPERATION_FORBIDDEN');
 err(()=>businessCommand(s,{...owner,recent:false},service,1),'RECENT_AUTH_REQUIRED');
 const n=businessCommand(s,owner,service,1);assert.equal(businessView(n,p1,'catalog').items[0].pricePaise,100000);
 err(()=>businessCommand(n,p1,{...deal,pricePaise:1},2),'INVALID_COMMAND');
});
test('actual lead creation and ownership, immutable snapshot and no credit',()=>{
 let s=businessCommand(root(),owner,service,1);s=businessCommand(s,p1,deal,2);
 assert.equal(businessCommand(s,p1,deal,3),s);assert.equal(businessView(s,p1,'deals').items.length,1);assert.equal(businessView(s,p2,'clients').items.length,0);
 assert.equal(businessView(s,owner,'deals').items[0].quotedPricePaise,100000);
 assert.equal(businessView(s,p1,'overview').finance.available,0);
 err(()=>businessCommand(s,p2,deal,3),'IDEMPOTENCY_CONFLICT');
 err(()=>businessCommand(s,p1,{type:'stageDeal',id:'X',dealId:'DEAL1',stage:'won'},3),'OPERATION_FORBIDDEN');
});
test('stage transitions, notification isolation, and audit',()=>{
 let s=businessCommand(businessCommand(root(),owner,service,1),p1,deal,2);
 err(()=>businessCommand(s,owner,{type:'stageDeal',id:'X',dealId:'DEAL1',stage:'won'},3),'INVALID_STAGE_TRANSITION');
 s=businessCommand(s,owner,{type:'stageDeal',id:'X',dealId:'DEAL1',stage:'contacted'},3);
 assert.equal(businessView(s,p1,'inbox').items[0].stage,'contacted');assert.equal(businessView(s,p2,'inbox').items.length,0);
 err(()=>businessCommand(s,p2,{type:'readNotification',id:'Y',notificationId:'X'},4),'NOTIFICATION_FORBIDDEN');
 err(()=>businessView(s,p1,'audit'),'ROLE_FORBIDDEN');assert.equal(businessView(s,owner,'audit').items.length,3);
});
test('revoked member cannot read or write; pagination and announcements',()=>{
 let s=businessCommand(root(),owner,service,1);
 for(let i=0;i<52;i++)s=businessCommand(s,owner,{type:'announce',id:'A'+i,title:'Announcement '+i,message:'Message'},i+1);
 const page=businessView(s,p1,'announcements');assert.equal(page.items.length,50);assert.equal(businessView(s,p1,'announcements',page.nextCursor).items.length,2);
 s.members.one.active=false;err(()=>businessView(s,p1,'announcements'),'PARTNER_FORBIDDEN');
});
test('resource publication and private verified referral attribution',()=>{
 let s=root();s.referralEvidence={E:{status:'verified',referrerId:'P1',inviteeId:'P2'}};
 const resource={type:'publishResource',id:'RESOP',resourceId:'RES',category:'sales',title:'Sales material',content:'Verified material',active:true};
 err(()=>businessCommand(s,p1,resource,1),'OPERATION_FORBIDDEN');
 s=businessCommand(s,owner,resource,1);assert.equal(businessView(s,p1,'resources').items[0].title,'Sales material');
 const referral={type:'attributeReferral',id:'R1',referrerId:'P1',inviteeId:'P2',evidenceId:'E'};
 err(()=>businessCommand(s,owner,{...referral,inviteeId:'P1'},2),'SELF_REFERRAL_FORBIDDEN');
 s=businessCommand(s,owner,referral,2);
 assert.equal(businessView(s,p1,'rewards').partners[0].referrals,1);
 assert.equal(businessView(s,p2,'rewards').partners[0].referrals,0);
 assert.equal(businessView(s,p1,'rewards').policyConfigured,false);
 err(()=>businessCommand(s,owner,{...referral,id:'R2'},3),'REFERRAL_ALREADY_ATTRIBUTED');
});

test('payout evidence review is founder-only and hides bank references',()=>{
 const s=root();s.ledgers.P1.payouts.OUT={amount:500,status:'reserved',destinationId:'D1'};
 assert.equal(businessView(s,owner,'payouts').items[0].review.canReject,true);
 s.settlementEvidence={S1:{partnerId:'P1',payoutId:'OUT',amountPaise:500,destinationId:'D1',currency:'INR',status:'verified',reference:'PRIVATE_REFERENCE'}};
 const row=businessView(s,owner,'payouts').items[0];assert.equal(row.review.canSettle,true);assert.equal(row.review.evidenceId,'S1');assert.equal(row.review.canReject,false);assert.equal(JSON.stringify(row).includes('PRIVATE_REFERENCE'),false);
 assert.equal(Object.hasOwn(businessView(s,p1,'payouts').items[0],'review'),false);
 assert.equal(businessView(s,p2,'payouts').items.length,0);
 s.settlementEvidence.S2={...s.settlementEvidence.S1,status:'pending'};
 assert.equal(businessView(s,owner,'payouts').items[0].review.reviewStatus,'reconciliation_required');
 assert.equal(businessView(s,owner,'payouts').items[0].review.canSettle,false);
});

test('partner follow-ups and monthly goals are scoped, valid, idempotent and non-financial',()=>{
 const t=Date.parse('2026-12-31T06:00:00Z');
 let s=businessCommand(root(),owner,service,t);
 s=businessCommand(s,p1,deal,t);
 const follow={type:'setFollowup',id:'F1',dealId:'DEAL1',dueDate:'2027-01-02',note:'Review requirements'};
 err(()=>businessCommand(s,p2,follow,t),'DEAL_FORBIDDEN');
 err(()=>businessCommand(s,p1,{...follow,dueDate:'2026-12-30'},t),'INVALID_FOLLOWUP_DATE');
 err(()=>businessCommand(s,p1,{...follow,dueDate:'2027-02-30'},t),'INVALID_FOLLOWUP_DATE');
 s=businessCommand(s,p1,follow,t);
 assert.equal(businessCommand(s,p1,follow,t),s);
 assert.equal(businessView(s,p1,'deals').items[0].followup.dueDate,'2027-01-02');
 assert.equal(businessView(s,p2,'overview').planning.followups.length,0);
 assert.equal(businessView(s,p1,'overview').planning.followups.length,1);
 const goal={type:'setMonthlyGoal',id:'G1',month:'2027-01',target:5};
 err(()=>businessCommand(s,p1,{...goal,target:51},t),'INVALID_GOAL');
 s=businessCommand(s,p1,goal,t);
 assert.deepEqual(businessView(s,p1,'overview').planning.goals,[{month:'2027-01',target:5}]);
 assert.equal(businessView(s,p2,'overview').planning.goals.length,0);
 assert.equal(businessView(s,p1,'overview').finance.available,0);
 s=businessCommand(s,p1,{...follow,id:'F2',dueDate:null,note:''},t);
 assert.equal(businessView(s,p1,'overview').planning.followups.length,0);
});

test('Founder membership suspension and explicit restoration preserve records and reject stale or staged activation',()=>{
 const s=root(),c={type:'setPartnerAccess',id:'SUSPEND',partnerId:'P1',expectedRevision:0,active:false,reason:'Owner security review'};
 err(()=>businessCommand(s,p1,c,1),'OPERATION_FORBIDDEN');
 err(()=>businessCommand(s,{...owner,recent:false},c,1),'RECENT_AUTH_REQUIRED');
 const n=businessCommand(s,owner,c,1);assert.equal(n.members.one.suspended,true);assert.deepEqual(n.ledgers,s.ledgers);
 assert.equal(businessCommand(n,owner,c,2),n);
 err(()=>businessView(n,p1,'overview'),'PARTNER_FORBIDDEN');
 err(()=>businessCommand(n,owner,{...c,id:'RESTORE',active:true},2),'ACCESS_REVIEW_CHANGED');
 const r=businessCommand(n,owner,{...c,id:'RESTORE',expectedRevision:1,active:true},2);
 assert.equal(r.members.one.active,true);assert.equal(r.members.one.accessRevision,2);assert.deepEqual(r.ledgers,s.ledgers);
 const pending=root();pending.members.one.active=false;
 err(()=>businessCommand(pending,owner,{...c,active:true},1),'INVALID_ACCESS_TRANSITION');
 assert.equal(businessView(pending,owner,'partners').items.find(x=>x.id==='P1').canChangeAccess,false);
});

test('profile and Founder settings are revision-bound, scoped and do not mutate financial or identity state',()=>{
 const s=root(),cmd={type:'setWorkspaceProfile',id:'PROFILE1',expectedRevision:0,displayName:'Partner One',theme:'dark',density:'compact'};
 const n=businessCommand(s,p1,cmd,1);assert.equal(businessView(n,p1,'profile').profile.displayName,'Partner One');assert.equal(businessView(n,p2,'profile').profile.displayName,'');assert.equal(businessCommand(n,p1,cmd,2),n);
 err(()=>businessCommand(n,p1,{...cmd,id:'PROFILE2'},2),'PROFILE_REVIEW_CHANGED');
 const settings={type:'setFounderSettings',id:'SET1',expectedRevision:0,workspaceName:'DigiRise Workspace',supportEmail:'support@example.invalid',idleMinutes:10};
 err(()=>businessCommand(n,p1,settings,2),'OPERATION_FORBIDDEN');err(()=>businessCommand(n,{...owner,recent:false},settings,2),'RECENT_AUTH_REQUIRED');
 const next=businessCommand(n,owner,settings,2);assert.equal(businessView(next,p1,'overview').preferences.settings.idleMinutes,10);assert.deepEqual(next.members,s.members);assert.deepEqual(next.ledgers,s.ledgers);
 err(()=>businessCommand(next,owner,{...settings,id:'SET2'},3),'SETTINGS_REVIEW_CHANGED');
 err(()=>businessCommand(next,owner,{...settings,id:'SET3',expectedRevision:1,idleMinutes:0},3),'INVALID_SETTINGS');
});
