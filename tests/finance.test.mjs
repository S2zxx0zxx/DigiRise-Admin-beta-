import {test} from 'node:test';
import assert from 'node:assert/strict';
import {executeFinance,viewFinance,principal,parseCommand} from '../server/finance.mjs';
import {financeHandler} from '../server/finance-http.mjs';
const founder={uid:'owner',role:'founder',recent:true};
const partner={uid:'partner1',role:'partner'};
const member2={uid:'partner2',role:'partner'};
const ledger=partnerId=>({partnerId,entries:{},operations:{},payouts:{}});
const fixture=()=>({
 schemaVersion:1,enabled:true,
 members:{partner1:{active:true,partnerId:'P1'},partner2:{active:true,partnerId:'P2'}},
 ledgers:{P1:ledger('P1'),P2:ledger('P2')},
 payoutDestinations:{P1:{status:'verified',partnerId:'P1',destinationId:'D1'},P2:{status:'verified',partnerId:'P2',destinationId:'D2'}},
 paymentEvidence:{
  E1:{status:'verified',paymentId:'PAY1',partnerId:'P1',amountPaise:2500000,commissionBps:1000,currency:'INR'},
  E2:{status:'verified',paymentId:'PAY1',partnerId:'P2',amountPaise:2500000,commissionBps:1000,currency:'INR'}
 },
 settlementEvidence:{
  S1:{status:'verified',partnerId:'P1',payoutId:'OUT1',destinationId:'D1',amountPaise:100000,reference:'utr123',currency:'INR'},
  S2:{status:'verified',partnerId:'P2',payoutId:'OUT2',destinationId:'D2',amountPaise:100000,reference:'UTR123',currency:'INR'}
 }
});
const credit={type:'credit',id:'OP1',partnerId:'P1',evidenceId:'E1'};
const reserve={type:'reserve',id:'OP2',partnerId:'P1',payoutId:'OUT1',amount:100000};
const settle={type:'settle',id:'OP3',partnerId:'P1',payoutId:'OUT1',evidenceId:'S1'};
const error=(f,code)=>assert.throws(f,e=>e.code===code);
test('non-anonymous verified identity and locked founder UID + MFA',()=>{
 const t={uid:'owner',role:'founder',email_verified:true,auth_time:1000,firebase:{sign_in_provider:'password',sign_in_second_factor:'phone'}};
 assert.deepEqual(principal(t,'owner',1001000),founder);
 error(()=>principal({...t,uid:'impostor'},'owner',1001000),'ROLE_FORBIDDEN');
 error(()=>principal({...t,firebase:{sign_in_provider:'password'}},'owner',1001000),'MFA_REQUIRED');
 error(()=>principal({...t,email_verified:false},'owner',1001000),'AUTH_REQUIRED');
 error(()=>principal({...t,firebase:{sign_in_provider:'anonymous'}},'owner',1001000),'AUTH_REQUIRED');
 assert.equal(principal(t,'owner',1400000).recent,false);
});
test('strict schema ignores no untrusted amount, role or dangerous key',()=>{
 error(()=>parseCommand({...credit,amount:1}),'INVALID_COMMAND');
 error(()=>parseCommand({...reserve,role:'founder'}),'INVALID_COMMAND');
 for(const id of ['__proto__','constructor','prototype','a/b','a.b'])error(()=>parseCommand({...credit,id}),'INVALID_ID');
 error(()=>parseCommand({...reserve,amount:0.5}),'INVALID_AMOUNT');
});
test('tenant isolation, suspended identity and founder step-up',()=>{
 const s=fixture();
 error(()=>viewFinance(s,partner,'P2'),'PARTNER_FORBIDDEN');
 error(()=>executeFinance(s,partner,credit),'OPERATION_FORBIDDEN');
 error(()=>executeFinance(s,{...founder,recent:false},credit),'RECENT_AUTH_REQUIRED');
 s.members.partner1.active=false;
 error(()=>viewFinance(s,partner,'P1'),'PARTNER_FORBIDDEN');
 error(()=>executeFinance({...s,enabled:false},founder,credit),'FINANCE_NOT_READY');
});
test('server verified evidence sets exact commission, no double payment across tenants',()=>{
 const s=fixture();
 error(()=>executeFinance(s,founder,{...credit,evidenceId:'NONEXISTENT'}),'PAYMENT_NOT_VERIFIED');
 const n=executeFinance(s,founder,credit);
 assert.equal(viewFinance(n,partner,'P1').available,250000);
 assert.equal(viewFinance(s,partner,'P1').available,0);
 assert.equal(executeFinance(n,founder,{evidenceId:'E1',partnerId:'P1',id:'OP1',type:'credit'}),n);
 error(()=>executeFinance(n,founder,{...credit,id:'OP4',partnerId:'P2',evidenceId:'E2'}),'EVIDENCE_ALREADY_USED');
});
test('atomic transition reducer does not overspend, accepts exact retry, rejects changed retry',()=>{
 const s=executeFinance(fixture(),founder,credit);
 const n=executeFinance(s,partner,reserve);
 assert.equal(viewFinance(n,partner,'P1').available,150000);
 assert.equal(executeFinance(n,partner,reserve),n);
 error(()=>executeFinance(n,partner,{...reserve,amount:100001}),'IDEMPOTENCY_CONFLICT');
 error(()=>executeFinance(n,partner,{...reserve,id:'OP4',payoutId:'OUT4',amount:150001}),'LEDGER_CONFLICT');
 const paid=executeFinance(n,founder,settle);
 assert.deepEqual(viewFinance(paid,partner,'P1'),{partnerId:'P1',currency:'INR',unit:'paise',credits:250000,debits:100000,reserved:0,available:150000});
 assert.equal(executeFinance(paid,founder,settle),paid);
});
test('settlement evidence must match the exact payout and global canonical reference',()=>{
 let s=executeFinance(fixture(),founder,credit);
 s=executeFinance(s,partner,reserve);
 const mismatch=structuredClone(s);mismatch.settlementEvidence.S1.amountPaise=1;
 error(()=>executeFinance(mismatch,founder,settle),'SETTLEMENT_NOT_VERIFIED');
 const wrongDestination=structuredClone(s);wrongDestination.settlementEvidence.S1.destinationId='D2';
 error(()=>executeFinance(wrongDestination,founder,settle),'SETTLEMENT_NOT_VERIFIED');
 s=executeFinance(s,founder,settle);
 s.paymentEvidence.E2.paymentId='PAY2';
 s=executeFinance(s,founder,{...credit,partnerId:'P2',id:'OP4',evidenceId:'E2'});
 s=executeFinance(s,member2,{...reserve,id:'OP5',partnerId:'P2',payoutId:'OUT2'});
 error(()=>executeFinance(s,founder,{...settle,id:'OP6',partnerId:'P2',payoutId:'OUT2',evidenceId:'S2'}),'EVIDENCE_ALREADY_USED');
});
test('rejected payout frees reservation; stale settle fails',()=>{
 let s=executeFinance(executeFinance(fixture(),founder,credit),partner,reserve);
 const reject={type:'reject',id:'REJ',partnerId:'P1',payoutId:'OUT1'};
 error(()=>executeFinance(s,founder,reject),'SETTLEMENT_RECONCILIATION_REQUIRED');
 const proof=s.settlementEvidence.S1;delete s.settlementEvidence.S1;
 s=executeFinance(s,founder,reject);s.settlementEvidence.S1=proof;
 assert.equal(viewFinance(s,partner,'P1').available,250000);
 error(()=>executeFinance(s,founder,settle),'LEDGER_CONFLICT');
});
function response(){return {headers:{},setHeader(k,v){this.headers[k]=v},status(s){this.code=s;return this},json(body){this.body=body;return this}}}
const env={DR_OS_V3_FINANCE_ENABLED:'1',DR_FOUNDER_UID:'owner',DR_FIREBASE_PROJECT_ID:'staging',DR_OS_V3_STAGING_PROJECT_ID:'staging'};
const req={method:'GET',headers:{authorization:'Bearer fixture-token'},query:{partnerId:'P1'}};
test('disabled endpoint never initializes adapter; no cache or provider leakage',async()=>{
 let initialized=false;
 const handler=financeHandler({env:{},getProvider:()=>{initialized=true;throw Error('secret')}});
 const res=response();await handler(req,res);
 assert.equal(res.code,503);assert.equal(initialized,false);assert.match(res.headers['Cache-Control'],/no-store/);
});
test('HTTP auth, methods, content type, bounded schema, and server errors',async()=>{
 const getProvider=()=>({verify:async()=>({uid:'partner1',role:'partner',email_verified:true,firebase:{sign_in_provider:'password'}}),read:(actor,partnerId)=>viewFinance(fixture(),actor,partnerId),write(){throw Error('private secret')}});
 const handler=financeHandler({env,getProvider});
 for(const [r,code] of [[{...req,headers:{}},401],[{...req,method:'DELETE'},405],[{...req,method:'POST'},415],[{...req,method:'POST',headers:{...req.headers,'content-type':'application/json','content-length':'4097'}},413],[{...req,query:{partnerId:'P2'}},403],[req,200]]){
  const res=response();await handler(r,res);assert.equal(res.code,code);assert.match(res.headers['Cache-Control'],/no-store/);
 }
 const res=response();await handler({...req,method:'POST',headers:{...req.headers,'content-type':'application/json'},body:reserve},res);
 assert.deepEqual(res.body,{error:'FINANCE_UNAVAILABLE'});assert.equal(res.code,503);
});
test('revoked or invalid credentials never reach data adapter',async()=>{
 let touched=false;
 const handler=financeHandler({env,getProvider:()=>({verify:async()=>{throw Error('revoked')},read(){touched=true}})});
 const res=response();await handler(req,res);assert.equal(res.code,401);assert.equal(touched,false);
});
test('approved bonus is separately evidence-gated, globally unique and marked as reward',()=>{
 const s=fixture();s.bonusEvidence={B1:{status:'verified',currency:'INR',partnerId:'P1',amountPaise:50000,bonusId:'BONUS',kind:'tier'},B2:{status:'verified',currency:'INR',partnerId:'P2',amountPaise:50000,bonusId:'BONUS',kind:'tier'}};
 const c={type:'creditBonus',id:'BONUS_OP',partnerId:'P1',evidenceId:'B1'};
 error(()=>executeFinance(s,partner,c),'OPERATION_FORBIDDEN');
 const n=executeFinance(s,founder,c);assert.equal(viewFinance(n,partner,'P1').credits,50000);assert.equal(n.ledgers.P1.entries.credit_reward_BONUS.reward,true);
 error(()=>executeFinance(n,founder,{...c,id:'BONUS2',partnerId:'P2',evidenceId:'B2'}),'EVIDENCE_ALREADY_USED');
});

