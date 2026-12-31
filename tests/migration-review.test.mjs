import {test} from 'node:test';import assert from 'node:assert/strict';
import {migrationInventory,reviewedMigration} from '../server/migration-review.mjs';
const input=()=>({legacy:{partners:{P1:{name:'Private legacy name'}},deals:{P1:{D1:{partnerCode:'P1',commission:2500}}},payouts:{},settings:{oldSecret:'never-copy-this'},announcements:{A1:{message:'Private message'}}},identityMap:{P1:'UID1'},paymentEvidence:{P1:{D1:{status:'verified',currency:'INR',partnerId:'P1',paymentId:'PAY',amountPaise:2500000,commissionBps:1000}}},payoutEvidence:{},confirmedPending:{}});
const review=i=>({version:1,inputDigest:i.inputDigest,approvalReference:'REVIEW_FIXTURE',collections:i.collections.map(x=>({name:x.name,sha256:x.sha256,disposition:x.requiredDisposition}))});
test('inventory covers every collection, binds evidence and preserves no raw private content',()=>{
 const s=input(),i=migrationInventory(s),r=review(i);
 assert.equal(i.collections.length,5);assert.ok(!JSON.stringify(i).includes('never-copy-this'));assert.ok(!JSON.stringify(i).includes('Private legacy name'));
 const result=reviewedMigration(s,r);assert.equal(result.readyForReview,true);assert.equal(result.state.enabled,false);assert.equal(result.state.migrationAccepted,false);assert.equal(result.state.members.UID1.active,false);assert.equal(result.state.migrationReview.archiveRequired,true);
 assert.ok(!JSON.stringify(result.state).includes('never-copy-this'));
 const missing=structuredClone(r);missing.collections.pop();assert.equal(reviewedMigration(s,missing).state,null);
 const changed=structuredClone(s);changed.legacy.settings.oldSecret='changed';assert.equal(reviewedMigration(changed,r).state,null);
 const extra=structuredClone(s);extra.legacy.unknown={x:1};assert.equal(reviewedMigration(extra,r).state,null);
 const wrong=structuredClone(s);wrong.paymentEvidence.P1.D1.amountPaise=1;assert.equal(reviewedMigration(wrong,r).state,null);assert.equal(reviewedMigration(wrong,review(migrationInventory(wrong))).state,null);
});
