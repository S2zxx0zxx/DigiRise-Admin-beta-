import {test} from 'node:test';import assert from 'node:assert/strict';
import {createWorkloadGate} from '../server/workload.mjs';import {businessHandler} from '../server/business-http.mjs';
test('bounded independent read/write admission, per actor, releases only after settlement',async()=>{
 const gate=createWorkloadGate({reads:2,writes:1,perActorReads:1,perActorWrites:1});let finish;
 const a=gate('read','A',()=>new Promise(r=>{finish=r}));
 await assert.rejects(gate('read','A',()=>1),e=>e.code==='WORKSPACE_BUSY');
 let finishB;const b=gate('read','B',()=>new Promise(r=>{finishB=r}));
 await assert.rejects(gate('read','C',()=>1),e=>e.code==='WORKSPACE_BUSY');
 assert.equal(await gate('write','A',()=>3),3);
 finish('done');assert.equal(await a,'done');assert.equal(await gate('read','A',()=>4),4);
 await assert.rejects(gate('write','B',()=>{throw Error('fixture')}));assert.equal(await gate('write','B',()=>5),5);finishB();await b;
});
test('invalid business query is rejected before provider initialization; busy admission never reads',async()=>{
 const env={DR_OS_V3_BUSINESS_ENABLED:'1',DR_FOUNDER_UID:'owner',DR_FIREBASE_PROJECT_ID:'test',DR_OS_V3_STAGING_PROJECT_ID:'test'};
 let opened=0,reads=0,finish;
 const gate=createWorkloadGate({reads:1,writes:1,perActorReads:1,perActorWrites:1});
 const handler=businessHandler({env,admit:gate,getProvider:async()=>{opened++;return{verify:async()=>({uid:'partner',role:'partner',email_verified:true,firebase:{sign_in_provider:'password'}}),read:async()=>{reads++;return new Promise(r=>{finish=r})}}}});
 const response=()=>({headers:{},setHeader(k,v){this.headers[k]=v},status(s){this.code=s;return this},json(d){this.data=d;return this}});
 const req={method:'GET',headers:{authorization:'Bearer fixture.token'},query:{view:'overview'}};
 const invalid=response();await handler({...req,query:{view:'no-such-view'}},invalid);assert.equal(invalid.code,400);assert.equal(opened,0);
 const one=response(),pending=handler(req,one);while(!finish)await new Promise(r=>setImmediate(r));
 const busy=response();await handler(req,busy);assert.equal(busy.code,429);assert.equal(busy.headers['Retry-After'],'2');assert.equal(reads,1);
 finish({role:'partner'});await pending;assert.equal(one.code,200);
});
