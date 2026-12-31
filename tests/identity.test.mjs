import {test} from 'node:test';import assert from 'node:assert/strict';
import {identityActor,applyIdentity,applicationQueue,applicationView} from '../server/identity.mjs';
import {identityHandler} from '../server/identity-http.mjs';
const applicant={uid:'a',role:'applicant'},other={uid:'b',role:'applicant'},founder={uid:'owner',role:'founder',recent:true};
const empty=()=>({schemaVersion:1,enabled:true,applications:{}});
const cmd={type:'apply',name:'Applicant One'};
const err=(f,code)=>assert.throws(f,e=>e.code===code);
test('verified identity, anonymous and role confusion',()=>{
 const t={uid:'a',email_verified:true,firebase:{sign_in_provider:'password'}};
 assert.deepEqual(identityActor(t,'owner',1000),applicant);
 err(()=>identityActor({...t,email_verified:false},'owner',1000),'VERIFIED_EMAIL_REQUIRED');
 err(()=>identityActor({...t,role:'founder'},'owner',1000),'ROLE_FORBIDDEN');
});
test('application idempotency, privacy and founder step-up',()=>{
 const s=applyIdentity(empty(),applicant,cmd,1000);
 assert.equal(applyIdentity(s,applicant,cmd,2000),s);
 assert.equal(applicationView(s,other).application,null);
 err(()=>applicationQueue(s,applicant),'ROLE_FORBIDDEN');
 err(()=>applyIdentity(s,other,{type:'review',uid:'a',decision:'approve'},2000),'RECENT_FOUNDER_AUTH_REQUIRED');
 err(()=>applyIdentity(s,{...founder,recent:false},{type:'review',uid:'a',decision:'approve'},2000),'RECENT_FOUNDER_AUTH_REQUIRED');
 assert.equal(applicationQueue(s,founder).applications.length,1);
 const n=applyIdentity(s,founder,{type:'review',uid:'a',decision:'approve'},2000);
 assert.equal(applicationView(n,applicant).application.status,'approved_pending_provisioning');
 assert.equal(applicationQueue(n,founder).applications.length,0);
});
test('no application on disabled or invalid root',()=>{
 err(()=>applyIdentity({},applicant,cmd,1000),'IDENTITY_NOT_READY');
 err(()=>applyIdentity(empty(),applicant,{...cmd,role:'founder'},1000),'INVALID_COMMAND');
});
function response(){return{setHeader(){},status(code){this.code=code;return this},json(data){this.data=data;return this}}}
test('disabled identity and public config only returns allowed fields',async()=>{
 let called=false;
 const provider=()=>{called=true;throw Error('must not run')};
 const req={method:'GET',query:{view:'config'},headers:{}};
 const disabled=identityHandler({env:{},getProvider:provider}),res=response();await disabled(req,res);assert.equal(res.code,503);
 const enabled=identityHandler({env:{DR_OS_V3_IDENTITY_ENABLED:'1',DR_FOUNDER_UID:'owner',DR_FIREBASE_PROJECT_ID:'test',DR_OS_V3_STAGING_PROJECT_ID:'test',DR_FIREBASE_WEB_CONFIG_JSON:JSON.stringify({projectId:'test',apiKey:'public',authDomain:'test.firebaseapp.com',appId:'test-app',private_key:'secret'})},getProvider:provider});
 const r=response();await enabled(req,r);assert.equal(r.code,200);assert.equal(r.data.private_key,undefined);assert.equal(called,false);
});

test('self session revocation uses authenticated UID only, requires recent auth and never mutates applications',async()=>{
 const env={DR_OS_V3_IDENTITY_ENABLED:'1',DR_FOUNDER_UID:'owner',DR_FIREBASE_PROJECT_ID:'test',DR_OS_V3_STAGING_PROJECT_ID:'test'};
 let token={uid:'a',role:'partner',email_verified:true,firebase:{sign_in_provider:'password'},auth_time:100},revoked=[];
 const h=identityHandler({env,now:()=>110000,getProvider:async()=>({verify:async()=>token,revokeSelfSessions:async uid=>revoked.push(uid)})});
 const req={method:'POST',headers:{authorization:'Bearer fixture.token','content-type':'application/json'},body:{type:'revokeSelfSessions'}};
 const r=response();await h(req,r);assert.equal(r.code,200);assert.deepEqual(revoked,['a']);
 token={...token,auth_time:-1000};const old=response();await h(req,old);assert.equal(old.code,403);
 const bad=response();await h({...req,body:{type:'revokeSelfSessions',uid:'owner'}},bad);assert.equal(bad.code,400);assert.deepEqual(revoked,['a']);
});
