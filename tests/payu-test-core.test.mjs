import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {newPayuTestTransactionId,buildPayuTestForm,validatePayuTestCallback,buildPayuTestVerifyRequest,verifiedPayuTestCapture} from '../server/payu-test-core.mjs';
const c={mode:'test',key:'fixture_test_key',salt:'fixture_secret_never_use',approvedOrigin:'https://isolated-staging.digiriseindia.tech'};
const q={txnid:'drp_0123456789abcdef0123',currency:'INR',amountPaise:2499900,productinfo:'DigiRise test quote',firstname:'Synthetic',email:'synthetic@example.invalid',phone:'9999999999'};
const origin='https://isolated-staging.digiriseindia.tech';
const h=s=>createHash('sha512').update(s).digest('hex');
const form=()=>buildPayuTestForm(c,q,origin);
const signed=(extra={})=>{const {surl,furl,phone,hash,...f}=form().fields;Object.assign(f,{status:'success'},extra);f.hash=h(`${c.salt}|${f.status}||||||${f.udf5}|${f.udf4}|${f.udf3}|${f.udf2}|${f.udf1}|${f.email}|${f.firstname}|${f.productinfo}|${f.amount}|${f.txnid}|${f.key}`);return new URLSearchParams(f).toString()};
const observation=extra=>({status:1,transaction_details:{[q.txnid]:{txnid:q.txnid,mihpayid:'123456789',status:'success',unmappedstatus:'captured',productinfo:q.productinfo,firstname:q.firstname,udf1:'digirise-test',amt:'24999.00',transaction_amount:'24999.00',additional_charges:'0.00',...extra}}});
test('test-only fixed action, exact amount, namespace and documented SHA512 request',()=>{
 const r=form();assert.equal(r.action,'https://test.payu.in/_payment');assert.equal(r.fields.amount,'24999.00');assert.match(newPayuTestTransactionId(),/^drp_[a-f0-9]{20}$/);
 assert.equal(r.fields.hash,h(`${c.key}|${q.txnid}|24999.00|${q.productinfo}|${q.firstname}|${q.email}|digirise-test||||||||||${c.salt}`));
 assert.ok(!JSON.stringify(r).includes(c.salt));assert.throws(()=>buildPayuTestForm({...c,mode:'live'},q,origin));assert.throws(()=>buildPayuTestForm(c,q,'https://digiriseindia.tech'));assert.throws(()=>buildPayuTestForm({...c,approvedOrigin:'https://www.digiriseindia.tech'},q,'https://www.digiriseindia.tech'));assert.throws(()=>buildPayuTestForm(c,q,'https://other-staging.digiriseindia.tech'));
});
test('invalid amount, malformed id, delimiter and unrelated host are rejected',()=>{
 for(const patch of [{amountPaise:0},{amountPaise:1.1},{amountPaise:Number.MAX_SAFE_INTEGER+1},{currency:'USD'},{txnid:'order_TEST'},{productinfo:'a|b'}])assert.throws(()=>buildPayuTestForm(c,{...q,...patch},origin));
 assert.throws(()=>buildPayuTestForm(c,q,'https://evil.example.invalid'));
});
test('correct signed callback is not payment success; duplicates/tampering/cross-project are rejected',()=>{
 const value=signed();assert.deepEqual(validatePayuTestCallback(c,q,value),{txnid:q.txnid,status:'verification_required'});
 for(const bad of [value+'&status=success',value.replace('24999.00','24998.00'),signed({key:'other'}),signed({udf1:'finco'}),signed({txnid:'drp_aaaaaaaaaaaaaaaaaaaa'}),signed({splitInfo:'{}'}),signed({additionalCharges:'1.00'}),value+'&x=%zz'])assert.throws(()=>validatePayuTestCallback(c,q,bad));
 assert.throws(()=>validatePayuTestCallback({...c,salt:'different_fixture_salt'},q,value));
});
test('verify command is test-only, signed correctly, never returns salt',()=>{
 const r=buildPayuTestVerifyRequest(c,q),body=new URLSearchParams(r.body);assert.equal(r.url,'https://test.payu.in/merchant/postservice?form=2');assert.equal(body.get('hash'),h(c.key+'|verify_payment|'+q.txnid+'|'+c.salt));assert.ok(!r.body.includes(c.salt));assert.throws(()=>buildPayuTestVerifyRequest({...c,mode:'live'},q));
});
test('only exact captured provider observation produces isolated evidence',()=>{
 assert.deepEqual(verifiedPayuTestCapture(c,q,observation({})),{provider:'payu_test',txnid:q.txnid,paymentId:'123456789',currency:'INR',amountPaise:q.amountPaise,status:'captured'});
 for(const patch of [{status:'pending'},{unmappedstatus:'auth'},{txnid:'else'},{mihpayid:'order_TEST'},{amt:'24999.001'},{transaction_amount:'24998.00'},{additional_charges:'2.00'},{udf1:'finco'},{key:'foreign'},{currency:'USD'},{email:'foreign@example.invalid'},{disc:'24998.00'},{net_amount_debit:'1.00'},{offerAvailed:'anything'},{udf2:'foreign'}])assert.throws(()=>verifiedPayuTestCapture(c,q,observation(patch)));
 assert.throws(()=>verifiedPayuTestCapture(c,q,{status:1,transaction_details:{}}));assert.equal(verifiedPayuTestCapture(c,q,observation({net_amount_debit:24999,disc:'0.00'})).amountPaise,q.amountPaise);
});