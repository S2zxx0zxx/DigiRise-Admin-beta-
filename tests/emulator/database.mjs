import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {initializeTestEnvironment,assertFails} from '@firebase/rules-unit-testing';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getDatabase} from 'firebase-admin/database';
import {provider} from '../../server/firebase-finance.mjs';

// Hard gate: never run on an external host or real project.
assert.equal(process.env.FIREBASE_DATABASE_EMULATOR_HOST,'127.0.0.1:9009');
const projectId='demo-digirise-os';
const env=await initializeTestEnvironment({projectId,database:{host:'127.0.0.1',port:9009,rules:await readFile('security/database.v3.candidate.rules.json','utf8')}});
const app=initializeApp({projectId,databaseURL:'http://127.0.0.1:9009/?ns='+projectId},'digirise-os-v3');
const db=getDatabase(app);
try{
 const root={
  schemaVersion:1,enabled:true,
  members:{p1:{active:true,partnerId:'P1'},p2:{active:true,partnerId:'P2'}},
  ledgers:{P1:{partnerId:'P1',entries:{},payouts:{},operations:{}},P2:{partnerId:'P2',entries:{},payouts:{},operations:{}}},
  paymentEvidence:{E:{status:'verified',currency:'INR',partnerId:'P1',paymentId:'PAY',amountPaise:1000000,commissionBps:1000}},
  payoutDestinations:{P1:{status:'verified',partnerId:'P1',destinationId:'D1'}}
 };
 await db.ref().set({v3Finance:root,partners:{P1:{synthetic:true}},settings:{synthetic:true}});
 for(const client of [env.unauthenticatedContext(),env.authenticatedContext('anon'),env.authenticatedContext('p1',{role:'partner',partnerCode:'P1'}),env.authenticatedContext('owner',{role:'founder'})]){
  const clientDb=client.database();
  for(const path of ['partners','partners/P1','settings','v3Finance','v3Finance/ledgers/P1','v3Identity']){
   await assertFails(clientDb.ref(path).once('value'));
   await assertFails(clientDb.ref(path).set({forbidden:true}));
  }
 }
 const adapter=provider(),founder={uid:'owner',role:'founder',recent:true},partner={uid:'p1',role:'partner'};
 await adapter.write(founder,{type:'credit',id:'CREDIT',partnerId:'P1',evidenceId:'E'});
 assert.equal((await adapter.read(partner,'P1')).available,100000);
 await assert.rejects(()=>adapter.read(partner,'P2'),e=>e.code==='PARTNER_FORBIDDEN');
 const results=await Promise.allSettled([
  adapter.write(partner,{type:'reserve',id:'OP1',partnerId:'P1',payoutId:'OUT1',amount:80000}),
  adapter.write(partner,{type:'reserve',id:'OP2',partnerId:'P1',payoutId:'OUT2',amount:80000})
 ]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 const final=await adapter.read(partner,'P1');
 assert.equal(final.reserved,80000);assert.equal(final.available,20000);
 const snapshot=(await db.ref('v3Finance/ledgers/P1/payouts').get()).val();
 assert.equal(Object.keys(snapshot).length,1);
 console.log('Database emulator: all direct client access denied, real concurrent reservation cannot overspend, cross-tenant access denied.');
}finally{await db.goOffline();await deleteApp(app);await env.cleanup()}