test('payout reservation requires a verified server-owned destination',()=>{const s=executeFinance(fixture(),founder,credit);delete s.payoutDestinations.P1;error(()=>executeFinance(s,partner,reserve),'PAYOUT_DESTINATION_NOT_VERIFIED')});

test('ambiguous settlement records prevent both payout release and settlement',()=>{
 const s=executeFinance(executeFinance(fixture(),founder,credit),partner,reserve);
 s.settlementEvidence.S3={...s.settlementEvidence.S1,reference:'OTHER',status:'pending'};
 error(()=>executeFinance(s,founder,settle),'SETTLEMENT_RECONCILIATION_REQUIRED');
 error(()=>executeFinance(s,founder,{type:'reject',id:'REJ',partnerId:'P1',payoutId:'OUT1'}),'SETTLEMENT_RECONCILIATION_REQUIRED');
});

test('duplicate active partner mapping and suspension fail closed for finance',()=>{
 const s=fixture();s.members.other={partnerId:'P1',active:true};
 error(()=>viewFinance(s,partner,'P1'),'PARTNER_FORBIDDEN');
 delete s.members.other;s.members.partner1.active=false;s.members.partner1.suspended=true;
 error(()=>viewFinance(s,partner,'P1'),'PARTNER_FORBIDDEN');
});
