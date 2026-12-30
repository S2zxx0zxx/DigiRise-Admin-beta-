import {test} from 'node:test';import assert from 'node:assert/strict';
import {reconcile,rupeesToPaise} from '../server/migration.mjs';
import {balance} from '../server/ledger.mjs';
const fixture=()=>({
 legacy:{partners:{P1:{name:'Private'}},deals:{P1:{D1:{partnerCode:'P1',commission:2500}}},payouts:{P1:{OUT:{status:'paid',amount:1000,utr:'REF'}}}},
 identityMap:{P1:'UID1'},
 paymentEvidence:{P1:{D1:{status:'verified',currency:'INR',partnerId:'P1',paymentId:'PAY',amountPaise:2500000,commissionBps:1000}}},
 payoutEvidence:{P1:{OUT:{status:'verified',currency:'INR',partnerId:'P1',payoutId:'OUT',amountPaise:100000,reference:'REF'}}},confirmedPending:{}
});
test('exact paise conversion avoids floats',()=>{assert.equal(rupeesToPaise('10.01'),1001);assert.equal(rupeesToPaise(1.1),110);for(const x of [-1,0,0.001,'1e3',null])assert.throws(()=>rupeesToPaise(x))});
test('valid dry-run creates disabled state with no active identities',()=>{
 const source=fixture(),copy=structuredClone(source),r=reconcile(source);
 assert.deepEqual(source,copy);assert.equal(r.readyForReview,true);assert.equal(r.state.enabled,false);assert.equal(r.state.members.UID1.active,false);assert.equal(balance(r.state.ledgers.P1).available,150000);
 assert.ok(!JSON.stringify(r).includes('Private'));
});
test('reject missing evidence, forged legacy amount, and negative balance',()=>{
 const s=fixture();delete s.paymentEvidence.P1.D1;
 assert.equal(reconcile(s).state,null);
 const mismatch=fixture();mismatch.legacy.deals.P1.D1.commission=9999;assert.ok(reconcile(mismatch).issues.some(x=>x.code==='COMMISSION_MISMATCH'));
 const over=fixture();over.legacy.payouts.P1.OUT.amount=5000;over.payoutEvidence.P1.OUT.amountPaise=500000;assert.ok(reconcile(over).issues.some(x=>x.code==='NEGATIVE_OPENING_BALANCE'));
});
test('unverified pending payout, referral bonus and orphan records block all import',()=>{
 const s=fixture();s.legacy.payouts.P1.PENDING={status:'pending',amount:5};s.legacy.partners.P1.referralBonus=50;s.legacy.deals.P2={};
 const r=reconcile(s);assert.equal(r.state,null);
 for(const code of ['PENDING_PAYOUT_NOT_RECONCILED','REFERRAL_RECONCILIATION_REQUIRED','ORPHAN_DEALS'])assert.ok(r.issues.some(x=>x.code===code));
});
